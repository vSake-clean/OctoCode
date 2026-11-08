#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! OctoCode - fioletowa osmiorniczka dla opencode.
//! Desktop (Rust/egui). Steruje opencode przez komendy CLI, bez HTTP API.

mod engine;
mod theme;

use eframe::egui;
use egui::{Align, Color32, Layout, RichText, Rounding, Stroke, Vec2};
use engine::{fetch_history, fetch_meta, spawn_run, Engine, Meta, RunRequest, SessionInfo};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::Instant;

const AGENTS: [&str; 3] = ["nyx", "build", "plan"];

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1040.0, 720.0])
            .with_min_inner_size([680.0, 460.0])
            .with_title("OctoCode"),
        ..Default::default()
    };
    eframe::run_native(
        "OctoCode",
        options,
        Box::new(|cc| {
            theme::apply(&cc.egui_ctx);
            Ok(Box::new(OctoApp::new()))
        }),
    )
}

#[derive(Clone, PartialEq)]
enum Role {
    User,
    Assistant,
}

#[derive(Clone)]
struct ToolChip {
    name: String,
    status: String,
}

#[derive(Clone)]
struct Message {
    role: Role,
    content: String,
    // czesci tekstu asystenta wg id (laczone w kolejnosci przybycia)
    parts: BTreeMap<String, String>,
    part_order: Vec<String>,
    tools: Vec<ToolChip>,
    reasoning: String,
}

impl Message {
    fn user(text: String) -> Self {
        Message {
            role: Role::User,
            content: text,
            parts: BTreeMap::new(),
            part_order: Vec::new(),
            tools: Vec::new(),
            reasoning: String::new(),
        }
    }
    fn empty_assistant() -> Self {
        Message {
            role: Role::Assistant,
            content: String::new(),
            parts: BTreeMap::new(),
            part_order: Vec::new(),
            tools: Vec::new(),
            reasoning: String::new(),
        }
    }
    fn rebuild(&mut self) {
        let mut s = String::new();
        for id in &self.part_order {
            if let Some(t) = self.parts.get(id) {
                s.push_str(t);
            }
        }
        self.content = engine::clean_text(&s);
    }
}

#[derive(Serialize, Deserialize, Default)]
struct Persisted {
    model: String,
    agent: String,
    effort: String,
    cwd: String,
}

struct OctoApp {
    messages: Vec<Message>,
    input: String,
    busy: bool,
    rx: Option<Receiver<Engine>>,
    session_id: Option<String>,
    sessions: Vec<SessionInfo>,
    models: Vec<String>,
    efforts: HashMap<String, Vec<String>>,
    model: String,
    agent: String,
    effort: String,
    cwd: String,
    status: String,
    start: Instant,
    last_tokens: (u64, u64),
    show_settings: bool,
    err_banner: Option<String>,
    meta_tx: Sender<Meta>,
    meta_rx: Receiver<Meta>,
    loading_history: bool,
}

impl OctoApp {
    fn new() -> Self {
        let p = load_state();
        let cwd = if p.cwd.is_empty() {
            std::env::current_dir()
                .map(|d| d.to_string_lossy().to_string())
                .unwrap_or_else(|_| ".".into())
        } else {
            p.cwd
        };
        let (meta_tx, meta_rx) = channel();
        // Pobierz modele i liste sesji w tle (CLI).
        fetch_meta(PathBuf::from(&cwd), meta_tx.clone());
        // Opcjonalnie otworz konkretna sesje na starcie (OCTO_OPEN=ses_...).
        let open_id = std::env::var("OCTO_OPEN")
            .ok()
            .filter(|s| s.starts_with("ses"));
        if let Some(ref id) = open_id {
            fetch_history(id.clone(), PathBuf::from(&cwd), meta_tx.clone());
        }
        OctoApp {
            messages: Vec::new(),
            input: String::new(),
            busy: false,
            rx: None,
            session_id: open_id.clone(),
            sessions: Vec::new(),
            models: Vec::new(),
            efforts: HashMap::new(),
            model: p.model,
            agent: if p.agent.trim().is_empty() {
                AGENTS[0].to_string()
            } else {
                p.agent
            },
            effort: p.effort,
            cwd,
            status: "gotowa".into(),
            start: Instant::now(),
            last_tokens: (0, 0),
            show_settings: false,
            err_banner: None,
            meta_tx,
            meta_rx,
            loading_history: open_id.is_some(),
        }
    }

    fn persist(&self) {
        let p = Persisted {
            model: self.model.clone(),
            agent: self.agent.clone(),
            effort: self.effort.clone(),
            cwd: self.cwd.clone(),
        };
        save_state(&p);
    }

    fn refresh_sessions(&self) {
        fetch_meta(PathBuf::from(&self.cwd), self.meta_tx.clone());
    }

    fn new_chat(&mut self) {
        self.messages.clear();
        self.session_id = None;
        self.status = "nowy czat".into();
        self.last_tokens = (0, 0);
        self.err_banner = None;
        self.loading_history = false;
    }

    fn open_session(&mut self, id: &str) {
        self.session_id = Some(id.to_string());
        self.messages.clear();
        self.loading_history = true;
        self.status = format!("wczytuje sesje {}", short_id(id));
        fetch_history(id.to_string(), PathBuf::from(&self.cwd), self.meta_tx.clone());
    }

    /// Model do przekazania: model + ewentualny wariant efortu (model#effort).
    fn effective_model(&self) -> Option<String> {
        if self.model.trim().is_empty() {
            return None;
        }
        if self.effort.trim().is_empty() {
            Some(self.model.clone())
        } else {
            Some(format!("{}#{}", self.model, self.effort))
        }
    }

    fn send(&mut self, ctx: &egui::Context) {
        let text = self.input.trim().to_string();
        if text.is_empty() || self.busy {
            return;
        }
        self.input.clear();
        self.err_banner = None;
        self.messages.push(Message::user(text.clone()));
        self.messages.push(Message::empty_assistant());
        self.busy = true;
        self.status = "osmiorniczka pracuje...".into();
        self.start = Instant::now();

        let (tx, rx) = channel();
        self.rx = Some(rx);
        let req = RunRequest {
            text,
            session: self.session_id.clone(),
            model: self.effective_model(),
            agent: if self.agent.trim().is_empty() {
                None
            } else {
                Some(self.agent.clone())
            },
            cwd: PathBuf::from(&self.cwd),
        };
        spawn_run(req, tx);
        ctx.request_repaint();
    }

    fn drain_meta(&mut self) {
        while let Ok(m) = self.meta_rx.try_recv() {
            match m {
                Meta::Models(list) => self.models = list,
                Meta::Sessions(list) => self.sessions = list,
                Meta::Efforts(map) => self.efforts = map,
                Meta::History(msgs) => {
                    self.loading_history = false;
                    self.messages = msgs
                        .into_iter()
                        .map(|h| {
                            let mut m = if h.is_user {
                                Message::user(h.text)
                            } else {
                                let mut a = Message::empty_assistant();
                                a.content = h.text;
                                a
                            };
                            for t in h.tools {
                                m.tools.push(ToolChip {
                                    name: t,
                                    status: String::new(),
                                });
                            }
                            m
                        })
                        .collect();
                    self.status = "historia wczytana".into();
                }
                Meta::HistoryError(e) => {
                    self.loading_history = false;
                    self.err_banner = Some(e);
                }
            }
        }
    }

    fn drain(&mut self, ctx: &egui::Context) {
        let mut done = false;
        let mut events: Vec<Engine> = Vec::new();
        if let Some(rx) = &self.rx {
            loop {
                match rx.try_recv() {
                    Ok(ev) => events.push(ev),
                    Err(_) => break,
                }
            }
        }
        for ev in events {
                match ev {
                    Engine::Session(id) => {
                        self.session_id = Some(id.clone());
                    }
                    Engine::StepStart => {
                        self.status = "mysli...".into();
                    }
                    Engine::Tool { name, status } => {
                        if let Some(m) = self.cur_assistant() {
                            if let Some(last) = m.tools.last_mut() {
                                if last.name == name {
                                    last.status = status.clone();
                                }
                            }
                            if m.tools.last().map(|t| t.name != name).unwrap_or(true) {
                                m.tools.push(ToolChip { name: name.clone(), status });
                            }
                        }
                        self.status = format!("narzedzie: {name}");
                    }
                    Engine::Reasoning(text) => {
                        if let Some(m) = self.cur_assistant() {
                            m.reasoning.push_str(&text);
                        }
                    }
                    Engine::Text { id, text } => {
                        if let Some(m) = self.cur_assistant() {
                            if !m.parts.contains_key(&id) {
                                m.part_order.push(id.clone());
                            }
                            m.parts.insert(id, text);
                            m.rebuild();
                        }
                    }
                    Engine::StepFinish {
                        tokens_in,
                        tokens_out,
                        ..
                    } => {
                        self.last_tokens = (tokens_in, tokens_out);
                    }
                    Engine::Stderr(line) => {
                        // pokaz tylko realne bledy
                        if line.to_lowercase().contains("error") {
                            self.err_banner = Some(line);
                        }
                    }
                    Engine::Error(e) => {
                        self.err_banner = Some(e);
                    }
                    Engine::Done(code) => {
                        done = true;
                        if code == 0 {
                            self.status = format!(
                                "gotowe · {}+{} tok · {:.1}s",
                                self.last_tokens.0,
                                self.last_tokens.1,
                                self.start.elapsed().as_secs_f32()
                            );
                        } else {
                            self.status = format!("zakonczone kodem {code}");
                        }
                        // Jesli asystent nic nie powiedzial a byl blad
                        let fallback = match &self.err_banner {
                            Some(e) => format!("Blad: {e}"),
                            None => "(brak odpowiedzi)".into(),
                        };
                        if let Some(m) = self.cur_assistant() {
                            if m.content.trim().is_empty() && m.tools.is_empty() {
                                m.content = fallback;
                            }
                        }
                    }
                }
        }
        if done {
            self.busy = false;
            self.rx = None;
            self.refresh_sessions(); // odswiez liste sesji w sidebarze
        }
        if self.busy {
            ctx.request_repaint_after(std::time::Duration::from_millis(80));
        }
    }

    fn cur_assistant(&mut self) -> Option<&mut Message> {
        self.messages
            .iter_mut()
            .rev()
            .find(|m| m.role == Role::Assistant)
    }
}

impl eframe::App for OctoApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.drain(ctx);
        self.drain_meta();

        // Globalny skrot: Ctrl+N nowy czat
        if ctx.input(|i| i.modifiers.command && i.key_pressed(egui::Key::N)) {
            self.new_chat();
        }

        self.sidebar(ctx);
        self.input_bar(ctx);
        if self.show_settings {
            self.settings_window(ctx);
        }
        self.chat_area(ctx);
    }
}

impl OctoApp {
    fn sidebar(&mut self, ctx: &egui::Context) {
        egui::SidePanel::left("sidebar")
            .resizable(false)
            .exact_width(252.0)
            .frame(
                egui::Frame::none()
                    .fill(theme::BG_SIDEBAR)
                    .inner_margin(egui::Margin::symmetric(14.0, 16.0)),
            )
            .show(ctx, |ui| {
                // Naglowek z maskotka
                ui.horizontal(|ui| {
                    let (rect, _) =
                        ui.allocate_exact_size(Vec2::new(44.0, 44.0), egui::Sense::hover());
                    let t = ui.input(|i| i.time) as f32;
                    theme::draw_octopus(
                        ui.painter(),
                        rect.center(),
                        30.0,
                        theme::ACCENT,
                        (t * 0.25).fract(),
                    );
                    ui.add_space(4.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("OctoCode")
                                .size(20.0)
                                .strong()
                                .color(theme::TEXT),
                        );
                        ui.label(
                            RichText::new("opencode CLI")
                                .size(11.0)
                                .color(theme::TEXT_MUTED),
                        );
                    });
                });

                ui.add_space(14.0);

                if accent_button(ui, "Nowy czat", true).clicked() {
                    self.new_chat();
                }

                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    if ghost_button(ui, "Ustawienia").clicked() {
                        self.show_settings = !self.show_settings;
                    }
                });

                ui.add_space(12.0);
                ui.label(
                    RichText::new("HISTORIA")
                        .size(11.0)
                        .color(theme::TEXT_MUTED)
                        .strong(),
                );
                ui.add_space(4.0);

                egui::ScrollArea::vertical()
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        let current = self.session_id.clone();
                        let list = self.sessions.clone();
                        for meta in list {
                            let selected = current.as_deref() == Some(meta.id.as_str());
                            let title = if meta.title.is_empty() {
                                short_id(&meta.id)
                            } else {
                                meta.title.clone()
                            };
                            if session_row(ui, &title, selected).clicked() {
                                self.open_session(&meta.id);
                            }
                        }
                        if self.sessions.is_empty() {
                            ui.add_space(6.0);
                            ui.label(
                                RichText::new("brak sesji - zacznij rozmowe")
                                    .size(12.0)
                                    .italics()
                                    .color(theme::TEXT_MUTED),
                            );
                        }
                    });
            });
    }

    fn controls_row(&mut self, ui: &mut egui::Ui) {
        let mut changed = false;
        let models = self.models.clone();
        ui.horizontal_wrapped(|ui| {
            // Model
            let model_label = if self.model.is_empty() {
                "model: domyslny".to_string()
            } else {
                format!("model: {}", short_model(&self.model))
            };
            egui::ComboBox::from_id_salt("cb_model")
                .selected_text(RichText::new(model_label).size(12.5))
                .width(230.0)
                .show_ui(ui, |ui| {
                    if ui
                        .selectable_value(&mut self.model, String::new(), "domyslny")
                        .clicked()
                    {
                        changed = true;
                    }
                    for m in &models {
                        if ui
                            .selectable_value(&mut self.model, m.clone(), short_model(m))
                            .clicked()
                        {
                            changed = true;
                        }
                    }
                });

            // Agent (zawsze wybrany, brak opcji "domyslny")
            let agent_label = format!("agent: {}", self.agent);
            egui::ComboBox::from_id_salt("cb_agent")
                .selected_text(RichText::new(agent_label).size(12.5))
                .show_ui(ui, |ui| {
                    for a in AGENTS {
                        if ui
                            .selectable_value(&mut self.agent, a.to_string(), a)
                            .clicked()
                        {
                            changed = true;
                        }
                    }
                });

            // Effort - zalezny od modelu. Niektore modele nie maja efortu.
            let model_efforts = self.efforts.get(&self.model).cloned().unwrap_or_default();
            let has_effort = !self.model.is_empty() && !model_efforts.is_empty();
            // jesli aktualny effort nie pasuje do modelu - wyczysc
            if !self.effort.is_empty() && !model_efforts.contains(&self.effort) {
                self.effort.clear();
                changed = true;
            }
            let effort_label = if !has_effort {
                "effort: brak".to_string()
            } else if self.effort.is_empty() {
                "effort: domyslny".to_string()
            } else {
                format!("effort: {}", self.effort)
            };
            ui.add_enabled_ui(has_effort, |ui| {
                egui::ComboBox::from_id_salt("cb_effort")
                    .selected_text(RichText::new(effort_label).size(12.5))
                    .show_ui(ui, |ui| {
                        if ui
                            .selectable_value(&mut self.effort, String::new(), "domyslny")
                            .clicked()
                        {
                            changed = true;
                        }
                        for e in &model_efforts {
                            if ui
                                .selectable_value(&mut self.effort, e.clone(), e)
                                .clicked()
                            {
                                changed = true;
                            }
                        }
                    });
            });
        });
        if changed {
            self.persist();
        }
    }

    fn input_bar(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::bottom("input")
            .frame(
                egui::Frame::none()
                    .fill(theme::BG_DEEP)
                    .inner_margin(egui::Margin::symmetric(18.0, 14.0)),
            )
            .show(ctx, |ui| {
                if let Some(err) = self.err_banner.clone() {
                    ui.label(
                        RichText::new(truncate(&err, 120))
                            .size(12.0)
                            .color(Color32::from_rgb(0xFF, 0xB0, 0xA8)),
                    );
                    ui.add_space(6.0);
                }

                // Wiersz wyboru: Model / Agent / Effort (dropdowny).
                self.controls_row(ui);
                ui.add_space(8.0);

                egui::Frame::none()
                    .fill(theme::BG_INPUT)
                    .rounding(Rounding::same(14.0))
                    .stroke(Stroke::new(1.0_f32, theme::ACCENT_DIM.linear_multiply(0.6)))
                    .inner_margin(egui::Margin::symmetric(14.0, 10.0))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            let hint = if self.busy {
                                "osmiorniczka pracuje..."
                            } else {
                                "Napisz do OctoCode...  (Enter wysyla, Shift+Enter nowa linia)"
                            };
                            // zostaw miejsce na przycisk Wyslij po prawej
                            let edit_w = (ui.available_width() - 96.0).max(120.0);
                            let edit = egui::TextEdit::multiline(&mut self.input)
                                .desired_rows(1)
                                .hint_text(hint)
                                .frame(false)
                                .desired_width(edit_w)
                                .font(egui::TextStyle::Body);
                            let resp = ui.add(edit);

                            let enter = resp.has_focus()
                                && ctx.input(|i| {
                                    i.key_pressed(egui::Key::Enter) && !i.modifiers.shift
                                });
                            if enter {
                                // usun znak nowej linii, ktory wpadl
                                if self.input.ends_with('\n') {
                                    self.input.pop();
                                }
                                self.send(ctx);
                            }

                            let send_label = if self.busy { "..." } else { "Wyslij" };
                            if ui
                                .add_enabled(
                                    !self.busy,
                                    egui::Button::new(
                                        RichText::new(send_label).size(16.0).color(Color32::WHITE),
                                    )
                                    .fill(theme::ACCENT)
                                    .rounding(Rounding::same(10.0))
                                    .min_size(Vec2::new(78.0, 34.0)),
                                )
                                .clicked()
                            {
                                self.send(ctx);
                            }
                        });
                    });

                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new(self.status.clone())
                            .size(11.5)
                            .color(theme::TEXT_MUTED),
                    );
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        let model = if self.model.trim().is_empty() {
                            "domyslny model".to_string()
                        } else {
                            self.model.clone()
                        };
                        ui.label(
                            RichText::new(format!("{}  ·  {}", model, short_path(&self.cwd)))
                                .size(11.5)
                                .color(theme::TEXT_MUTED),
                        );
                    });
                });
            });
    }

    fn chat_area(&mut self, ctx: &egui::Context) {
        egui::CentralPanel::default()
            .frame(egui::Frame::none().fill(theme::BG_DEEP))
            .show(ctx, |ui| {
                if self.messages.is_empty() {
                    self.welcome(ui);
                    return;
                }
                egui::ScrollArea::vertical()
                    .auto_shrink([false, false])
                    .stick_to_bottom(true)
                    .show(ui, |ui| {
                        ui.add_space(14.0);
                        let wrap = (ui.available_width() - 40.0).min(820.0);
                        ui.vertical_centered(|ui| {
                            ui.set_max_width(wrap);
                            let msgs = self.messages.clone();
                            let busy = self.busy;
                            let n = msgs.len();
                            for (i, m) in msgs.iter().enumerate() {
                                let thinking =
                                    busy && i == n - 1 && m.role == Role::Assistant;
                                draw_message(ui, m, thinking);
                                ui.add_space(14.0);
                            }
                        });
                        ui.add_space(20.0);
                    });
            });
    }

    fn welcome(&mut self, ui: &mut egui::Ui) {
        ui.vertical_centered(|ui| {
            ui.add_space(90.0);
            let (rect, _) =
                ui.allocate_exact_size(Vec2::new(120.0, 120.0), egui::Sense::hover());
            let t = ui.input(|i| i.time) as f32;
            theme::draw_octopus(
                ui.painter(),
                rect.center(),
                90.0,
                theme::ACCENT,
                (t * 0.2).fract(),
            );
            ui.add_space(10.0);
            ui.label(RichText::new("Czesc, tu OctoCode").size(26.0).strong());
            ui.add_space(4.0);
            ui.label(
                RichText::new("Osmiorniczka na silniku opencode. O co macka ma zadbac?")
                    .size(14.0)
                    .color(theme::TEXT_MUTED),
            );
            ui.add_space(22.0);
            let prompts = [
                "Wyjasnij strukture tego projektu",
                "Napisz test do wybranej funkcji",
                "Znajdz i popraw blad w kodzie",
            ];
            ui.set_max_width(520.0);
            for p in prompts {
                if session_row(ui, p, false).clicked() {
                    self.input = p.to_string();
                }
            }
        });
    }

    fn settings_window(&mut self, ctx: &egui::Context) {
        let mut open = self.show_settings;
        egui::Window::new(RichText::new("Ustawienia").size(16.0))
            .open(&mut open)
            .resizable(false)
            .collapsible(false)
            .frame(
                egui::Frame::window(&ctx.style())
                    .fill(theme::BG_PANEL)
                    .inner_margin(egui::Margin::same(18.0)),
            )
            .show(ctx, |ui| {
                ui.set_width(420.0);
                ui.label(
                    RichText::new("Model, agenta i effort wybierasz nad polem wpisywania.")
                        .size(12.0)
                        .color(theme::TEXT_MUTED),
                );
                ui.add_space(12.0);
                ui.label(RichText::new("Katalog roboczy").strong());
                ui.label(
                    RichText::new("w nim opencode uruchamia narzedzia i widzi pliki")
                        .size(11.5)
                        .color(theme::TEXT_MUTED),
                );
                ui.add(
                    egui::TextEdit::singleline(&mut self.cwd)
                        .hint_text("/home/.../projekt")
                        .desired_width(f32::INFINITY),
                );
                ui.add_space(16.0);
                ui.horizontal(|ui| {
                    if accent_button(ui, "Zapisz", false).clicked() {
                        self.persist();
                        self.refresh_sessions(); // nowy katalog = inne sesje/modele
                        self.show_settings = false;
                    }
                    ui.label(
                        RichText::new("silnik: opencode CLI (bez API)")
                            .size(11.0)
                            .color(theme::TEXT_MUTED),
                    );
                });
            });
        self.show_settings = open;
    }
}

// ---------- widgety pomocnicze ----------

fn accent_button(ui: &mut egui::Ui, label: &str, full: bool) -> egui::Response {
    let mut b = egui::Button::new(RichText::new(label).color(Color32::WHITE).strong())
        .fill(theme::ACCENT)
        .rounding(Rounding::same(11.0));
    if full {
        b = b.min_size(Vec2::new(ui.available_width(), 38.0));
    } else {
        b = b.min_size(Vec2::new(0.0, 34.0));
    }
    ui.add(b)
}

fn ghost_button(ui: &mut egui::Ui, label: &str) -> egui::Response {
    ui.add(
        egui::Button::new(RichText::new(label).color(theme::TEXT))
            .fill(theme::BG_INPUT)
            .rounding(Rounding::same(11.0))
            .min_size(Vec2::new(ui.available_width(), 34.0)),
    )
}

fn session_row(ui: &mut egui::Ui, title: &str, selected: bool) -> egui::Response {
    let fill = if selected {
        theme::ACCENT_DIM.linear_multiply(0.55)
    } else {
        theme::BG_PANEL
    };
    let resp = ui.add(
        egui::Button::new(RichText::new(truncate(title, 30)).color(theme::TEXT).size(13.5))
            .fill(fill)
            .rounding(Rounding::same(9.0))
            .min_size(Vec2::new(ui.available_width(), 32.0)),
    );
    ui.add_space(4.0);
    resp
}

fn draw_message(ui: &mut egui::Ui, m: &Message, thinking: bool) {
    let is_user = m.role == Role::User;
    let bubble = if is_user {
        theme::BUBBLE_USER
    } else {
        theme::BUBBLE_ASSIST
    };
    let align = if is_user {
        Layout::right_to_left(Align::TOP)
    } else {
        Layout::left_to_right(Align::TOP)
    };

    // Szerokosc dostepna w kolumnie; dymek nigdy nie przekracza panelu.
    let full_w = ui.available_width();
    let avatar_w = if is_user { 0.0 } else { 40.0 }; // 34 maskotka + 6 odstep
    // maks. szerokosc tresci dymka (reszta to marginesy + awatar)
    let max_content = ((full_w - avatar_w) * 0.80).clamp(120.0, 600.0);

    ui.with_layout(align, |ui| {
        // maskotka przy asystencie
        if !is_user {
            let (rect, _) =
                ui.allocate_exact_size(Vec2::new(34.0, 34.0), egui::Sense::hover());
            let t = ui.input(|i| i.time) as f32;
            let wig = if thinking { (t * 0.6).fract() } else { 0.0 };
            theme::draw_octopus(ui.painter(), rect.center(), 26.0, theme::ACCENT, wig);
            ui.add_space(6.0);
        }

        egui::Frame::none()
            .fill(bubble)
            .rounding(Rounding::same(14.0))
            .inner_margin(egui::Margin::symmetric(14.0, 11.0))
            .stroke(if is_user {
                Stroke::NONE
            } else {
                Stroke::new(1.0_f32, theme::ACCENT_DIM.linear_multiply(0.35))
            })
            .show(ui, |ui| {
                ui.set_max_width(max_content);
                // WAZNE: wymus uklad pionowy w dymku (Frame dziedziczy poziomy
                // uklad rodzica, przez co tekst by sie nie zawijal i wychodzil za okno).
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = 6.0;
                    if !m.tools.is_empty() {
                        ui.horizontal_wrapped(|ui| {
                            for tc in &m.tools {
                                tool_chip(ui, tc);
                            }
                        });
                    }
                    if thinking && m.content.trim().is_empty() {
                        let dots = thinking_dots(ui);
                        ui.label(
                            RichText::new(format!("osmiorniczka mysli{dots}"))
                                .italics()
                                .color(theme::TEXT_MUTED),
                        );
                    } else {
                        render_markdownish(ui, &m.content);
                    }
                });
            });
    });
}

fn tool_chip(ui: &mut egui::Ui, tc: &ToolChip) {
    let col = if tc.status == "completed" || tc.status == "success" {
        theme::OK
    } else {
        theme::ACCENT
    };
    egui::Frame::none()
        .fill(theme::CODE_BG)
        .rounding(Rounding::same(8.0))
        .inner_margin(egui::Margin::symmetric(8.0, 3.0))
        .stroke(Stroke::new(1.0_f32, col.linear_multiply(0.5)))
        .show(ui, |ui| {
            ui.label(RichText::new(tc.name.clone()).size(11.5).color(col));
        });
}

fn thinking_dots(ui: &egui::Ui) -> String {
    let t = ui.input(|i| i.time);
    let n = ((t * 2.0) as usize) % 4;
    ".".repeat(n)
}

/// Prosty renderer: wykrywa bloki ``` i renderuje je monospace, reszta jako tekst.
/// Wszystko zawija sie do szerokosci dymka (brak wychodzenia za okno).
fn render_markdownish(ui: &mut egui::Ui, content: &str) {
    let mut in_code = false;
    let mut buf = String::new();

    let flush_text = |ui: &mut egui::Ui, buf: &mut String| {
        if !buf.trim().is_empty() {
            ui.add(
                egui::Label::new(
                    RichText::new(buf.trim_end_matches('\n'))
                        .color(theme::TEXT)
                        .size(15.0),
                )
                .wrap(),
            );
        }
        buf.clear();
    };
    let flush_code = |ui: &mut egui::Ui, buf: &mut String| {
        let code = buf.trim_end_matches('\n').to_string();
        egui::Frame::none()
            .fill(theme::CODE_BG)
            .rounding(Rounding::same(8.0))
            .inner_margin(egui::Margin::same(10.0))
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.add(
                    egui::Label::new(
                        RichText::new(code)
                            .monospace()
                            .size(13.0)
                            .color(Color32::from_rgb(0xD6, 0xC9, 0xF5)),
                    )
                    .wrap(),
                );
            });
        buf.clear();
    };

    for line in content.split_inclusive('\n') {
        let trimmed = line.trim_end_matches('\n').trim_start();
        if trimmed.starts_with("```") {
            if in_code {
                flush_code(ui, &mut buf);
                in_code = false;
            } else {
                flush_text(ui, &mut buf);
                in_code = true;
            }
            continue;
        }
        buf.push_str(line);
    }
    if in_code {
        flush_code(ui, &mut buf);
    } else {
        flush_text(ui, &mut buf);
    }
}

// ---------- utils ----------

fn truncate(s: &str, n: usize) -> String {
    let s = s.replace('\n', " ");
    if s.chars().count() > n {
        let t: String = s.chars().take(n.saturating_sub(1)).collect();
        format!("{t}...")
    } else {
        s
    }
}

fn short_id(id: &str) -> String {
    id.chars().rev().take(6).collect::<String>().chars().rev().collect()
}

/// Skraca "opencode/deepseek-v4.1-flash-free" -> "deepseek-v4.1-flash-free".
fn short_model(m: &str) -> String {
    m.split_once('/').map(|(_, r)| r.to_string()).unwrap_or_else(|| m.to_string())
}

fn short_path(p: &str) -> String {
    if let Ok(home) = std::env::var("HOME") {
        if let Some(rest) = p.strip_prefix(&home) {
            return format!("~{rest}");
        }
    }
    p.to_string()
}

fn state_path() -> PathBuf {
    let base = std::env::var("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
                .join(".local/share")
        });
    base.join("octocode")
}

fn load_state() -> Persisted {
    let f = state_path().join("state.json");
    std::fs::read_to_string(f)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_state(p: &Persisted) {
    let dir = state_path();
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(s) = serde_json::to_string_pretty(p) {
        let _ = std::fs::write(dir.join("state.json"), s);
    }
}
