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
pub const BORDER: Color32 = Color32::from_rgb(0x2A, 0x2A, 0x31); // subtelne linie
pub const HOVER: Color32 = Color32::from_rgb(0x2C, 0x2C, 0x34); // tlo pod kursorem
pub const ACCENT_HOVER: Color32 = Color32::from_rgb(0x9E, 0x63, 0xFF);

/// Zastosuj globalny styl.
/// Dolacza systemowe czcionki jako zapasowe (strzalki, ptaszki, ramki, symbole matematyczne),
/// ktorych nie ma we wbudowanych czcionkach egui. Brak pliku = po prostu pomijamy.
fn load_fallback_fonts(ctx: &egui::Context) {
    let mut fonts = egui::FontDefinitions::default();
    let candidates: [(&str, &[&str], bool); 4] = [
        ("fb_sans", &["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/TTF/DejaVuSans.ttf"], false),
        ("fb_mono", &["/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "/usr/share/fonts/TTF/DejaVuSansMono.ttf"], true),
        ("fb_math", &["/usr/share/fonts/truetype/noto/NotoSansMath-Regular.ttf"], false),
        ("fb_sym", &["/usr/share/fonts/truetype/noto/NotoSansSymbols2-Regular.ttf", "/usr/share/fonts/truetype/noto/NotoSansSymbols-Regular.ttf"], false),
    ];
    for (name, paths, mono_only) in candidates {
        let Some(bytes) = paths.iter().find_map(|p| std::fs::read(p).ok()) else { continue };
        fonts.font_data.insert(name.to_string(), egui::FontData::from_owned(bytes));
        let fams: &[egui::FontFamily] = if mono_only {
            &[egui::FontFamily::Monospace]
        } else {
            &[egui::FontFamily::Proportional, egui::FontFamily::Monospace]
        };
        for f in fams {
            if let Some(list) = fonts.families.get_mut(f) {
                list.push(name.to_string());
            }
        }
    }
    ctx.set_fonts(fonts);
}

pub fn apply(ctx: &egui::Context) {
    load_fallback_fonts(ctx);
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

    v.window_stroke = Stroke::new(1.0_f32, BORDER);
    v.window_rounding = 12.0.into();
    v.menu_rounding = 10.0.into();

    // noninteractive.bg_stroke = linie paneli i separatory -> subtelne
    v.widgets.noninteractive.bg_fill = BG_PANEL;
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0_f32, BORDER);
    v.widgets.inactive.bg_fill = BG_INPUT;
    v.widgets.inactive.weak_bg_fill = BG_INPUT;
    v.widgets.inactive.bg_stroke = Stroke::new(1.0_f32, BORDER);
    // hover: jasniejsza szarosc + fioletowa ramka (zamiast calego fioletu)
    v.widgets.hovered.bg_fill = HOVER;
    v.widgets.hovered.weak_bg_fill = HOVER;
    v.widgets.hovered.bg_stroke = Stroke::new(1.0_f32, ACCENT_DIM);
    v.widgets.hovered.fg_stroke = Stroke::new(1.5_f32, TEXT);
    v.widgets.active.bg_fill = ACCENT_DIM;
    v.widgets.active.weak_bg_fill = ACCENT_DIM;
    v.widgets.open.weak_bg_fill = HOVER;
    v.widgets.open.bg_stroke = Stroke::new(1.0_f32, ACCENT);
    for w in [
        &mut v.widgets.noninteractive,
        &mut v.widgets.inactive,
        &mut v.widgets.hovered,
        &mut v.widgets.active,
        &mut v.widgets.open,
    ] {
        w.rounding = 8.0.into();
        w.expansion = 0.0;
    }

    style.visuals = v;
    style.spacing.item_spacing = Vec2::new(8.0, 8.0);
    style.spacing.button_padding = Vec2::new(12.0, 7.0);
    style.spacing.window_margin = 10.0.into();
    style.spacing.interact_size.y = 28.0;
    style.spacing.menu_margin = 6.0.into();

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

// ================= MASKOTKA =================
// Dokladny sprite PIXEL ART 12x8 (plaskie kolory, ostre piksele, bez gradientu).
// `#` = cialo, `@` = oko (czarne), `$` = eye2 (biale), `!` = macka (rysowana osobno,
// zeby mogla sie ruszac; w spoczynku wyglada identycznie jak cialo).
// Kazdy agent ma swoj stan: plan = okulary, build = mlotek, nyx = rozki + zle oczy.
// Animacje przejsc sa przeniesione 1:1 ze skryptow HTML (te same klatki i czasy).

pub const PAT: [&str; 8] = [
    "...######...",
    "..########..",
    "..#$@##$@#..",
    "..#@@##@@#..",
    "..########..",
    ".#########!.",
    "#.#.#..#.#.!",
    "#.#.#..#.#.!",
];
/// Zla twarz (nyx) - nadpisuje rzedy 1-3. B = brew, R = czerwone oko, r = ciemnoczerwone.
const EVIL_FACE: [&str; 3] = ["..#B####B#..", "..#RB##BR#..", "..#rR##Rr#.."];
/// Okulary 10x4: G = oprawka, L = szklo.
const GLASSES: [&str; 4] = ["GGGGGGGGGG", ".GLLGGLLG.", ".GLLGGLLG.", "..GG..GG.."];
/// Rozki 6x2 (lewy gorny rog w kolumnie 3).
const HORNS: [&str; 2] = ["H....H", "hH..Hh"];
const STAR: [&str; 3] = [".*.", "***", ".*."];

const C_BODY: Color32 = Color32::from_rgb(0x8E, 0x4C, 0xFF);
const C_BODY_EVIL: Color32 = Color32::from_rgb(0x3E, 0x1A, 0x78);
const C_EYE: Color32 = Color32::from_rgb(0x00, 0x00, 0x00);
const C_EYE2: Color32 = Color32::from_rgb(0xFF, 0xFF, 0xFF);
const C_FRAME: Color32 = Color32::from_rgb(0x1D, 0x1B, 0x2E);
const C_HANDLE: Color32 = Color32::from_rgb(0x8B, 0x5A, 0x2B);
const C_HEAD: Color32 = Color32::from_rgb(0x6B, 0x72, 0x80);
const C_HEAD_L: Color32 = Color32::from_rgb(0x9C, 0xA3, 0xAF);
const C_BRICK: Color32 = Color32::from_rgb(0xD9, 0x57, 0x2B);
const C_BRICK_D: Color32 = Color32::from_rgb(0xB8, 0x44, 0x1F);
const C_YELLOW: Color32 = Color32::from_rgb(0xFF, 0xD2, 0x3F);
const C_RED: Color32 = Color32::from_rgb(0xFF, 0x2E, 0x3E);
const C_RED_D: Color32 = Color32::from_rgb(0xB3, 0x00, 0x1B);
const C_BROW: Color32 = Color32::from_rgb(0x0B, 0x0B, 0x10);
const C_HORN: Color32 = Color32::from_rgb(0xE0, 0x26, 0x3B);
const C_HORN_D: Color32 = Color32::from_rgb(0x9E, 0x13, 0x24);
const C_SPARK_RED: Color32 = Color32::from_rgb(0xFF, 0x3B, 0x3B);

type Pt = (i32, i32);
const ROOT: Pt = (10, 5);
const REST: [Pt; 3] = [(10, 5), (11, 6), (11, 7)];
const CURL_1: [Pt; 3] = [ROOT, (11, 5), (12, 4)];
const CURL_2: [Pt; 3] = [ROOT, (11, 4), (12, 3)];
const BEHIND_A: [Pt; 4] = [ROOT, (11, 4), (10, 3), (9, 3)];
const BEHIND_B: [Pt; 4] = [ROOT, (11, 4), (10, 4), (9, 4)];
const BRICK_X: i32 = 14;

/// Ktora animacje odtworzyc.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Anim {
    Plan,
    Build,
    Nyx,
    PlanToBuild,
    BuildToPlan,
    NyxToPlan,
    PlanToNyx,
    BuildToNyx,
    NyxToBuild,
}

/// Animacja dla zmiany agenta `prev` -> `next`.
pub fn anim_for(prev: &str, next: &str) -> Anim {
    match (prev, next) {
        ("plan", "build") => Anim::PlanToBuild,
        ("build", "plan") => Anim::BuildToPlan,
        ("nyx", "plan") => Anim::NyxToPlan,
        ("plan", "nyx") => Anim::PlanToNyx,
        ("build", "nyx") => Anim::BuildToNyx,
        ("nyx", "build") => Anim::NyxToBuild,
        (_, "plan") => Anim::Plan,
        (_, "build") => Anim::Build,
        _ => Anim::Nyx,
    }
}

/// Dlugosc animacji (s) - po niej maskotka zostaje w stanie koncowym.
#[allow(dead_code)]
pub fn anim_len(a: Anim) -> f32 {
    let s = script(a);
    s.end + 0.8 // + efekty rownolegle (podskok, iskry)
}

#[derive(Clone)]
struct Pose {
    tent: Vec<Pt>,
    tent_z: u8,
    glasses: Option<i32>,
    glasses_z: u8,
    shine: Option<usize>,
    hammer: Vec<(i32, i32, Color32)>,
    hammer_z: u8,
    horns: Option<i32>,
    horns_z: u8,
    bricks: Vec<(i32, usize)>,
    falling: Option<(i32, usize)>,
    dx: f32,
    dy: f32,
    eyes_closed: bool,
    evil: bool,
}

impl Default for Pose {
    fn default() -> Self {
        Pose {
            tent: REST.to_vec(),
            tent_z: 4,
            glasses: None,
            glasses_z: 1,
            shine: None,
            hammer: Vec::new(),
            hammer_z: 1,
            horns: None,
            horns_z: 1,
            bricks: Vec::new(),
            falling: None,
            dx: 0.0,
            dy: 0.0,
            eyes_closed: false,
            evil: false,
        }
    }
}

/// Efekty rownolegle (w JS: wywolania bez await / animacje CSS).
enum Fx {
    Hop(f32),
    Star(f32, usize),
    /// iskry z polowkowych pikseli: (start, klatki (czas, punkty), kolor)
    Sparks(f32, Vec<(f32, Vec<(f32, f32)>)>, Color32),
    /// przejscie koloru ciala (start, czas trwania) do stanu `pose.evil`
    Fade(f32, f32),
}

struct Script {
    frames: Vec<(f32, Pose)>,
    fx: Vec<Fx>,
    end: f32,
}

/// Builder odwzorowujacy `await sleep(ms)` ze skryptow JS.
struct B {
    frames: Vec<(f32, Pose)>,
    fx: Vec<Fx>,
    cur: Pose,
    t: f32,
}

impl B {
    fn new(cur: Pose) -> Self {
        B { frames: Vec::new(), fx: Vec::new(), cur, t: 0.0 }
    }
    fn hold(&mut self, ms: f32) {
        self.frames.push((self.t, self.cur.clone()));
        self.t += ms / 1000.0;
    }
    fn tent(&mut self, p: &[Pt]) {
        self.cur.tent = p.to_vec();
    }
    fn blink(&mut self) {
        self.cur.eyes_closed = true;
        self.hold(140.0);
        self.cur.eyes_closed = false;
    }
    fn fx(&mut self, f: Fx) {
        self.fx.push(f);
    }
    /// grzebie za plecami (6 klatek, drganie na boki)
    fn rummage(&mut self) {
        for i in 0..6 {
            let odd = i % 2 == 1;
            self.tent(if odd { &BEHIND_A } else { &BEHIND_B });
            self.cur.dx = if odd { 0.15 } else { -0.15 };
            self.hold(100.0);
        }
        self.cur.dx = 0.0;
    }
    /// wyciaga mlotek zza glowy i przenosi go przed siebie, w gore
    fn pull_hammer(&mut self) {
        let rise: [(&[Pt], Pt); 4] = [
            (&[ROOT, (9, 5)], (9, 5)),
            (&[ROOT, (10, 4), (9, 4)], (9, 4)),
            (&[ROOT, (10, 4), (10, 3), (9, 3)], (9, 3)),
            (&[ROOT, (10, 4), (10, 3), (10, 2), (9, 2)], (9, 2)),
        ];
        for (path, (tx, ty)) in rise {
            self.tent(path);
            self.cur.hammer = hammer_up(tx, ty);
            self.hold(130.0);
        }
        self.hold(250.0);
        self.cur.hammer_z = 5;
        self.cur.tent_z = 5;
        self.tent(&[ROOT, (11, 4), (11, 3), (11, 2)]);
        self.cur.hammer = hammer_up(11, 2);
        self.hold(150.0);
        self.tent(&CURL_2);
        self.cur.hammer = hammer_up(12, 3);
    }
    /// zdejmuje okulary do gory i chowa je za plecy
    fn take_off_glasses(&mut self) {
        for f in [&CURL_1, &CURL_2] {
            self.tent(f);
            self.hold(140.0);
        }
        self.cur.tent = hold_path(1);
        self.hold(300.0);
        for y in (-3..=0).rev() {
            self.cur.glasses = Some(y);
            self.cur.tent = hold_path(y);
            self.hold(130.0);
        }
        self.hold(200.0);
        self.cur.glasses_z = 1;
        self.cur.tent_z = 2;
        self.hold(150.0);
        for y in -2..=2 {
            self.cur.glasses = Some(y);
            self.cur.tent = hold_path(y);
            self.hold(120.0);
        }
        self.tent(&BEHIND_A);
        self.cur.glasses = None;
        self.hold(250.0);
    }
    /// zdejmuje rozki do gory i chowa je za plecy
    fn take_off_horns(&mut self) {
        for f in [&CURL_1, &CURL_2] {
            self.tent(f);
            self.hold(140.0);
        }
        self.cur.tent = hold_horns(-2);
        self.hold(300.0);
        for y in (-5..=-3).rev() {
            self.cur.horns = Some(y);
            self.cur.tent = hold_horns(y);
            self.hold(150.0);
        }
        self.hold(200.0);
        self.cur.horns_z = 1;
        self.cur.tent_z = 2;
        for y in -4..=2 {
            self.cur.horns = Some(y);
            self.cur.tent = hold_horns(y);
            self.hold(110.0);
        }
        self.tent(&BEHIND_A);
        self.cur.horns = None;
        self.hold(250.0);
    }
    /// odklada mlotek za plecy (wieza z cegiel znika)
    fn put_away_hammer(&mut self) {
        self.cur.bricks.clear();
        self.tent(&[ROOT, (11, 4), (11, 3), (11, 2)]);
        self.cur.hammer = hammer_up(11, 2);
        self.hold(180.0);
        self.cur.hammer_z = 1;
        self.cur.tent_z = 2;
        let down: [(&[Pt], Pt); 4] = [
            (&[ROOT, (10, 4), (10, 3), (10, 2), (9, 2)], (9, 2)),
            (&[ROOT, (10, 4), (10, 3), (9, 3)], (9, 3)),
            (&[ROOT, (10, 4), (9, 4)], (9, 4)),
            (&[ROOT, (9, 5)], (9, 5)),
        ];
        for (path, (tx, ty)) in down {
            self.tent(path);
            self.cur.hammer = hammer_up(tx, ty);
            self.hold(130.0);
        }
        self.cur.hammer.clear();
        self.tent(&BEHIND_A);
        self.hold(250.0);
    }
    /// przemiana twarzy: zamyka oczy, otwiera zle/normalne, kolor ciala przechodzi
    fn face(&mut self, evil: bool) {
        self.cur.eyes_closed = true;
        self.hold(300.0);
        self.cur.eyes_closed = false;
        self.cur.evil = evil;
        self.fx(Fx::Fade(self.t, 0.8));
        self.hold(900.0);
    }
    /// grzebie, wyciaga okulary, zaklada je; blysk, gwiazdki, podskok
    fn put_on_glasses(&mut self) {
        self.rummage();
        self.cur.glasses = Some(2);
        self.cur.glasses_z = 1;
        self.cur.tent = hold_path(2);
        self.hold(300.0);
        for y in (-3..=1).rev() {
            self.cur.glasses = Some(y);
            self.cur.tent = hold_path(y);
            self.hold(110.0);
        }
        self.hold(350.0);
        self.cur.glasses_z = 4;
        self.cur.tent_z = 5;
        self.hold(150.0);
        for y in -2..=1 {
            self.cur.glasses = Some(y);
            self.cur.tent = hold_path(y);
            self.hold(140.0);
        }
        self.hold(250.0);
        for f in [&CURL_2[..], &CURL_1[..], &REST[..]] {
            self.tent(f);
            self.hold(130.0);
        }
        // tent REST ustawiony; ostatni hold(130) juz minal - podskok i gwiazdki
        self.fx(Fx::Hop(self.t));
        let mut pts = Vec::new();
        for (x, y) in [(-1.0_f32, -0.5_f32), (12.5, 0.5)] {
            pts.extend([(x + 0.5, y), (x, y + 0.5), (x + 0.5, y + 0.5), (x + 1.0, y + 0.5), (x + 0.5, y + 1.0)]);
        }
        self.fx(Fx::Sparks(self.t, vec![(0.45, pts)], C_YELLOW));
        for x in [2, 3, 6, 7] {
            self.cur.shine = Some(x);
            self.hold(80.0);
        }
        self.cur.shine = None;
        self.hold(500.0);
        self.blink();
    }
    /// grzebie, wyciaga mlotek, unosi go; podskok i iskierki
    fn put_on_hammer(&mut self) {
        self.rummage();
        self.pull_hammer();
        self.fx(Fx::Hop(self.t));
        let (x, y) = (12.25_f32, -1.5_f32);
        let p1 = vec![(x - 1.0, y), (x + 1.5, y), (x + 0.25, y - 1.2), (x + 0.25, y + 1.2)];
        let off = [(-0.5, 0.0), (0.5, 0.0), (0.0, -0.5), (0.0, 0.5)];
        let p2 = p1.iter().zip(off).map(|(&(a, c), (da, dc))| (a + da, c + dc)).collect();
        self.fx(Fx::Sparks(self.t, vec![(0.15, p1), (0.15, p2)], C_YELLOW));
        self.hold(700.0);
        self.blink();
    }
    /// grzebie, wyciaga rozki, zaklada je; zlowieszczy smiech z czerwonymi iskrami
    fn put_on_horns(&mut self) {
        self.rummage();
        for y in (-5..=2).rev() {
            self.cur.horns = Some(y);
            self.cur.tent = hold_horns(y);
            self.hold(110.0);
        }
        self.hold(300.0);
        self.cur.horns_z = 4;
        self.cur.tent_z = 5;
        for y in -4..=-2 {
            self.cur.horns = Some(y);
            self.cur.tent = hold_horns(y);
            self.hold(160.0);
        }
        self.hold(250.0);
        for f in [&CURL_2[..], &CURL_1[..], &REST[..]] {
            self.tent(f);
            self.hold(130.0);
        }
        let pts = [(-0.5, -2.5), (12.0, -2.0), (-1.0, 1.5), (12.5, 1.0), (5.75, -4.0)];
        let frames = (0..2)
            .map(|k| {
                let k = k as f32;
                (0.13, pts.iter().map(|&(x, y)| (x + 0.5 * k, y - 0.5 * k)).collect())
            })
            .collect();
        self.fx(Fx::Sparks(self.t, frames, C_SPARK_RED));
        for i in 0..6 {
            self.cur.dy = if i % 2 == 1 { 0.0 } else { -0.25 };
            self.hold(90.0);
        }
        self.cur.dy = 0.0;
    }
    fn finish(mut self) -> Script {
        self.hold(0.0);
        Script { frames: self.frames, fx: self.fx, end: self.t }
    }
}

fn hold_path(ty: i32) -> Vec<Pt> {
    let mut v = vec![ROOT, (11, 4)];
    let mut r = 3;
    while r > ty {
        v.push((11, r));
        r -= 1;
    }
    v.push((10, ty));
    v
}

fn hold_horns(ty: i32) -> Vec<Pt> {
    let mut v = vec![ROOT, (11, 4)];
    let mut r = 3;
    while r >= ty + 2 {
        v.push((11, r));
        r -= 1;
    }
    v.push((10, ty + 1));
    v.push((9, ty + 1));
    v
}

fn hit_tentacle(ty: i32) -> Vec<Pt> {
    if ty >= 5 {
        return vec![ROOT, (11, 5)];
    }
    let mut v = vec![ROOT];
    let mut r = 4;
    while r >= ty {
        v.push((11, r));
        r -= 1;
    }
    v
}

/// mlotek pionowo (obuch u gory), trzymany za koniec trzonka w (tx, ty)
fn hammer_up(tx: i32, ty: i32) -> Vec<(i32, i32, Color32)> {
    vec![
        (tx - 1, ty - 4, C_HEAD), (tx, ty - 4, C_HEAD), (tx + 1, ty - 4, C_HEAD_L),
        (tx - 1, ty - 3, C_HEAD), (tx, ty - 3, C_HEAD), (tx + 1, ty - 3, C_HEAD_L),
        (tx, ty - 2, C_HANDLE), (tx, ty - 1, C_HANDLE),
    ]
}

/// mlotek w uderzeniu (trzonek poziomo w prawo, obuch w dol)
fn hammer_hit(tx: i32, ty: i32) -> Vec<(i32, i32, Color32)> {
    vec![
        (tx + 1, ty, C_HANDLE), (tx + 2, ty, C_HANDLE),
        (tx + 3, ty - 1, C_HEAD_L), (tx + 4, ty - 1, C_HEAD_L),
        (tx + 3, ty, C_HEAD), (tx + 4, ty, C_HEAD),
        (tx + 3, ty + 1, C_HEAD), (tx + 4, ty + 1, C_HEAD),
    ]
}

fn script_plan() -> Script {
    let mut b = B::new(Pose::default());
    b.hold(600.0);
    b.blink();
    b.hold(400.0);
    // 1. macka podnosi sie i macha
    for f in [&CURL_1, &CURL_2, &CURL_1, &CURL_2] {
        b.tent(f);
        b.hold(140.0);
    }
    // 2-3. siega za plecy i grzebie
    b.cur.tent_z = 2;
    b.tent(&BEHIND_A);
    b.hold(200.0);
    b.rummage();
    // 4. lapie okulary
    b.cur.glasses = Some(2);
    b.cur.tent = hold_path(2);
    b.hold(300.0);
    // 5. wyciaga je do gory
    for y in (-3..=1).rev() {
        b.cur.glasses = Some(y);
        b.cur.tent = hold_path(y);
        b.hold(110.0);
    }
    b.fx(Fx::Star(b.t, 0));
    b.hold(450.0);
    // 6. przed buzie i na oczy
    b.cur.glasses_z = 4;
    b.cur.tent_z = 5;
    b.hold(150.0);
    for y in -2..=1 {
        b.cur.glasses = Some(y);
        b.cur.tent = hold_path(y);
        b.hold(140.0);
    }
    b.hold(250.0);
    // 7. puszcza okulary
    b.tent(&CURL_2);
    b.hold(130.0);
    b.tent(&CURL_1);
    b.hold(130.0);
    b.tent(&REST);
    // 8. blysk, podskok, gwiazdki
    b.fx(Fx::Hop(b.t));
    b.fx(Fx::Star(b.t, 1));
    for x in [2, 3, 6, 7] {
        b.cur.shine = Some(x);
        b.hold(80.0);
    }
    b.cur.shine = None;
    b.hold(500.0);
    b.blink();
    b.finish()
}

fn build_spark(t: f32, y: i32) -> Fx {
    let y = y as f32;
    let x = BRICK_X as f32;
    let p1 = vec![(x - 0.5, y - 0.5), (x + 2.0, y - 0.5), (x - 1.0, y + 0.3), (x + 2.5, y + 0.3)];
    let p2 = p1
        .iter()
        .enumerate()
        .map(|(i, &(a, b))| (a + if i % 2 == 1 { 0.5 } else { -0.5 }, b - 0.5))
        .collect();
    Fx::Sparks(t, vec![(0.12, p1), (0.12, p2)], C_YELLOW)
}

fn script_build() -> Script {
    let mut b = B::new(Pose::default());
    b.hold(600.0);
    b.blink();
    b.hold(400.0);
    for f in [&CURL_1, &CURL_2, &CURL_1, &CURL_2] {
        b.tent(f);
        b.hold(140.0);
    }
    b.cur.tent_z = 2;
    b.tent(&BEHIND_A);
    b.hold(200.0);
    b.rummage();
    b.pull_hammer();
    b.hold(300.0);
    // 6. buduje wieze - cegla spada, mlotek ja dobija
    for (i, br) in [7, 6, 5].into_iter().enumerate() {
        for y in -1..=br {
            b.cur.falling = Some((y, i));
            b.hold(45.0);
        }
        b.cur.falling = None;
        b.cur.bricks.push((br, i));
        b.hold(120.0);
        for _ in 0..2 {
            b.tent(&CURL_2);
            b.cur.hammer = hammer_up(12, 3);
            b.hold(180.0);
            let ty = br - 2;
            b.cur.tent = hit_tentacle(ty);
            b.cur.hammer = hammer_hit(11, ty);
            b.cur.dy = 0.1;
            b.fx(build_spark(b.t, br));
            b.hold(160.0);
            b.cur.dy = 0.0;
        }
        b.tent(&CURL_2);
        b.cur.hammer = hammer_up(12, 3);
        b.hold(250.0);
    }
    // 7. gotowe - podskok z mlotkiem w gorze
    b.fx(Fx::Hop(b.t));
    b.hold(600.0);
    b.blink();
    b.finish()
}

/// Stan koncowy plan: okulary na oczach.
fn pose_plan() -> Pose {
    Pose { glasses: Some(1), glasses_z: 4, tent_z: 5, ..Pose::default() }
}
/// Stan koncowy build (po przejsciu): mlotek w gorze.
fn pose_build() -> Pose {
    Pose {
        hammer: hammer_up(12, 3),
        hammer_z: 5,
        tent: CURL_2.to_vec(),
        tent_z: 5,
        ..Pose::default()
    }
}
/// Stan koncowy nyx: zla twarz + rozki.
fn pose_nyx() -> Pose {
    Pose { evil: true, horns: Some(-2), horns_z: 4, tent_z: 5, ..Pose::default() }
}

fn script_plan_to_build() -> Script {
    let mut b = B::new(pose_plan());
    b.hold(700.0);
    b.blink();
    b.hold(400.0);
    b.take_off_glasses();
    b.put_on_hammer();
    b.finish()
}

fn script_build_to_plan() -> Script {
    let mut b = B::new(pose_build());
    b.hold(800.0);
    b.blink();
    b.hold(300.0);
    b.put_away_hammer();
    b.put_on_glasses();
    b.finish()
}

fn script_nyx_to_plan() -> Script {
    let mut b = B::new(pose_nyx());
    b.hold(800.0);
    b.take_off_horns();
    b.face(false);
    b.put_on_glasses();
    b.finish()
}

fn script_plan_to_nyx() -> Script {
    let mut b = B::new(pose_plan());
    b.hold(700.0);
    b.blink();
    b.hold(400.0);
    b.take_off_glasses();
    b.face(true);
    b.put_on_horns();
    b.finish()
}

fn script_build_to_nyx() -> Script {
    let mut b = B::new(pose_build());
    b.hold(800.0);
    b.blink();
    b.hold(300.0);
    b.put_away_hammer();
    b.face(true);
    b.put_on_horns();
    b.finish()
}

fn script_nyx_to_build() -> Script {
    let mut b = B::new(pose_nyx());
    b.hold(800.0);
    b.take_off_horns();
    b.face(false);
    b.put_on_hammer();
    b.finish()
}

fn script_nyx() -> Script {
    let mut b = B::new(Pose::default());
    b.hold(700.0);
    b.blink();
    b.hold(500.0);
    // 1. przemiana: zamyka oczy, otwiera zle, cialo ciemnieje
    b.cur.eyes_closed = true;
    b.hold(300.0);
    b.cur.eyes_closed = false;
    b.cur.evil = true;
    b.fx(Fx::Fade(b.t, 0.6));
    b.hold(1000.0);
    // 2. macka siega za plecy
    for f in [&CURL_1, &CURL_2] {
        b.tent(f);
        b.hold(140.0);
    }
    b.cur.tent_z = 2;
    b.tent(&BEHIND_A);
    b.hold(200.0);
    b.put_on_horns();
    b.finish()
}

fn script(a: Anim) -> &'static Script {
    use std::sync::OnceLock;
    static CACHE: [OnceLock<Script>; 9] = [const { OnceLock::new() }; 9];
    let make: fn() -> Script = match a {
        Anim::Plan => script_plan,
        Anim::Build => script_build,
        Anim::Nyx => script_nyx,
        Anim::PlanToBuild => script_plan_to_build,
        Anim::BuildToPlan => script_build_to_plan,
        Anim::NyxToPlan => script_nyx_to_plan,
        Anim::PlanToNyx => script_plan_to_nyx,
        Anim::BuildToNyx => script_build_to_nyx,
        Anim::NyxToBuild => script_nyx_to_build,
    };
    CACHE[a as usize].get_or_init(make)
}

fn lerp_color(a: Color32, b: Color32, k: f32) -> Color32 {
    let k = k.clamp(0.0, 1.0);
    let l = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * k).round() as u8;
    Color32::from_rgb(l(a.r(), b.r()), l(a.g(), b.g()), l(a.b(), b.b()))
}

// ================= NASTROJE (praca / blad / sukces / bezczynnosc) =================

/// Co aktualnie robi osmiorniczka (poza animacja zmiany agenta).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mood {
    Idle,
    /// model pracuje - petla zalezna od agenta
    Working,
    /// blad - smutna mina i lza (kilka sekund)
    Sad,
    /// odpowiedz gotowa - podskok i gwiazdki
    Happy,
}

/// Stan maskotki do narysowania.
pub struct Mascot {
    pub anim: Anim,
    /// sekundy od startu animacji `anim`
    pub t: f32,
    pub mood: Mood,
    /// sekundy od ustawienia `mood`
    pub mood_t: f32,
}

const SAD_LEN: f32 = 5.0;
const HAPPY_LEN: f32 = 1.0;
const BLINK_PERIOD: f32 = 4.5;

/// Agent, w ktorym konczy sie animacja.
fn target(a: Anim) -> &'static str {
    match a {
        Anim::Plan | Anim::BuildToPlan | Anim::NyxToPlan => "plan",
        Anim::Build | Anim::PlanToBuild | Anim::NyxToBuild => "build",
        _ => "nyx",
    }
}

fn effective_mood(m: &Mascot) -> Mood {
    match m.mood {
        Mood::Sad if m.mood_t >= SAD_LEN => Mood::Idle,
        Mood::Happy if m.mood_t >= HAPPY_LEN => Mood::Idle,
        x => x,
    }
}

/// Pseudolosowa liczba [0,1) z numeru cyklu (stala dla danego cyklu).
fn rnd(n: u32) -> f32 {
    let mut x = n.wrapping_mul(2_654_435_761) ^ 0x9E37_79B9;
    x ^= x >> 15;
    x = x.wrapping_mul(0x85EB_CA6B);
    x ^= x >> 13;
    ((x >> 8) & 0xFFFF) as f32 / 65536.0
}

/// Okna mrugniec w danym cyklu bezczynnosci (poczatek, koniec) w sekundach od poczatku cyklu.
fn blink_windows(cycle: u32) -> Vec<(f32, f32)> {
    let r = 0.6 + rnd(cycle) * 2.6;
    let mut v = vec![(r, r + 0.14)];
    if rnd(cycle.wrapping_add(977)) > 0.7 {
        v.push((r + 0.3, r + 0.44)); // podwojne mrugniecie
    }
    v
}

fn idle_blink(t_idle: f32) -> bool {
    let cycle = (t_idle / BLINK_PERIOD).floor().max(0.0) as u32;
    let ph = t_idle - cycle as f32 * BLINK_PERIOD;
    blink_windows(cycle).iter().any(|&(a, b)| ph >= a && ph < b)
}

/// Za ile sekund trzeba przerysowac maskotke (oszczedza CPU w bezczynnosci).
pub fn repaint_in(m: &Mascot) -> f32 {
    let sc = script(m.anim);
    if m.t < sc.end + 0.8 {
        return 0.0;
    }
    match effective_mood(m) {
        Mood::Working | Mood::Sad => 0.06,
        Mood::Happy => 0.0,
        Mood::Idle => {
            let t_idle = m.t - sc.end;
            let cycle = (t_idle / BLINK_PERIOD).floor().max(0.0) as u32;
            let ph = t_idle - cycle as f32 * BLINK_PERIOD;
            let mut next = BLINK_PERIOD - ph;
            for (a, b) in blink_windows(cycle) {
                for e in [a, b] {
                    if e > ph {
                        next = next.min(e - ph);
                    }
                }
            }
            // nastroj Sad/Happy wygasa - obudz sie wtedy tez
            let fade_end = match m.mood {
                Mood::Sad => SAD_LEN - m.mood_t,
                Mood::Happy => HAPPY_LEN - m.mood_t,
                _ => f32::MAX,
            };
            if fade_end > 0.0 {
                next = next.min(fade_end);
            }
            next.max(0.02)
        }
    }
}

/// Gotowa klatka do narysowania.
struct Frame {
    pose: Pose,
    dy: f32,
    evil_k: f32,
    glow: u8,
    sparks: Vec<(f32, f32, Color32)>,
    stars: Vec<(usize, f32, f32)>,
    /// dodatkowe prostokaty (x, y, w, h, kolor) - notes, lza
    extras: Vec<(f32, f32, f32, f32, Color32)>,
}

fn hop_dy(h: f32) -> f32 {
    if (0.0..1.0).contains(&h) {
        let k = if h < 0.4 { h / 0.4 } else { 1.0 - (h - 0.4) / 0.6 };
        -0.7 * k * (2.0 - k)
    } else {
        0.0
    }
}

fn compose(m: &Mascot) -> Frame {
    let sc = script(m.anim);
    let t = m.t.max(0.0);
    let idx = sc.frames.partition_point(|f| f.0 <= t).saturating_sub(1);
    let mut f = Frame {
        pose: sc.frames[idx].1.clone(),
        dy: 0.0,
        evil_k: 0.0,
        glow: 60,
        sparks: Vec::new(),
        stars: Vec::new(),
        extras: Vec::new(),
    };
    f.dy = f.pose.dy;
    f.evil_k = if f.pose.evil { 1.0 } else { 0.0 };

    // efekty rownolegle animacji
    for fx in &sc.fx {
        match fx {
            Fx::Hop(s) => f.dy += hop_dy((t - s) / 0.5),
            Fx::Star(s, i) => {
                let u = (t - s) / 0.7;
                if (0.0..1.0).contains(&u) {
                    let (a, k) = if u < 0.4 {
                        (u / 0.4, 1.2 * u / 0.4)
                    } else {
                        let k = (u - 0.4) / 0.6;
                        (1.0 - k, 1.2 - 0.6 * k)
                    };
                    f.stars.push((*i, a, k));
                }
            }
            Fx::Sparks(s, frames, col) => {
                let mut st = *s;
                for (d, pts) in frames {
                    if t >= st && t < st + d {
                        f.sparks.extend(pts.iter().map(|&(x, y)| (x, y, *col)));
                    }
                    st += d;
                }
            }
            Fx::Fade(s, d) => {
                if t >= *s && t < s + d {
                    let k = ((t - s) / d).clamp(0.0, 1.0);
                    f.evil_k = if f.pose.evil { k } else { 1.0 - k };
                }
            }
        }
    }

    // animacja zmiany agenta jeszcze trwa - nastroj czeka
    if t < sc.end {
        return f;
    }

    let mt = m.mood_t.max(0.0);
    let agent = target(m.anim);
    match effective_mood(m) {
        Mood::Idle => {
            f.pose.eyes_closed = idle_blink(t - sc.end);
        }
        Mood::Happy => {
            f.dy += hop_dy(mt / 0.5);
            if mt < 0.45 {
                for (x, y) in [(-1.0_f32, -0.5_f32), (12.5, 0.5)] {
                    for (dx, dy) in [(0.5, 0.0), (0.0, 0.5), (0.5, 0.5), (1.0, 0.5), (0.5, 1.0)] {
                        f.sparks.push((x + dx, y + dy, C_YELLOW));
                    }
                }
            }
        }
        Mood::Sad => {
            // opadniete powieki, lekko przygarbiony, lza spada spod oka
            f.pose.eyes_closed = true;
            f.dy += 0.15;
            let k = (mt * 0.9).fract();
            let tear = Color32::from_rgb(0x7F, 0xC8, 0xFF);
            f.extras.push((3.25, 4.0 + k * 3.0, 0.5, 0.5, tear.gamma_multiply(1.0 - k * 0.6)));
        }
        Mood::Working => match agent {
            "build" => {
                // stuka mlotkiem w petli (w wieze, jesli stoi)
                let hit = ((mt / 0.3) as u32) % 2 == 1;
                let top = f.pose.bricks.iter().map(|b| b.0).min();
                f.pose.hammer_z = 5;
                f.pose.tent_z = 5;
                if hit {
                    let ty = top.map(|y| y - 2).unwrap_or(5);
                    f.pose.tent = hit_tentacle(ty);
                    f.pose.hammer = hammer_hit(11, ty);
                    f.dy += 0.1;
                    let y = (ty + 2) as f32;
                    let x = BRICK_X as f32;
                    for p in [(x - 0.5, y - 0.5), (x + 2.0, y - 0.5), (x - 1.0, y + 0.3), (x + 2.5, y + 0.3)] {
                        f.sparks.push((p.0, p.1, C_YELLOW));
                    }
                } else {
                    f.pose.tent = CURL_2.to_vec();
                    f.pose.hammer = hammer_up(12, 3);
                }
            }
            "plan" => {
                // notuje w notesiku; co cykl blysk na okularach
                let page = Color32::from_rgb(0xEC, 0xEA, 0xF5);
                let ink = Color32::from_rgb(0x4A, 0x46, 0x66);
                f.extras.push((13.0, 1.0, 3.0, 4.0, page));
                let cyc = 2.4;
                let p = (mt % cyc) / cyc;
                let total = p * 7.5;
                let mut pen = (13.25, 1.5);
                for i in 0..3 {
                    let len = (total - i as f32 * 2.5).clamp(0.0, 2.5);
                    if len > 0.0 {
                        let y = 1.4 + i as f32 * 1.0;
                        f.extras.push((13.25, y, len, 0.35, ink));
                        pen = (13.25 + len, y);
                    }
                }
                let _ = pen;
                f.pose.tent_z = 5;
                f.pose.tent = if ((mt / 0.2) as u32) % 2 == 0 {
                    vec![ROOT, (11, 4), (12, 3)]
                } else {
                    vec![ROOT, (11, 4), (12, 4)]
                };
                let si = (((mt % cyc) - 0.1) / 0.08).floor();
                if (0.0..4.0).contains(&si) {
                    f.pose.shine = Some([2, 3, 6, 7][si as usize]);
                }
            }
            _ => {
                // nyx: zaciera macke, drzy, oczy pulsuja
                let k = ((mt / 0.15) as u32) % 2 == 0;
                f.pose.tent = if k {
                    vec![ROOT, (11, 5), (12, 4)]
                } else {
                    vec![ROOT, (11, 4), (12, 4)]
                };
                f.pose.dx = if k { 0.08 } else { -0.08 };
                let pulse = (mt * 5.0).sin() * 0.5 + 0.5;
                f.glow = (40.0 + 90.0 * pulse) as u8;
            }
        },
    }
    f
}

/// Rysuje maskotke. `origin` = lewy gorny rog sprite'a 12x8, `px` = rozmiar piksela.
pub fn draw_mascot(painter: &egui::Painter, origin: Pos2, px: f32, m: &Mascot) {
    let fr = compose(m);
    let pose = &fr.pose;
    let body = lerp_color(C_BODY, C_BODY_EVIL, fr.evil_k);

    let ox = origin.x.round() + pose.dx * px;
    let oy = origin.y.round() + fr.dy * px;
    // Krawedzie kafelkow zaokraglone do calkowitych + 0.5 px nachodzenia = zero dziur.
    let rect = |x: f32, y: f32, w: f32, h: f32, col: Color32| {
        let r = Rect::from_min_max(
            Pos2::new((ox + x * px).round(), (oy + y * px).round()),
            Pos2::new((ox + (x + w) * px).round(), (oy + (y + h) * px).round()),
        );
        let r = if col.a() == 255 { r.expand(0.5) } else { r };
        painter.rect_filled(r, Rounding::ZERO, col);
    };
    let cell = |x: f32, y: f32, w: f32, col: Color32| rect(x, y, w, w, col);

    let draw_body = || {
        let mut glow = Vec::new();
        for (ry, line) in PAT.iter().enumerate() {
            let line = if pose.evil && (1..=3).contains(&ry) { EVIL_FACE[ry - 1] } else { line };
            for (cx, ch) in line.chars().enumerate() {
                let col = match ch {
                    '#' => body,
                    _ if ch != '.' && ch != '!' && pose.eyes_closed && ry == 2 => body,
                    '@' => C_EYE,
                    '$' => C_EYE2,
                    'B' => C_BROW,
                    'R' => {
                        glow.push((cx, ry));
                        C_RED
                    }
                    'r' => C_RED_D,
                    _ => continue,
                };
                cell(cx as f32, ry as f32, 1.0, col);
            }
        }
        // poswiata czerwonych oczu
        for (cx, ry) in glow {
            let c = Pos2::new(ox + (cx as f32 + 0.5) * px, oy + (ry as f32 + 0.5) * px);
            let glow_col = Color32::from_rgba_unmultiplied(0xFF, 0x2E, 0x3E, fr.glow);
            painter.rect_filled(
                Rect::from_center_size(c, egui::vec2(px * 1.8, px * 1.8)),
                Rounding::same(px * 0.6),
                glow_col,
            );
            painter.rect_filled(
                Rect::from_center_size(c, egui::vec2(px, px)).expand(0.5),
                Rounding::ZERO,
                C_RED,
            );
        }
    };
    let draw_tent = || {
        for &(x, y) in &pose.tent {
            cell(x as f32, y as f32, 1.0, body);
        }
    };
    let draw_glasses = || {
        if let Some(gy) = pose.glasses {
            for (ry, line) in GLASSES.iter().enumerate() {
                for (cx, ch) in line.chars().enumerate() {
                    let col = match ch {
                        'G' => C_FRAME,
                        'L' if pose.shine == Some(cx) && (ry == 1 || ry == 2) => {
                            Color32::from_rgba_unmultiplied(255, 255, 255, 242)
                        }
                        'L' => Color32::from_rgba_unmultiplied(150, 215, 255, 115),
                        _ => continue,
                    };
                    cell(1.0 + cx as f32, (gy + ry as i32) as f32, 1.0, col);
                }
            }
        }
    };
    let draw_hammer = || {
        for &(x, y, c) in &pose.hammer {
            cell(x as f32, y as f32, 1.0, c);
        }
    };
    let draw_horns = || {
        if let Some(hy) = pose.horns {
            for (ry, line) in HORNS.iter().enumerate() {
                for (cx, ch) in line.chars().enumerate() {
                    let col = match ch {
                        'H' => C_HORN,
                        'h' => C_HORN_D,
                        _ => continue,
                    };
                    cell(3.0 + cx as f32, (hy + ry as i32) as f32, 1.0, col);
                }
            }
        }
    };
    let draw_bricks = || {
        let brick = |y: i32, i: usize| {
            let (a, b) = if i % 2 == 1 { (C_BRICK_D, C_BRICK) } else { (C_BRICK, C_BRICK_D) };
            cell(BRICK_X as f32, y as f32, 1.0, a);
            cell(BRICK_X as f32 + 1.0, y as f32, 1.0, b);
        };
        for &(y, i) in &pose.bricks {
            brick(y, i);
        }
        if let Some((y, i)) = pose.falling {
            brick(y, i);
        }
    };
    let draw_extras = || {
        for &(x, y, w, h, c) in &fr.extras {
            rect(x, y, w, h, c);
        }
    };

    // warstwy wg z-index (przy rownym z: kolejnosc jak w DOM)
    let mut layers: Vec<(u8, u8)> = vec![
        (pose.glasses_z, 0),
        (pose.hammer_z, 1),
        (pose.horns_z, 2),
        (pose.tent_z, 4),
        (3, 5),
        (2, 6),
        (4, 3),
    ];
    layers.sort();
    for (_, l) in layers {
        match l {
            0 => draw_glasses(),
            1 => draw_hammer(),
            2 => draw_horns(),
            3 => draw_extras(),
            4 => draw_tent(),
            5 => draw_body(),
            _ => draw_bricks(),
        }
    }

    // iskry (polowkowe piksele)
    for &(x, y, c) in &fr.sparks {
        cell(x, y, 0.5, c);
    }
    // gwiazdki (3x3 polowkowe piksele, skalowane wzgledem srodka)
    for &(i, alpha, scale) in &fr.stars {
        let (sx, sy) = if i == 0 { (-1.2, -0.8) } else { (11.2, 0.2) };
        let (cx, cy) = (sx + 0.75, sy + 0.75);
        let col = C_YELLOW.gamma_multiply(alpha.clamp(0.0, 1.0));
        for (ry, line) in STAR.iter().enumerate() {
            for (rx, ch) in line.chars().enumerate() {
                if ch == '*' {
                    let x = cx + (rx as f32 * 0.5 - 0.75) * scale;
                    let y = cy + (ry as f32 * 0.5 - 0.75) * scale;
                    let w = 0.5 * scale * px;
                    let r = Rect::from_min_size(Pos2::new(ox + x * px, oy + y * px), egui::vec2(w, w));
                    painter.rect_filled(r, Rounding::ZERO, col);
                }
            }
        }
    }
}
