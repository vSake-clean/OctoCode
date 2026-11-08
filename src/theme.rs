//! Fioletowy motyw OctoCode + rysowana osmiorniczka (maskotka).

use egui::{Color32, Pos2, Rect, Rounding, Stroke, Vec2};

// Paleta - normalny ciemny motyw (neutralne szarosci, akcent fioletowy jak maskotka).
pub const BG_DEEP: Color32 = Color32::from_rgb(0x17, 0x17, 0x1A); // tlo glowne
pub const BG_PANEL: Color32 = Color32::from_rgb(0x1E, 0x1E, 0x22); // panele
pub const BG_SIDEBAR: Color32 = Color32::from_rgb(0x14, 0x14, 0x16);
pub const BG_INPUT: Color32 = Color32::from_rgb(0x26, 0x26, 0x2C);
pub const BUBBLE_USER: Color32 = Color32::from_rgb(0x2E, 0x2E, 0x36);
pub const BUBBLE_ASSIST: Color32 = Color32::from_rgb(0x20, 0x20, 0x24);
pub const ACCENT: Color32 = Color32::from_rgb(0x8E, 0x4C, 0xFF); // akcent (kolor maskotki)
pub const ACCENT_DIM: Color32 = Color32::from_rgb(0x6E, 0x39, 0xCC);
pub const TEXT: Color32 = Color32::from_rgb(0xE6, 0xE6, 0xE8);
pub const TEXT_MUTED: Color32 = Color32::from_rgb(0x97, 0x97, 0x9F);
pub const CODE_BG: Color32 = Color32::from_rgb(0x12, 0x12, 0x14);
pub const OK: Color32 = Color32::from_rgb(0x6E, 0xE7, 0xB7);

/// Zastosuj globalny styl.
pub fn apply(ctx: &egui::Context) {
    let mut style = (*ctx.style()).clone();
    let mut v = egui::Visuals::dark();

    v.panel_fill = BG_DEEP;
    v.window_fill = BG_PANEL;
    v.extreme_bg_color = BG_INPUT;
    v.faint_bg_color = BG_PANEL;
    v.override_text_color = Some(TEXT);
    v.hyperlink_color = ACCENT;
    v.selection.bg_fill = ACCENT_DIM.linear_multiply(0.5);
    v.selection.stroke = Stroke::new(1.0_f32, ACCENT);

    v.widgets.noninteractive.bg_fill = BG_PANEL;
    v.widgets.inactive.bg_fill = BG_INPUT;
    v.widgets.inactive.weak_bg_fill = BG_INPUT;
    v.widgets.hovered.bg_fill = ACCENT_DIM;
    v.widgets.active.bg_fill = ACCENT;
    v.widgets.inactive.rounding = 10.0.into();
    v.widgets.hovered.rounding = 10.0.into();
    v.widgets.active.rounding = 10.0.into();
    v.widgets.hovered.bg_stroke = Stroke::new(1.0_f32, ACCENT);

    style.visuals = v;
    style.spacing.item_spacing = Vec2::new(8.0, 8.0);
    style.spacing.button_padding = Vec2::new(12.0, 7.0);
    style.spacing.window_margin = 10.0.into();

    use egui::{FontFamily::Proportional, FontId, TextStyle};
    style.text_styles = [
        (TextStyle::Heading, FontId::new(22.0, Proportional)),
        (TextStyle::Body, FontId::new(15.0, Proportional)),
        (TextStyle::Button, FontId::new(15.0, Proportional)),
        (TextStyle::Small, FontId::new(12.0, Proportional)),
        (
            TextStyle::Monospace,
            FontId::new(13.5, egui::FontFamily::Monospace),
        ),
    ]
    .into();

    ctx.set_style(style);
}

/// Maskotka OctoCode - dokladny sprite PIXEL ART 12x8.
/// `#` = cialo (#8E4CFF), `@` = oko (czarne), `$` = eye2 (biale), `.` = nic.
/// Plaskie kolory, ostre piksele, bez gradientu.
pub fn draw_octopus(painter: &egui::Painter, center: Pos2, size: f32, _color: Color32, _wiggle: f32) {
    const PAT: [&str; 8] = [
        "...######...",
        "..########..",
        "..#$@##$@#..",
        "..#@@##@@#..",
        "..########..",
        ".##########.",
        "#.#.#..#.#.#",
        "#.#.#..#.#.#",
    ];
    let cols = 12.0_f32;
    let rows = 8.0_f32;
    let px = (size / rows).max(1.0);

    let body = Color32::from_rgb(0x8E, 0x4C, 0xFF);
    let eye = Color32::from_rgb(0x00, 0x00, 0x00);
    let eye2 = Color32::from_rgb(0xFF, 0xFF, 0xFF);

    // Origin wyrownany do pelnych pikseli ekranu.
    let ox = (center.x - (cols * px) / 2.0).round();
    let oy = (center.y - (rows * px) / 2.0).round();
    // Krawedzie kafelkow zaokraglone do liczb calkowitych - sasiednie komorki
    // dziela DOKLADNIE te sama krawedz, wiec nie ma szczelin (dziur) miedzy pikselami.
    let xedge = |c: i32| (ox + c as f32 * px).round();
    let yedge = |r: i32| (oy + r as f32 * px).round();

    for (ry, line) in PAT.iter().enumerate() {
        for (cx, ch) in line.chars().enumerate() {
            let col = match ch {
                '#' => body,
                '@' => eye,
                '$' => eye2,
                _ => continue,
            };
            let x0 = xedge(cx as i32);
            let x1 = xedge(cx as i32 + 1);
            let y0 = yedge(ry as i32);
            let y1 = yedge(ry as i32 + 1);
            // Minimalne nachodzenie (0.5 px) zakrywa pierzaste brzegi AA - zero dziur.
            let rect = Rect::from_min_max(Pos2::new(x0, y0), Pos2::new(x1, y1)).expand(0.5);
            painter.rect_filled(rect, Rounding::ZERO, col);
        }
    }
}
