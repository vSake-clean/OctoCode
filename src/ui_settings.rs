//! Okno ustawien.

use crate::*;

impl OctoApp {
    pub(crate) fn settings_window(&mut self, ctx: &egui::Context) {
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
                // okno jest wysokie - przewijane, gdy nie miesci sie na ekranie
                egui::ScrollArea::vertical().max_height(ctx.screen_rect().height() - 120.0).show(ui, |ui| {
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
                if self.orchestra_settings(ui) {
                    self.persist();
                }
                ui.add_space(16.0);
                if self.fallback_settings(ui) {
                    self.persist();
                }
                ui.add_space(16.0);
                if self.instructions_settings(ui) {
                    self.persist();
                }
                ui.add_space(16.0);
                ui.horizontal(|ui| {
                    let ok = std::path::Path::new(self.cwd_edit.trim()).is_dir();
                    if accent_button(ui, "Zapisz", false).clicked() && ok {
                        let d = self.cwd_edit.clone();
                        self.change_cwd(d); // nowy katalog = inne sesje
                        self.show_settings = false;
                    }
                    ui.label(
                        RichText::new("silniki: opencode CLI / DeepSeek, Qwen, Z.ai, ChatGPT, Kimi w przegladarce (bez API)")
                            .size(11.0)
                            .color(theme::TEXT_MUTED),
                    );
                });
                });
            });
        if !open {
            self.octo_edit = None; // przy nastepnym otwarciu wczytaj plik od nowa
        }
        self.show_settings = open;
    }

    /// Orkiestracja: silnik subagentow, planer, recenzent, rundy i silniki dostepne dla agentow.
    fn orchestra_settings(&mut self, ui: &mut egui::Ui) -> bool {
        let mut changed = false;
        let models = self.models.clone();
        ui.label(RichText::new("Orkiestracja").strong());
        ui.label(
            RichText::new("tryb wybierasz chipem „tryb:” albo /tryb; agenci zlecaja prace blokami ```subagent i ```ask")
                .size(11.5)
                .color(theme::TEXT_MUTED),
        );
        ui.add_space(6.0);
        egui::Grid::new("orchestra_grid").num_columns(2).spacing([10.0, 6.0]).show(ui, |ui| {
            ui.label("subagenci");
            changed |= engine_pick(ui, "set_sub", &mut self.sub_engine, "ten sam silnik co rozmowa", &models);
            ui.end_row();
            ui.label("planer");
            changed |= engine_pick(ui, "set_planner", &mut self.planner, "silnik rozmowy", &models);
            ui.end_row();
            ui.label("recenzent");
            changed |= engine_pick(ui, "set_reviewer", &mut self.reviewer, "bez recenzji", &models);
            ui.end_row();
            ui.label("rundy poprawek");
            changed |= ui
                .add_enabled(!self.reviewer.is_empty(), egui::Slider::new(&mut self.review_rounds, 1..=5))
                .on_hover_text("ile razy recenzent moze odeslac poprawki wykonawcy")
                .changed();
            ui.end_row();
        });
        ui.add_space(6.0);
        ui.label(RichText::new("silniki, ktore agenci moga wywolywac").size(12.0));
        ui.horizontal_wrapped(|ui| {
            let names = std::iter::once(("opencode", "opencode")).chain(web::SITES.iter().map(|s| (s.key, s.name)));
            for (key, name) in names {
                let mut on = self.engines.iter().any(|e| e == key);
                if ui.checkbox(&mut on, name).changed() {
                    if on {
                        self.engines.push(key.to_string());
                    } else if self.engines.len() > 1 {
                        self.engines.retain(|e| e != key);
                    }
                    changed = true;
                }
            }
        });
        changed
    }
}

impl OctoApp {
    /// Wlasne instrukcje (OCTO.md jak CLAUDE.md) i sejf Obsidian.
    fn instructions_settings(&mut self, ui: &mut egui::Ui) -> bool {
        let mut changed = false;
        let global = custom::global_instructions();
        ui.label(RichText::new("Instrukcje").strong());
        ui.label(
            RichText::new(format!(
                "jak CLAUDE.md: kazdy agent (takze subagenci) dostaje {} i OCTO.md z katalogu projektu; strony web takze AGENTS.md / CLAUDE.md",
                custom::tilde(&global)
            ))
            .size(11.5)
            .color(theme::TEXT_MUTED),
        );
        ui.add_space(4.0);
        let text = self.octo_edit.get_or_insert_with(|| std::fs::read_to_string(&global).unwrap_or_default());
        ui.add(
            egui::TextEdit::multiline(text)
                .hint_text("np. Odpowiadaj po polsku. Przed commitem uruchom testy.")
                .desired_rows(4)
                .desired_width(f32::INFINITY)
                .font(egui::FontId::monospace(12.5)),
        );
        let mut msg: Option<String> = None;
        ui.horizontal(|ui| {
            if ui.button("Zapisz instrukcje").clicked() {
                let body = self.octo_edit.clone().unwrap_or_default();
                let res = global
                    .parent()
                    .map_or(Ok(()), std::fs::create_dir_all)
                    .and_then(|_| std::fs::write(&global, body));
                msg = Some(match res {
                    Ok(()) => format!("zapisano {}", custom::tilde(&global)),
                    Err(e) => format!("nie zapisano instrukcji: {e}"),
                });
            }
            let proj = std::path::Path::new(&self.cwd).join("OCTO.md");
            let label = if proj.is_file() { "otworz OCTO.md projektu" } else { "utworz OCTO.md projektu" };
            if ui.button(label).on_hover_text(proj.display().to_string()).clicked() {
                if !proj.exists() {
                    let _ = std::fs::write(&proj, "# Instrukcje dla agentow AI\n\n");
                }
                let _ = std::process::Command::new("xdg-open").arg(&proj).spawn();
                msg = Some(format!("otwieram {}", custom::tilde(&proj)));
            }
        });
        if let Some(m) = msg {
            self.say(m);
        }
        ui.add_space(12.0);
        ui.horizontal(|ui| {
            ui.label(RichText::new("Sejf Obsidian").strong());
            changed |= ui.checkbox(&mut self.vault_on, "wlaczony").on_hover_text("/sejf on|off|sciezka").changed();
        });
        ui.label(
            RichText::new("agenci szukaja w nim wiedzy (grep, find), tworza notatki z frontmatter i [[linkami]], uzupelniaja je bez nadpisywania; .obsidian/ nietykalny")
                .size(11.5)
                .color(theme::TEXT_MUTED),
        );
        ui.add_enabled_ui(self.vault_on, |ui| {
            changed |= ui
                .add(egui::TextEdit::singleline(&mut self.vault_path).desired_width(f32::INFINITY))
                .changed();
        });
        let p = std::path::Path::new(self.vault_path.trim());
        if self.vault_on && !p.is_dir() {
            ui.label(RichText::new("taki katalog nie istnieje").size(11.5).color(Color32::from_rgb(0xFF, 0x8A, 0x8A)));
        } else if self.vault_on && !p.join(".obsidian").is_dir() {
            ui.label(RichText::new("brak .obsidian/ - to na pewno sejf Obsidian?").size(11.5).color(theme::TEXT_MUTED));
        }
        ui.add_space(12.0);
        let mut on = self.memory_on;
        if ui.checkbox(&mut on, "Pamiec projektu (.octocode/)").on_hover_text("/pamiec wl|wyl").changed() {
            self.set_memory(on);
            changed = true;
        }
        changed
    }

    /// Zmiana modelu lub silnika po bledach: lancuch zapasowy i progi.
    fn fallback_settings(&mut self, ui: &mut egui::Ui) -> bool {
        let mut changed = false;
        let models = self.models.clone();
        ui.horizontal(|ui| {
            ui.label(RichText::new("Zmiana silnika po bledach").strong());
            changed |= ui.checkbox(&mut self.fallback_on, "wlaczona").on_hover_text("/fallback on|off").changed();
        });
        ui.label(
            RichText::new("blad bez szans (limit, brak dostepu) albo wyczerpane ponowienia, albo AI sie zapetla: nastepny silnik z listy przejmuje zadanie")
                .size(11.5)
                .color(theme::TEXT_MUTED),
        );
        ui.add_space(6.0);
        ui.add_enabled_ui(self.fallback_on, |ui| {
            let mut remove = None;
            let mut up = None;
            for (i, s) in self.fallback.iter().enumerate() {
                ui.horizontal(|ui| {
                    let label = EngineSpec::parse(s).map_or_else(|| s.clone(), |e| e.label());
                    ui.label(RichText::new(format!("{}. {label}", i + 1)).size(13.0));
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        if ui.small_button("x").on_hover_text("usun z listy").clicked() {
                            remove = Some(i);
                        }
                        if i > 0 && ui.small_button("^").on_hover_text("wyzej").clicked() {
                            up = Some(i);
                        }
                    });
                });
            }
            if let Some(i) = remove {
                self.fallback.remove(i);
                changed = true;
            }
            if let Some(i) = up {
                self.fallback.swap(i, i - 1);
                changed = true;
            }
            let mut add = String::new();
            ui.horizontal(|ui| {
                ui.label("dodaj");
                if engine_pick(ui, "fb_add", &mut add, "wybierz silnik...", &models) && !add.is_empty() {
                    if !self.fallback.contains(&add) {
                        self.fallback.push(add.clone());
                        changed = true;
                    }
                }
            });
            egui::Grid::new("fb_grid").num_columns(2).spacing([10.0, 6.0]).show(ui, |ui| {
                ui.label("ponowienia");
                changed |= ui
                    .add(egui::Slider::new(&mut self.fb_retries, 0..=5))
                    .on_hover_text("ile razy ponowic na tym samym silniku po przejsciowym bledzie")
                    .changed();
                ui.end_row();
                ui.label("zapetlenie po");
                changed |= ui
                    .add(egui::Slider::new(&mut self.fb_streak, 2..=20).suffix(" bledach"))
                    .on_hover_text("tyle nieudanych komend/narzedzi z rzedu (albo ta sama komenda z tym samym bledem 3 razy)")
                    .changed();
                ui.end_row();
            });
        });
        changed
    }
}

/// Wybor silnika: puste (opis `none`), opencode z domyslnym modelem, strona web albo model opencode.
fn engine_pick(ui: &mut egui::Ui, id: &str, value: &mut String, none: &str, models: &[String]) -> bool {
    let mut changed = false;
    let label = if value.is_empty() {
        none.to_string()
    } else {
        EngineSpec::parse(value).map_or_else(|| value.clone(), |s| s.label())
    };
    egui::ComboBox::from_id_salt(id).selected_text(label).width(240.0).height(320.0).show_ui(ui, |ui| {
        ui.set_min_width(240.0);
        changed |= ui.selectable_value(value, String::new(), none).clicked();
        changed |= ui.selectable_value(value, "opencode".to_string(), "opencode (domyslny model)").clicked();
        for s in &web::SITES {
            changed |= ui.selectable_value(value, s.key.to_string(), format!("{} (przegladarka)", s.name)).clicked();
        }
        if !models.is_empty() {
            ui.separator();
            for m in models {
                changed |= ui.selectable_value(value, m.clone(), short_model(m)).on_hover_text(m).clicked();
            }
        }
    });
    changed
}
