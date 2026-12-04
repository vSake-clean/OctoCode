//! Lekki renderer markdown dla egui (bez zewnetrznych bibliotek).
//! Obsluguje: naglowki, listy (punktowane, numerowane, zagniezdzone), cytaty,
//! linie poziome, tabele (jako monospace), bloki kodu z podswietlaniem skladni
//! i przyciskiem "kopiuj", oraz formatowanie w linii: **pogrubienie**, *kursywa*,
//! `kod`, ~~przekreslenie~~, [link](url).

use crate::theme;
use egui::text::LayoutJob;
use egui::{Align, Color32, FontFamily, FontId, Layout, RichText, Rounding, Stroke, TextFormat};

const BODY_SIZE: f32 = 15.0;
const CODE_SIZE: f32 = 13.0;

const C_BOLD: Color32 = Color32::from_rgb(0xFF, 0xFF, 0xFF);
const C_INLINE_CODE: Color32 = Color32::from_rgb(0xD6, 0xC9, 0xF5);
const C_INLINE_CODE_BG: Color32 = Color32::from_rgb(0x2E, 0x2A, 0x3A);

// kolory podswietlania skladni
const H_DEFAULT: Color32 = Color32::from_rgb(0xD6, 0xD6, 0xE0);
const H_KEYWORD: Color32 = Color32::from_rgb(0xC7, 0x92, 0xEA);
const H_STRING: Color32 = Color32::from_rgb(0xC3, 0xE8, 0x8D);
const H_COMMENT: Color32 = Color32::from_rgb(0x69, 0x70, 0x98);
const H_NUMBER: Color32 = Color32::from_rgb(0xF7, 0x8C, 0x6C);
const H_TYPE: Color32 = Color32::from_rgb(0xFF, 0xCB, 0x6B);
const H_FUNC: Color32 = Color32::from_rgb(0x82, 0xAA, 0xFF);
const H_ADD: Color32 = Color32::from_rgb(0x8C, 0xE0, 0x9C);
const H_DEL: Color32 = Color32::from_rgb(0xFF, 0x8A, 0x8A);

/// Rysuje tekst markdown. `id` musi byc unikalne dla wiadomosci (przyciski kopiuj).
pub fn render(ui: &mut egui::Ui, content: &str, id: egui::Id) {
    let lines: Vec<&str> = content.lines().collect();
    let mut i = 0;
    let mut para: Vec<&str> = Vec::new();
    let mut code_idx = 0;

    let flush_para = |ui: &mut egui::Ui, para: &mut Vec<&str>| {
        if !para.is_empty() {
            let text = para.join("\n");
            paragraph(ui, &text, BODY_SIZE, theme::TEXT);
            para.clear();
        }
    };

    while i < lines.len() {
        let raw = lines[i];
        let line = raw.trim_end();
        let trimmed = line.trim_start();

        // blok kodu
        if let Some(lang) = trimmed.strip_prefix("```") {
            flush_para(ui, &mut para);
            let lang = lang.trim().to_string();
            let mut code = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim_start().starts_with("```") {
                code.push(lines[i]);
                i += 1;
            }
            i += 1; // zamykajace ```
            code_block(ui, &code.join("\n"), &lang, id.with(("code", code_idx)));
            code_idx += 1;
            continue;
        }

        // pusta linia = koniec akapitu
        if trimmed.is_empty() {
            flush_para(ui, &mut para);
            i += 1;
            continue;
        }

        // naglowek
        if let Some((level, text)) = heading(trimmed) {
            flush_para(ui, &mut para);
            let size = match level {
                1 => 21.0,
                2 => 18.5,
                3 => 16.5,
                _ => 15.5,
            };
            ui.add_space(if level <= 2 { 4.0 } else { 2.0 });
            paragraph(ui, text, size, C_BOLD);
            i += 1;
            continue;
        }

        // linia pozioma
        if is_rule(trimmed) {
            flush_para(ui, &mut para);
            ui.add_space(2.0);
            let r = ui.available_rect_before_wrap();
            let y = r.top() + 2.0;
            ui.painter().hline(r.x_range(), y, Stroke::new(1.0_f32, theme::BORDER));
            ui.add_space(6.0);
            i += 1;
            continue;
        }

        // cytat
        if trimmed.starts_with('>') {
            flush_para(ui, &mut para);
            let mut q = Vec::new();
            while i < lines.len() && lines[i].trim_start().starts_with('>') {
                q.push(lines[i].trim_start().trim_start_matches('>').trim_start());
                i += 1;
            }
            quote(ui, &q.join("\n"));
            continue;
        }

        // tabela
        if trimmed.starts_with('|') {
            flush_para(ui, &mut para);
            let mut rows = Vec::new();
            while i < lines.len() && lines[i].trim_start().starts_with('|') {
                rows.push(lines[i].trim());
                i += 1;
            }
            table(ui, &rows, id.with(("table", i)));
            continue;
        }

        // element listy
        if let Some((indent, marker, text)) = list_item(line) {
            flush_para(ui, &mut para);
            list_row(ui, indent, &marker, text);
            i += 1;
            continue;
        }

        para.push(line);
        i += 1;
    }
    flush_para(ui, &mut para);
}

fn heading(s: &str) -> Option<(usize, &str)> {
    let level = s.chars().take_while(|&c| c == '#').count();
    if (1..=6).contains(&level) {
        let rest = &s[level..];
        if rest.starts_with(' ') {
            return Some((level, rest.trim()));
        }
    }
    None
}

fn is_rule(s: &str) -> bool {
    let c: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    c.len() >= 3
        && (c.chars().all(|x| x == '-') || c.chars().all(|x| x == '*') || c.chars().all(|x| x == '_'))
}

/// (poziom wciecia, znacznik, tekst)
fn list_item(line: &str) -> Option<(usize, String, &str)> {
    let spaces = line.len() - line.trim_start().len();
    let t = line.trim_start();
    let level = spaces / 2;
    for b in ["- ", "* ", "+ "] {
        if let Some(rest) = t.strip_prefix(b) {
            // lista zadan
            if let Some(r) = rest.strip_prefix("[ ] ") {
                return Some((level, "[ ]".into(), r));
            }
            if let Some(r) = rest.strip_prefix("[x] ").or_else(|| rest.strip_prefix("[X] ")) {
                return Some((level, "[x]".into(), r));
            }
            return Some((level, "•".into(), rest));
        }
    }
    let digits = t.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 && digits <= 3 {
        let after = &t[digits..];
        if after.starts_with(". ") || after.starts_with(") ") {
            return Some((level, format!("{}.", &t[..digits]), &after[2..]));
        }
    }
    None
}

fn paragraph(ui: &mut egui::Ui, text: &str, size: f32, color: Color32) {
    let job = inline_job(text, size, color);
    ui.add(egui::Label::new(job).wrap());
}

fn list_row(ui: &mut egui::Ui, level: usize, marker: &str, text: &str) {
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 6.0;
        ui.add_space(4.0 + level as f32 * 16.0);
        let mw = if marker.len() > 2 { 22.0 } else { 12.0 };
        ui.allocate_ui_with_layout(
            egui::vec2(mw, 18.0),
            Layout::right_to_left(Align::Min),
            |ui| {
                ui.label(RichText::new(marker).size(BODY_SIZE).color(theme::ACCENT));
            },
        );
        let w = ui.available_width();
        ui.vertical(|ui| {
            ui.set_max_width(w);
            paragraph(ui, text, BODY_SIZE, theme::TEXT);
        });
    });
}

fn quote(ui: &mut egui::Ui, text: &str) {
    egui::Frame::none()
        .inner_margin(egui::Margin { left: 12.0, right: 4.0, top: 2.0, bottom: 2.0 })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            paragraph(ui, text, BODY_SIZE, theme::TEXT_MUTED);
            let r = ui.min_rect();
            ui.painter().rect_filled(
                egui::Rect::from_min_max(
                    egui::pos2(r.left() - 10.0, r.top()),
                    egui::pos2(r.left() - 7.0, r.bottom()),
                ),
                Rounding::same(1.5),
                theme::ACCENT_DIM,
            );
        });
}

/// Dzieli wiersz tabeli na komorki (znak \\| to zwykly pipe w tresci).
fn split_row(r: &str) -> Vec<String> {
    let r = r.trim();
    let r = r.strip_prefix('|').unwrap_or(r);
    let r = r.strip_suffix('|').unwrap_or(r);
    let mut cells = vec![String::new()];
    let mut esc = false;
    for c in r.chars() {
        if esc {
            if c != '|' {
                cells.last_mut().unwrap().push('\\');
            }
            cells.last_mut().unwrap().push(c);
            esc = false;
        } else if c == '\\' {
            esc = true;
        } else if c == '|' {
            cells.push(String::new());
        } else {
            cells.last_mut().unwrap().push(c);
        }
    }
    cells.iter().map(|c| c.trim().to_string()).collect()
}

fn table(ui: &mut egui::Ui, rows: &[&str], id: egui::Id) {
    // wiersz separatora |---|:--:| pomijamy; komorki maja pelne formatowanie (pogrubienia, kod, linki)
    let cells: Vec<Vec<String>> = rows
        .iter()
        .filter(|r| !r.chars().all(|c| matches!(c, '|' | '-' | ':' | ' ')))
        .map(|r| split_row(r))
        .collect();
    egui::Frame::none()
        .fill(theme::CODE_BG)
        .rounding(Rounding::same(8.0))
        .stroke(Stroke::new(1.0_f32, theme::BORDER))
        .inner_margin(egui::Margin::same(10.0))
        .show(ui, |ui| {
            egui::ScrollArea::horizontal().id_salt(id).show(ui, |ui| {
                egui::Grid::new(id.with("grid"))
                    .spacing([18.0, 6.0])
                    .striped(true)
                    .show(ui, |ui| {
                        for (ri, r) in cells.iter().enumerate() {
                            for c in r {
                                let col = if ri == 0 { C_BOLD } else { theme::TEXT };
                                let mut job = inline_job(c, BODY_SIZE - 1.0, col);
                                if ri == 0 {
                                    for sec in &mut job.sections {
                                        sec.format.color = C_BOLD;
                                    }
                                }
                                ui.add(egui::Label::new(job).extend());
                            }
                            ui.end_row();
                        }
                    });
            });
        });
}

fn fmt_mono(col: Color32) -> TextFormat {
    TextFormat {
        font_id: FontId::new(CODE_SIZE, FontFamily::Monospace),
        color: col,
        ..Default::default()
    }
}

/// Przycisk "kopiuj" z chwilowym potwierdzeniem "skopiowano".
pub fn copy_button(ui: &mut egui::Ui, text: &str, id: egui::Id) {
    let now = ui.input(|i| i.time);
    let at: Option<f64> = ui.data(|d| d.get_temp(id));
    let copied = at.is_some_and(|a| now - a < 1.5);
    let label = if copied { "skopiowano" } else { "kopiuj" };
    let col = if copied { theme::OK } else { theme::TEXT_MUTED };
    let r = ui
        .add(egui::Button::new(RichText::new(label).size(11.5).color(col)).frame(false))
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    if r.clicked() {
        ui.ctx().copy_text(text.to_string());
        ui.data_mut(|d| d.insert_temp(id, now));
    }
    if copied {
        ui.ctx().request_repaint_after(std::time::Duration::from_millis(300));
    }
}

fn code_block(ui: &mut egui::Ui, code: &str, lang: &str, id: egui::Id) {
    egui::Frame::none()
        .fill(theme::CODE_BG)
        .rounding(Rounding::same(8.0))
        .stroke(Stroke::new(1.0_f32, theme::BORDER))
        .inner_margin(egui::Margin { left: 10.0, right: 8.0, top: 4.0, bottom: 10.0 })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(
                    RichText::new(if lang.is_empty() { "kod" } else { lang })
                        .size(11.0)
                        .color(theme::TEXT_MUTED),
                );
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    copy_button(ui, code, id);
                });
            });
            ui.add(egui::Label::new(highlight(code, lang)).wrap());
        });
}

// ---------------- formatowanie w linii ----------------

fn inline_job(text: &str, size: f32, base: Color32) -> LayoutJob {
    let mut job = LayoutJob::default();
    let chars: Vec<char> = text.chars().collect();
    let mut bold = false;
    let mut italic = false;
    let mut strike = false;
    let mut buf = String::new();
    let mut i = 0;

    let fmt = |bold: bool, italic: bool, strike: bool| TextFormat {
        font_id: FontId::proportional(size),
        color: if bold { C_BOLD } else { base },
        italics: italic,
        strikethrough: if strike { Stroke::new(1.0_f32, base) } else { Stroke::NONE },
        ..Default::default()
    };
    let flush = |job: &mut LayoutJob, buf: &mut String, f: TextFormat| {
        if !buf.is_empty() {
            job.append(buf, 0.0, f);
            buf.clear();
        }
    };

    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        // `kod`
        if c == '`' {
            if let Some(end) = chars[i + 1..].iter().position(|&x| x == '`') {
                flush(&mut job, &mut buf, fmt(bold, italic, strike));
                let code: String = chars[i + 1..i + 1 + end].iter().collect();
                job.append(
                    &code,
                    0.0,
                    TextFormat {
                        font_id: FontId::new(size - 1.5, FontFamily::Monospace),
                        color: C_INLINE_CODE,
                        background: C_INLINE_CODE_BG,
                        ..Default::default()
                    },
                );
                i += end + 2;
                continue;
            }
        }
        // **pogrubienie** / __pogrubienie__
        if (c == '*' && next == Some('*')) || (c == '_' && next == Some('_')) {
            flush(&mut job, &mut buf, fmt(bold, italic, strike));
            bold = !bold;
            i += 2;
            continue;
        }
        // ~~przekreslenie~~
        if c == '~' && next == Some('~') {
            flush(&mut job, &mut buf, fmt(bold, italic, strike));
            strike = !strike;
            i += 2;
            continue;
        }
        // *kursywa* / _kursywa_ (nie w srodku slowa dla _)
        if c == '*' || c == '_' {
            let prev = if i > 0 { chars[i - 1] } else { ' ' };
            let opening = !italic && next.is_some_and(|n| !n.is_whitespace());
            let closing = italic && !prev.is_whitespace();
            let word_inner = c == '_' && prev.is_alphanumeric() && next.is_some_and(|n| n.is_alphanumeric());
            if (opening || closing) && !word_inner {
                flush(&mut job, &mut buf, fmt(bold, italic, strike));
                italic = !italic;
                i += 1;
                continue;
            }
        }
        // [tekst](url)
        if c == '[' {
            if let Some(close) = chars[i..].iter().position(|&x| x == ']') {
                let close = i + close;
                if chars.get(close + 1) == Some(&'(') {
                    if let Some(pe) = chars[close..].iter().position(|&x| x == ')') {
                        flush(&mut job, &mut buf, fmt(bold, italic, strike));
                        let label: String = chars[i + 1..close].iter().collect();
                        job.append(
                            &label,
                            0.0,
                            TextFormat {
                                font_id: FontId::proportional(size),
                                color: theme::ACCENT_HOVER,
                                underline: Stroke::new(1.0_f32, theme::ACCENT_DIM),
                                ..Default::default()
                            },
                        );
                        i = close + pe + 1;
                        continue;
                    }
                }
            }
        }
        buf.push(c);
        i += 1;
    }
    flush(&mut job, &mut buf, fmt(bold, italic, strike));
    job
}

// ---------------- podswietlanie skladni ----------------

const KEYWORDS: &[&str] = &[
    // rust
    "fn", "let", "mut", "pub", "use", "mod", "impl", "struct", "enum", "trait", "match", "if",
    "else", "for", "while", "loop", "return", "break", "continue", "in", "as", "where", "self",
    "Self", "const", "static", "async", "await", "move", "ref", "type", "crate", "super", "dyn",
    "unsafe", "extern",
    // python
    "def", "class", "import", "from", "pass", "lambda", "with", "yield", "try", "except",
    "finally", "raise", "not", "and", "or", "is", "elif", "global", "nonlocal", "del", "assert",
    // js/ts
    "function", "var", "new", "this", "typeof", "instanceof", "export", "default", "extends",
    "interface", "implements", "catch", "throw", "delete", "void", "of", "do", "switch", "case",
    // go / c / java
    "package", "func", "go", "defer", "chan", "map", "range", "select", "int", "char", "float",
    "double", "bool", "long", "unsigned", "signed", "include", "define", "private", "protected",
    "public", "final", "virtual", "override", "namespace", "template", "typename", "sizeof",
    // shell
    "echo", "then", "fi", "done", "esac", "local", "export", "source", "sudo", "cd",
    // stale
    "true", "false", "null", "nil", "None", "True", "False", "undefined", "Some", "Ok", "Err",
];

fn hash_comments(lang: &str) -> bool {
    matches!(
        lang,
        "py" | "python" | "sh" | "bash" | "zsh" | "shell" | "console" | "toml" | "yaml" | "yml"
            | "ruby" | "rb" | "perl" | "r" | "make" | "makefile" | "dockerfile" | "conf" | "ini"
            | "nix" | "fish" | "ps1" | "powershell"
    )
}

/// Podswietla kod prostym tokenizerem (wystarczy dla wiekszosci jezykow).
pub fn highlight(code: &str, lang: &str) -> LayoutJob {
    let lang = lang.to_lowercase();
    let mut job = LayoutJob::default();
    let put = |job: &mut LayoutJob, s: &str, c: Color32, italic: bool| {
        job.append(
            s,
            0.0,
            TextFormat {
                font_id: FontId::new(CODE_SIZE, FontFamily::Monospace),
                color: c,
                italics: italic,
                ..Default::default()
            },
        );
    };

    // diff: kolor calych linii
    if lang == "diff" || lang == "patch" {
        for (n, line) in code.lines().enumerate() {
            let c = if line.starts_with('+') {
                H_ADD
            } else if line.starts_with('-') {
                H_DEL
            } else if line.starts_with("@@") {
                H_FUNC
            } else {
                H_DEFAULT
            };
            if n > 0 {
                put(&mut job, "\n", H_DEFAULT, false);
            }
            put(&mut job, line, c, false);
        }
        return job;
    }

    // zlecenia dla subagentow (```subagent qwen, ```ask) i zwykly tekst: bez podswietlania skladni
    let first = lang.split_whitespace().next().unwrap_or("");
    if matches!(first, "subagent" | "ask" | "text" | "txt" | "plain") {
        put(&mut job, code, H_DEFAULT, false);
        return job;
    }

    let hash = hash_comments(&lang);
    let sql_like = matches!(lang.as_str(), "sql" | "lua" | "haskell" | "hs");
    let chars: Vec<char> = code.chars().collect();
    let n = chars.len();
    let mut i = 0;
    while i < n {
        let c = chars[i];
        // komentarz liniowy
        let line_comment = (c == '/' && chars.get(i + 1) == Some(&'/') && !hash)
            || (c == '#' && hash)
            || (c == '-' && chars.get(i + 1) == Some(&'-') && sql_like);
        if line_comment {
            let end = chars[i..].iter().position(|&x| x == '\n').map(|p| i + p).unwrap_or(n);
            put(&mut job, &chars[i..end].iter().collect::<String>(), H_COMMENT, true);
            i = end;
            continue;
        }
        // komentarz blokowy
        if c == '/' && chars.get(i + 1) == Some(&'*') {
            let mut end = n;
            let mut j = i + 2;
            while j + 1 < n {
                if chars[j] == '*' && chars[j + 1] == '/' {
                    end = j + 2;
                    break;
                }
                j += 1;
            }
            put(&mut job, &chars[i..end].iter().collect::<String>(), H_COMMENT, true);
            i = end;
            continue;
        }
        // napis
        if c == '"' || c == '\'' || c == '`' {
            // apostrof w rust (lifetime 'a) - nie traktuj jak napisu, jesli brak zamkniecia w linii
            let mut j = i + 1;
            let mut closed = false;
            while j < n {
                if chars[j] == '\\' {
                    j += 2;
                    continue;
                }
                if chars[j] == c {
                    closed = true;
                    break;
                }
                if chars[j] == '\n' && c != '`' {
                    break;
                }
                j += 1;
            }
            if closed {
                put(&mut job, &chars[i..=j].iter().collect::<String>(), H_STRING, false);
                i = j + 1;
                continue;
            }
        }
        // liczba
        if c.is_ascii_digit() {
            let mut j = i;
            while j < n && (chars[j].is_ascii_alphanumeric() || chars[j] == '.' || chars[j] == '_') {
                j += 1;
            }
            put(&mut job, &chars[i..j].iter().collect::<String>(), H_NUMBER, false);
            i = j;
            continue;
        }
        // identyfikator
        if c.is_alphabetic() || c == '_' || c == '$' || c == '@' {
            let mut j = i + 1;
            while j < n && (chars[j].is_alphanumeric() || chars[j] == '_') {
                j += 1;
            }
            let word: String = chars[i..j].iter().collect();
            let mut k = j;
            while k < n && chars[k] == ' ' {
                k += 1;
            }
            let col = if KEYWORDS.contains(&word.as_str()) {
                H_KEYWORD
            } else if chars.get(k) == Some(&'(') || chars.get(j) == Some(&'!') {
                H_FUNC
            } else if word.chars().next().is_some_and(|f| f.is_uppercase()) {
                H_TYPE
            } else {
                H_DEFAULT
            };
            put(&mut job, &word, col, false);
            i = j;
            continue;
        }
        // reszta (interpunkcja, spacje) - zbierz ciag
        let mut j = i + 1;
        while j < n {
            let d = chars[j];
            if d.is_alphanumeric()
                || matches!(d, '_' | '"' | '\'' | '`' | '/' | '#' | '-' | '$' | '@')
            {
                break;
            }
            j += 1;
        }
        put(&mut job, &chars[i..j].iter().collect::<String>(), H_DEFAULT, false);
        i = j;
    }
    job
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delegation_blocks_are_plain_text() {
        let job = highlight("Zbadaj crate toml: API", "subagent qwen");
        assert_eq!(job.sections.len(), 1);
        assert_eq!(job.sections[0].format.color, H_DEFAULT);
        assert!(highlight("fn main() {}", "rust").sections.len() > 1);
    }

    #[test]
    fn splits_table_rows_with_escaped_pipe() {
        assert_eq!(split_row("| a | **b** | c\\|d |"), vec!["a", "**b**", "c|d"]);
        assert_eq!(split_row("x | y"), vec!["x", "y"]);
    }
}
