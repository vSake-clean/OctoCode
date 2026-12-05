//! Pole wpisywania: chipy silnika/modelu/agenta, podpowiedzi komend, historia promptow.

use crate::*;

impl OctoApp {
    pub(crate) fn controls_row(&mut self, ui: &mut egui::Ui) {
        let mut changed = false;
        let mut stop_loop = false;
        let models = self.models.clone();
        // kopie ustawien aktywnej rozmowy (dropdowny edytuja je, na koncu wracaja do rozmowy)
        let c = self.cur();
        let (mut engine, mut model, mut effort, mut agent) =
            (c.engine.clone(), c.model.clone(), c.effort.clone(), c.agent.clone());
        let mut show_thinking = c.show_thinking;
        let mut web_thinking = c.web_thinking;
        let mut mode = c.mode;
        let (busy, run, loop_label) = (c.busy, c.run.clone(), c.loop_state.as_ref().map(|l| match l.next_at {
            Some(t) => format!("loop #{} · za {}", l.runs, fmt_clock(t.saturating_duration_since(Instant::now()).as_secs())),
            None => format!("loop #{} · pracuje", l.runs),
        }));
        let waiting_approval = c.busy
            && web::is_web(&c.engine)
            && c.agent != "plan"
            && c.messages.last().map_or(false, |m| m.tools.iter().any(|t| t.status == "pending"));
        let prev_engine = engine.clone();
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

            // Silnik: opencode (CLI) albo czat w przegladarce (rozszerzenie, bez API)
            let site = web::site(&engine);
            let is_ds = site.is_some();
            let eng_label = match site {
                Some(s) => {
                    let b = web::bridge();
                    let state = if b.site_connected(s.key) {
                        "polaczony"
                    } else if b.connected() {
                        "brak karty"
                    } else {
                        "brak rozszerzenia"
                    };
                    format!("silnik: {} ({state})", s.name)
                }
                None => "silnik: opencode".to_string(),
            };
            chip_room(ui, chip_width(ui, &eng_label, true));
            egui::ComboBox::from_id_salt("cb_engine")
                .selected_text(chip_text(&eng_label))
                .width(0.0)
                .show_ui(ui, |ui| {
                    ui.set_min_width(200.0);
                    ui.selectable_value(&mut engine, "opencode".to_string(), "opencode (CLI)");
                    ui.separator();
                    ui.label(RichText::new("w przegladarce (rozszerzenie)").size(11.0).color(theme::TEXT_MUTED));
                    for s in &web::SITES {
                        ui.selectable_value(&mut engine, s.key.to_string(), s.name).on_hover_text(s.home);
                    }
                })
                .response
                .on_hover_text(if is_ds {
                    "czat na stronie przez rozszerzenie OctoCode Web Agent; model wybierasz na stronie"
                } else {
                    "opencode CLI"
                });

            // Model (tylko opencode)
            let model_label = if model.is_empty() { "domyslny model".to_string() } else { short_model(&model) };
            if !is_ds {
                chip_room(ui, 190.0 + chip_width(ui, "", true));
                egui::ComboBox::from_id_salt("cb_model")
                    .selected_text(chip_text(&model_label))
                    .width(190.0)
                    .height(360.0)
                    .show_ui(ui, |ui| {
                        ui.set_min_width(240.0);
                        if ui.selectable_value(&mut model, String::new(), "domyslny").clicked() {
                            changed = true;
                        }
                        for m in &models {
                            if ui.selectable_value(&mut model, m.clone(), short_model(m)).on_hover_text(m).clicked() {
                                changed = true;
                            }
                        }
                    })
                    .response
                    .on_hover_text("model");
            }

            // Agent (zawsze wybrany, brak opcji "domyslny")
            let agent_label = format!("agent: {agent}");
            chip_room(ui, chip_width(ui, &agent_label, true));
            egui::ComboBox::from_id_salt("cb_agent")
                .selected_text(chip_text(&agent_label))
                .width(0.0)
                .show_ui(ui, |ui| {
                    for a in AGENTS {
                        if ui.selectable_value(&mut agent, a.to_string(), a).clicked() {
                            changed = true;
                        }
                    }
                });

            // Tryb pracy: solo, planer -> wykonawca (-> recenzent), orkiestrator z subagentami
            let mode_label = format!("tryb: {}", mode.label());
            chip_room(ui, chip_width(ui, &mode_label, true));
            egui::ComboBox::from_id_salt("cb_mode")
                .selected_text(chip_text(&mode_label))
                .width(0.0)
                .show_ui(ui, |ui| {
                    ui.set_min_width(190.0);
                    for m in Mode::ALL {
                        if ui.selectable_value(&mut mode, m, m.label()).on_hover_text(m.hint()).clicked() {
                            changed = true;
                        }
                    }
                })
                .response
                .on_hover_text("/tryb - jak rozmowa dzieli prace miedzy silniki (ustawienia: planer, recenzent, subagenci)");

            // Petla /loop: wskaznik z odliczaniem, klik zatrzymuje
            if let Some(label) = &loop_label {
                let label = format!("{label}  x");
                chip_room(ui, chip_width(ui, &label, false));
                if ui
                    .button(chip_text(&label))
                    .on_hover_text("kliknij, aby zatrzymac petle (/loop stop)")
                    .clicked()
                {
                    stop_loop = true;
                }
            }
            // Zatwierdzanie komend (silniki web, agenty wykonujace)
            if is_ds && agent != "plan" {
                let label = if self.approve { "zatwierdzanie: wl" } else { "zatwierdzanie: wyl" };
                chip_room(ui, chip_width(ui, label, false));
                if ui
                    .button(chip_text(label))
                    .on_hover_text("/approve - czy komendy czekaja na Twoje zatwierdzenie")
                    .clicked()
                {
                    self.approve = !self.approve;
                    changed = true;
                }
            }
            if waiting_approval {
                chip_room(ui, chip_width(ui, "uruchom", false) + chip_width(ui, "odrzuc", false));
                let decision = if ui.button(chip_text("uruchom")).clicked() {
                    Some(1)
                } else if ui.button(chip_text("odrzuc")).clicked() {
                    Some(2)
                } else {
                    None
                };
                if let (Some(d), Some(h)) = (decision, &run) {
                    h.approval.store(d, std::sync::atomic::Ordering::SeqCst);
                }
            }
            // Komenda bez konca? Pomin ja (zabija tylko biezaca komende, agent dostaje wynik).
            if busy && is_ds {
                chip_room(ui, chip_width(ui, "pomin komende", false));
                if ui
                    .button(chip_text("pomin komende"))
                    .on_hover_text("zabija biezaca komende i wysyla czesciowy wynik do czatu")
                    .clicked()
                {
                    if let Some(h) = &run {
                        h.skip.store(true, std::sync::atomic::Ordering::SeqCst);
                    }
                }
            }

            // Pokretla modelu: tylko te, ktore model ma wg katalogu opencode (nic nie udajemy)
            let caps = if is_ds || model.is_empty() { None } else { self.caps.get(&model).cloned() };
            if let Some(c) = &caps {
                if !effort.is_empty() && !c.variants().contains(&effort) {
                    effort.clear();
                    changed = true;
                }
                let levels = c.levels();
                // myslenie wl./wyl. (warianty "thinking" / "none")
                if c.toggle {
                    let off = effort == "none";
                    let label = match (levels.is_empty(), effort.as_str()) {
                        (true, "thinking") => "myslenie: wl.",
                        (true, "") => "myslenie: domyslne",
                        (false, _) if !off => "myslenie: wl.",
                        _ => "myslenie: wyl.",
                    };
                    chip_room(ui, chip_width(ui, label, true));
                    egui::ComboBox::from_id_salt("cb_think")
                        .selected_text(chip_text(label))
                        .width(0.0)
                        .show_ui(ui, |ui| {
                            if levels.is_empty() {
                                for (v, name) in [("", "domyslne"), ("thinking", "wl."), ("none", "wyl.")] {
                                    if ui.selectable_value(&mut effort, v.to_string(), name).clicked() {
                                        changed = true;
                                    }
                                }
                            } else {
                                if ui.selectable_label(!off, "wl.").clicked() && off {
                                    effort.clear();
                                    changed = true;
                                }
                                if ui.selectable_label(off, "wyl.").clicked() && !off {
                                    effort = "none".into();
                                    changed = true;
                                }
                            }
                        })
                        .response
                        .on_hover_text("czy model mysli przed odpowiedzia");
                }
                // efort albo budzet tokenow myslenia (ukryty, gdy myslenie wylaczone)
                if !levels.is_empty() && !(c.toggle && effort == "none") {
                    let budget = c.efforts.is_empty();
                    let name = |v: &str| match c.budget_tokens(v) {
                        Some(t) => format!("{v} ({} tok)", fmt_tokens(t)),
                        None => v.to_string(),
                    };
                    let head = if budget { "budzet" } else { "effort" };
                    let label =
                        if effort.is_empty() { format!("{head}: domyslny") } else { format!("{head}: {}", name(&effort)) };
                    chip_room(ui, chip_width(ui, &label, true));
                    egui::ComboBox::from_id_salt("cb_effort")
                        .selected_text(chip_text(&label))
                        .width(0.0)
                        .show_ui(ui, |ui| {
                            if ui.selectable_value(&mut effort, String::new(), "domyslny").clicked() {
                                changed = true;
                            }
                            for l in &levels {
                                if ui.selectable_value(&mut effort, l.clone(), name(l)).clicked() {
                                    changed = true;
                                }
                            }
                        })
                        .response
                        .on_hover_text(if budget { "ile tokenow model moze przeznaczyc na myslenie" } else { "jak mocno model mysli" });
                }
            }
            // Silniki web: myslenie na stronie (DeepThink, Thinking...), jesli strona je ma
            if is_ds {
                let label = match web_thinking {
                    None => "myslenie: jak na stronie",
                    Some(true) => "myslenie: wl.",
                    Some(false) => "myslenie: wyl.",
                };
                chip_room(ui, chip_width(ui, label, true));
                egui::ComboBox::from_id_salt("cb_web_think")
                    .selected_text(chip_text(label))
                    .width(0.0)
                    .show_ui(ui, |ui| {
                        for (v, name) in [(None, "jak na stronie"), (Some(true), "wl."), (Some(false), "wyl.")] {
                            if ui.selectable_value(&mut web_thinking, v, name).clicked() {
                                changed = true;
                            }
                        }
                    })
                    .response
                    .on_hover_text("rozszerzenie przelacza tryb myslenia strony przed wyslaniem (gdy strona go ma)");
            }
            // --thinking: czy bloki rozumowania trafiaja do czatu
            if !is_ds {
                chip_room(ui, chip_width(ui, "pokaz myslenie", false));
                if ui
                    .selectable_label(show_thinking, chip_text("pokaz myslenie"))
                    .on_hover_text("bloki rozumowania modelu w czacie (opencode --thinking)")
                    .clicked()
                {
                    show_thinking = !show_thinking;
                    changed = true;
                }
            }
        });
        if engine != prev_engine {
            // zmiana silnika: pusta rozmowa zmienia sie w miejscu, inaczej otwiera sie nowa
            self.switch_engine(&engine);
        } else if changed {
            let c = self.cur_mut();
            c.model = model;
            c.effort = effort;
            c.show_thinking = show_thinking;
            c.web_thinking = web_thinking;
            c.mode = mode;
            c.agent = agent;
            self.remember_settings();
        }
        if stop_loop {
            let c = self.cur_mut();
            c.loop_state = None;
            c.status = "loop zatrzymany".into();
        }
    }

    /// Chipy kolejki nad polem wpisywania: tresc, "teraz", "edytuj", "x"; wznowienie po Stop.
    fn queue_chips(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        if self.cur().queue.is_empty() {
            return;
        }
        enum Act {
            Now(usize),
            Edit(usize),
            Drop(usize),
            Resume,
        }
        let mut act = None;
        let paused = self.cur().queue_paused;
        let items: Vec<String> = self.cur().queue.iter().map(|q| q.display.clone()).collect();
        egui::Frame::none()
            .fill(theme::BG_PANEL)
            .rounding(Rounding::same(12.0))
            .stroke(Stroke::new(1.0_f32, theme::BORDER))
            .inner_margin(egui::Margin::symmetric(10.0, 6.0))
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.spacing_mut().item_spacing.y = 2.0;
                ui.horizontal(|ui| {
                    let head = if paused {
                        format!("KOLEJKA ({}) · wstrzymana po Stop", items.len())
                    } else {
                        format!("KOLEJKA ({}) · pojdzie po biezacej odpowiedzi", items.len())
                    };
                    ui.label(RichText::new(head).size(10.5).strong().color(theme::TEXT_MUTED));
                    if paused {
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if ui.button(chip_text("wznow kolejke")).clicked() {
                                act = Some(Act::Resume);
                            }
                        });
                    }
                });
                for (i, d) in items.iter().enumerate() {
                    ui.horizontal(|ui| {
                        ui.label(RichText::new(format!("{}.", i + 1)).size(12.0).color(theme::ACCENT_HOVER));
                        let w = (ui.available_width() - 170.0).max(60.0);
                        let g = one_line_galley(ui, d, 13.0, theme::TEXT, w);
                        ui.label(g).on_hover_text(d);
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.spacing_mut().button_padding = Vec2::new(7.0, 2.0);
                            if ui.small_button("x").on_hover_text("usun z kolejki").clicked() {
                                act = Some(Act::Drop(i));
                            }
                            if ui.small_button("edytuj").on_hover_text("przenies do pola wpisywania").clicked() {
                                act = Some(Act::Edit(i));
                            }
                            if ui.small_button("teraz").on_hover_text("wyslij od razu (przerywa biezaca odpowiedz)").clicked() {
                                act = Some(Act::Now(i));
                            }
                        });
                    });
                }
            });
        ui.add_space(6.0);
        let opts = self.opts();
        match act {
            Some(Act::Now(i)) => self.cur_mut().send_now(i, &opts),
            Some(Act::Drop(i)) => {
                self.cur_mut().queue.remove(i);
            }
            Some(Act::Edit(i)) => {
                if let Some(q) = self.cur_mut().queue.remove(i) {
                    // tresc wraca do pola (z ewentualnym tym, co juz bylo wpisane), zalaczniki tez
                    let old = std::mem::take(&mut self.input);
                    self.input = if old.trim().is_empty() { q.text } else { format!("{}\n{old}", q.text) };
                    self.cur_mut().attachments.extend(q.attachments);
                    self.cursor_to_end(ctx);
                }
            }
            Some(Act::Resume) => {
                let c = self.cur_mut();
                c.queue_paused = false;
                c.pump(&opts);
            }
            None => {}
        }
    }

    pub(crate) fn input_bar(&mut self, ctx: &egui::Context) {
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

    pub(crate) fn input_column(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        if let Some(err) = self.cur().err_banner.clone() {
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
                self.cur_mut().err_banner = None;
            }
            ui.add_space(8.0);
        }

        // Zalaczniki czekajace na wyslanie (klik usuwa)
        if !self.cur().attachments.is_empty() {
            let mut remove: Option<usize> = None;
            ui.horizontal_wrapped(|ui| {
                for (i, a) in self.cur().attachments.iter().enumerate() {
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
                self.cur_mut().attachments.remove(i);
            }
            ui.add_space(4.0);
        }

        // Kolejka: wiadomosci wyslane w trakcie odpowiedzi (pojda po kolei)
        self.queue_chips(ui, ctx);

        // Podpowiedzi komend po wpisaniu "/"
        // wlasne komendy z plikow: odswiezane, gdy lista jest w uzyciu
        if self.input.starts_with('/') && self.cmds_at.elapsed() > std::time::Duration::from_secs(3) {
            self.reload_commands();
        }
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
                        let it = &self.slash_items[idx];
                        let r = slash_row(ui, &it.name, &it.args, &it.desc, k == self.slash_sel);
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
                let hint = if self.cur().busy {
                    "osmiorniczka pracuje... (Enter dodaje do kolejki)"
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
                                // Tab obsluguje aplikacja (agent / wybor komendy) - fokus nie ucieka do chipow
                                .lock_focus(true)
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
                // przycisk wyslij/stop przypiety z prawej, chipy zawijaja sie w pozostalym miejscu
                ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
                    let can_queue = !self.input.trim().is_empty();
                    if self.cur().busy && !can_queue {
                        if stop_button(ui, !self.cur().stopped)
                            .on_hover_text("Przerwij (Esc)")
                            .clicked()
                        {
                            self.cur_mut().stop();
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
                    ui.with_layout(Layout::left_to_right(Align::Center).with_main_wrap(true), |ui| {
                        ui.spacing_mut().item_spacing.y = 6.0;
                        self.controls_row(ui);
                    });
                });
            });

        ui.add_space(6.0);
        ui.horizontal(|ui| {
            let hint = if self.cur().busy {
                "Esc przerywa  ·  Enter dodaje do kolejki"
            } else {
                "Enter wysyla  ·  Shift+Enter nowa linia  ·  Tab agent  ·  / komendy"
            };
            let hint_col = theme::TEXT_MUTED.linear_multiply(0.75);
            let hint_w = ui.painter().layout_no_wrap(hint.to_string(), egui::FontId::proportional(11.0), hint_col).size().x;
            // status skracany wielokropkiem (pelny tekst w dymku), zeby nie wchodzil na podpowiedzi
            let room = (ui.available_width() - hint_w - 16.0).max(80.0);
            ui.allocate_ui_with_layout(egui::vec2(room, 16.0), Layout::left_to_right(Align::Center), |ui| {
                if self.cur().busy {
                    ui.add(egui::Spinner::new().size(11.0).color(theme::ACCENT));
                }
                let status = self.cur().status.clone();
                // suma tokenow/kosztu rozmowy i zajetosc okna kontekstu modelu
                let limit = self.caps.get(&self.cur().model).map_or(0, |c| c.context);
                let usage = self.cur().usage_line(limit);
                ui.add(egui::Label::new(RichText::new(&status).size(11.5).color(theme::TEXT_MUTED)).truncate())
                    .on_hover_text(&status);
                if let Some(u) = usage {
                    ui.add(
                        egui::Label::new(RichText::new(format!("·  {u}")).size(11.5).color(theme::TEXT_MUTED.linear_multiply(0.85)))
                            .truncate(),
                    )
                    .on_hover_text("suma tokenow (wejscie + wyjscie) i koszt tej rozmowy; kontekst = ile okna modelu zajmuje teraz rozmowa");
                }
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.label(RichText::new(hint).size(11.0).color(hint_col));
            });
        });
    }
}
