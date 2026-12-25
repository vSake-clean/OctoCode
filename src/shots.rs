//! Zdjecia robione przez agentow: polecenie bin/octo-zdjecie zapisuje PNG w <projekt>/.octocode/zdjecia,
//! a OctoCode dolacza je do nastepnej wiadomosci na stronach, ktore widza obrazy.

use crate::util;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MARK: &str = "[ZDJECIE] ";
/// Ile zdjec dolaczamy do jednej wiadomosci i jak duze.
const MAX: usize = 4;
const MAX_BYTES: u64 = 8 << 20;

/// Strony, ktorym wysylamy obraz. DeepSeek widzi obrazy od V4 Flash; Z.ai w zwyklym czacie dostaje sam opis.
pub fn sees(site: &str) -> bool {
    matches!(site, "chatgpt" | "claude" | "gemini" | "qwen" | "kimi" | "deepseek")
}

pub fn tool() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().map(|d| d.join("bin/octo-zdjecie")).find(|p| p.is_file())
}

/// Dopisek do instrukcji agenta. `eyes`: Some(true) = strona dostanie obraz, Some(false) = tylko opis,
/// None = OpenCode, ktory otwiera obraz wlasnym narzedziem. `calls` = agent moze pytac inne modele.
pub fn help(eyes: Option<bool>, calls: bool) -> String {
    let Some(t) = tool() else { return String::new() };
    let t = t.display().to_string().replace('\'', "'\\''");
    let see = match eyes {
        Some(true) => "OctoCode dolaczy obraz do nastepnej wiadomosci, wiec obejrzyj go i popraw to, co widac.".to_string(),
        Some(false) => "Obrazu nie zobaczysz, ale dostaniesz opis: wymiary, wystajaca tresc, bledy konsoli i widoczny tekst.".to_string(),
        None => "Obraz otworz narzedziem read. Jesli Twoj model nie widzi obrazow, korzystaj z opisu w wyniku.".to_string(),
    };
    let ask = if calls {
        " Mozesz tez podac sciezke zdjecia w bloku ask albo subagent dla modelu, ktory widzi obrazy (gemini, chatgpt, claude, qwen, kimi, deepseek): OctoCode dolaczy je do pytania."
    } else {
        ""
    };
    format!(
        "- Zdjecia: polecenie '{t}' <adres albo plik> robi zdjecie strony, pliku HTML lub obrazu i zapisuje je w .octocode/zdjecia. Opcje: --telefon, --szer N, --wys N, --cala, --czekaj MS. Rob je, gdy budujesz cos widocznego (sprawdz tez --telefon) albo gdy potrzebujesz wzoru z podanej strony. {see}{ask}\n"
    )
}

/// Prawdziwe zdjecie z katalogu .octocode/zdjecia wewnatrz ktoregos z `roots`. Dzieki temu wypisana
/// skads sciezka nie wysle na strone innego pliku.
fn valid(p: &str, roots: &[&Path]) -> Option<PathBuf> {
    let p = std::fs::canonicalize(p.trim()).ok()?;
    let name = p.file_name()?.to_str()?;
    let inside = p.parent()?.ends_with(".octocode/zdjecia") && roots.iter().filter_map(|r| std::fs::canonicalize(r).ok()).any(|r| p.starts_with(r));
    let small = std::fs::metadata(&p).is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES);
    if !inside || !small || !name.starts_with("zdjecie-") || !name.ends_with(".png") {
        return None;
    }
    let mut head = [0u8; 8];
    std::io::Read::read_exact(&mut std::fs::File::open(&p).ok()?, &mut head).ok()?;
    (head == *b"\x89PNG\r\n\x1a\n").then_some(p)
}

fn collect<'a>(found: impl Iterator<Item = &'a str>, roots: &[&Path]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for p in found.filter_map(|p| valid(p, roots)) {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    let extra = out.len().saturating_sub(MAX);
    out.drain(..extra);
    out
}

/// Zdjecia z wyniku komendy.
pub fn made(out: &str, roots: &[&Path]) -> Vec<PathBuf> {
    collect(out.lines().filter_map(|l| l.strip_prefix(MARK)), roots)
}

/// Zdjecia, ktorych sciezki agent wpisal w zleceniu dla innego modelu.
pub fn named(text: &str, cwd: &Path) -> Vec<PathBuf> {
    let words = text.split(|c: char| c.is_whitespace() || "\"'`()<>,;".contains(c)).filter(|w| w.contains(".octocode/zdjecia/"));
    // za sciezka moze stac interpunkcja, np. "...png?"
    let full: Vec<String> = words.filter_map(|w| Some(cwd.join(&w[..w.rfind(".png")? + 4]).display().to_string())).collect();
    collect(full.iter().map(String::as_str), &[cwd])
}

/// Zalaczniki dla rozszerzenia przegladarki.
pub fn uploads(paths: &[PathBuf]) -> Vec<Value> {
    paths
        .iter()
        .rev()
        .take(MAX)
        .rev()
        .filter_map(|p| Some(json!({"name": p.file_name()?.to_str()?, "mime": "image/png", "b64": util::base64(&std::fs::read(p).ok()?)})))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_real_shots_of_this_project_are_attached() {
        let root = std::env::temp_dir().join(format!("octo-shots-{}", std::process::id()));
        let (a, b) = (root.join("a"), root.join("b"));
        let png = b"\x89PNG\r\n\x1a\nreszta";
        for d in [&a, &b] {
            std::fs::create_dir_all(d.join(".octocode/zdjecia")).unwrap();
            std::fs::write(d.join(".octocode/zdjecia/zdjecie-1-1.png"), png).unwrap();
        }
        let dir = a.join(".octocode/zdjecia");
        std::fs::write(a.join("sekret.png"), png).unwrap();
        std::fs::write(dir.join("zdjecie-2-1.png"), "to nie obraz").unwrap();
        std::os::unix::fs::symlink(a.join("sekret.png"), dir.join("zdjecie-3-1.png")).unwrap();
        let good = dir.join("zdjecie-1-1.png");
        let line = |p: &Path| format!("[ZDJECIE] {}\n", p.display());
        let out = [line(&good), line(&good), line(&a.join("sekret.png")), line(&dir.join("zdjecie-2-1.png")), line(&dir.join("zdjecie-3-1.png")), line(&b.join(".octocode/zdjecia/zdjecie-1-1.png")), format!("| {}", line(&good))].concat();
        let want = vec![std::fs::canonicalize(&good).unwrap()];
        assert_eq!(made(&out, &[&a]), want);
        assert!(made(&format!("| {}", line(&good)), &[&a]).is_empty());
        assert_eq!(named("Czy `.octocode/zdjecia/zdjecie-1-1.png`, jest czytelne? A .octocode/zdjecia/zdjecie-1-1.png? ../b/.octocode/zdjecia/zdjecie-1-1.png", &a), want);
        let up = uploads(&want);
        assert_eq!((up.len(), up[0]["mime"].as_str(), up[0]["b64"].as_str()), (1, Some("image/png"), Some(util::base64(png).as_str())));
        assert!(sees("gemini") && sees("deepseek") && !sees("zai"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
