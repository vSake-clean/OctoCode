#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! OctoCode - fioletowa osmiorniczka dla opencode.
//! Desktop (Rust/egui). Steruje opencode przez komendy CLI, bez HTTP API.

mod deepseek;
mod dschats;
mod engine;
mod markdown;
mod theme;

use eframe::egui;
use egui::{Align, Color32, Layout, RichText, Rounding, Stroke, Vec2};
use engine::{
    delete_session, fetch_history, fetch_meta, spawn_run, Engine, Meta, RunHandle, RunRequest,
    SessionInfo,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::{Duration, Instant};

/// Komendy z "/": (nazwa, argumenty, opis, czy przyjmuje argumenty).
const SLASH: [(&str, &str, &str, bool); 19] = [
    ("/loop", "[30s|5m|1h] <prompt>", "powtarzaj prompt cyklicznie (bez interwalu agent sam wybiera)", true),
    ("/loop stop", "", "zatrzymaj petle", false),
    ("/new", "", "nowy czat (Ctrl+N)", false),
    ("/plan", "", "agent plan: tylko pokazuje komendy", false),
    ("/build", "", "agent build: wykonuje komendy", false),
    ("/nyx", "", "agent nyx", false),
    ("/deepseek", "", "silnik: DeepSeek w przegladarce", false),
    ("/opencode", "", "silnik: opencode CLI", false),
    ("/cwd", "<katalog>", "zmien katalog roboczy", true),
    ("/stop", "", "przerwij biezaca odpowiedz (Esc)", false),
    ("/compact", "", "podsumuj rozmowe i kontynuuj w nowym czacie DeepSeek", false),
    ("/approve", "[on|off]", "kazda komenda czeka na Twoje zatwierdzenie (DeepSeek)", true),
    ("/rename", "<nazwa>", "zmien nazwe biezacej rozmowy", true),
    ("/export", "[plik.md]", "zapisz rozmowe jako Markdown", true),
    ("/search", "<tekst>", "pokaz tylko wiadomosci z tekstem (puste = wyczysc)", true),
    ("/clear", "", "wyczysc widok (rozmowa zostaje)", false),
    ("/swarm", "<cel>", "rój subagentow: agent rozbija cel na zadania (research, kod, testy) i zleca je rownolegle", true),
    ("/agents", "[1-50]", "ile subagentow moze dzialac naraz (kazdy = karta DeepSeek)", true),
    ("/attach", "<plik>", "dolacz plik/obraz do nastepnej wiadomosci (lub przeciagnij go do okna)", true),
];

const AGENTS: [&str; 3] = ["nyx", "build", "plan"];

/// Ikona okna: sprite maskotki (theme::PAT) na ciemnym kwadracie 64x64, skala 4.
fn window_icon() -> egui::IconData {
    const N: usize = 64;
    const S: usize = 4;
    let (ox, oy) = ((N - 12 * S) / 2, (N - 8 * S) / 2);
    let mut rgba = vec![0u8; N * N * 4];
    for px in rgba.chunks_mut(4) {
        px.copy_from_slice(&[0x17, 0x17, 0x1A, 0xFF]);
    }
    for (y, row) in theme::PAT.iter().enumerate() {
        for (x, ch) in row.chars().enumerate() {
            let c = match ch {
                '#' | '!' => [0x8E, 0x4C, 0xFF, 0xFF],
                '@' => [0, 0, 0, 0xFF],
                '$' => [0xFF, 0xFF, 0xFF, 0xFF],
                _ => continue,
            };
            for dy in 0..S {
                for dx in 0..S {
                    let i = ((oy + y * S + dy) * N + ox + x * S + dx) * 4;
                    rgba[i..i + 4].copy_from_slice(&c);
                }
            }
        }
    }
    egui::IconData { rgba, width: N as u32, height: N as u32 }
}

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1040.0, 720.0])
            .with_min_inner_size([680.0, 460.0])
            .with_app_id("OctoCode") // KDE/Wayland laczy okno ze skrotem OctoCode.desktop
            .with_icon(window_icon())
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
    id: String,
    name: String,
    status: String,
    input: serde_json::Value,
    output: String,
}

/// Zalacznik do nastepnej wiadomosci: tekst wchodzi do promptu, reszta (obrazy, PDF...) jest
/// wgrywana do czatu DeepSeek przez rozszerzenie.
#[derive(Clone)]
struct Attachment {
    name: String,
    size: usize,
    kind: AttKind,
}

#[derive(Clone)]
enum AttKind {
    Text(String),
    Upload { mime: String, b64: String },
}

const MAX_TEXT_ATT: usize = 200_000;
const MAX_UPLOAD_ATT: usize = 8_000_000;

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len() / 3 * 4 + 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

fn mime_for(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" | "md" | "rs" | "py" | "js" | "json" | "toml" | "sh" => "text/plain",
        _ => "application/octet-stream",
    }
}

/// Wczytuje plik jako zalacznik: tekst (UTF-8, do 200 KB) trafia do promptu, reszta do wgrania.
fn load_attachment(path: &std::path::Path) -> Result<Attachment, String> {
    let name = path.file_name().map_or("plik".to_string(), |n| n.to_string_lossy().to_string());
    let bytes = std::fs::read(path).map_err(|e| format!("nie moge wczytac {name}: {e}"))?;
    let is_media = matches!(
        mime_for(&name),
        m if m.starts_with("image/") || m == "application/pdf" || m.contains("officedocument")
    );
    if !is_media && bytes.len() <= MAX_TEXT_ATT && !bytes.contains(&0) {
        if let Ok(t) = String::from_utf8(bytes.clone()) {
            return Ok(Attachment { name, size: bytes.len(), kind: AttKind::Text(t) });
        }
    }
    if bytes.len() > MAX_UPLOAD_ATT {
        return Err(format!("{name}: za duzy ({} MB, maks. 8 MB)", bytes.len() / 1_000_000));
    }
    Ok(Attachment {
        size: bytes.len(),
        kind: AttKind::Upload { mime: mime_for(&name).to_string(), b64: base64(&bytes) },
        name,
    })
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

/// Petla w stylu Claude Code (/loop): ten sam prompt cyklicznie w biezacej rozmowie.
struct LoopState {
    prompt: String,
    /// None = tryb dynamiczny (agent sam wybiera przerwe znacznikiem [LOOP: 5m])
    interval: Option<Duration>,
    next_at: Option<Instant>,
    runs: u32,
}

#[derive(Serialize, Deserialize, Default)]
struct Persisted {
    #[serde(default)]
    model: String,
    #[serde(default)]
    agent: String,
    #[serde(default)]
    effort: String,
    /// "opencode" (domyslnie) albo "deepseek" (przegladarka + rozszerzenie)
    #[serde(default)]
    engine: String,
    #[serde(default)]
    cwd: String,
    /// wlasne nazwy sesji (opencode CLI nie ma komendy rename)
    #[serde(default)]
    aliases: HashMap<String, String>,
    /// ostatnio uzywane katalogi (najnowszy pierwszy)
    #[serde(default)]
    recent: Vec<String>,
    /// historia wyslanych promptow (najstarszy pierwszy) - strzalka w gore
    #[serde(default)]
    history: Vec<String>,
    /// DeepSeek build/nyx: komendy czekaja na zatwierdzenie
    #[serde(default)]
    approve: bool,
    /// ile subagentow dziala naraz (0 = domyslnie)
    #[serde(default)]
    max_agents: usize,
}

struct OctoApp {
    messages: Vec<Message>,
    input: String,
    busy: bool,
    rx: Option<Receiver<Engine>>,
    run: Option<RunHandle>,
    stopped: bool,
    session_id: Option<String>,
    sessions: Vec<SessionInfo>,
    models: Vec<String>,
    efforts: HashMap<String, Vec<String>>,
    model: String,
    agent: String,
    effort: String,
    /// silnik odpowiedzi: "opencode" albo "deepseek"
    engine: String,
    /// czy w obecnej rozmowie DeepSeek poszla juz pierwsza wiadomosc
    ds_started: bool,
    /// agent, ktorego prompt DeepSeek ma juz w biezacym czacie
    ds_primed: Option<String>,
    /// ruch w czacie DeepSeek od ostatniego pelnego promptu agenta (znaki)
    ds_since_prime: usize,
    /// zapisana rozmowa DeepSeek: id pliku, adres czatu na stronie, data utworzenia,
    /// czy przy najblizszej wiadomosci wrocic na ten adres, lista do panelu bocznego
    ds_chat_id: Option<String>,
    ds_chat_url: Option<String>,
    ds_created: i64,
    ds_goto: bool,
    ds_chats: Vec<SessionInfo>,
    /// historia promptow + stan przegladania strzalkami
    history: Vec<String>,
    hist_idx: Option<usize>,
    hist_draft: String,
    hist_shown: String,
    loop_state: Option<LoopState>,
    /// zalaczniki czekajace na wyslanie z nastepna wiadomoscia
    attachments: Vec<Attachment>,
    /// czy komendy agenta czekaja na zatwierdzenie (DeepSeek)
    approve: bool,
    /// limit rownoleglych subagentow
    max_agents: usize,
    /// widok: pierwsza widoczna wiadomosc (/clear) i filtr tekstu (/search)
    view_from: usize,
    chat_filter: Option<String>,
    /// trwa /compact: po odpowiedzi podsumowanie przechodzi do nowego czatu
    compacting: bool,
    /// podsumowanie do dolaczenia do pierwszej wiadomosci w nowym czacie DeepSeek
    ds_carry: Option<String>,
    /// podpowiedzi komend "/": wybrany wiersz, odrzucone (Esc), czy mysz nad lista, czy lista otwarta
    slash_sel: usize,
    slash_dismiss: Option<String>,
    slash_hover: bool,
    slash_open: bool,
    /// wymusza fokus na polu wpisywania (tylko hook OCTO_INPUT, do zrzutow ekranu)
    force_focus: bool,
    cwd: String,
    cwd_edit: String,
    aliases: HashMap<String, String>,
    recent: Vec<String>,
    status: String,
    start: Instant,
    last_tokens: (u64, u64),
    show_settings: bool,
    err_banner: Option<String>,
    meta_tx: Sender<Meta>,
    meta_rx: Receiver<Meta>,
    loading_history: bool,
    input_focused: bool,
    prev_agent: String,
    mascot: (theme::Anim, f64),
    mood: theme::Mood,
    mood_since: f64,
    /// czas egui biezacej klatki (do nastrojow maskotki)
    now: f64,
    search: String,
    focus_search: bool,
    renaming: Option<(String, String)>,
    confirm_delete: Option<String>,
    today: Option<i64>,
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
        // Most do rozszerzenia DeepSeek (nasluch lokalny, bez tokena).
        deepseek::bridge();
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
        let mut app = OctoApp {
            messages: Vec::new(),
            input: String::new(),
            busy: false,
            rx: None,
            run: None,
            stopped: false,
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
            engine: if p.engine == "deepseek" { p.engine } else { "opencode".into() },
            ds_started: false,
            ds_primed: None,
            ds_since_prime: 0,
            ds_chat_id: None,
            ds_chat_url: None,
            ds_created: 0,
            ds_goto: false,
            ds_chats: Vec::new(),
            history: p.history,
            hist_idx: None,
            hist_draft: String::new(),
            hist_shown: String::new(),
            loop_state: None,
            attachments: Vec::new(),
            approve: p.approve,
            max_agents: if p.max_agents == 0 { 5 } else { p.max_agents.min(deepseek::MAX_AGENTS) },
            view_from: 0,
            chat_filter: None,
            compacting: false,
            ds_carry: None,
            slash_sel: 0,
            slash_dismiss: None,
            slash_hover: false,
            slash_open: false,
            force_focus: false,
            cwd_edit: cwd.clone(),
            cwd,
            aliases: p.aliases,
            recent: p.recent,
            status: "gotowa".into(),
            start: Instant::now(),
            last_tokens: (0, 0),
            show_settings: false,
            err_banner: None,
            meta_tx,
            meta_rx,
            loading_history: open_id.is_some(),
            input_focused: false,
            prev_agent: String::new(),
            mascot: (theme::Anim::Nyx, 0.0),
            mood: theme::Mood::Idle,
            mood_since: 0.0,
            now: 0.0,
            search: String::new(),
            focus_search: false,
            renaming: None,
            confirm_delete: None,
            today: today_days(),
        };
        // Pomocnicze (jak OCTO_OPEN): OCTO_INPUT="/..." wypelnia pole i ustawia fokus.
        if let Ok(t) = std::env::var("OCTO_INPUT") {
            app.input = t;
            app.force_focus = true;
        }
        let cwd = app.cwd.clone();
        app.add_recent(&cwd);
        app.reload_ds_chats();
        // OCTO_OPEN=ds_... otwiera zapisana rozmowe DeepSeek (jak ses_... dla opencode)
        if let Ok(id) = std::env::var("OCTO_OPEN") {
            if id.starts_with("ds_") {
                app.open_ds_chat(&id);
            }
        }
        app
    }

    fn persist(&self) {
        let p = Persisted {
            model: self.model.clone(),
            agent: self.agent.clone(),
            effort: self.effort.clone(),
            engine: self.engine.clone(),
            cwd: self.cwd.clone(),
            aliases: self.aliases.clone(),
            recent: self.recent.clone(),
            history: self.history.clone(),
            approve: self.approve,
            max_agents: self.max_agents,
        };
        save_state(&p);
    }

    fn add_recent(&mut self, dir: &str) {
        self.recent.retain(|d| d != dir);
        self.recent.insert(0, dir.to_string());
        self.recent.truncate(8);
    }

    /// Przelacza katalog roboczy: nowe sesje, nowy czat.
    fn change_cwd(&mut self, dir: String) {
        let dir = dir.trim().to_string();
        if dir.is_empty() {
            return;
        }
        let changed = dir != self.cwd;
        self.cwd = dir.clone();
        self.cwd_edit = dir.clone();
        self.add_recent(&dir);
        self.persist();
        self.reload_ds_chats();
        if changed {
            self.sessions.clear();
            self.new_chat();
            self.status = format!("katalog: {}", short_path(&dir));
        }
        self.refresh_sessions();
    }

    fn set_mood(&mut self, m: theme::Mood) {
        self.mood = m;
        self.mood_since = self.now;
    }

    fn refresh_sessions(&self) {
        fetch_meta(PathBuf::from(&self.cwd), self.meta_tx.clone());
    }

    /// Zeruje stan widoku i kompaktowania przy zmianie rozmowy.
    fn reset_view(&mut self) {
        self.view_from = 0;
        self.chat_filter = None;
        self.compacting = false;
        self.ds_carry = None;
    }

    /// Zmiana silnika zawsze zaczyna nowy czat (DeepSeek: nowy czat na stronie).
    fn switch_engine(&mut self, e: &str) {
        if self.engine == e {
            return;
        }
        if self.busy {
            self.status = "poczekaj na koniec odpowiedzi".into();
            return;
        }
        self.engine = e.to_string();
        self.persist();
        self.new_chat();
        self.status = format!("silnik: {e} - nowy czat");
    }

    fn new_chat(&mut self) {
        if self.busy {
            return;
        }
        self.messages.clear();
        self.session_id = None;
        self.ds_started = false;
        self.ds_primed = None;
        self.ds_since_prime = 0;
        self.ds_chat_id = None;
        self.ds_chat_url = None;
        self.ds_goto = false;
        self.loop_state = None;
        self.reset_view();
        self.status = "nowy czat".into();
        self.last_tokens = (0, 0);
        self.err_banner = None;
        self.loading_history = false;
    }

    fn open_session(&mut self, id: &str) {
        if self.busy {
            return;
        }
        if id.starts_with("ds_") {
            self.open_ds_chat(id);
            return;
        }
        // sesja opencode: przelacz silnik i odlacz od rozmowy DeepSeek
        if self.engine != "opencode" {
            self.engine = "opencode".into();
            self.persist();
        }
        self.ds_chat_id = None;
        self.ds_chat_url = None;
        self.ds_started = false;
        self.ds_primed = None;
        self.loop_state = None;
        self.reset_view();
        self.session_id = Some(id.to_string());
        self.messages.clear();
        self.loading_history = true;
        self.status = format!("wczytuje sesje {}", short_id(id));
        fetch_history(id.to_string(), PathBuf::from(&self.cwd), self.meta_tx.clone());
    }

    /// Odswieza liste zapisanych rozmow DeepSeek (tylko z biezacego katalogu roboczego).
    fn reload_ds_chats(&mut self) {
        let off = dschats::local_offset_secs();
        self.ds_chats = dschats::list()
            .into_iter()
            // "/a/b" i "/a/b/" to ten sam katalog
            .filter(|h| h.cwd.trim_end_matches('/') == self.cwd.trim_end_matches('/'))
            .map(|h| SessionInfo {
                id: h.id,
                title: h.title,
                date: dschats::date_string(h.updated, off),
            })
            .collect();
    }

    /// Zapisuje biezaca rozmowe DeepSeek na dysk (id tworzone przy pierwszej wiadomosci).
    fn save_ds_chat(&mut self) {
        if self.engine != "deepseek" {
            return;
        }
        let Some(first) = self.messages.iter().find(|m| m.role == Role::User) else { return };
        if self.ds_chat_id.is_none() {
            self.ds_chat_id = Some(dschats::new_id());
            self.ds_created = dschats::now_secs();
        }
        let title = truncate(first.content.lines().next().unwrap_or("").trim(), 60);
        let messages: Vec<dschats::SavedMsg> = self
            .messages
            .iter()
            // pusta odpowiedz (jeszcze sie pisze) nie ma sensu na dysku
            .filter(|m| !(m.role == Role::Assistant && m.content.trim().is_empty() && m.tools.is_empty()))
            .map(|m| dschats::SavedMsg {
                user: m.role == Role::User,
                content: m.content.clone(),
                reasoning: m.reasoning.clone(),
                tools: m
                    .tools
                    .iter()
                    .map(|t| dschats::SavedTool {
                        id: t.id.clone(),
                        name: t.name.clone(),
                        status: t.status.clone(),
                        input: t.input.clone(),
                        output: t.output.clone(),
                    })
                    .collect(),
            })
            .collect();
        let chat = dschats::SavedChat {
            id: self.ds_chat_id.clone().unwrap_or_default(),
            title,
            created: self.ds_created,
            updated: dschats::now_secs(),
            cwd: self.cwd.clone(),
            agent: self.agent.clone(),
            chat_url: self.ds_chat_url.clone(),
            messages,
        };
        if let Err(e) = dschats::save(&chat) {
            self.err_banner = Some(format!("nie udalo sie zapisac rozmowy: {e}"));
        }
        self.reload_ds_chats();
    }

    /// Otwiera zapisana rozmowe DeepSeek; kolejna wiadomosc wroci na jej czat na stronie.
    fn open_ds_chat(&mut self, id: &str) {
        let Some(c) = dschats::load(id) else {
            self.err_banner = Some("nie moge wczytac zapisanej rozmowy".into());
            return;
        };
        self.messages = c
            .messages
            .into_iter()
            .map(|m| {
                let mut msg = if m.user {
                    Message::user(m.content)
                } else {
                    let mut a = Message::empty_assistant();
                    a.content = m.content;
                    a.reasoning = m.reasoning;
                    a
                };
                for t in m.tools {
                    msg.tools.push(ToolChip {
                        id: t.id,
                        name: t.name,
                        status: t.status,
                        input: t.input,
                        output: t.output,
                    });
                }
                msg
            })
            .collect();
        self.engine = "deepseek".into();
        if AGENTS.contains(&c.agent.as_str()) {
            self.agent = c.agent;
        }
        self.persist();
        self.session_id = None;
        self.loading_history = false;
        self.err_banner = None;
        self.loop_state = None;
        self.reset_view();
        self.ds_chat_id = Some(c.id);
        self.ds_created = c.created;
        self.ds_goto = c.chat_url.is_some();
        // bez adresu czatu zaczynamy nowy czat DeepSeek (poprzednia tresc jest tylko w OctoCode)
        self.ds_started = c.chat_url.is_some();
        self.ds_chat_url = c.chat_url;
        // DeepSeek mogl obciac poczatek rozmowy - przy nastepnej wiadomosci przypomnij prompt agenta
        self.ds_primed = Some(self.agent.clone());
        self.ds_since_prime = deepseek::REPRIME_CHARS + 1;
        self.status = "rozmowa DeepSeek wczytana".into();
    }

    /// Tytul sesji do wyswietlenia (wlasna nazwa > tytul opencode > id).
    fn session_title(&self, s: &SessionInfo) -> String {
        if let Some(a) = self.aliases.get(&s.id) {
            return a.clone();
        }
        if s.title.is_empty() {
            short_id(&s.id)
        } else if let Some(iso) = s.title.strip_prefix("New session - ") {
            // "2026-10-18T16:09:47.685Z" -> "Nowa sesja 18.10"
            match (iso.get(8..10), iso.get(5..7)) {
                (Some(d), Some(m)) => format!("Nowa sesja {d}.{m}"),
                _ => "Nowa sesja".into(),
            }
        } else {
            s.title.clone()
        }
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
        if text.is_empty() {
            return;
        }
        if self.run_slash(ctx, &text) {
            self.remember(&text);
            self.input.clear();
            return;
        }
        if self.busy {
            return;
        }
        self.remember(&text);
        self.input.clear();
        self.send_text(ctx, text.clone(), text);
    }

    /// Zapisuje wyslany prompt w historii (strzalka w gore) i zeruje przegladanie.
    fn remember(&mut self, text: &str) {
        history_push(&mut self.history, text);
        self.hist_idx = None;
        self.hist_draft.clear();
        self.persist();
    }

    /// Kursor na koniec pola wpisywania.
    fn cursor_to_end(&self, ctx: &egui::Context) {
        let id = egui::Id::new("main_input");
        if let Some(mut st) = egui::TextEdit::load_state(ctx, id) {
            let n = self.input.chars().count();
            st.cursor.set_char_range(Some(egui::text::CCursorRange::one(
                egui::text::CCursor::new(n),
            )));
            st.store(ctx, id);
        }
    }

    /// Wstawia do pola wpis z historii o indeksie `i`.
    fn recall(&mut self, ctx: &egui::Context, i: usize) {
        self.input = self.history[i].clone();
        self.hist_shown = self.input.clone();
        self.hist_idx = Some(i);
        self.cursor_to_end(ctx);
    }

    /// Wykonuje komende "/..." lokalnie. Zwraca false, gdy to zwykla wiadomosc
    /// (np. sciezka "/home/x" idzie do modelu).
    fn run_slash(&mut self, ctx: &egui::Context, text: &str) -> bool {
        let word = text.split_whitespace().next().unwrap_or("");
        if !is_slash_word(word) {
            return false;
        }
        let arg = text[word.len()..].trim();
        let wait = "poczekaj na koniec odpowiedzi";
        match word {
            "/loop" => self.handle_loop(ctx, arg),
            "/new" => {
                if self.busy {
                    self.status = wait.into();
                } else {
                    self.new_chat();
                }
            }
            "/plan" | "/build" | "/nyx" => {
                self.agent = word[1..].to_string();
                self.persist();
                self.status = format!("agent: {}", self.agent);
            }
            "/deepseek" | "/opencode" => {
                self.switch_engine(&word[1..]);
            }
            "/cwd" => {
                let path = match (arg.strip_prefix("~/"), std::env::var("HOME")) {
                    (Some(rest), Ok(h)) => format!("{h}/{rest}"),
                    _ => arg.to_string(),
                };
                if arg.is_empty() {
                    self.status = format!("katalog: {}", self.cwd);
                } else if self.busy {
                    self.status = wait.into();
                } else if std::path::Path::new(&path).is_dir() {
                    self.change_cwd(path);
                } else {
                    self.status = "taki katalog nie istnieje".into();
                }
            }
            "/stop" => self.stop(),
            "/clear" => {
                self.view_from = self.messages.len();
                self.chat_filter = None;
                self.status = "widok wyczyszczony (rozmowa zostaje)".into();
            }
            "/search" => {
                if arg.is_empty() {
                    self.chat_filter = None;
                    self.status = "szukanie wylaczone".into();
                } else {
                    let n = self
                        .messages
                        .iter()
                        .skip(self.view_from)
                        .filter(|m| msg_matches(m, arg))
                        .count();
                    self.chat_filter = Some(arg.to_string());
                    self.status = format!("/search \"{arg}\": {n} trafien (/search bez tekstu wylacza)");
                }
            }
            "/approve" => {
                self.approve = match arg {
                    "on" | "tak" | "1" => true,
                    "off" | "nie" | "0" => false,
                    "" => !self.approve,
                    _ => {
                        self.status = "uzycie: /approve on|off".into();
                        return true;
                    }
                };
                self.persist();
                self.status = if self.approve {
                    "zatwierdzanie WLACZONE: build/nyx pytaja przed kazda komenda (DeepSeek)".into()
                } else {
                    "zatwierdzanie wylaczone: komendy wykonuja sie same".into()
                };
            }
            "/rename" => {
                let id = if self.engine == "deepseek" {
                    self.ds_chat_id.clone()
                } else {
                    self.session_id.clone()
                };
                match id {
                    None => self.status = "brak zapisanej rozmowy - najpierw wyslij wiadomosc".into(),
                    Some(_) if arg.is_empty() => self.status = "uzycie: /rename <nazwa>".into(),
                    Some(id) => {
                        self.aliases.insert(id, truncate(arg, 80));
                        self.persist();
                        self.status = format!("nazwa rozmowy: {}", truncate(arg, 80));
                    }
                }
            }
            "/export" => self.export_chat(arg),
            "/agents" => {
                if arg.is_empty() {
                    self.status = format!("subagenci: do {} naraz (/agents 1-{})", self.max_agents, deepseek::MAX_AGENTS);
                } else {
                  match arg.parse::<usize>() {
                    Ok(n) if (1..=deepseek::MAX_AGENTS).contains(&n) => {
                        self.max_agents = n;
                        self.persist();
                        self.status = if n > 8 {
                            format!("subagenci: do {n} naraz - uwaga: kazdy to osobna karta Firefoksa (RAM, limity DeepSeek)")
                        } else {
                            format!("subagenci: do {n} naraz")
                        };
                    }
                    _ => self.status = format!("podaj liczbe 1-{}", deepseek::MAX_AGENTS),
                  }
                }
            }
            "/swarm" => {
                if arg.is_empty() {
                    self.status = "uzycie: /swarm <cel projektu>".into();
                } else if self.engine != "deepseek" {
                    self.status = "subagenci dzialaja na silniku DeepSeek".into();
                } else if self.busy {
                    self.status = wait.into();
                } else {
                    let prompt = format!(
                        "[TRYB ROJU] Cel: {arg}\n\nRozbij prace na niezalezne zadania i zlec je subagentami (osobne bloki ```subagent, do {} naraz, wiecej czeka w kolejce): np. jedni robia research i analize, inni pisza poszczegolne pliki lub moduly, inni testy i dokumentacje. Kazde zadanie ma byc samodzielne: podaj role, sciezki plikow, interfejsy, ktore musza pasowac do reszty, i oczekiwany wynik. Zadbaj, by dwoch subagentow nie edytowalo tego samego pliku. Gdy wroca wyniki, zintegruj calosc, uruchom i sprawdz, czy dziala; w razie potrzeby zlec poprawki kolejnej fali.",
                        self.max_agents
                    );
                    self.send_text(ctx, prompt, format!("[rój] {arg}"));
                }
            }
            "/attach" => {
                let path = match (arg.strip_prefix("~/"), std::env::var("HOME")) {
                    (Some(rest), Ok(h)) => PathBuf::from(h).join(rest),
                    _ if arg.starts_with('/') => PathBuf::from(arg),
                    _ => PathBuf::from(&self.cwd).join(arg),
                };
                if arg.is_empty() {
                    self.status = "uzycie: /attach <plik> (albo przeciagnij plik do okna)".into();
                } else {
                    self.add_attachment(&path);
                }
            }
            "/compact" => self.start_compact(ctx),
            _ => {
                self.status = format!("nieznana komenda {word} - wpisz / aby zobaczyc liste");
            }
        }
        true
    }

    fn add_attachment(&mut self, path: &std::path::Path) {
        match load_attachment(path) {
            Ok(a) => {
                self.status = format!("zalacznik: {} ({} KB)", a.name, a.size / 1000 + 1);
                self.attachments.push(a);
            }
            Err(e) => self.err_banner = Some(e),
        }
    }

    /// Zapisuje rozmowe jako Markdown (domyslnie octocode-<id>.md w katalogu roboczym).
    fn export_chat(&mut self, arg: &str) {
        if self.messages.is_empty() {
            self.status = "nie ma czego eksportowac".into();
            return;
        }
        let name = if arg.is_empty() {
            let stamp = self.ds_chat_id.clone().unwrap_or_else(|| format!("{}", dschats::now_secs()));
            format!("octocode-{stamp}.md")
        } else {
            arg.to_string()
        };
        let path = match (name.strip_prefix("~/"), std::env::var("HOME")) {
            (Some(rest), Ok(h)) => PathBuf::from(h).join(rest),
            _ => PathBuf::from(&self.cwd).join(&name),
        };
        if path.exists() {
            self.status = format!("plik {} juz istnieje - podaj inna nazwe", path.display());
            return;
        }
        match std::fs::write(&path, export_markdown(&self.messages)) {
            Ok(()) => self.status = format!("zapisano {}", path.display()),
            Err(e) => self.err_banner = Some(format!("eksport nie powiodl sie: {e}")),
        }
    }

    /// /compact: prosi DeepSeeka o podsumowanie (bez wykonywania komend); po odpowiedzi
    /// kolejna wiadomosc zaczyna nowy czat DeepSeek z tym podsumowaniem.
    fn start_compact(&mut self, ctx: &egui::Context) {
        if self.engine != "deepseek" {
            self.status = "/compact dziala na silniku DeepSeek (opencode kompaktuje sam)".into();
            return;
        }
        if self.busy {
            self.status = "poczekaj na koniec odpowiedzi".into();
            return;
        }
        if self.messages.iter().all(|m| m.role != Role::User) {
            self.status = "nie ma czego kompaktowac".into();
            return;
        }
        self.view_from = self.messages.len();
        self.chat_filter = None;
        self.compacting = true;
        self.send_text(
            ctx,
            COMPACT_PROMPT.to_string(),
            "[compact] podsumuj rozmowe".to_string(),
        );
    }

    /// Indeksy komend pasujacych do wpisanego "/...", z uwzglednieniem Esc.
    fn slash_matches(&self) -> Vec<usize> {
        if self.slash_dismiss.as_deref() == Some(self.input.as_str()) {
            return Vec::new();
        }
        slash_filter(&self.input)
    }

    /// Zatwierdza komende z listy: z argumentami - uzupelnia pole, bez - wykonuje.
    fn accept_slash(&mut self, ctx: &egui::Context, idx: usize) {
        let (name, _, _, takes_args) = SLASH[idx];
        let id = egui::Id::new("main_input");
        if takes_args {
            self.input = format!("{name} ");
            self.slash_dismiss = None;
            self.cursor_to_end(ctx);
        } else {
            self.input = name.to_string();
            self.send(ctx);
        }
        ctx.memory_mut(|m| m.request_focus(id));
    }

    /// /loop [interwal] <prompt> | /loop stop | /loop (status)
    fn handle_loop(&mut self, ctx: &egui::Context, arg: &str) {
        let arg = arg.trim();
        if arg.is_empty() {
            self.status = match &self.loop_state {
                Some(l) => format!(
                    "loop #{}: {}",
                    l.runs,
                    l.interval.map_or("dynamiczny".to_string(), fmt_dur)
                ),
                None => "uzycie: /loop [30s|5m|1h] <prompt>  ·  /loop stop".into(),
            };
            return;
        }
        if matches!(arg, "stop" | "off" | "cancel") {
            self.loop_state = None;
            self.status = "loop zatrzymany".into();
            return;
        }
        if self.busy {
            self.status = "poczekaj na koniec odpowiedzi, potem /loop".into();
            return;
        }
        let (interval, prompt) = match arg.split_once(char::is_whitespace) {
            Some((t, rest)) if parse_interval(t).is_some() => {
                (parse_interval(t), rest.trim().to_string())
            }
            _ => (None, arg.to_string()),
        };
        if prompt.is_empty() {
            self.status = "podaj prompt: /loop 5m <prompt>".into();
            return;
        }
        self.loop_state = Some(LoopState {
            prompt,
            interval: interval.map(|d| d.max(Duration::from_secs(10))),
            next_at: None,
            runs: 0,
        });
        self.fire_loop(ctx);
    }

    /// Jeden przebieg petli: wysyla prompt z ukryta instrukcja znacznika [LOOP: ...].
    fn fire_loop(&mut self, ctx: &egui::Context) {
        let Some(l) = self.loop_state.as_mut() else { return };
        l.runs += 1;
        l.next_at = None;
        let (n, prompt) = (l.runs, l.prompt.clone());
        let hint = match l.interval {
            None => format!(
                "\n\n[LOOP #{n}: to petla cykliczna. Gdy skonczysz ten przebieg, dodaj na samym koncu odpowiedzi osobna linie `[LOOP: 5m]` (wstaw czas wznowienia: 30s, 5m, 1h) albo `[LOOP: stop]`, jesli zadanie jest zakonczone.]"
            ),
            Some(d) => format!(
                "\n\n[LOOP #{n}: petla co {}. Jesli zadanie jest zakonczone i dalsze przebiegi nie maja sensu, dodaj na koncu odpowiedzi linie `[LOOP: stop]`.]",
                fmt_dur(d)
            ),
        };
        self.send_text(ctx, format!("{prompt}{hint}"), format!("[loop #{n}] {prompt}"));
    }

    /// Po zakonczeniu przebiegu: zaplanuj nastepny albo zakoncz petle.
    fn after_run_loop(&mut self) {
        if self.loop_state.is_none() {
            return;
        }
        // Petla przerywana jest tylko swiadomie: Stop/Esc, /loop stop, nowy czat albo [LOOP: stop].
        // Blad pojedynczego przebiegu jej nie konczy - ponawiamy po przerwie.
        if self.stopped {
            self.loop_state = None;
            self.status = "loop zatrzymany (Stop)".into();
            return;
        }
        let failed = self.err_banner.is_some();
        let text = self.cur_assistant().map(|m| m.content.clone()).unwrap_or_default();
        let (marker, cleaned) = if failed {
            (None, text.clone())
        } else {
            parse_loop_marker(&text)
        };
        if cleaned != text {
            if let Some(m) = self.cur_assistant() {
                m.content = cleaned;
            }
        }
        let l = self.loop_state.as_mut().unwrap();
        if failed {
            let retry = l.interval.unwrap_or(Duration::from_secs(60));
            l.next_at = Some(Instant::now() + retry);
            self.status = format!("loop: blad przebiegu, ponawiam za {}", fmt_dur(retry));
            return;
        }
        let delay = match (marker, l.interval) {
            (Some(None), _) => {
                self.loop_state = None;
                self.status = "loop zakonczony przez agenta".into();
                return;
            }
            // tryb dynamiczny: czas od agenta, jak w Claude Code ograniczony do 60 s - 1 h
            (Some(Some(d)), None) => d.clamp(Duration::from_secs(60), Duration::from_secs(3600)),
            (None, None) => Duration::from_secs(1200),
            (_, Some(fixed)) => fixed,
        };
        l.next_at = Some(Instant::now() + delay);
    }

    fn send_text(&mut self, ctx: &egui::Context, text: String, display: String) {
        if text.is_empty() || self.busy {
            return;
        }
        // zalaczniki: tekst do promptu, obrazy/PDF do wgrania w czat DeepSeek
        let (mut text, mut display) = (text, display);
        let mut files: Vec<serde_json::Value> = Vec::new();
        for a in std::mem::take(&mut self.attachments) {
            display.push_str(&format!("\n[zalacznik: {}]", a.name));
            match a.kind {
                AttKind::Text(c) => {
                    let f = if c.contains("```") { "````" } else { "```" };
                    text.push_str(&format!("\n\n[PLIK: {}]\n{f}\n{c}\n{f}", a.name));
                }
                AttKind::Upload { mime, b64 } => {
                    if self.engine == "deepseek" {
                        text.push_str(&format!("\n\n[ZALACZNIK: {} - wgrany do czatu]", a.name));
                        files.push(serde_json::json!({"name": a.name, "mime": mime, "b64": b64}));
                    } else {
                        self.status = format!("{}: obrazy i PDF tylko na silniku DeepSeek", a.name);
                    }
                }
            }
        }
        self.err_banner = None;
        self.messages.push(Message::user(display));
        self.messages.push(Message::empty_assistant());
        self.busy = true;
        self.stopped = false;
        self.status = "osmiorniczka pracuje...".into();
        self.start = Instant::now();
        self.set_mood(theme::Mood::Working);

        let (tx, rx) = channel();
        self.rx = Some(rx);
        if self.engine == "deepseek" {
            // Prompt agenta (w tym nyx) idzie tylko do czatu DeepSeek - w UI widac sam tekst uzytkownika.
            // Pelny prompt agenta: nowy czat, zmiana agenta albo przypomnienie, gdy rozmowa urosla
            // (DeepSeek obcina poczatek dlugiego czatu i model zapomina instrukcje).
            // po /compact pierwsza wiadomosc w nowym czacie niesie podsumowanie
            let text = match (self.ds_started, self.ds_carry.take()) {
                (false, Some(c)) => format!(
                    "[KONTEKST: podsumowanie wczesniejszej rozmowy z tym samym uzytkownikiem - uzyj go jako tla]\n{c}\n[KONIEC KONTEKSTU]\n\n{text}"
                ),
                (_, c) => {
                    self.ds_carry = c;
                    text
                }
            };
            let agent_changed = self.ds_primed.as_deref() != Some(self.agent.as_str());
            let reprime = !agent_changed && self.ds_since_prime > deepseek::REPRIME_CHARS;
            let req = deepseek::DsRequest {
                text,
                agent: self.agent.clone(),
                cwd: PathBuf::from(&self.cwd),
                new_chat: !self.ds_started,
                send_prompt: agent_changed || reprime,
                reprime,
                since_prime: self.ds_since_prime,
                // wznowiona rozmowa: rozszerzenie wraca na jej czat (tylko przy pierwszej wiadomosci)
                chat_url: if self.ds_goto { self.ds_chat_url.clone() } else { None },
                approve: self.approve && self.agent != "plan",
                dry: self.compacting,
                files,
                max_agents: self.max_agents,
                ..Default::default()
            };
            self.ds_goto = false;
            self.ds_started = true;
            self.ds_primed = Some(self.agent.clone());
            self.save_ds_chat();
            self.run = Some(deepseek::spawn_run(req, tx));
            ctx.request_repaint();
            return;
        }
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
        self.run = Some(spawn_run(req, tx));
        ctx.request_repaint();
    }

    /// Przerywa biezaca odpowiedz (zabija proces opencode).
    fn stop(&mut self) {
        if !self.busy {
            return;
        }
        if let Some(h) = &self.run {
            h.stop();
        }
        self.stopped = true;
        self.status = "przerywam...".into();
    }

    fn cycle_agent(&mut self, dir: i32) {
        let i = AGENTS.iter().position(|a| *a == self.agent).unwrap_or(0) as i32;
        let n = AGENTS.len() as i32;
        self.agent = AGENTS[((i + dir).rem_euclid(n)) as usize].to_string();
        self.persist();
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
                                a.reasoning = h.reasoning;
                                a
                            };
                            for t in h.tools {
                                m.tools.push(ToolChip {
                                    id: t.id,
                                    name: t.name,
                                    status: t.status,
                                    input: t.input,
                                    output: t.output,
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
                Meta::Deleted(res) => match res {
                    Ok(id) => {
                        self.aliases.remove(&id);
                        self.persist();
                        self.sessions.retain(|s| s.id != id);
                        self.status = "sesja usunieta".into();
                        self.refresh_sessions();
                    }
                    Err(e) => self.err_banner = Some(e),
                },
            }
        }
    }

    fn drain(&mut self, ctx: &egui::Context) {
        let mut done = false;
        let mut events: Vec<Engine> = Vec::new();
        if let Some(rx) = &self.rx {
            while let Ok(ev) = rx.try_recv() {
                events.push(ev);
            }
        }
        for ev in events {
            match ev {
                Engine::Session(id) => {
                    self.session_id = Some(id.clone());
                }
                Engine::StepStart => {
                    if !self.stopped {
                        self.status = "mysli...".into();
                    }
                }
                Engine::DsTraffic(n) => {
                    self.ds_since_prime = n;
                }
                Engine::DsChatUrl(u) => {
                    self.ds_chat_url = Some(u);
                }
                Engine::Status(s) => {
                    if !self.stopped {
                        self.status = s;
                    }
                }
                Engine::Tool { id, name, status, input, output } => {
                    if let Some(m) = self.cur_assistant() {
                        // aktualizuj po id wywolania; bez id - po nazwie ostatniego
                        let pos = if !id.is_empty() {
                            m.tools.iter().position(|t| t.id == id)
                        } else {
                            m.tools.iter().rposition(|t| t.name == name && t.id.is_empty())
                        };
                        match pos {
                            Some(p) => {
                                let t = &mut m.tools[p];
                                t.status = status;
                                if !input.is_null() {
                                    t.input = input;
                                }
                                if !output.is_empty() {
                                    t.output = output;
                                }
                            }
                            None => m.tools.push(ToolChip {
                                id,
                                name: name.clone(),
                                status,
                                input,
                                output,
                            }),
                        }
                    }
                    if !self.stopped {
                        self.status = format!("narzedzie: {name}");
                    }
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
                    if line.to_lowercase().contains("error") && !self.stopped {
                        self.err_banner = Some(line);
                    }
                }
                Engine::Error(e) => {
                    self.err_banner = Some(e);
                    self.set_mood(theme::Mood::Sad);
                }
                Engine::Done(code) => {
                    done = true;
                    let stopped = self.stopped;
                    if stopped {
                        self.status = format!(
                            "przerwano po {:.1}s",
                            self.start.elapsed().as_secs_f32()
                        );
                        self.set_mood(theme::Mood::Idle);
                    } else if code == 0 && self.engine == "deepseek" {
                        self.status = format!("gotowe · {:.1}s", self.start.elapsed().as_secs_f32());
                    } else if code == 0 {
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
                    let fallback = if stopped {
                        "(przerwano)".to_string()
                    } else {
                        match &self.err_banner {
                            Some(e) => format!("Blad: {e}"),
                            None => "(brak odpowiedzi)".into(),
                        }
                    };
                    let mut empty = false;
                    if let Some(m) = self.cur_assistant() {
                        if m.content.trim().is_empty() && m.tools.is_empty() {
                            m.content = fallback;
                            empty = true;
                        }
                    }
                    if !stopped {
                        let ok = code == 0 && !empty && self.err_banner.is_none();
                        self.set_mood(if ok { theme::Mood::Happy } else { theme::Mood::Sad });
                    }
                }
            }
        }
        if done {
            self.busy = false;
            self.rx = None;
            self.run = None;
            if self.compacting {
                self.compacting = false;
                let summary = self
                    .messages
                    .last()
                    .filter(|m| m.role == Role::Assistant)
                    .map(|m| m.content.trim().to_string())
                    .unwrap_or_default();
                if self.stopped || self.err_banner.is_some() || summary.is_empty() {
                    self.status = "/compact nie powiodl sie - rozmowa bez zmian".into();
                    self.view_from = 0;
                } else {
                    self.ds_carry = Some(truncate(&summary, 8000));
                    self.ds_started = false;
                    self.ds_primed = None;
                    self.ds_since_prime = 0;
                    self.ds_chat_url = None;
                    self.ds_goto = false;
                    self.status = "skompaktowano - nastepna wiadomosc otworzy nowy czat z podsumowaniem".into();
                }
            }
            if self.engine != "deepseek" {
                self.refresh_sessions(); // odswiez liste sesji w sidebarze
            }
            self.after_run_loop();
            if self.engine == "deepseek" {
                self.save_ds_chat();
            }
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
        self.now = ctx.input(|i| i.time);
        if self.engine == "deepseek" {
            // odswiez wskaznik polaczenia z rozszerzeniem
            ctx.request_repaint_after(std::time::Duration::from_secs(2));
        }
        self.drain(ctx);
        self.drain_meta();

        // przeciagnij i upusc pliki do okna = zalaczniki
        let dropped = ctx.input(|i| i.raw.dropped_files.clone());
        for f in dropped {
            if let Some(p) = f.path {
                self.add_attachment(&p);
            }
        }
        if ctx.input(|i| !i.raw.hovered_files.is_empty()) {
            let r = ctx.screen_rect();
            let p = ctx.layer_painter(egui::LayerId::new(egui::Order::Foreground, egui::Id::new("drop")));
            p.rect_filled(r, 0.0, Color32::from_black_alpha(170));
            p.text(
                r.center(),
                egui::Align2::CENTER_CENTER,
                "Upusc plik, aby dolaczyc go do wiadomosci",
                egui::FontId::proportional(22.0),
                theme::TEXT,
            );
        }

        // petla /loop: odliczanie i odpalenie kolejnego przebiegu
        if let Some(l) = &self.loop_state {
            ctx.request_repaint_after(std::time::Duration::from_secs(1));
            if !self.busy && l.next_at.map_or(false, |t| Instant::now() >= t) {
                self.fire_loop(ctx);
            }
        }

        // Zmiana agenta odpala animacje maskotki (plan = okulary, build = mlotek,
        // nyx = rozki). Na starcie (prev_agent pusty) od razu stan koncowy.
        if self.agent != self.prev_agent {
            let anim = theme::anim_for(&self.prev_agent, &self.agent);
            let start = if self.prev_agent.is_empty() { self.now - 1000.0 } else { self.now };
            self.mascot = (anim, start);
            self.prev_agent = self.agent.clone();
        }

        // ---- skroty klawiszowe ----
        use egui::{Key, Modifiers};
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::N)) {
            self.new_chat();
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::K)) {
            self.focus_search = true;
        }
        let modal = self.renaming.is_some() || self.confirm_delete.is_some() || self.slash_open;
        if !modal {
            // Tab / Shift+Tab: zmiana agenta (z animacja maskotki)
            if ctx.input_mut(|i| i.consume_key(Modifiers::SHIFT, Key::Tab)) {
                self.cycle_agent(-1);
            } else if ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Tab)) {
                self.cycle_agent(1);
            }
            // Esc: przerwij odpowiedz
            if self.busy && ctx.input(|i| i.key_pressed(Key::Escape)) {
                self.stop();
            }
        }

        self.sidebar(ctx);
        self.input_bar(ctx);
        if self.show_settings {
            self.settings_window(ctx);
        }
        if self.confirm_delete.is_some() {
            self.delete_window(ctx);
        }
        self.chat_area(ctx);
    }
}

impl OctoApp {
    fn sidebar(&mut self, ctx: &egui::Context) {
        egui::SidePanel::left("sidebar")
            .resizable(false)
            .exact_width(256.0)
            .frame(
                egui::Frame::none()
                    .fill(theme::BG_SIDEBAR)
                    .inner_margin(egui::Margin::symmetric(12.0, 14.0)),
            )
            .show(ctx, |ui| {
                // Stopka sidebara: katalog roboczy (ostatnie projekty) + ustawienia
                egui::TopBottomPanel::bottom("sidebar_footer")
                    .show_separator_line(false)
                    .frame(egui::Frame::none().inner_margin(egui::Margin {
                        left: 0.0,
                        right: 0.0,
                        top: 8.0,
                        bottom: 0.0,
                    }))
                    .show_inside(ui, |ui| self.sidebar_footer(ui));

                // Naglowek z maskotka (jedyne miejsce, gdzie jest osmiorniczka)
                ui.horizontal(|ui| {
                    // 17 kolumn: sprite 12 + miejsce na wieze z cegiel / notes
                    let px = 4.0;
                    let (rect, _) =
                        ui.allocate_exact_size(Vec2::new(17.0 * px, 44.0), egui::Sense::hover());
                    let (anim, start) = self.mascot;
                    let m = theme::Mascot {
                        anim,
                        t: (self.now - start) as f32,
                        mood: self.mood,
                        mood_t: (self.now - self.mood_since) as f32,
                    };
                    theme::draw_mascot(ui.painter(), rect.left_top() + Vec2::new(0.0, 10.0), px, &m);
                    let wait = theme::repaint_in(&m);
                    if wait <= 0.0 {
                        ui.ctx().request_repaint();
                    } else {
                        ui.ctx()
                            .request_repaint_after(std::time::Duration::from_secs_f32(wait));
                    }
                    ui.add_space(2.0);
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        ui.add_space(3.0);
                        ui.label(
                            RichText::new("OctoCode")
                                .size(18.0)
                                .strong()
                                .color(theme::TEXT),
                        );
                        ui.label(
                            RichText::new(format!("agent: {}", self.agent))
                                .size(11.0)
                                .color(theme::TEXT_MUTED),
                        )
                        .on_hover_text("Tab / Shift+Tab zmienia agenta");
                    });
                });

                ui.add_space(12.0);
                if accent_button(ui, "+  Nowy czat", true)
                    .on_hover_text("Ctrl+N")
                    .clicked()
                {
                    self.new_chat();
                }

                // wyszukiwarka sesji
                ui.add_space(12.0);
                let search_id = egui::Id::new("session_search");
                egui::Frame::none()
                    .fill(theme::BG_PANEL)
                    .rounding(Rounding::same(8.0))
                    .inner_margin(egui::Margin::symmetric(10.0, 6.0))
                    .show(ui, |ui| {
                        let r = ui.add(
                            egui::TextEdit::singleline(&mut self.search)
                                .id(search_id)
                                .frame(false)
                                .hint_text(
                                    RichText::new("Szukaj sesji  (Ctrl+K)")
                                        .color(theme::TEXT_MUTED),
                                )
                                .desired_width(f32::INFINITY)
                                .font(egui::FontId::proportional(13.0)),
                        );
                        if self.focus_search {
                            r.request_focus();
                            self.focus_search = false;
                        }
                        if r.has_focus() && ui.input(|i| i.key_pressed(egui::Key::Escape)) {
                            self.search.clear();
                            r.surrender_focus();
                        }
                    });
                ui.add_space(6.0);

                egui::ScrollArea::vertical()
                    .auto_shrink([false, false])
                    .show(ui, |ui| self.session_list(ui));
            });
    }

    fn sidebar_footer(&mut self, ui: &mut egui::Ui) {
        let r = ui.max_rect();
        ui.painter()
            .hline(r.x_range(), r.top() - 4.0, Stroke::new(1.0_f32, theme::BORDER));
        ui.add_space(2.0);
        ui.label(
            RichText::new("KATALOG")
                .size(10.5)
                .strong()
                .color(theme::TEXT_MUTED),
        );
        let popup_id = ui.make_persistent_id("cwd_popup");
        let resp = list_row(ui, &short_path(&self.cwd), false, 30.0)
            .on_hover_text(format!("{}\nkliknij: ostatnie katalogi", self.cwd));
        if resp.clicked() {
            ui.memory_mut(|m| m.toggle_popup(popup_id));
        }
        let mut chosen: Option<String> = None;
        let mut other = false;
        let recent = self.recent.clone();
        let cwd = self.cwd.clone();
        egui::popup::popup_above_or_below_widget(
            ui,
            popup_id,
            &resp,
            egui::AboveOrBelow::Above,
            egui::PopupCloseBehavior::CloseOnClickOutside,
            |ui| {
                ui.set_min_width(230.0);
                ui.spacing_mut().item_spacing.y = 2.0;
                ui.label(
                    RichText::new("OSTATNIE KATALOGI")
                        .size(10.5)
                        .strong()
                        .color(theme::TEXT_MUTED),
                );
                for d in &recent {
                    if list_row(ui, &short_path(d), *d == cwd, 30.0)
                        .on_hover_text(d)
                        .clicked()
                    {
                        chosen = Some(d.clone());
                    }
                }
                ui.separator();
                if list_row(ui, "Inny katalog...", false, 30.0).clicked() {
                    other = true;
                }
            },
        );
        if let Some(d) = chosen {
            ui.memory_mut(|m| m.close_popup());
            if !self.busy {
                self.change_cwd(d);
            }
        }
        if other {
            ui.memory_mut(|m| m.close_popup());
            self.cwd_edit = self.cwd.clone();
            self.show_settings = true;
        }
        ui.add_space(2.0);
        if list_row(ui, "Ustawienia", self.show_settings, 30.0).clicked() {
            self.cwd_edit = self.cwd.clone();
            self.show_settings = !self.show_settings;
        }
    }

    /// Lista sesji pogrupowana po dacie, z filtrem, zmiana nazwy i usuwaniem.
    fn session_list(&mut self, ui: &mut egui::Ui) {
        ui.spacing_mut().item_spacing.y = 2.0;
        let q = self.search.trim().to_lowercase();
        let current = if self.engine == "deepseek" {
            self.ds_chat_id.clone()
        } else {
            self.session_id.clone()
        };
        // rozmowy DeepSeek i sesje opencode razem; w tej samej grupie dat DeepSeek pierwsze
        let mut list: Vec<(SessionInfo, String)> = self
            .ds_chats
            .iter()
            .chain(self.sessions.iter())
            .map(|s| (s.clone(), self.session_title(s)))
            .filter(|(s, t)| q.is_empty() || t.to_lowercase().contains(&q) || s.id.contains(&q))
            .collect();
        let rank = |d: &str| match date_group(self.today, d) {
            "DZISIAJ" => 0,
            "WCZORAJ" => 1,
            "OSTATNI TYDZIEN" => 2,
            "OSTATNI MIESIAC" => 3,
            _ => 4,
        };
        list.sort_by_key(|(s, _)| rank(&s.date)); // sort stabilny: kolejnosc w grupie zostaje

        if list.is_empty() {
            ui.add_space(6.0);
            let msg = if !q.is_empty() {
                "Nic nie pasuje."
            } else {
                "Brak sesji. Zacznij rozmowe."
            };
            ui.label(RichText::new(msg).size(12.0).color(theme::TEXT_MUTED));
            return;
        }

        let mut open: Option<String> = None;
        let mut start_rename: Option<(String, String)> = None;
        let mut ask_delete: Option<String> = None;
        let mut last_group = "";
        for (s, title) in &list {
            let group = date_group(self.today, &s.date);
            if group != last_group {
                ui.add_space(if last_group.is_empty() { 2.0 } else { 10.0 });
                ui.label(
                    RichText::new(group)
                        .size(10.5)
                        .strong()
                        .color(theme::TEXT_MUTED),
                );
                ui.add_space(2.0);
                last_group = group;
            }

            // tryb zmiany nazwy
            if let Some((rid, buf)) = &mut self.renaming {
                if *rid == s.id {
                    let r = ui.add(
                        egui::TextEdit::singleline(buf)
                            .desired_width(f32::INFINITY)
                            .font(egui::FontId::proportional(13.5)),
                    );
                    if !r.has_focus() && !r.lost_focus() {
                        r.request_focus();
                    }
                    let esc = ui.input(|i| i.key_pressed(egui::Key::Escape));
                    let enter = ui.input(|i| i.key_pressed(egui::Key::Enter));
                    if esc {
                        self.renaming = None;
                    } else if enter || r.lost_focus() {
                        let (id, name) = self.renaming.take().unwrap();
                        let name = name.trim().to_string();
                        if name.is_empty() {
                            self.aliases.remove(&id);
                        } else {
                            self.aliases.insert(id, name);
                        }
                        self.persist();
                    }
                    continue;
                }
            }

            let selected = current.as_deref() == Some(s.id.as_str());
            let shown = if s.id.starts_with("ds_") {
                format!("ds · {title}")
            } else {
                title.clone()
            };
            let resp = list_row(ui, &shown, selected, 32.0).on_hover_text(format!(
                "{title}\n{}\nprawy klik: zmien nazwe / usun",
                s.date
            ));
            if resp.clicked() {
                open = Some(s.id.clone());
            }
            resp.context_menu(|ui| {
                ui.set_min_width(150.0);
                if ui.button("Zmien nazwe").clicked() {
                    start_rename = Some((s.id.clone(), title.clone()));
                    ui.close_menu();
                }
                if ui
                    .button(RichText::new("Usun").color(Color32::from_rgb(0xFF, 0x8A, 0x8A)))
                    .clicked()
                {
                    ask_delete = Some(s.id.clone());
                    ui.close_menu();
                }
            });
        }
        if let Some(id) = open {
            self.open_session(&id);
        }
        if start_rename.is_some() {
            self.renaming = start_rename;
        }
        if ask_delete.is_some() {
            self.confirm_delete = ask_delete;
        }
    }

    fn delete_window(&mut self, ctx: &egui::Context) {
        let Some(id) = self.confirm_delete.clone() else { return };
        let is_ds = id.starts_with("ds_");
        let title = self
            .sessions
            .iter()
            .chain(self.ds_chats.iter())
            .find(|s| s.id == id)
            .map(|s| self.session_title(s))
            .unwrap_or_else(|| short_id(&id));
        let mut close = false;
        egui::Window::new(RichText::new("Usunac sesje?").size(16.0))
            .collapsible(false)
            .resizable(false)
            .anchor(egui::Align2::CENTER_CENTER, Vec2::ZERO)
            .frame(
                egui::Frame::window(&ctx.style())
                    .fill(theme::BG_PANEL)
                    .inner_margin(egui::Margin::same(18.0)),
            )
            .show(ctx, |ui| {
                ui.set_width(340.0);
                ui.label(RichText::new(truncate(&title, 60)).strong());
                ui.label(
                    RichText::new(if is_ds {
                        "Rozmowa zostanie usunieta z OctoCode (czat na chat.deepseek.com zostaje)."
                    } else {
                        "Sesja zostanie trwale usunieta z opencode."
                    })
                        .size(12.0)
                        .color(theme::TEXT_MUTED),
                );
                ui.add_space(14.0);
                ui.horizontal(|ui| {
                    let del = ui.add(
                        egui::Button::new(RichText::new("Usun").color(Color32::WHITE).strong())
                            .fill(Color32::from_rgb(0xB3, 0x26, 0x34))
                            .rounding(Rounding::same(8.0))
                            .min_size(Vec2::new(90.0, 32.0)),
                    );
                    if del.clicked() || ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                        if is_ds {
                            if self.ds_chat_id.as_deref() == Some(id.as_str()) {
                                self.new_chat();
                            }
                            dschats::delete(&id);
                            self.aliases.remove(&id);
                            self.persist();
                            self.reload_ds_chats();
                            self.status = "rozmowa usunieta".into();
                        } else {
                            if self.session_id.as_deref() == Some(id.as_str()) {
                                self.new_chat();
                            }
                            delete_session(id.clone(), PathBuf::from(&self.cwd), self.meta_tx.clone());
                            self.status = "usuwam sesje...".into();
                        }
                        close = true;
                    }
                    if ui
                        .add(
                            egui::Button::new("Anuluj")
                                .rounding(Rounding::same(8.0))
                                .min_size(Vec2::new(90.0, 32.0)),
                        )
                        .clicked()
                        || ui.input(|i| i.key_pressed(egui::Key::Escape))
                    {
                        close = true;
                    }
                });
            });
        if close {
            self.confirm_delete = None;
        }
    }

    fn controls_row(&mut self, ui: &mut egui::Ui) {
        let mut changed = false;
        let mut stop_loop = false;
        let models = self.models.clone();
        ui.scope(|ui| {
            // dropdowny jako male "chipy" wewnatrz pola wpisywania
            let v = ui.visuals_mut();
            v.widgets.inactive.weak_bg_fill = theme::BG_PANEL;
            v.widgets.inactive.bg_stroke = Stroke::NONE;
            v.widgets.hovered.weak_bg_fill = theme::HOVER;
            v.widgets.hovered.bg_stroke = Stroke::NONE;
            v.widgets.open.bg_stroke = Stroke::NONE;
            ui.spacing_mut().interact_size.y = 26.0;
            ui.spacing_mut().button_padding = Vec2::new(9.0, 4.0);
            ui.spacing_mut().item_spacing.x = 6.0;

            // Silnik: opencode (CLI) albo DeepSeek (przegladarka, bez API)
            let is_ds = self.engine == "deepseek";
            let eng_label = if is_ds {
                if deepseek::bridge().connected() {
                    "silnik: deepseek (polaczony)".to_string()
                } else {
                    "silnik: deepseek (brak rozszerzenia)".to_string()
                }
            } else {
                "silnik: opencode".to_string()
            };
            let prev_engine = self.engine.clone();
            egui::ComboBox::from_id_salt("cb_engine")
                .selected_text(chip_text(&eng_label))
                .width(0.0)
                .show_ui(ui, |ui| {
                    for (k, name) in [("opencode", "opencode"), ("deepseek", "deepseek (przegladarka)")] {
                        if ui
                            .selectable_value(&mut self.engine, k.to_string(), name)
                            .clicked()
                        {
                            changed = true;
                        }
                    }
                });

            if self.engine != prev_engine {
                // zmiana silnika = nowy czat (przy pracy w tle - cofnij wybor)
                let chosen = std::mem::replace(&mut self.engine, prev_engine);
                self.switch_engine(&chosen);
            }

            // Model (tylko opencode)
            let model_label = if self.model.is_empty() {
                "domyslny model".to_string()
            } else {
                short_model(&self.model)
            };
            if !is_ds {
            egui::ComboBox::from_id_salt("cb_model")
                .selected_text(chip_text(&model_label))
                .width(190.0)
                .height(360.0)
                .show_ui(ui, |ui| {
                    ui.set_min_width(240.0);
                    if ui
                        .selectable_value(&mut self.model, String::new(), "domyslny")
                        .clicked()
                    {
                        changed = true;
                    }
                    for m in &models {
                        if ui
                            .selectable_value(&mut self.model, m.clone(), short_model(m))
                            .on_hover_text(m)
                            .clicked()
                        {
                            changed = true;
                        }
                    }
                })
                .response
                .on_hover_text("model");
            }

            // Agent (zawsze wybrany, brak opcji "domyslny")
            egui::ComboBox::from_id_salt("cb_agent")
                .selected_text(chip_text(&format!("agent: {}", self.agent)))
                .width(0.0)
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

            // Petla /loop: wskaznik z odliczaniem, klik zatrzymuje
            if let Some(l) = &self.loop_state {
                let label = match l.next_at {
                    Some(t) => format!(
                        "loop #{} · za {}",
                        l.runs,
                        fmt_clock(t.saturating_duration_since(Instant::now()).as_secs())
                    ),
                    None => format!("loop #{} · pracuje", l.runs),
                };
                if ui
                    .button(chip_text(&format!("{label}  x")))
                    .on_hover_text("kliknij, aby zatrzymac petle (/loop stop)")
                    .clicked()
                {
                    stop_loop = true;
                }
            }
            // Zatwierdzanie komend (tylko DeepSeek, agenty wykonujace)
            if is_ds && self.agent != "plan" {
                let label = if self.approve { "zatwierdzanie: wl" } else { "zatwierdzanie: wyl" };
                if ui
                    .button(chip_text(label))
                    .on_hover_text("/approve - czy komendy czekaja na Twoje zatwierdzenie")
                    .clicked()
                {
                    self.approve = !self.approve;
                    changed = true;
                }
            }
            let waiting = self.busy
                && is_ds
                && self.agent != "plan"
                && self.messages.last().map_or(false, |m| {
                    m.tools.iter().any(|t| t.status == "pending")
                });
            if waiting {
                let decision = if ui.button(chip_text("uruchom")).clicked() {
                    Some(1)
                } else if ui.button(chip_text("odrzuc")).clicked() {
                    Some(2)
                } else {
                    None
                };
                if let (Some(d), Some(h)) = (decision, &self.run) {
                    h.approval.store(d, std::sync::atomic::Ordering::SeqCst);
                }
            }
            // Komenda bez konca? Pomin ja (zabija tylko biezaca komende, agent dostaje wynik).
            if self.busy && is_ds {
                if ui
                    .button(chip_text("pomin komende"))
                    .on_hover_text("zabija biezaca komende i wysyla czesciowy wynik do DeepSeeka")
                    .clicked()
                {
                    if let Some(h) = &self.run {
                        h.skip.store(true, std::sync::atomic::Ordering::SeqCst);
                    }
                }
            }

            // Effort - zalezny od modelu. Niektore modele nie maja efortu.
            let model_efforts = self.efforts.get(&self.model).cloned().unwrap_or_default();
            let has_effort = !is_ds && !self.model.is_empty() && !model_efforts.is_empty();
            // jesli aktualny effort nie pasuje do modelu - wyczysc
            if !self.effort.is_empty() && !model_efforts.contains(&self.effort) {
                self.effort.clear();
                changed = true;
            }
            if has_effort {
                let effort_label = if self.effort.is_empty() {
                    "effort: domyslny".to_string()
                } else {
                    format!("effort: {}", self.effort)
                };
                egui::ComboBox::from_id_salt("cb_effort")
                    .selected_text(chip_text(&effort_label))
                    .width(0.0)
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
            }
        });
        if stop_loop {
            self.loop_state = None;
            self.status = "loop zatrzymany".into();
        }
        if changed {
            self.persist();
        }
    }

    fn input_bar(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::bottom("input")
            .show_separator_line(false)
            .frame(
                egui::Frame::none()
                    .fill(theme::BG_DEEP)
                    .inner_margin(egui::Margin {
                        left: 20.0,
                        right: 20.0,
                        top: 6.0,
                        bottom: 10.0,
                    }),
            )
            .show(ctx, |ui| {
                // kolumna wyrownana z kolumna czatu (maks. 820 px, wysrodkowana)
                let full = ui.available_width();
                let col_w = full.min(820.0);
                let pad = ((full - col_w) / 2.0).max(0.0);
                ui.horizontal(|ui| {
                    ui.add_space(pad);
                    ui.vertical(|ui| {
                        ui.set_width(col_w);
                        self.input_column(ui, ctx);
                    });
                });
            });
    }

    fn input_column(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        if let Some(err) = self.err_banner.clone() {
            let mut close = false;
            egui::Frame::none()
                .fill(Color32::from_rgb(0x3A, 0x1E, 0x22))
                .stroke(Stroke::new(1.0_f32, Color32::from_rgb(0x6A, 0x2E, 0x34)))
                .rounding(Rounding::same(10.0))
                .inner_margin(egui::Margin::symmetric(12.0, 7.0))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal(|ui| {
                        ui.label(
                            RichText::new(truncate(&err, 140))
                                .size(12.5)
                                .color(Color32::from_rgb(0xFF, 0xB0, 0xA8)),
                        )
                        .on_hover_text(&err);
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if ui
                                .add(
                                    egui::Button::new(
                                        RichText::new("x").size(12.0).color(theme::TEXT_MUTED),
                                    )
                                    .frame(false),
                                )
                                .on_hover_text("zamknij")
                                .clicked()
                            {
                                close = true;
                            }
                        });
                    });
                });
            if close {
                self.err_banner = None;
            }
            ui.add_space(8.0);
        }

        // Zalaczniki czekajace na wyslanie (klik usuwa)
        if !self.attachments.is_empty() {
            let mut remove: Option<usize> = None;
            ui.horizontal_wrapped(|ui| {
                for (i, a) in self.attachments.iter().enumerate() {
                    let label = format!("{}  ({} KB)  x", truncate(&a.name, 28), a.size / 1000 + 1);
                    if ui
                        .button(chip_text(&label))
                        .on_hover_text("kliknij, aby usunac zalacznik")
                        .clicked()
                    {
                        remove = Some(i);
                    }
                }
            });
            if let Some(i) = remove {
                self.attachments.remove(i);
            }
            ui.add_space(4.0);
        }

        // Podpowiedzi komend po wpisaniu "/"
        let items = if self.input_focused || self.slash_hover {
            self.slash_matches()
        } else {
            Vec::new()
        };
        self.slash_open = !items.is_empty();
        if !items.is_empty() {
            let n = items.len();
            if self.slash_sel >= n {
                self.slash_sel = 0;
            }
            let mut accept: Option<usize> = None;
            let mut dismiss = false;
            if self.input_focused {
                use egui::{Key, Modifiers};
                let mut sel = self.slash_sel;
                ctx.input_mut(|i| {
                    if i.consume_key(Modifiers::NONE, Key::ArrowDown) {
                        sel = (sel + 1) % n;
                    }
                    if i.consume_key(Modifiers::NONE, Key::ArrowUp) {
                        sel = (sel + n - 1) % n;
                    }
                    if i.consume_key(Modifiers::NONE, Key::Escape) {
                        dismiss = true;
                    }
                    if i.consume_key(Modifiers::NONE, Key::Tab)
                        || i.consume_key(Modifiers::NONE, Key::Enter)
                    {
                        accept = Some(sel);
                    }
                });
                self.slash_sel = sel;
            }
            let fr = egui::Frame::none()
                .fill(theme::BG_PANEL)
                .rounding(Rounding::same(12.0))
                .stroke(Stroke::new(1.0_f32, theme::BORDER))
                .inner_margin(egui::Margin::symmetric(6.0, 6.0))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    for (k, &idx) in items.iter().enumerate() {
                        let (name, args, desc, _) = SLASH[idx];
                        let r = slash_row(ui, name, args, desc, k == self.slash_sel);
                        if r.hovered() && ui.input(|i| i.pointer.delta() != Vec2::ZERO) {
                            self.slash_sel = k;
                        }
                        if r.clicked() {
                            accept = Some(k);
                        }
                    }
                });
            self.slash_hover = ui.rect_contains_pointer(fr.response.rect);
            ui.add_space(6.0);
            if dismiss {
                self.slash_dismiss = Some(self.input.clone());
            }
            if let Some(k) = accept {
                self.accept_slash(ctx, items[k]);
            }
        } else {
            self.slash_hover = false;
        }

        // Historia promptow: strzalka w gore/dol (gdy pole puste albo juz przegladamy historie)
        if self.hist_idx.is_some() && self.input != self.hist_shown {
            self.hist_idx = None; // uzytkownik edytuje - koniec przegladania
        }
        if self.input_focused && !self.slash_open && !self.history.is_empty() {
            use egui::{Key, Modifiers};
            if self.input.is_empty() || self.hist_idx.is_some() {
                let (up, down) = ctx.input_mut(|i| {
                    (
                        i.consume_key(Modifiers::NONE, Key::ArrowUp),
                        i.consume_key(Modifiers::NONE, Key::ArrowDown),
                    )
                });
                let last = self.history.len() - 1;
                if up {
                    let i = match self.hist_idx {
                        None => {
                            self.hist_draft = self.input.clone();
                            last
                        }
                        Some(i) => i.saturating_sub(1),
                    };
                    self.recall(ctx, i);
                } else if down {
                    match self.hist_idx {
                        Some(i) if i < last => self.recall(ctx, i + 1),
                        Some(_) => {
                            self.input = std::mem::take(&mut self.hist_draft);
                            self.hist_idx = None;
                            self.cursor_to_end(ctx);
                        }
                        None => {}
                    }
                }
            }
        }

        let stroke_col = if self.input_focused {
            theme::ACCENT_DIM
        } else {
            theme::BORDER
        };
        egui::Frame::none()
            .fill(theme::BG_INPUT)
            .rounding(Rounding::same(16.0))
            .stroke(Stroke::new(1.0_f32, stroke_col))
            .inner_margin(egui::Margin {
                left: 14.0,
                right: 10.0,
                top: 12.0,
                bottom: 10.0,
            })
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                let hint = if self.busy {
                    "osmiorniczka pracuje..."
                } else {
                    "Napisz do OctoCode..."
                };
                let resp = egui::ScrollArea::vertical()
                    .id_salt("input_scroll")
                    .max_height(200.0)
                    .show(ui, |ui| {
                        ui.add(
                            egui::TextEdit::multiline(&mut self.input)
                                .id(egui::Id::new("main_input"))
                                .desired_rows(2)
                                .hint_text(RichText::new(hint).color(theme::TEXT_MUTED))
                                .frame(false)
                                .desired_width(f32::INFINITY)
                                .font(egui::TextStyle::Body),
                        )
                    })
                    .inner;
                if self.force_focus {
                    resp.request_focus();
                }
                self.input_focused = resp.has_focus() || self.force_focus;

                let enter = resp.has_focus()
                    && ctx.input(|i| i.key_pressed(egui::Key::Enter) && !i.modifiers.shift);
                if enter {
                    // usun znak nowej linii, ktory wpadl
                    if self.input.ends_with('\n') {
                        self.input.pop();
                    }
                    self.send(ctx);
                    resp.request_focus();
                }

                ui.add_space(4.0);
                ui.horizontal(|ui| {
                    self.controls_row(ui);
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if self.busy {
                            if stop_button(ui, !self.stopped)
                                .on_hover_text("Przerwij (Esc)")
                                .clicked()
                            {
                                self.stop();
                            }
                        } else {
                            let can_send = !self.input.trim().is_empty();
                            if send_button(ui, can_send)
                                .on_hover_text("Wyslij (Enter)")
                                .clicked()
                                && can_send
                            {
                                self.send(ctx);
                            }
                        }
                    });
                });
            });

        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if self.busy {
                ui.add(egui::Spinner::new().size(11.0).color(theme::ACCENT));
            }
            ui.label(
                RichText::new(self.status.clone())
                    .size(11.5)
                    .color(theme::TEXT_MUTED),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let hint = if self.busy {
                    "Esc przerywa"
                } else {
                    "Enter wysyla  ·  Shift+Enter nowa linia  ·  Tab agent  ·  / komendy"
                };
                ui.label(
                    RichText::new(hint)
                        .size(11.0)
                        .color(theme::TEXT_MUTED.linear_multiply(0.75)),
                );
            });
        });
    }

    fn chat_area(&mut self, ctx: &egui::Context) {
        egui::CentralPanel::default()
            .frame(egui::Frame::none().fill(theme::BG_DEEP))
            .show(ctx, |ui| {
                if self.messages.len() <= self.view_from {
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
                            if let Some(f) = &self.chat_filter {
                                ui.label(
                                    RichText::new(format!("szukam: \"{f}\" (/search bez tekstu wylacza)"))
                                        .color(theme::TEXT_MUTED),
                                );
                            }
                            for (i, m) in msgs.iter().enumerate() {
                                if i < self.view_from {
                                    continue;
                                }
                                if let Some(f) = &self.chat_filter {
                                    if !msg_matches(m, f) {
                                        continue;
                                    }
                                }
                                let thinking =
                                    busy && i == n - 1 && m.role == Role::Assistant;
                                draw_message(ui, i, m, thinking);
                                ui.add_space(14.0);
                            }
                        });
                        ui.add_space(20.0);
                    });
            });
    }

    fn welcome(&mut self, ui: &mut egui::Ui) {
        let h = ui.available_height();
        ui.vertical_centered(|ui| {
            ui.add_space(((h - 300.0) / 2.0).max(24.0));
            ui.label(RichText::new("Czesc, tu OctoCode").size(26.0).strong());
            ui.add_space(2.0);
            ui.label(
                RichText::new(format!("Osmiorniczka na silniku {}. O co macka ma zadbac?", self.engine))
                    .size(14.0)
                    .color(theme::TEXT_MUTED),
            );
            ui.add_space(26.0);
            let prompts = [
                ("Wyjasnij strukture tego projektu", "przeglad plikow i architektury"),
                ("Napisz test do wybranej funkcji", "testy jednostkowe"),
                ("Znajdz i popraw blad w kodzie", "debugowanie"),
            ];
            let w = ui.available_width().min(460.0);
            ui.spacing_mut().item_spacing.y = 8.0;
            for (p, sub) in prompts {
                if suggestion_card(ui, p, sub, w).clicked() {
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
                    egui::TextEdit::singleline(&mut self.cwd_edit)
                        .hint_text("/home/.../projekt")
                        .desired_width(f32::INFINITY),
                );
                if !std::path::Path::new(self.cwd_edit.trim()).is_dir() {
                    ui.label(
                        RichText::new("taki katalog nie istnieje")
                            .size(11.5)
                            .color(Color32::from_rgb(0xFF, 0x8A, 0x8A)),
                    );
                }
                ui.add_space(16.0);
                ui.horizontal(|ui| {
                    let ok = std::path::Path::new(self.cwd_edit.trim()).is_dir();
                    if accent_button(ui, "Zapisz", false).clicked() && ok && !self.busy {
                        let d = self.cwd_edit.clone();
                        self.change_cwd(d); // nowy katalog = inne sesje
                        self.show_settings = false;
                    }
                    ui.label(
                        RichText::new("silniki: opencode CLI / DeepSeek w przegladarce (bez API)")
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
    let w = if full { ui.available_width() } else { 96.0 };
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 36.0), egui::Sense::click());
    let fill = if resp.is_pointer_button_down_on() {
        theme::ACCENT_DIM
    } else if resp.hovered() {
        theme::ACCENT_HOVER
    } else {
        theme::ACCENT
    };
    ui.painter().rect_filled(rect, Rounding::same(10.0), fill);
    ui.painter().text(
        rect.center(),
        egui::Align2::CENTER_CENTER,
        label,
        egui::FontId::proportional(14.5),
        Color32::WHITE,
    );
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// Wiersz listy (sidebar): przezroczysty, podswietlany na hover,
/// zaznaczony = jasniejsze tlo + fioletowy pasek z lewej. Tekst ucinany wielokropkiem.
fn list_row(ui: &mut egui::Ui, title: &str, selected: bool, height: f32) -> egui::Response {
    let w = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, height), egui::Sense::click());
    let fill = if selected {
        theme::BG_INPUT
    } else if resp.hovered() {
        theme::BG_PANEL
    } else {
        Color32::TRANSPARENT
    };
    let painter = ui.painter();
    painter.rect_filled(rect, Rounding::same(8.0), fill);
    if selected {
        let bar = egui::Rect::from_min_size(
            egui::pos2(rect.left(), rect.center().y - 8.0),
            Vec2::new(3.0, 16.0),
        );
        painter.rect_filled(bar, Rounding::same(1.5), theme::ACCENT);
    }
    let color = if selected || resp.hovered() {
        theme::TEXT
    } else {
        theme::TEXT.linear_multiply(0.82)
    };
    let galley = one_line_galley(ui, title, 13.5, color, w - 24.0);
    let pos = egui::pos2(rect.left() + 12.0, rect.center().y - galley.size().y / 2.0);
    ui.painter().galley(pos, galley, color);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

fn one_line_galley(
    ui: &egui::Ui,
    text: &str,
    size: f32,
    color: Color32,
    max_w: f32,
) -> std::sync::Arc<egui::Galley> {
    let mut job = egui::text::LayoutJob::simple_singleline(
        text.replace('\n', " "),
        egui::FontId::proportional(size),
        color,
    );
    job.wrap = egui::text::TextWrapping {
        max_width: max_w.max(10.0),
        max_rows: 1,
        break_anywhere: true,
        overflow_character: Some('…'),
    };
    ui.fonts(|f| f.layout_job(job))
}

/// Karta z podpowiedzia na ekranie powitalnym.
fn suggestion_card(ui: &mut egui::Ui, title: &str, sub: &str, w: f32) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 54.0), egui::Sense::click());
    let (fill, stroke) = if resp.hovered() {
        (theme::HOVER, theme::ACCENT_DIM)
    } else {
        (theme::BG_PANEL, theme::BORDER)
    };
    ui.painter()
        .rect(rect, Rounding::same(12.0), fill, Stroke::new(1.0_f32, stroke));
    let t = one_line_galley(ui, title, 14.0, theme::TEXT, w - 32.0);
    let s = one_line_galley(ui, sub, 11.5, theme::TEXT_MUTED, w - 32.0);
    let x = rect.left() + 16.0;
    ui.painter()
        .galley(egui::pos2(x, rect.top() + 9.0), t, theme::TEXT);
    ui.painter()
        .galley(egui::pos2(x, rect.top() + 30.0), s, theme::TEXT_MUTED);
    // strzalka po prawej
    let c = egui::pos2(rect.right() - 20.0, rect.center().y);
    let col = if resp.hovered() { theme::ACCENT } else { theme::TEXT_MUTED };
    let st = Stroke::new(1.5_f32, col);
    ui.painter()
        .line_segment([c + Vec2::new(-3.0, -5.0), c + Vec2::new(2.0, 0.0)], st);
    ui.painter()
        .line_segment([c + Vec2::new(2.0, 0.0), c + Vec2::new(-3.0, 5.0)], st);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// Przycisk wysylania ze strzalka w gore.
fn send_button(ui: &mut egui::Ui, enabled: bool) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(32.0, 32.0), egui::Sense::click());
    let fill = if !enabled {
        theme::BG_PANEL
    } else if resp.hovered() {
        theme::ACCENT_HOVER
    } else {
        theme::ACCENT
    };
    ui.painter().rect_filled(rect, Rounding::same(10.0), fill);
    let c = rect.center();
    let col = if enabled { Color32::WHITE } else { theme::TEXT_MUTED };
    let st = Stroke::new(2.0_f32, col);
    let p = ui.painter();
    p.line_segment([c + Vec2::new(0.0, 6.5), c + Vec2::new(0.0, -6.5)], st);
    p.line_segment([c + Vec2::new(-5.5, -1.0), c + Vec2::new(0.0, -6.5)], st);
    p.line_segment([c + Vec2::new(5.5, -1.0), c + Vec2::new(0.0, -6.5)], st);
    if enabled {
        resp.on_hover_cursor(egui::CursorIcon::PointingHand)
    } else {
        resp
    }
}

/// Przycisk Stop (kwadrat) widoczny w trakcie odpowiedzi; spinner dookola.
fn stop_button(ui: &mut egui::Ui, enabled: bool) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(32.0, 32.0), egui::Sense::click());
    let fill = if resp.hovered() && enabled {
        Color32::from_rgb(0x4A, 0x2A, 0x30)
    } else {
        theme::HOVER
    };
    ui.painter().rect(
        rect,
        Rounding::same(10.0),
        fill,
        Stroke::new(1.0_f32, theme::ACCENT_DIM),
    );
    let col = if enabled { theme::TEXT } else { theme::TEXT_MUTED };
    ui.painter().rect_filled(
        egui::Rect::from_center_size(rect.center(), Vec2::splat(10.0)),
        Rounding::same(2.0),
        col,
    );
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

fn chip_text(s: &str) -> RichText {
    RichText::new(s).size(12.5).color(theme::TEXT)
}

fn draw_message(ui: &mut egui::Ui, idx: usize, m: &Message, thinking: bool) {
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
    let id = egui::Id::new(("msg", idx));

    // Szerokosc dostepna w kolumnie; dymek nigdy nie przekracza panelu.
    let full_w = ui.available_width();
    let max_content = if is_user {
        (full_w * 0.8).clamp(120.0, 600.0)
    } else {
        (full_w - 30.0).max(120.0)
    };

    ui.with_layout(align, |ui| {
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
                    if is_user {
                        ui.add(
                            egui::Label::new(
                                RichText::new(&m.content).color(theme::TEXT).size(15.0),
                            )
                            .wrap(),
                        );
                        return;
                    }
                    if !m.reasoning.trim().is_empty() {
                        reasoning_section(ui, &m.reasoning, id);
                    }
                    if !m.tools.is_empty() {
                        tools_section(ui, &m.tools, id);
                    }
                    if thinking && m.content.trim().is_empty() {
                        let dots = thinking_dots(ui);
                        ui.label(
                            RichText::new(format!("osmiorniczka mysli{dots}"))
                                .italics()
                                .color(theme::TEXT_MUTED),
                        );
                    } else {
                        markdown::render(ui, &m.content, id);
                    }
                    if !thinking && !m.content.trim().is_empty() {
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 4.0;
                            markdown::copy_button(ui, &m.content, id.with("copy_all"));
                        });
                    }
                });
            });
    });
}

/// Zwijana sekcja z rozumowaniem modelu.
fn reasoning_section(ui: &mut egui::Ui, text: &str, id: egui::Id) {
    egui::CollapsingHeader::new(
        RichText::new("myslenie").size(12.0).color(theme::TEXT_MUTED),
    )
    .id_salt(id.with("reasoning"))
    .default_open(false)
    .show(ui, |ui| {
        egui::ScrollArea::vertical()
            .id_salt(id.with("reasoning_scroll"))
            .max_height(260.0)
            .show(ui, |ui| {
                ui.add(
                    egui::Label::new(
                        RichText::new(text.trim())
                            .size(13.0)
                            .italics()
                            .color(theme::TEXT_MUTED),
                    )
                    .wrap(),
                );
            });
    });
}

/// Chipy narzedzi; klik rozwija szczegoly (komenda, diff, wynik).
fn tools_section(ui: &mut egui::Ui, tools: &[ToolChip], id: egui::Id) {
    let mut open_list = Vec::new();
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
        for (ti, tc) in tools.iter().enumerate() {
            let key = id.with(("tool", ti));
            let open: bool = ui.data(|d| d.get_temp(key)).unwrap_or(false);
            if tool_chip(ui, tc, open).clicked() {
                ui.data_mut(|d| d.insert_temp(key, !open));
            }
            if open {
                open_list.push(ti);
            }
        }
    });
    for ti in open_list {
        tool_detail(ui, &tools[ti], id.with(("tool_detail", ti)));
    }
}

fn tool_color(status: &str) -> Color32 {
    match status {
        "completed" | "success" => theme::OK,
        "error" | "failed" => Color32::from_rgb(0xFF, 0x8A, 0x8A),
        _ => theme::ACCENT_HOVER,
    }
}

/// Krotki opis wywolania (komenda / plik / wzorzec).
fn tool_summary(tc: &ToolChip) -> String {
    let get = |k: &str| tc.input.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let file = |k: &str| {
        let p = get(k);
        p.rsplit('/').next().unwrap_or("").to_string()
    };
    let s = match tc.name.as_str() {
        "bash" | "shell" => get("command"),
        "read" | "edit" | "write" | "patch" | "multiedit" => file("filePath"),
        "grep" | "glob" => get("pattern"),
        "webfetch" => get("url"),
        "task" => get("description"),
        "subagent" => get("task").lines().next().unwrap_or("").to_string(),
        "list" | "ls" => get("path"),
        _ => String::new(),
    };
    truncate(&s, 38)
}

fn tool_chip(ui: &mut egui::Ui, tc: &ToolChip, open: bool) -> egui::Response {
    let col = tool_color(&tc.status);
    let sum = tool_summary(tc);
    let mut job = egui::text::LayoutJob::default();
    let f = |c: Color32, mono: bool| egui::TextFormat {
        font_id: if mono {
            egui::FontId::monospace(11.5)
        } else {
            egui::FontId::proportional(12.0)
        },
        color: c,
        ..Default::default()
    };
    job.append(&tc.name, 0.0, f(col, false));
    if !sum.is_empty() {
        job.append(&format!("  {sum}"), 0.0, f(theme::TEXT_MUTED, true));
    }
    let resp = ui.add(
        egui::Button::new(job)
            .fill(if open { theme::HOVER } else { theme::CODE_BG })
            .stroke(Stroke::new(
                1.0_f32,
                if open { col } else { col.linear_multiply(0.45) },
            ))
            .rounding(Rounding::same(8.0)),
    );
    let tip = if tc.status.is_empty() {
        "kliknij: szczegoly".to_string()
    } else {
        format!("{}  ·  kliknij: szczegoly", tc.status)
    };
    resp.on_hover_text(tip)
        .on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// Szczegoly narzedzia: komenda + wynik, diff edycji, zawartosc zapisu albo parametry.
fn tool_detail(ui: &mut egui::Ui, tc: &ToolChip, id: egui::Id) {
    use egui::text::LayoutJob;
    let mono = |c: Color32| egui::TextFormat {
        font_id: egui::FontId::monospace(12.5),
        color: c,
        ..Default::default()
    };
    let muted = Color32::from_rgb(0xA8, 0xA8, 0xB4);
    let add = Color32::from_rgb(0x8C, 0xE0, 0x9C);
    let del = Color32::from_rgb(0xFF, 0x8A, 0x8A);
    let get = |k: &str| tc.input.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();

    let push_lines = |job: &mut LayoutJob, text: &str, prefix: &str, c: Color32, max: usize| {
        let lines: Vec<&str> = text.lines().collect();
        for l in lines.iter().take(max) {
            job.append(&format!("{prefix}{l}\n"), 0.0, mono(c));
        }
        if lines.len() > max {
            job.append(
                &format!("... (+{} linii)\n", lines.len() - max),
                0.0,
                mono(theme::TEXT_MUTED),
            );
        }
    };

    let mut job = LayoutJob::default();
    match tc.name.as_str() {
        "bash" | "shell" => {
            job.append(&format!("$ {}\n", get("command")), 0.0, mono(theme::ACCENT_HOVER));
            push_lines(&mut job, &tc.output, "", muted, 40);
        }
        "subagent" => {
            job.append(&format!("zadanie: {}\n", get("task")), 0.0, mono(theme::ACCENT_HOVER));
            push_lines(&mut job, &tc.output, "", muted, 60);
        }
        "edit" | "multiedit" => {
            job.append(&format!("{}\n", get("filePath")), 0.0, mono(theme::TEXT_MUTED));
            push_lines(&mut job, &get("oldString"), "- ", del, 40);
            push_lines(&mut job, &get("newString"), "+ ", add, 40);
        }
        "write" => {
            job.append(&format!("{}\n", get("filePath")), 0.0, mono(theme::TEXT_MUTED));
            push_lines(&mut job, &get("content"), "+ ", add, 40);
        }
        _ => {
            if let Some(obj) = tc.input.as_object() {
                for (k, v) in obj {
                    let v = match v {
                        serde_json::Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    job.append(&format!("{k}: "), 0.0, mono(theme::TEXT_MUTED));
                    job.append(&format!("{}\n", truncate(&v, 200)), 0.0, mono(theme::TEXT));
                }
            }
            if !tc.output.trim().is_empty() {
                job.append("\n", 0.0, mono(muted));
                push_lines(&mut job, &tc.output, "", muted, 30);
            }
        }
    }
    if job.text.trim().is_empty() {
        job.append("(brak szczegolow)", 0.0, mono(theme::TEXT_MUTED));
    }

    egui::Frame::none()
        .fill(theme::CODE_BG)
        .rounding(Rounding::same(8.0))
        .stroke(Stroke::new(1.0_f32, theme::BORDER))
        .inner_margin(egui::Margin { left: 10.0, right: 8.0, top: 4.0, bottom: 8.0 })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(
                    RichText::new(format!("{}  {}", tc.name, tc.status))
                        .size(11.0)
                        .color(tool_color(&tc.status)),
                );
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let copy = if tc.output.trim().is_empty() {
                        job.text.clone()
                    } else {
                        tc.output.clone()
                    };
                    markdown::copy_button(ui, &copy, id.with("copy"));
                });
            });
            egui::ScrollArea::vertical()
                .id_salt(id.with("scroll"))
                .max_height(300.0)
                .show(ui, |ui| {
                    ui.add(egui::Label::new(job).wrap());
                });
        });
}

fn thinking_dots(ui: &egui::Ui) -> String {
    let t = ui.input(|i| i.time);
    let n = ((t * 2.0) as usize) % 4;
    ".".repeat(n)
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

/// Dni od 1970-01-01 dla daty kalendarzowej (algorytm "days from civil").
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Dzisiejsza data lokalna (z `date`, zeby uwzglednic strefe czasowa).
fn today_days() -> Option<i64> {
    let out = std::process::Command::new("date").arg("+%Y-%m-%d").output().ok()?;
    let s = String::from_utf8_lossy(&out.stdout);
    let mut it = s.trim().split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (it.next()??, it.next()??, it.next()??);
    Some(days_from_civil(y, m, d))
}

/// Data z `opencode session list` ("10/18/2026, 6:09:49 PM") -> dni od epoki.
fn parse_session_day(s: &str) -> Option<i64> {
    let date = s.split(',').next()?.trim();
    let mut it = date.split('/').map(|x| x.trim().parse::<i64>().ok());
    let (m, d, y) = (it.next()??, it.next()??, it.next()??);
    Some(days_from_civil(y, m, d))
}

fn date_group(today: Option<i64>, date: &str) -> &'static str {
    match (today, parse_session_day(date)) {
        (Some(t), Some(d)) => match t - d {
            i64::MIN..=0 => "DZISIAJ",
            1 => "WCZORAJ",
            2..=6 => "OSTATNI TYDZIEN",
            7..=30 => "OSTATNI MIESIAC",
            _ => "STARSZE",
        },
        _ => "STARSZE",
    }
}

/// Dodaje prompt do historii: bez duplikatu z rzedu, max 200 wpisow.
const COMPACT_PROMPT: &str = "[KOMPAKTOWANIE ROZMOWY] Nie uruchamiaj zadnych komend i nie pisz blokow ```bash. Napisz zwiezle podsumowanie calej dotychczasowej rozmowy, tak bym mogl kontynuowac w nowym czacie bez historii: cel uzytkownika, co zostalo zrobione (pliki, komendy, decyzje), aktualny stan, otwarte problemy i nastepne kroki. Maksymalnie okolo 400 slow.";

/// Czy wiadomosc (tresc, komendy lub ich wynik) zawiera tekst - bez rozrozniania wielkosci liter.
fn msg_matches(m: &Message, q: &str) -> bool {
    let q = q.to_lowercase();
    m.content.to_lowercase().contains(&q)
        || m.tools.iter().any(|t| {
            t.input.to_string().to_lowercase().contains(&q) || t.output.to_lowercase().contains(&q)
        })
}

/// Rozmowa jako Markdown (bez rozumowania modelu).
fn export_markdown(msgs: &[Message]) -> String {
    let mut out = String::from("# Rozmowa OctoCode\n\n");
    for m in msgs {
        match m.role {
            Role::User => out.push_str(&format!("## Ty\n\n{}\n\n", m.content.trim())),
            Role::Assistant => {
                if m.content.trim().is_empty() && m.tools.is_empty() {
                    continue;
                }
                out.push_str("## OctoCode\n\n");
                if !m.content.trim().is_empty() {
                    out.push_str(&format!("{}\n\n", m.content.trim()));
                }
                for t in &m.tools {
                    let cmd = t.input.get("command").and_then(|c| c.as_str()).map(String::from)
                        .unwrap_or_else(|| t.input.to_string());
                    out.push_str(&format!("**{}** ({}):\n\n```bash\n{}\n```\n\n", t.name, t.status, cmd));
                    if !t.output.trim().is_empty() {
                        out.push_str(&format!("```text\n{}\n```\n\n", t.output.trim_end()));
                    }
                }
            }
        }
    }
    out
}

fn history_push(h: &mut Vec<String>, text: &str) {
    let t = text.trim();
    if t.is_empty() || h.last().map(|x| x.as_str()) == Some(t) {
        return;
    }
    h.push(t.to_string());
    if h.len() > 200 {
        h.remove(0);
    }
}

/// Pierwsze slowo wiadomosci jest komenda ("/loop"), a nie sciezka ("/home/x").
fn is_slash_word(word: &str) -> bool {
    word.len() > 1 && word.starts_with('/') && word[1..].chars().all(|c| c.is_ascii_alphabetic())
}

/// Komendy, ktorych nazwa zaczyna sie od wpisanego tekstu ("/" = wszystkie).
fn slash_filter(input: &str) -> Vec<usize> {
    if !input.starts_with('/') || input.contains('\n') {
        return Vec::new();
    }
    let q = input.to_lowercase();
    SLASH
        .iter()
        .enumerate()
        .filter(|(_, (name, ..))| name.starts_with(&q))
        .map(|(i, _)| i)
        .collect()
}

/// Wiersz podpowiedzi komendy: nazwa (akcent), argumenty i opis (przygaszone).
fn slash_row(ui: &mut egui::Ui, name: &str, args: &str, desc: &str, selected: bool) -> egui::Response {
    let w = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 26.0), egui::Sense::click());
    let fill = if selected {
        theme::HOVER
    } else if resp.hovered() {
        theme::BG_INPUT
    } else {
        Color32::TRANSPARENT
    };
    ui.painter().rect_filled(rect, Rounding::same(8.0), fill);
    if selected {
        let bar = egui::Rect::from_min_size(
            egui::pos2(rect.left(), rect.center().y - 8.0),
            Vec2::new(3.0, 16.0),
        );
        ui.painter().rect_filled(bar, Rounding::same(1.5), theme::ACCENT);
    }
    let y = rect.center().y;
    let mut x = rect.left() + 12.0;
    let put = |ui: &egui::Ui, text: &str, font: egui::FontId, col: Color32, x: &mut f32| {
        let g = ui.fonts(|f| f.layout_no_wrap(text.to_string(), font, col));
        ui.painter().galley(egui::pos2(*x, y - g.size().y / 2.0), g.clone(), col);
        *x += g.size().x + 10.0;
    };
    put(ui, name, egui::FontId::monospace(13.0), theme::ACCENT_HOVER, &mut x);
    if !args.is_empty() {
        put(ui, args, egui::FontId::monospace(12.0), theme::TEXT_MUTED, &mut x);
    }
    let g = one_line_galley(ui, desc, 12.5, theme::TEXT_MUTED, rect.right() - x - 8.0);
    ui.painter()
        .galley(egui::pos2(x, y - g.size().y / 2.0), g, theme::TEXT_MUTED);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// "30s" / "5m" / "2h" -> Duration.
fn parse_interval(tok: &str) -> Option<Duration> {
    let unit = tok.chars().last()?;
    let n: u64 = tok[..tok.len() - unit.len_utf8()].parse().ok()?;
    let mult = match unit {
        's' => 1,
        'm' => 60,
        'h' => 3600,
        _ => return None,
    };
    (n > 0).then(|| Duration::from_secs(n * mult))
}

fn fmt_dur(d: Duration) -> String {
    let s = d.as_secs();
    if s % 3600 == 0 {
        format!("{}h", s / 3600)
    } else if s % 60 == 0 {
        format!("{}m", s / 60)
    } else {
        format!("{s}s")
    }
}

fn fmt_clock(s: u64) -> String {
    format!("{}:{:02}", s / 60, s % 60)
}

/// Szuka ostatniej linii `[LOOP: ...]`. Zwraca (Some(None)=stop | Some(Some(czas)) | None, tekst bez tej linii).
fn parse_loop_marker(text: &str) -> (Option<Option<Duration>>, String) {
    let lines: Vec<&str> = text.lines().collect();
    for (i, line) in lines.iter().enumerate().rev() {
        let t = line.trim().trim_matches('`').trim();
        let up = t.to_uppercase();
        if up.starts_with("[LOOP:") && t.ends_with(']') {
            let val = t[6..t.len() - 1].trim().to_lowercase();
            let parsed = if matches!(val.as_str(), "stop" | "koniec" | "off") {
                Some(None)
            } else {
                parse_interval(&val).map(Some)
            };
            if parsed.is_some() {
                let rest: Vec<&str> = lines
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != i)
                    .map(|(_, l)| *l)
                    .collect();
                return (parsed, rest.join("\n").trim_end().to_string());
            }
        }
    }
    (None, text.to_string())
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

#[cfg(test)]
mod loop_tests {
    use super::*;

    #[test]
    fn parses_intervals() {
        assert_eq!(parse_interval("30s"), Some(Duration::from_secs(30)));
        assert_eq!(parse_interval("5m"), Some(Duration::from_secs(300)));
        assert_eq!(parse_interval("2h"), Some(Duration::from_secs(7200)));
        assert_eq!(parse_interval("0m"), None);
        assert_eq!(parse_interval("abc"), None);
        assert_eq!(parse_interval("m"), None);
        assert_eq!(fmt_dur(Duration::from_secs(300)), "5m");
        assert_eq!(fmt_dur(Duration::from_secs(90)), "90s");
    }

    #[test]
    fn parses_loop_marker() {
        let (m, t) = parse_loop_marker("Zrobione.\n`[LOOP: 5m]`");
        assert_eq!(m, Some(Some(Duration::from_secs(300))));
        assert_eq!(t, "Zrobione.");
        assert_eq!(parse_loop_marker("ok\n[LOOP: stop]").0, Some(None));
        assert_eq!(parse_loop_marker("brak znacznika").0, None);
        assert_eq!(parse_loop_marker("[LOOP: bzdura]").0, None);
    }

    #[test]
    fn slash_list_filters() {
        assert_eq!(slash_filter("/").len(), SLASH.len());
        assert_eq!(slash_filter("/lo"), vec![0, 1]);
        assert_eq!(slash_filter("/loop s"), vec![1]);
        assert_eq!(slash_filter("/NEW"), vec![2]);
        assert!(slash_filter("/loop 5m robota").is_empty());
        assert!(slash_filter("zwykly tekst").is_empty());
        assert!(slash_filter("/a\nb").is_empty());
    }

    #[test]
    fn history_dedupes_and_caps() {
        let mut h = Vec::new();
        history_push(&mut h, "a");
        history_push(&mut h, "a");
        history_push(&mut h, "  ");
        history_push(&mut h, " b ");
        assert_eq!(h, vec!["a", "b"]);
        for i in 0..300 {
            history_push(&mut h, &format!("p{i}"));
        }
        assert_eq!(h.len(), 200);
        assert_eq!(h.last().unwrap(), "p299");
    }

    #[test]
    fn base64_and_attachments() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        let d = std::env::temp_dir().join(format!("octo-att-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.rs"), "fn main() {}").unwrap();
        std::fs::write(d.join("b.png"), [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        let a = load_attachment(&d.join("a.rs")).unwrap();
        assert!(matches!(a.kind, AttKind::Text(ref t) if t == "fn main() {}"));
        let b = load_attachment(&d.join("b.png")).unwrap();
        assert!(matches!(b.kind, AttKind::Upload { ref mime, .. } if mime == "image/png"));
        assert!(load_attachment(&d.join("brak")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn search_and_export() {
        let mut a = Message::empty_assistant();
        a.content = "Zrobione".into();
        a.tools.push(ToolChip {
            id: "1".into(),
            name: "bash".into(),
            status: "completed".into(),
            input: serde_json::json!({"command": "ls -la"}),
            output: "plik.txt".into(),
        });
        assert!(msg_matches(&a, "ZROB"));
        assert!(msg_matches(&a, "plik.txt"));
        assert!(msg_matches(&a, "ls -la"));
        assert!(!msg_matches(&a, "nic"));
        let md = export_markdown(&[Message::user("czesc".into()), a]);
        assert!(md.contains("## Ty\n\nczesc") && md.contains("```bash\nls -la\n```") && md.contains("plik.txt"));
    }

    #[test]
    fn slash_word_vs_path() {
        assert!(is_slash_word("/loop"));
        assert!(is_slash_word("/new"));
        assert!(!is_slash_word("/home/vsake"));
        assert!(!is_slash_word("/"));
        assert!(!is_slash_word("loop"));
    }
}
