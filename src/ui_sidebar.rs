//! Panel boczny: maskotka, rozmowy, historia, katalog.

use crate::*;

impl OctoApp {
    pub(crate) fn sidebar(&mut self, ctx: &egui::Context) {
        egui::SidePanel::left("sidebar")
            .resizable(false)
            .exact_width(256.0)
            .frame(
                egui::Frame::none()
                    .fill(theme::BG_SIDEBAR)
                    .inner_margin(egui::Margin::symmetric(12.0, 14.0)),
            )
            .show_animated(ctx, self.sidebar_open, |ui| {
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

                // otwarte rozmowy (praca w tle)
                self.open_list(ui);
                // drzewo zadan aktywnej rozmowy (planer, recenzent, subagenci)
                self.task_tree(ui);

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

    pub(crate) fn sidebar_footer(&mut self, ui: &mut egui::Ui) {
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
            self.change_cwd(d);
        }
        if other {
            ui.memory_mut(|m| m.close_popup());
            self.cwd_edit = self.cwd.clone();
            self.show_settings = true;
        }
        // sejf Obsidian: agenci dostaja instrukcje, by z niego korzystac
        if self.vault_on {
            let name = std::path::Path::new(&self.vault_path)
                .file_name()
                .map_or_else(|| self.vault_path.clone(), |n| n.to_string_lossy().to_string());
            ui.add_space(2.0);
            ui.label(RichText::new(format!("sejf: {name}")).size(11.0).color(theme::TEXT_MUTED))
                .on_hover_text(format!("{}\n/sejf off wylacza", self.vault_path));
        }
        ui.add_space(2.0);
        if list_row(ui, "Ustawienia", self.show_settings, 30.0).clicked() {
            self.cwd_edit = self.cwd.clone();
            self.show_settings = !self.show_settings;
        }
    }

    /// Otwarte rozmowy (pokazywane, gdy jest ich wiecej niz jedna): kropka = pracuje
    /// (pulsuje) albo skonczyla w tle (zielona), x zamyka.
    pub(crate) fn open_list(&mut self, ui: &mut egui::Ui) {
        if self.convs.len() < 2 {
            return;
        }
        ui.add_space(12.0);
        ui.label(RichText::new("OTWARTE").size(10.5).strong().color(theme::TEXT_MUTED));
        ui.add_space(2.0);
        ui.spacing_mut().item_spacing.y = 2.0;
        let (mut pick, mut close) = (None, None);
        for (i, c) in self.convs.iter().enumerate() {
            let title = c.title(&self.aliases);
            let tag = web::site(&c.engine).map_or(String::new(), |s| format!("{} · ", s.tag));
            let mark = conv_mark(ui, c);
            let (resp, x) = list_row_ext(ui, &format!("{tag}{title}"), i == self.active, 30.0, mark, true);
            let tip = if c.busy {
                format!("{title}\npracuje: {}\nCtrl+W zamyka aktywna", c.status)
            } else {
                format!("{title}\n{}", c.status)
            };
            if x {
                close = Some(i);
            } else if resp.on_hover_text(tip).clicked() {
                pick = Some(i);
            }
        }
        if let Some(i) = close {
            self.close_conv(i);
        } else if let Some(i) = pick {
            self.activate(i);
        }
    }

    /// Drzewo zadan aktywnej rozmowy: tury z planerem, wykonawca, recenzentem i subagentami.
    /// Klik w wezel rozwija jego chip w czacie i przewija do niego.
    pub(crate) fn task_tree(&mut self, ui: &mut egui::Ui) {
        let c = self.cur();
        let rows = tree_rows(&c.tasks, 6);
        if rows.is_empty() {
            return;
        }
        let now = engine::now_secs();
        let working = rows.iter().filter(|(_, i)| c.tasks[*i].active()).count();
        let head = if working > 0 { format!("ZADANIA · {working} pracuje") } else { "ZADANIA".to_string() };
        ui.add_space(10.0);
        let mut focus = None;
        egui::CollapsingHeader::new(RichText::new(head).size(10.5).strong().color(theme::TEXT_MUTED))
            .id_salt(("task_tree", c.uid))
            .default_open(true)
            .show_unindented(ui, |ui| {
                egui::ScrollArea::vertical().id_salt(("task_tree_scroll", c.uid)).max_height(190.0).show(ui, |ui| {
                    ui.spacing_mut().item_spacing.y = 1.0;
                    for &(depth, i) in &rows {
                        let t = &c.tasks[i];
                        if task_row(ui, t, depth, now).clicked() {
                            focus = Some(t.id.clone());
                        }
                    }
                });
            });
        if working > 0 {
            ui.ctx().request_repaint_after(std::time::Duration::from_millis(250));
        }
        if let Some(id) = focus {
            ui.ctx().data_mut(|d| d.insert_temp(egui::Id::new(ui_chat::FOCUS_TOOL), id));
        }
    }

    /// Historia do panelu: zapisane rozmowy OctoCode z tego katalogu i sesje opencode spoza
    /// magazynu. Zwraca (wpis, tytul do pokazania).
    fn history_entries(&self) -> Vec<(SessionInfo, String)> {
        let off = chats::local_offset_secs_cached();
        let here = self.cwd.trim_end_matches('/');
        let mut known: std::collections::HashSet<&str> = std::collections::HashSet::new();
        let mut out = Vec::new();
        for h in &self.stored {
            if let Some(s) = &h.session {
                known.insert(s.as_str());
            }
            if h.cwd.trim_end_matches('/') != here {
                continue;
            }
            let alias = self.aliases.get(&h.id).or_else(|| h.session.as_ref().and_then(|s| self.aliases.get(s)));
            let title = alias.cloned().unwrap_or_else(|| h.title.clone());
            let tag = web::site(&h.engine).map_or(String::new(), |s| format!("{} · ", s.tag));
            let info = SessionInfo { id: h.id.clone(), title: title.clone(), date: chats::date_string(h.updated, off) };
            out.push((info, format!("{tag}{title}")));
        }
        for s in &self.sessions {
            if !known.contains(s.id.as_str()) {
                out.push((s.clone(), self.session_title(s)));
            }
        }
        out
    }

    /// Lista sesji pogrupowana po dacie, z filtrem, zmiana nazwy i usuwaniem.
    pub(crate) fn session_list(&mut self, ui: &mut egui::Ui) {
        ui.spacing_mut().item_spacing.y = 2.0;
        let q = self.search.trim().to_lowercase();
        let current = self.cur().list_id().map(String::from);
        let mut list: Vec<(SessionInfo, String)> = self
            .history_entries()
            .into_iter()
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
            let msg = if !q.is_empty() { "Nic nie pasuje." } else { "Brak sesji. Zacznij rozmowe." };
            ui.label(RichText::new(msg).size(12.0).color(theme::TEXT_MUTED));
            return;
        }

        let mut open: Option<String> = None;
        let mut start_rename: Option<(String, String)> = None;
        let mut ask_delete: Option<String> = None;
        let mut last_group = "";
        for (s, shown) in &list {
            let group = date_group(self.today, &s.date);
            if group != last_group {
                ui.add_space(if last_group.is_empty() { 2.0 } else { 10.0 });
                ui.label(RichText::new(group).size(10.5).strong().color(theme::TEXT_MUTED));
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
            // otwarta rozmowa, ktora pracuje albo skonczyla w tle - ta sama kropka co w "Otwarte"
            let mark = self
                .convs
                .iter()
                .find(|c| c.list_id() == Some(s.id.as_str()) || c.session_id.as_deref() == Some(s.id.as_str()))
                .and_then(|c| conv_mark(ui, c));
            let (resp, _) = list_row_ext(ui, shown, selected, 32.0, mark, false);
            let resp = resp.on_hover_text(format!("{}\n{}\nprawy klik: zmien nazwe / usun", s.title, s.date));
            if resp.clicked() {
                open = Some(s.id.clone());
            }
            resp.context_menu(|ui| {
                ui.set_min_width(150.0);
                if ui.button("Zmien nazwe").clicked() {
                    start_rename = Some((s.id.clone(), s.title.clone()));
                    ui.close_menu();
                }
                if ui.button(RichText::new("Usun").color(Color32::from_rgb(0xFF, 0x8A, 0x8A))).clicked() {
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

    pub(crate) fn delete_window(&mut self, ctx: &egui::Context) {
        let Some(id) = self.confirm_delete.clone() else { return };
        let stored = self.stored.iter().find(|h| h.id == id).cloned();
        let title = self
            .history_entries()
            .into_iter()
            .find(|(s, _)| s.id == id)
            .map(|(s, _)| s.title)
            .unwrap_or_else(|| short_id(&id));
        // sesja opencode do usuniecia razem z wpisem (zapis OctoCode z opencode albo sama sesja)
        let session = match &stored {
            Some(h) if h.engine == "opencode" => h.session.clone(),
            Some(_) => None,
            None => Some(id.clone()),
        };
        let mut close = false;
        egui::Window::new(RichText::new("Usunac sesje?").size(16.0))
            .collapsible(false)
            .resizable(false)
            .anchor(egui::Align2::CENTER_CENTER, Vec2::ZERO)
            .frame(egui::Frame::window(&ctx.style()).fill(theme::BG_PANEL).inner_margin(egui::Margin::same(18.0)))
            .show(ctx, |ui| {
                ui.set_width(340.0);
                ui.label(RichText::new(truncate(&title, 60)).strong());
                ui.label(
                    RichText::new(if session.is_some() {
                        "Sesja zostanie trwale usunieta z opencode."
                    } else {
                        "Rozmowa zostanie usunieta z OctoCode (czat na stronie zostaje)."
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
                        // otwarta rozmowa z tym wpisem jest zamykana
                        if let Some(i) = self
                            .convs
                            .iter()
                            .position(|c| c.list_id() == Some(id.as_str()) || c.session_id.as_deref() == Some(id.as_str()))
                        {
                            self.close_conv(i);
                        }
                        if stored.is_some() {
                            chats::delete(&id);
                            self.aliases.remove(&id);
                            self.persist();
                            self.reload_chats();
                        }
                        match &session {
                            Some(s) => {
                                delete_session(s.clone(), PathBuf::from(&self.cwd), self.meta_tx.clone());
                                self.say("usuwam sesje...");
                            }
                            None => self.say("rozmowa usunieta"),
                        }
                        close = true;
                    }
                    if ui
                        .add(egui::Button::new("Anuluj").rounding(Rounding::same(8.0)).min_size(Vec2::new(90.0, 32.0)))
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
}

/// Kropka przy rozmowie: pulsujaca (pracuje) albo zielona (skonczyla w tle, nieogladana).
fn conv_mark(ui: &egui::Ui, c: &Conv) -> Option<Color32> {
    if c.busy {
        let t = ui.input(|i| i.time);
        ui.ctx().request_repaint_after(std::time::Duration::from_millis(50));
        let k = 0.55 + 0.45 * ((t * 4.0).sin() as f32);
        Some(theme::ACCENT_HOVER.linear_multiply(k))
    } else if c.unseen {
        Some(theme::OK)
    } else {
        None
    }
}

/// Wiersz drzewa zadan: kropka statusu (pulsuje, gdy pracuje), tytul i czas.
fn task_row(ui: &mut egui::Ui, t: &TaskInfo, depth: usize, now: i64) -> egui::Response {
    let w = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 22.0), egui::Sense::click());
    let painter = ui.painter();
    if resp.hovered() {
        painter.rect_filled(rect, Rounding::same(6.0), theme::BG_PANEL);
    }
    let x0 = rect.left() + 6.0 + depth as f32 * 12.0;
    // linia od rodzica
    if depth > 0 {
        let lx = x0 - 8.0;
        painter.line_segment(
            [egui::pos2(lx, rect.top()), egui::pos2(lx, rect.center().y)],
            Stroke::new(1.0_f32, theme::BORDER),
        );
        painter.line_segment(
            [egui::pos2(lx, rect.center().y), egui::pos2(x0 - 2.0, rect.center().y)],
            Stroke::new(1.0_f32, theme::BORDER),
        );
    }
    let dot = egui::pos2(x0 + 3.5, rect.center().y);
    let red = Color32::from_rgb(0xFF, 0x8A, 0x8A);
    match t.status.as_str() {
        "running" => {
            let k = 0.55 + 0.45 * ((ui.input(|i| i.time) * 4.0).sin() as f32);
            painter.circle_filled(dot, 3.5, theme::ACCENT_HOVER.linear_multiply(k));
        }
        "pending" => {
            painter.circle_stroke(dot, 3.0, Stroke::new(1.2_f32, theme::TEXT_MUTED));
        }
        "completed" => {
            painter.circle_filled(dot, 3.5, theme::OK);
        }
        "error" => {
            painter.circle_filled(dot, 3.5, red);
        }
        _ => {
            painter.circle_filled(dot, 3.0, theme::TEXT_MUTED.linear_multiply(0.6));
        }
    }
    let time = fmt_clock(t.secs(now));
    let tg = painter.layout_no_wrap(time.clone(), egui::FontId::proportional(10.5), theme::TEXT_MUTED);
    let time_x = rect.right() - 4.0 - tg.size().x;
    painter.galley(egui::pos2(time_x, rect.center().y - tg.size().y / 2.0), tg, theme::TEXT_MUTED);
    let tx = x0 + 12.0;
    let mut job = egui::text::LayoutJob::simple_singleline(
        t.title.clone(),
        egui::FontId::proportional(12.0),
        if depth == 0 { theme::TEXT } else { theme::TEXT.linear_multiply(0.82) },
    );
    job.wrap = egui::text::TextWrapping {
        max_width: (time_x - tx - 6.0).max(10.0),
        max_rows: 1,
        break_anywhere: true,
        overflow_character: Some('…'),
    };
    let g = painter.layout_job(job);
    painter.galley(egui::pos2(tx, rect.center().y - g.size().y / 2.0), g, theme::TEXT);
    let status = match t.status.as_str() {
        "running" => "pracuje",
        "pending" => "czeka w kolejce",
        "completed" => "gotowe",
        "error" => "blad",
        "cancelled" => "przerwane",
        s => s,
    };
    resp.on_hover_text(format!("{}\nsilnik: {}\n{status} · {time}\nkliknij: pokaz w czacie", t.title, t.engine))
        .on_hover_cursor(egui::CursorIcon::PointingHand)
}
