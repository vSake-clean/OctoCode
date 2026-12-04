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
