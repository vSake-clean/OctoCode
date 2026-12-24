//! Jezyk tekstow, ktore program zapisuje na dysku. Domyslnie polski; okno przysyla swoj wybor akcja "lang".
//! Slownik jest wspolny z oknem (desktop/en.json): `{}` w kluczu lapie zmienna czesc, tak jak w desktop/lang.cjs.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

static EN: AtomicBool = AtomicBool::new(false);

pub fn set(lang: &str) {
    EN.store(lang == "en", Ordering::Relaxed);
}
pub fn en() -> bool {
    EN.load(Ordering::Relaxed)
}

/// Poczatki kluczy, w ktorych zmienna czesc to slowa modelu, komenda albo nazwy plikow. Zostaje doslownie,
/// tak samo jak kazda zmienna w cudzyslowie „”.
const FOREIGN: [&str; 6] = ["pytanie: ", "subagent: ", "Po {} rundach", "Przy cofaniu", "Nie powstał żaden", "{}` → "];

struct Shape {
    key: Vec<&'static str>,
    out: Vec<&'static str>,
    foreign: bool,
}
type Dict = (HashMap<&'static str, &'static str>, Vec<Shape>);

fn dict() -> &'static Dict {
    static DICT: OnceLock<Dict> = OnceLock::new();
    DICT.get_or_init(|| {
        let all: HashMap<String, String> = serde_json::from_str(include_str!("../desktop/en.json")).expect("en.json");
        // slownik zyje do konca programu
        let exact: HashMap<&str, &str> = all.into_iter().map(|(k, v)| (&*k.leak(), &*v.leak())).collect();
        let mut keys: Vec<&str> = exact.keys().copied().filter(|k| k.contains("{}")).collect();
        keys.sort_by_key(|k| (std::cmp::Reverse(k.len()), *k));
        let shape = |k: &&'static str| Shape { key: k.split("{}").collect(), out: exact[k].split("{}").collect(), foreign: FOREIGN.iter().any(|f| k.starts_with(f)) };
        let shapes = keys.iter().map(shape).filter(|s| s.key.len() == s.out.len()).collect();
        (exact, shapes)
    })
}

/// Zmienne czesci tekstu, ktory pasuje do klucza; kazda ma co najmniej jeden znak.
fn capture<'a>(s: &'a str, key: &[&str]) -> Option<Vec<&'a str>> {
    let mut rest = s.strip_prefix(key[0])?;
    let mut got = Vec::new();
    for (i, lit) in key.iter().enumerate().skip(1) {
        let first = rest.chars().next()?.len_utf8();
        let at = if i + 1 == key.len() { rest.strip_suffix(lit)?.len() } else { first + rest[first..].find(lit)? };
        if at < first {
            return None;
        }
        got.push(&rest[..at]);
        rest = &rest[at + lit.len()..];
    }
    Some(got)
}

/// Angielski odpowiednik komunikatu programu. Tekst, ktorego slownik nie zna, zostaje bez zmian.
pub fn english(s: &str) -> String {
    let (exact, shapes) = dict();
    if let Some(x) = exact.get(s) {
        return x.to_string();
    }
    for x in shapes {
        let Some(got) = capture(s, &x.key) else { continue };
        let mut out = x.out[0].to_string();
        for (i, v) in got.into_iter().enumerate() {
            let raw = x.foreign || x.key[i].ends_with('„');
            out += &if raw { v.to_string() } else { english(v) };
            out += x.out[i + 1];
        }
        return out;
    }
    s.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn program_messages_are_translated_and_foreign_text_stays() {
        assert_eq!(english("Testy"), "Tests");
        assert_eq!(english("silnik: przekroczono czas tury"), "engine: the turn took too long");
        assert_eq!(english("Zadanie „Testy” nie przeszło sprawdzenia mimo 3 prób."), "The task “Testy” failed its check after 3 attempts.");
        assert_eq!(english("pytanie: Testy"), "question: Testy");
        assert_eq!(english("`echo Testy` → kod 1"), "`echo Testy` → exit code 1");
        assert_eq!(english("za dużo zadań: 41 (limit 40)"), "too many tasks: 41 (limit 40)");
        for x in ["", "Napisz mi wiersz o łące", "silnik: ", "„”", "ż"] {
            assert_eq!(english(x), x);
        }
    }
}
