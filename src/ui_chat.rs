//! Obszar czatu: wiadomosci, myslenie, narzedzia.

use crate::*;

impl OctoApp {
    /// Gorny pasek: przelacznik panelu, tytul rozmowy, silnik i model, tryb, praca w tle.
    pub(crate) fn top_bar(&mut self, ctx: &egui::Context) {
        egui::TopBottomPanel::top("top_bar")
            .exact_height(46.0)
            .show_separator_line(false)
            .frame(egui::Frame::none().fill(theme::BG_DEEP).inner_margin(egui::Margin::symmetric(12.0, 0.0)))
            .show(ctx, |ui| {
                let r = ui.max_rect();
                ui.painter().hline(r.x_range(), r.bottom() - 0.5, Stroke::new(1.0_f32, theme::BORDER));
                let mut toggle = false;
                let mut jump: Option<usize> = None;
                ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                    ui.spacing_mut().item_spacing.x = 8.0;
                    let tip = if self.sidebar_open { "zwin panel boczny (Ctrl+B)" } else { "pokaz panel boczny (Ctrl+B)" };
                    if sidebar_icon(ui).on_hover_text(tip).clicked() {
                        toggle = true;
                    }
                    let c = self.cur();
                    let title = c.title(&self.aliases);
                    ui.label(RichText::new(truncate(&title, 70)).size(14.5).strong().color(theme::TEXT));
                    let engine = match web::site(&c.engine) {
                        Some(s) => s.name.to_string(),
                        None if c.model.is_empty() => "opencode".to_string(),
                        None if c.effort.is_empty() => short_model(&c.model),
                        None => format!("{} · {}", short_model(&c.model), c.effort),
                    };
                    top_chip(ui, &engine);
                    if c.mode != Mode::Solo {
                        top_chip(ui, c.mode.label());
                    }
                    // rozmowy pracujace w tle / skonczone i nieogladane
                    let bg: Vec<usize> =
                        (0..self.convs.len()).filter(|&i| i != self.active && self.convs[i].busy).collect();
                    let done = (0..self.convs.len()).filter(|&i| i != self.active && self.convs[i].unseen).count();
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if !bg.is_empty() {
                            let t = ui.input(|i| i.time);
                            ui.ctx().request_repaint_after(std::time::Duration::from_millis(50));
                            let k = 0.55 + 0.45 * ((t * 4.0).sin() as f32);
                            let label = RichText::new(format!("● {} w tle", bg.len()))
                                .size(12.0)
                                .color(theme::ACCENT_HOVER.linear_multiply(k));
                            if ui
                                .add(egui::Label::new(label).sense(egui::Sense::click()))
                                .on_hover_text("rozmowy, ktore pracuja w tle - kliknij, aby przejsc")
                                .clicked()
                            {
                                jump = bg.first().copied();
                            }
                        }
                        if done > 0 {
                            ui.label(RichText::new(format!("● {done} gotowe")).size(12.0).color(theme::OK))
                                .on_hover_text("odpowiedzi skonczone w tle (zielona kropka w panelu)");
                        }
                    });
                });
                if toggle {
                    self.sidebar_open = !self.sidebar_open;
                }
                if let Some(i) = jump {
                    self.activate(i);
                }
            });
    }

    pub(crate) fn chat_area(&mut self, ctx: &egui::Context) {
        egui::CentralPanel::default()
            .frame(egui::Frame::none().fill(theme::BG_DEEP))
            .show(ctx, |ui| {
                let c = &self.convs[self.active];
                if c.messages.len() <= c.view_from && !c.loading_history {
                    self.welcome(ui);
                    return;
                }
                // kazda rozmowa ma wlasna pozycje przewijania
                let uid = c.uid;
                egui::ScrollArea::vertical()
                    .id_salt(("chat_scroll", uid))
                    .auto_shrink([false, false])
                    .stick_to_bottom(true)
                    .show(ui, |ui| {
                        ui.add_space(14.0);
                        let wrap = (ui.available_width() - 40.0).min(820.0);
                        ui.vertical_centered(|ui| {
                            ui.set_max_width(wrap);
                            let c = &self.convs[self.active];
                            let (msgs, busy, view_from, filter) =
                                (&c.messages, c.busy, c.view_from, c.chat_filter.clone());
                            let working = Working {
                                secs: c.start.elapsed().as_secs_f32(),
                                tokens: c.last_tokens.0 + c.last_tokens.1,
                            };
                            if c.loading_history {
                                ui.label(RichText::new("wczytuje historie...").color(theme::TEXT_MUTED));
                            }
                            let n = msgs.len();
                            if let Some(f) = &filter {
                                ui.label(
                                    RichText::new(format!("szukam: \"{f}\" (/search bez tekstu wylacza)"))
                                        .color(theme::TEXT_MUTED),
                                );
                            }
                            for (i, m) in msgs.iter().enumerate() {
                                if i < view_from {
                                    continue;
                                }
                                if let Some(f) = &filter {
                                    if !msg_matches(m, f) {
                                        continue;
                                    }
                                }
                                let live = busy && i == n - 1 && m.role == Role::Assistant;
                                draw_message(ui, egui::Id::new(("msg", uid, i)), m, live.then_some(&working));
                                ui.add_space(if m.role == Role::User { 12.0 } else { 20.0 });
                            }
                        });
                        ui.add_space(20.0);
                    });
            });
    }

    pub(crate) fn welcome(&mut self, ui: &mut egui::Ui) {
        let h = ui.available_height();
        ui.vertical_centered(|ui| {
            ui.add_space(((h - 300.0) / 2.0).max(24.0));
            ui.label(RichText::new("Czesc, tu OctoCode").size(26.0).strong());
            ui.add_space(2.0);
            ui.label(
                RichText::new(format!(
                    "Osmiorniczka na silniku {}. O co macka ma zadbac?",
                    web::site(&self.cur().engine).map_or("opencode", |s| s.name)
                ))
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
}

/// Animacja pojawienia sie wiadomosci: 0 -> 1 przez ~0,3 s od pierwszego narysowania.
fn appear(ui: &egui::Ui, id: egui::Id) -> f32 {
    let now = ui.input(|i| i.time);
    let t0 = ui.data_mut(|d| *d.get_temp_mut_or_insert_with(id.with("appear_t0"), || now));
    let t = ((now - t0) / 0.3).clamp(0.0, 1.0) as f32;
    if t < 1.0 {
        ui.ctx().request_repaint();
    }
    1.0 - (1.0 - t).powi(3)
}

/// Stan pracy pod odpowiedzia, ktora sie pisze: czas i tokeny.
pub(crate) struct Working {
    pub(crate) secs: f32,
    pub(crate) tokens: u64,
}

/// Czasowniki wskaznika pracy (zmieniaja sie co kilka sekund).
const VERBS: [&str; 10] = [
    "macka mysli",
    "osmiorniczkuje",
    "plywa po kodzie",
    "rozplatuje macki",
    "nurkuje w plikach",
    "zbiera perly",
    "atramentuje",
    "przeczesuje rafe",
    "liczy przyssawki",
    "kombinuje pod woda",
];

pub(crate) fn draw_message(ui: &mut egui::Ui, id: egui::Id, m: &Message, working: Option<&Working>) {
    let a = appear(ui, id);
    ui.add_space((1.0 - a) * 10.0);
    ui.scope(|ui| {
        ui.multiply_opacity(a);
        if m.role == Role::User {
            user_message(ui, &m.content);
        } else {
            assistant_message(ui, id, m, working);
        }
    });
}

/// Wiadomosc uzytkownika: subtelny zaokraglony boks po prawej.
fn user_message(ui: &mut egui::Ui, text: &str) {
    let max_w = (ui.available_width() * 0.82).clamp(120.0, 620.0);
    ui.with_layout(Layout::right_to_left(Align::TOP), |ui| {
        egui::Frame::none()
            .fill(theme::BUBBLE_USER)
            .rounding(Rounding::same(14.0))
            .inner_margin(egui::Margin::symmetric(14.0, 10.0))
            .show(ui, |ui| {
                ui.set_max_width(max_w);
                ui.add(egui::Label::new(RichText::new(text).color(theme::TEXT).size(15.0)).wrap());
            });
    });
}

/// Odpowiedz asystenta: bez dymka, tekst na tle; myslenie, wiersze narzedzi, tresc, wskaznik pracy.
fn assistant_message(ui: &mut egui::Ui, id: egui::Id, m: &Message, working: Option<&Working>) {
    // uklad pionowy na cala szerokosc kolumny (tekst musi sie zawijac)
    ui.with_layout(Layout::top_down(Align::Min), |ui| {
        ui.spacing_mut().item_spacing.y = 6.0;
        if !m.reasoning.trim().is_empty() {
            reasoning_section(ui, &m.reasoning, id);
        }
        if !m.tools.is_empty() {
            tools_section(ui, &m.tools, id);
        }
        if !m.content.trim().is_empty() {
            if !m.tools.is_empty() {
                ui.add_space(2.0);
            }
            markdown::render(ui, &m.content, id);
        }
        match working {
            Some(w) => working_line(ui, w),
            None if !m.content.trim().is_empty() => {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 4.0;
                    markdown::copy_button(ui, &m.content, id.with("copy_all"));
                });
            }
            None => {}
        }
    });
}

/// Wskaznik pracy: obracajacy sie znak, czasownik, czas, tokeny i podpowiedz Esc.
fn working_line(ui: &mut egui::Ui, w: &Working) {
    let t = ui.input(|i| i.time) as f32;
    ui.ctx().request_repaint_after(std::time::Duration::from_millis(33));
    ui.horizontal(|ui| {
        let (rect, _) = ui.allocate_exact_size(Vec2::splat(16.0), egui::Sense::hover());
        // osiem kropek po okregu, jasna "glowa" krazy
        let c = rect.center();
        for k in 0..8 {
            let ang = k as f32 / 8.0 * std::f32::consts::TAU;
            let head = (t * 10.0) % 8.0;
            let d = ((k as f32 - head).rem_euclid(8.0)) / 8.0;
            let col = theme::ACCENT_HOVER.linear_multiply(1.0 - d * 0.85);
            painter_dot(ui.painter(), c + Vec2::angled(ang) * 5.5, 1.6, col);
        }
        let verb = VERBS[((w.secs / 4.0) as usize) % VERBS.len()];
        let dots = ".".repeat(1 + ((t * 2.5) as usize % 3));
        ui.label(RichText::new(format!("{verb}{dots}")).size(14.0).color(theme::ACCENT_HOVER));
        let mut info = format!("{}", fmt_clock(w.secs as u64));
        if w.tokens > 0 {
            info.push_str(&format!(" · {} tok", fmt_tokens(w.tokens)));
        }
        info.push_str(" · esc przerywa");
        ui.label(RichText::new(info).size(12.0).color(theme::TEXT_MUTED));
    });
}

fn painter_dot(p: &egui::Painter, at: egui::Pos2, r: f32, col: Color32) {
    p.circle_filled(at, r, col);
}

/// Zwijana sekcja z rozumowaniem modelu.
pub(crate) fn reasoning_section(ui: &mut egui::Ui, text: &str, id: egui::Id) {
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

/// Klucz (dane egui) chipa do rozwiniecia i pokazania - ustawia go drzewo zadan.
pub(crate) const FOCUS_TOOL: &str = "focus_tool";

/// Narzedzia jako zwarte wiersze; klik rozwija szczegoly (komenda, diff, wynik) z animacja.
pub(crate) fn tools_section(ui: &mut egui::Ui, tools: &[ToolChip], id: egui::Id) {
    // klik w wezel drzewa zadan: rozwin ten wiersz i przewin do niego
    let focus_key = egui::Id::new(FOCUS_TOOL);
    let focus: Option<String> = ui.data(|d| d.get_temp(focus_key));
    ui.spacing_mut().item_spacing.y = 2.0;
    for (ti, tc) in tools.iter().enumerate() {
        let key = id.with(("tool", ti));
        let mut state = egui::collapsing_header::CollapsingState::load_with_default_open(ui.ctx(), key, false);
        let hit = focus.as_deref() == Some(tc.id.as_str());
        if hit {
            state.set_open(true);
            ui.data_mut(|d| d.remove::<String>(focus_key));
        }
        let openness = state.openness(ui.ctx());
        let resp = tool_row(ui, tc, openness);
        if hit {
            resp.scroll_to_me(Some(egui::Align::Center));
        }
        if resp.clicked() {
            state.toggle(ui);
        }
        state.show_body_unindented(ui, |ui| {
            ui.add_space(2.0);
            tool_detail(ui, tc, id.with(("tool_detail", ti)));
            ui.add_space(4.0);
        });
    }
    ui.spacing_mut().item_spacing.y = 6.0;
}

/// Ikona rodzaju narzedzia (znaki z DejaVu Sans).
fn tool_glyph(name: &str) -> &'static str {
    match name {
        "bash" | "shell" => "❯",
        "read" | "list" | "ls" => "≡",
        "edit" | "write" | "patch" | "multiedit" => "✎",
        "grep" | "glob" | "webfetch" | "websearch" => "⌕",
        "subagent" | "task" => "⑂",
        "ask" => "?",
        "planer" => "☰",
        "recenzent" => "✓",
        "fallback" => "⇄",
        _ => "•",
    }
}

/// Wiersz narzedzia: kropka statusu (pulsuje w trakcie), ikona, nazwa, podsumowanie, strzalka.
fn tool_row(ui: &mut egui::Ui, tc: &ToolChip, openness: f32) -> egui::Response {
    let w = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 26.0), egui::Sense::click());
    let painter = ui.painter_at(rect);
    if resp.hovered() || openness > 0.0 {
        let k = if resp.hovered() { 1.0 } else { openness * 0.6 };
        painter.rect_filled(rect, Rounding::same(7.0), theme::HOVER.linear_multiply(k));
    }
    let col = tool_color(&tc.status);
    let y = rect.center().y;
    let mut x = rect.left() + 10.0;
    // status
    if tc.status == "running" || tc.status == "pending" || tc.status.is_empty() {
        let t = ui.input(|i| i.time);
        ui.ctx().request_repaint_after(std::time::Duration::from_millis(50));
        let k = 0.5 + 0.5 * ((t * 4.0).sin() as f32);
        painter.circle_filled(egui::pos2(x, y), 3.5, theme::ACCENT_HOVER.linear_multiply(0.4 + 0.6 * k));
    } else {
        painter.circle_filled(egui::pos2(x, y), 3.5, col);
    }
    x += 12.0;
    let glyph = painter.layout_no_wrap(tool_glyph(&tc.name).into(), egui::FontId::proportional(13.0), theme::TEXT_MUTED);
    painter.galley(egui::pos2(x, y - glyph.size().y / 2.0), glyph, theme::TEXT_MUTED);
    x += 18.0;
    let name = painter.layout_no_wrap(tc.name.clone(), egui::FontId::proportional(13.0), theme::TEXT);
    let name_w = name.size().x;
    painter.galley(egui::pos2(x, y - name.size().y / 2.0), name, theme::TEXT);
    x += name_w + 10.0;
    // strzalka (obraca sie przy rozwijaniu)
    let ax = rect.right() - 14.0;
    let ang = openness * std::f32::consts::FRAC_PI_2;
    let pts: Vec<egui::Pos2> = [Vec2::new(-2.5, -4.0), Vec2::new(2.5, 0.0), Vec2::new(-2.5, 4.0)]
        .iter()
        .map(|v| egui::pos2(ax, y) + egui::emath::Rot2::from_angle(ang) * *v)
        .collect();
    painter.add(egui::Shape::line(pts, Stroke::new(1.4_f32, theme::TEXT_MUTED)));
    // podsumowanie (komenda / plik / zadanie) - uciete do szerokosci
    let sum = tool_summary(tc);
    if !sum.is_empty() {
        let mut job = egui::text::LayoutJob::simple_singleline(sum, egui::FontId::monospace(12.0), theme::TEXT_MUTED);
        job.wrap = egui::text::TextWrapping {
            max_width: (ax - 12.0 - x).max(10.0),
            max_rows: 1,
            break_anywhere: true,
            overflow_character: Some('…'),
        };
        let g = painter.layout_job(job);
        painter.galley(egui::pos2(x, y - g.size().y / 2.0), g, theme::TEXT_MUTED);
    }
    let tip = if tc.status.is_empty() { "kliknij: szczegoly".to_string() } else { format!("{}  ·  kliknij: szczegoly", tc.status) };
    resp.on_hover_text(tip).on_hover_cursor(egui::CursorIcon::PointingHand)
}

pub(crate) fn tool_color(status: &str) -> Color32 {
    match status {
        "completed" | "success" => theme::OK,
        "error" | "failed" => Color32::from_rgb(0xFF, 0x8A, 0x8A),
        _ => theme::ACCENT_HOVER,
    }
}

/// Krotki opis wywolania (komenda / plik / wzorzec).
pub(crate) fn tool_summary(tc: &ToolChip) -> String {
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
        "fallback" => format!("-> {}", get("engine")),
        "list" | "ls" => get("path"),
        _ => String::new(),
    };
    truncate(&s, 160)
}

/// Szczegoly narzedzia: komenda + wynik, diff edycji, zawartosc zapisu albo parametry.
pub(crate) fn tool_detail(ui: &mut egui::Ui, tc: &ToolChip, id: egui::Id) {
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

/// Ikona panelu bocznego (prostokat z pasem po lewej).
fn sidebar_icon(ui: &mut egui::Ui) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(28.0), egui::Sense::click());
    let p = ui.painter();
    if resp.hovered() {
        p.rect_filled(rect, Rounding::same(7.0), theme::HOVER);
    }
    let col = if resp.hovered() { theme::TEXT } else { theme::TEXT_MUTED };
    let r = egui::Rect::from_center_size(rect.center(), Vec2::new(16.0, 13.0));
    p.rect_stroke(r, Rounding::same(3.0), Stroke::new(1.4_f32, col));
    p.vline(r.left() + 5.5, r.y_range(), Stroke::new(1.4_f32, col));
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

/// Maly opis w gornym pasku (silnik, model, tryb).
/// Chip o stalej wysokosci (Frame w ukladzie wysrodkowanym rozciaga sie na cala wysokosc paska).
fn top_chip(ui: &mut egui::Ui, text: &str) {
    let galley = ui.painter().layout_no_wrap(text.to_string(), egui::FontId::proportional(12.0), theme::TEXT_MUTED);
    let size = galley.size() + egui::vec2(16.0, 6.0);
    let (rect, _) = ui.allocate_exact_size(size, egui::Sense::hover());
    ui.painter().rect_filled(rect, Rounding::same(8.0), theme::BG_PANEL);
    ui.painter().galley(rect.center() - galley.size() / 2.0, galley, theme::TEXT_MUTED);
}
