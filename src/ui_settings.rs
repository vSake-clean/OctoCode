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
}
