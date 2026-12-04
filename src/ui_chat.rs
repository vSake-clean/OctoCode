//! Obszar czatu: wiadomosci, myslenie, narzedzia.

use crate::*;

impl OctoApp {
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
                                let thinking =
                                    busy && i == n - 1 && m.role == Role::Assistant;
                                draw_message(ui, egui::Id::new(("msg", uid, i)), m, thinking);
                                ui.add_space(14.0);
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

pub(crate) fn draw_message(ui: &mut egui::Ui, id: egui::Id, m: &Message, thinking: bool) {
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

/// Chipy narzedzi; klik rozwija szczegoly (komenda, diff, wynik).
pub(crate) fn tools_section(ui: &mut egui::Ui, tools: &[ToolChip], id: egui::Id) {
    let mut open_list = Vec::new();
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
        // klik w wezel drzewa zadan: rozwin ten chip i przewin do niego
        let focus_key = egui::Id::new(FOCUS_TOOL);
        let focus: Option<String> = ui.data(|d| d.get_temp(focus_key));
        for (ti, tc) in tools.iter().enumerate() {
            let key = id.with(("tool", ti));
            let hit = focus.as_deref() == Some(tc.id.as_str());
            if hit {
                ui.data_mut(|d| {
                    d.insert_temp(key, true);
                    d.remove::<String>(focus_key);
                });
            }
            let open: bool = ui.data(|d| d.get_temp(key)).unwrap_or(false);
            let resp = tool_chip(ui, tc, open);
            if hit {
                resp.scroll_to_me(Some(egui::Align::Center));
            }
            if resp.clicked() {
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
    truncate(&s, 38)
}

pub(crate) fn tool_chip(ui: &mut egui::Ui, tc: &ToolChip, open: bool) -> egui::Response {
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

pub(crate) fn thinking_dots(ui: &egui::Ui) -> String {
    let t = ui.input(|i| i.time);
    let n = ((t * 2.0) as usize) % 4;
    ".".repeat(n)
}
