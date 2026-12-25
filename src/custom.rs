//! Wlasne instrukcje (OCTO.md jak CLAUDE.md), wlasne komendy "/" z plikow Markdown
//! i instrukcje pracy z sejfem Obsidian.

use std::path::{Path, PathBuf};

/// Katalog ustawien OctoCode (~/.config/octocode; $OCTOCODE_CONFIG_DIR w testach).
pub fn config_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("OCTOCODE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return PathBuf::from(d);
    }
    home().join(".config/octocode")
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
}

/// Krotka sciezka do komunikatow (~ zamiast katalogu domowego).
pub fn tilde(p: &Path) -> String {
    let h = home();
    match p.strip_prefix(&h) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => p.display().to_string(),
    }
}

// ============================== INSTRUKCJE ==============================

pub fn global_instructions() -> PathBuf {
    config_dir().join("OCTO.md")
}

/// Istniejace pliki instrukcji: globalny OCTO.md, OCTO.md projektu, a dla silnikow web takze
/// AGENTS.md / CLAUDE.md projektu (opencode czyta je sam).
pub fn instruction_files(cwd: &Path, web: bool) -> Vec<PathBuf> {
    let mut v = vec![global_instructions(), cwd.join("OCTO.md")];
    if web {
        v.push(cwd.join("AGENTS.md"));
        v.push(cwd.join("CLAUDE.md"));
    }
    v.dedup();
    v.into_iter().filter(|p| p.is_file()).collect()
}

/// Limit jednego pliku instrukcji w prompcie.
const FILE_BUDGET: usize = 12_000;

fn cap(s: &str, n: usize) -> String {
    if s.len() <= n {
        return s.to_string();
    }
    let mut end = n;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n[... uciete]", &s[..end])
}

/// Instrukcje sejfu Obsidian dla agenta.
pub fn vault_block(path: &str) -> String {
    format!(
        "[SEJF OBSIDIAN] Uzytkownik prowadzi baze wiedzy Obsidian w katalogu {path}. Mozesz ja czytac, tworzyc w niej notatki i je edytowac.\n\
- Gdy pytanie dotyczy wiedzy, projektow albo notatek uzytkownika, najpierw poszukaj w sejfie: grep -ril \"<fraza>\" \"{path}\" --include='*.md' oraz find \"{path}\" -name '*.md' -ipath '*<temat>*'. Przeczytaj znalezione notatki i podaj ich sciezki.\n\
- Nowa notatka: plik .md w pasujacym folderze, na poczatku frontmatter YAML (tags: [..], created: RRRR-MM-DD), potem tresc w Markdown. Lacz notatki przez [[wikilinki]] (nazwa pliku bez .md) i #tagi.\n\
- Edycja: uzupelniaj notatke (dopisz sekcje, popraw fragment), nie nadpisuj calosci; zachowaj frontmatter i istniejace linki.\n\
- Nie ruszaj katalogu .obsidian/ i nie usuwaj ani nie przenos notatek bez wyraznej prosby uzytkownika."
    )
}

/// Blok instrukcji uzytkownika do promptu (pusty, gdy nie ma plikow ani sejfu).
pub fn instructions_block(cwd: &Path, web: bool, vault: Option<&str>) -> String {
    let mut out = String::new();
    for p in instruction_files(cwd, web) {
        let Ok(text) = std::fs::read_to_string(&p) else { continue };
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        if out.is_empty() {
            out.push_str("[INSTRUKCJE UZYTKOWNIKA - stosuj sie do nich]\n");
        }
        out.push_str(&format!("# {}\n{}\n\n", tilde(&p), cap(text, FILE_BUDGET)));
    }
    if let Some(v) = vault.filter(|v| !v.trim().is_empty()) {
        out.push_str(&vault_block(v.trim()));
    }
    out.trim_end().to_string()
}

/// Prosba do agenta o napisanie OCTO.md dla projektu (/init).
pub fn init_prompt() -> String {
    "Przejrzyj ten projekt (struktura, jezyk, jak zbudowac, uruchomic i przetestowac, konwencje kodu, wazne pliki i pulapki) i utworz w katalogu glownym plik OCTO.md ze zwiezlymi instrukcjami dla agentow AI, ktore beda tu pracowac. Jesli OCTO.md juz istnieje, uzupelnij go zamiast nadpisywac. Na koniec krotko powiedz, co w nim jest.".into()
}

// ============================== WLASNE KOMENDY ==============================

#[derive(Clone, Debug, PartialEq)]
pub struct Command {
    /// bez ukosnika, np. "review"
    pub name: String,
    pub desc: String,
    pub body: String,
    /// opcjonalnie z frontmattera: silnik, agent, tryb pracy
    pub engine: Option<String>,
    pub agent: Option<String>,
    pub mode: Option<String>,
    pub source: PathBuf,
}

/// Katalogi komend w kolejnosci pierwszenstwa: projekt, OctoCode, opencode (tylko odczyt).
pub fn command_dirs(cwd: &Path) -> Vec<PathBuf> {
    vec![cwd.join(".octocode/commands"), config_dir().join("commands"), home().join(".config/opencode/commands")]
}

fn valid_name(n: &str) -> bool {
    !n.is_empty() && n.len() <= 40 && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Frontmatter `--- klucz: wartosc ---` i tresc pod nim.
pub fn frontmatter(text: &str) -> (Vec<(String, String)>, String) {
    let t = text.trim_start_matches('\u{feff}');
    let Some(rest) = t.strip_prefix("---") else { return (Vec::new(), t.to_string()) };
    let Some(end) = rest.find("\n---") else { return (Vec::new(), t.to_string()) };
    let fm = rest[..end]
        .lines()
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_lowercase(), v.trim().trim_matches(['"', '\'']).to_string()))
        .filter(|(k, _)| !k.is_empty())
        .collect();
    let body = rest[end + 4..].trim_start_matches(['-']).trim_start_matches(['\r', '\n']);
    (fm, body.to_string())
}

pub fn parse_command(name: &str, text: &str, source: PathBuf) -> Command {
    let (fm, body) = frontmatter(text);
    let get = |k: &str| fm.iter().find(|(kk, _)| kk == k).map(|(_, v)| v.clone()).filter(|v| !v.is_empty());
    let desc = get("description").unwrap_or_else(|| {
        let first = body.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
        first.chars().take(80).collect()
    });
    Command {
        name: name.to_lowercase(),
        desc,
        body: body.trim().to_string(),
        engine: get("engine"),
        agent: get("agent"),
        mode: get("mode"),
        source,
    }
}

/// Wszystkie wlasne komendy; nazwy z `reserved` (wbudowane) sa pomijane, wczesniejszy katalog wygrywa.
pub fn load_commands(cwd: &Path, reserved: &[&str]) -> Vec<Command> {
    let mut out: Vec<Command> = Vec::new();
    for dir in command_dirs(cwd) {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut files: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().map_or(false, |x| x == "md") && p.is_file())
            .collect();
        files.sort();
        for p in files {
            let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else { continue };
            let name = stem.to_lowercase();
            let builtin = reserved.iter().any(|r| r.trim_start_matches('/').split_whitespace().next() == Some(name.as_str()));
            if !valid_name(&name) || builtin || out.iter().any(|c| c.name == name) {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(&p) {
                out.push(parse_command(&name, &text, p));
            }
        }
    }
    out
}

/// Tresc komendy z argumentami: $ARGUMENTS (calosc) i $1..$9 (kolejne slowa). Bez znacznikow
/// argumenty trafiaja na koniec.
pub fn expand(body: &str, args: &str) -> String {
    let args = args.trim();
    let words: Vec<&str> = args.split_whitespace().collect();
    let has_marks = body.contains("$ARGUMENTS") || (1..=9).any(|i| body.contains(&format!("${i}")));
    let mut s = body.replace("$ARGUMENTS", args);
    for i in (1..=9).rev() {
        s = s.replace(&format!("${i}"), words.get(i - 1).copied().unwrap_or(""));
    }
    if !has_marks && !args.is_empty() {
        s = format!("{}\n\n{args}", s.trim_end());
    }
    s.trim().to_string()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// testy podmieniaja $OCTOCODE_CONFIG_DIR - po kolei
    pub(crate) static ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn frontmatter_and_expansion() {
        let c = parse_command(
            "Review",
            "---\ndescription: \"Przeglad zmian\"\nagent: plan\nmode: orkiestra\n---\n\nPrzejrzyj $1 pod katem: $ARGUMENTS\n",
            PathBuf::from("/x/review.md"),
        );
        assert_eq!((c.name.as_str(), c.desc.as_str()), ("review", "Przeglad zmian"));
        assert_eq!((c.agent.as_deref(), c.mode.as_deref(), c.engine), (Some("plan"), Some("orkiestra"), None));
        assert_eq!(expand(&c.body, "src/main.rs bledy"), "Przejrzyj src/main.rs pod katem: src/main.rs bledy");
        // bez frontmattera: opis z pierwszej linii, argumenty na koniec
        let c = parse_command("x", "Zrob porzadek\nw kodzie", PathBuf::new());
        assert_eq!(c.desc, "Zrob porzadek");
        assert_eq!(expand(&c.body, "w src"), "Zrob porzadek\nw kodzie\n\nw src");
        assert_eq!(expand("bez argumentow", ""), "bez argumentow");
    }

    #[test]
    fn commands_from_dirs_with_priority_and_reserved_names() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        let d = std::env::temp_dir().join(format!("octo-cmds-{}", std::process::id()));
        let proj = d.join("proj");
        std::fs::create_dir_all(proj.join(".octocode/commands")).unwrap();
        std::fs::create_dir_all(d.join("cfg/commands")).unwrap();
        std::fs::write(proj.join(".octocode/commands/deploy.md"), "---\ndescription: projektowy\n---\nA").unwrap();
        std::fs::write(d.join("cfg/commands/deploy.md"), "---\ndescription: globalny\n---\nB").unwrap();
        std::fs::write(d.join("cfg/commands/notatka.md"), "Zapisz notatke: $ARGUMENTS").unwrap();
        std::fs::write(d.join("cfg/commands/loop.md"), "nie moze nadpisac wbudowanej").unwrap();
        std::fs::write(d.join("cfg/commands/zla nazwa.md"), "x").unwrap();
        std::env::set_var("OCTOCODE_CONFIG_DIR", d.join("cfg"));
        let cmds = load_commands(&proj, &["/loop", "/loop stop", "/new"]);
        std::env::remove_var("OCTOCODE_CONFIG_DIR");
        let names: Vec<&str> = cmds.iter().map(|c| c.name.as_str()).collect();
        assert!(names.contains(&"deploy") && names.contains(&"notatka"), "{names:?}");
        assert!(!names.contains(&"loop") && !names.contains(&"zla nazwa"), "{names:?}");
        assert_eq!(cmds.iter().find(|c| c.name == "deploy").unwrap().desc, "projektowy");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn instructions_collect_files_and_vault() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        let d = std::env::temp_dir().join(format!("octo-instr-{}", std::process::id()));
        let proj = d.join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        std::fs::create_dir_all(d.join("cfg")).unwrap();
        std::fs::write(d.join("cfg/OCTO.md"), "Odpowiadaj po polsku.").unwrap();
        std::fs::write(proj.join("OCTO.md"), "Testy: cargo test").unwrap();
        std::fs::write(proj.join("AGENTS.md"), "Zasady repo").unwrap();
        std::env::set_var("OCTOCODE_CONFIG_DIR", d.join("cfg"));
        let oc = instructions_block(&proj, false, None);
        let web = instructions_block(&proj, true, Some("/sejf"));
        let none = instructions_block(&d.join("brak"), false, None);
        std::env::remove_var("OCTOCODE_CONFIG_DIR");
        let _ = std::fs::remove_dir_all(&d);
        assert!(oc.starts_with("[INSTRUKCJE UZYTKOWNIKA") && oc.contains("Odpowiadaj po polsku.") && oc.contains("cargo test"));
        assert!(!oc.contains("Zasady repo"), "opencode czyta AGENTS.md sam");
        assert!(web.contains("Zasady repo") && web.contains("[SEJF OBSIDIAN]") && web.contains("/sejf"));
        assert!(none.is_empty() || !none.contains("Testy"), "{none}");
    }
}
