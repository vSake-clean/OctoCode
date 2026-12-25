//! Sterowanie pulpitem (bin/octo-pulpit): opis dla agentow, przelacznik z ustawien i wstrzymanie,
//! gdy OctoCode czeka na zgode uzytkownika. Przelacznik lezy w <ustawienia>/pulpit.json, bo czyta go
//! tez proces sterowania uruchamiany przez innych agentow (Claude Code, Codex, OpenCode, Antigravity).

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

pub const MODES: [&str; 3] = ["off", "look", "full"];

pub fn tool() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().map(|d| d.join("bin/octo-pulpit")).find(|p| p.is_file())
}

fn settings_file() -> PathBuf {
    crate::custom::config_dir().join("pulpit.json")
}

fn read() -> Value {
    std::fs::read_to_string(settings_file()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(|| json!({}))
}

/// off (domyslnie), look (tylko zrzuty) albo full.
pub fn mode() -> &'static str {
    let v = read();
    MODES.into_iter().find(|m| v["mode"].as_str() == Some(m)).unwrap_or("off")
}

/// Kolorowy kursor agenta z nazwa po najechaniu (domyslnie wlaczony).
pub fn cursor() -> bool {
    read()["cursor"].as_bool() != Some(false)
}

pub fn set(mode: &str, cursor: bool) -> Result<(), String> {
    if !MODES.contains(&mode) {
        return Err(format!("Nieznany tryb pulpitu: {mode}"));
    }
    let file = settings_file();
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, format!("{}\n", json!({"mode": mode, "cursor": cursor}))).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, file).map_err(|e| e.to_string())
}

/// Ten sam plik, ktory sprawdza desktop/pulpit.cjs przed kazdym kliknieciem.
fn hold_file() -> PathBuf {
    if let Some(p) = std::env::var_os("OCTO_PULPIT_HOLD").filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    match std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).filter(|d| d.is_dir()) {
        Some(d) => d.join("octocode/pulpit-wstrzymaj"),
        None => {
            use std::os::unix::fs::MetadataExt;
            let uid = std::fs::metadata("/proc/self").map(|m| m.uid()).unwrap_or(0);
            std::env::temp_dir().join(format!("octocode-{uid}/pulpit-wstrzymaj"))
        }
    }
}

static HOLDS: AtomicUsize = AtomicUsize::new(0);

/// Dopoki zyje, agenci nie klikaja ani nie pisza: inaczej ktorys moglby sam kliknac "Uruchom" w oknie zgody.
pub struct Hold;

impl Hold {
    pub fn new() -> Hold {
        if HOLDS.fetch_add(1, Ordering::SeqCst) == 0 {
            let f = hold_file();
            if let Some(dir) = f.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(f, std::process::id().to_string());
        }
        Hold
    }
}

impl Drop for Hold {
    fn drop(&mut self) {
        if HOLDS.fetch_sub(1, Ordering::SeqCst) == 1 {
            let _ = std::fs::remove_file(hold_file());
        }
    }
}

/// Dopisek do instrukcji agenta, gdy uzytkownik wlaczyl sterowanie pulpitem. `eyes` jak w shots::help.
pub fn help(eyes: Option<bool>) -> String {
    let m = mode();
    let Some(t) = tool().filter(|_| m != "off") else { return String::new() };
    let t = format!("'{}'", t.display().to_string().replace('\'', "'\\''"));
    let see = match eyes {
        Some(true) => "OctoCode dolaczy zrzut do nastepnej wiadomosci, wiec go obejrzysz.",
        Some(false) => "Twoj model nie widzi obrazow, wiec nie klikaj na slepo: podaj sciezke zrzutu w bloku ask dla modelu, ktory widzi (gemini, chatgpt, claude, qwen, kimi), i popros o wspolrzedne.",
        None => "Zrzut otworz narzedziem read.",
    };
    let look = format!(
        "- Pulpit uzytkownika: '{t} screenshot' robi zrzut calego ekranu i zapisuje go w .octocode/zdjecia. {see} --region X,Y,W,H daje zblizenie obszaru, --grid rysuje siatke z podpisanymi wspolrzednymi. Lista okien: {t} windows. Rob zrzuty tylko wtedy, gdy zadanie dotyczy tego, co jest na ekranie: trafiaja do modelu razem z cala zawartoscia ekranu.\n"
    );
    if m == "look" {
        return look + "  Uzytkownik pozwolil tylko patrzec: klikanie i pisanie sa wylaczone.\n";
    }
    format!(
        "{look}  Mozesz tez sterowac pulpitem. Wspolrzedne to piksele pelnego zrzutu. {t} click X Y [--right|--middle|--double|--with ctrl], move X Y, drag X1 Y1 X2 Y2, down/up [X Y] (przytrzymanie przycisku), scroll [X Y] down 3, type \"tekst\" [--paste dla dlugiego tekstu], key ctrl+s (kilka po kolei: \"ctrl+a delete\"), hold shift --ms 500, focus ID, clipboard [tekst], wait MS. Kilka dzialan naraz z jednym zrzutem na koncu: {t} steps '[{{\"action\":\"click\",\"x\":10,\"y\":20}},{{\"action\":\"type\",\"text\":\"hej\"}}]'. --shot po dzialaniu robi zrzut.\n  Zasady: najpierw zrzut, potem dzialanie; po kazdym kroku sprawdz efekt. Nie klikaj w okno OctoCode i nie wysylaj niczego w imieniu uzytkownika, jesli o to nie prosil. Gdy uzytkownik ruszy mysza, dzialanie zostaje przerwane: zrob nowy zrzut i nie walcz z nim o kursor.\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_hold_and_help() {
        let _g = crate::custom::tests::ENV.lock().unwrap_or_else(|e| e.into_inner());
        let d = std::env::temp_dir().join(format!("octo-pulpit-{}", std::process::id()));
        std::env::set_var("OCTOCODE_CONFIG_DIR", d.join("cfg"));
        std::env::set_var("OCTO_PULPIT_HOLD", d.join("hold"));
        assert_eq!((mode(), cursor()), ("off", true));
        assert!(help(Some(true)).is_empty());
        set("look", false).unwrap();
        assert_eq!((mode(), cursor()), ("look", false));
        assert!(set("all", true).is_err());
        {
            let _a = Hold::new();
            let _b = Hold::new();
            assert_eq!(std::fs::read_to_string(d.join("hold")).unwrap(), std::process::id().to_string());
            drop(_a);
            assert!(d.join("hold").exists());
        }
        assert!(!d.join("hold").exists());
        std::env::remove_var("OCTOCODE_CONFIG_DIR");
        std::env::remove_var("OCTO_PULPIT_HOLD");
        std::fs::remove_dir_all(d).unwrap();
    }
}
