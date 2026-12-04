//! Widgety pomocnicze (przyciski, wiersze list, chipy).

use crate::*;

pub(crate) fn accent_button(ui: &mut egui::Ui, label: &str, full: bool) -> egui::Response {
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
pub(crate) fn list_row(ui: &mut egui::Ui, title: &str, selected: bool, height: f32) -> egui::Response {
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

pub(crate) fn one_line_galley(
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
pub(crate) fn suggestion_card(ui: &mut egui::Ui, title: &str, sub: &str, w: f32) -> egui::Response {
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
pub(crate) fn send_button(ui: &mut egui::Ui, enabled: bool) -> egui::Response {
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
pub(crate) fn stop_button(ui: &mut egui::Ui, enabled: bool) -> egui::Response {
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

pub(crate) fn chip_text(s: &str) -> RichText {
    RichText::new(s).size(12.5).color(theme::TEXT)
}

/// W zawijanym rzedzie chipow: nowa linia, gdy chip o szerokosci `w` sie nie zmiesci
/// (ComboBox i przyciski same nie zawijaja sie w egui).
pub(crate) fn chip_room(ui: &mut egui::Ui, w: f32) {
    // available_width() w zawijanym ukladzie to szerokosc calego wiersza - liczy sie reszta biezacego
    if ui.available_size_before_wrap().x < w {
        ui.end_row();
    }
}

/// Szerokosc chipa z podpisem: tekst + marginesy (+ strzalka ComboBoxa).
pub(crate) fn chip_width(ui: &egui::Ui, label: &str, combo: bool) -> f32 {
    let text = ui.fonts(|f| {
        f.layout_no_wrap(label.to_string(), egui::FontId::proportional(12.5), theme::TEXT).size().x
    });
    let pad = ui.spacing().button_padding.x * 2.0 + ui.spacing().item_spacing.x;
    text + pad + if combo { ui.spacing().icon_width + ui.spacing().icon_spacing + 4.0 } else { 0.0 }
}


/// Wiersz podpowiedzi komendy: nazwa (akcent), argumenty i opis (przygaszone).
pub(crate) fn slash_row(ui: &mut egui::Ui, name: &str, args: &str, desc: &str, selected: bool) -> egui::Response {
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

/// Wiersz listy z opcjonalna kropka statusu po prawej i (gdy `closable`) krzyzykiem
/// widocznym pod kursorem. Zwraca (odpowiedz wiersza, czy kliknieto krzyzyk).
pub(crate) fn list_row_ext(
    ui: &mut egui::Ui,
    title: &str,
    selected: bool,
    height: f32,
    mark: Option<Color32>,
    closable: bool,
) -> (egui::Response, bool) {
    let w = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, height), egui::Sense::click());
    let hovered = resp.hovered();
    let fill = if selected {
        theme::BG_INPUT
    } else if hovered {
        theme::BG_PANEL
    } else {
        Color32::TRANSPARENT
    };
    let painter = ui.painter();
    painter.rect_filled(rect, Rounding::same(8.0), fill);
    if selected {
        let bar = egui::Rect::from_min_size(egui::pos2(rect.left(), rect.center().y - 8.0), Vec2::new(3.0, 16.0));
        painter.rect_filled(bar, Rounding::same(1.5), theme::ACCENT);
    }
    let right = egui::Rect::from_center_size(egui::pos2(rect.right() - 14.0, rect.center().y), Vec2::splat(18.0));
    let show_x = closable && hovered;
    let mut x_clicked = false;
    if show_x {
        let over = ui.input(|i| i.pointer.hover_pos()).map_or(false, |p| right.contains(p));
        if over {
            painter.rect_filled(right, Rounding::same(5.0), theme::HOVER);
        }
        let c = right.center();
        let st = Stroke::new(1.5_f32, if over { theme::TEXT } else { theme::TEXT_MUTED });
        painter.line_segment([c + Vec2::new(-4.0, -4.0), c + Vec2::new(4.0, 4.0)], st);
        painter.line_segment([c + Vec2::new(4.0, -4.0), c + Vec2::new(-4.0, 4.0)], st);
        x_clicked = resp.clicked() && over;
    } else if let Some(col) = mark {
        painter.circle_filled(right.center(), 3.5, col);
    }
    let color = if selected || hovered { theme::TEXT } else { theme::TEXT.linear_multiply(0.82) };
    let reserve = if mark.is_some() || closable { 46.0 } else { 24.0 };
    let galley = one_line_galley(ui, title, 13.5, color, w - reserve);
    let pos = egui::pos2(rect.left() + 12.0, rect.center().y - galley.size().y / 2.0);
    ui.painter().galley(pos, galley, color);
    (resp.on_hover_cursor(egui::CursorIcon::PointingHand), x_clicked)
}
