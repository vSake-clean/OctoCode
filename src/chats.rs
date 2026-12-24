//! Zapis rozmow OctoCode (kazdy silnik): jeden plik JSON na rozmowe w
//! ~/.local/share/octocode/chats/<id>.json (id = "oc_<unix_ms>"). Starsze rozmowy DeepSeek
//! leza w ~/.local/share/octocode/deepseek/ds_<unix_ms>.json i nadal sa czytane.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct SavedTool {
    pub id: String,
    pub name: String,
    pub status: String,
    #[serde(default)]
    pub input: serde_json::Value,
    #[serde(default)]
    pub output: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct SavedMsg {
    pub user: bool,
    pub content: String,
    #[serde(default)]
    pub reasoning: String,
    #[serde(default)]
    pub tools: Vec<SavedTool>,
}

/// Rozmowy bez pola `engine` pochodza ze starszych wersji, w ktorych zapisywal sie tylko DeepSeek.
fn legacy_engine() -> String {
    "deepseek".into()
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct SavedChat {
    pub id: String,
    pub title: String,
    pub created: i64,
    pub updated: i64,
    pub cwd: String,
    pub agent: String,
    #[serde(default = "legacy_engine")]
    pub engine: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: String,
    /// sesja opencode (kontynuacja przez `-s`)
    #[serde(default)]
    pub session: Option<String>,
    /// adres czatu na stronie - dzieki niemu mozna kontynuowac rozmowe
    #[serde(default)]
    pub chat_url: Option<String>,
    #[serde(default)]
    pub messages: Vec<SavedMsg>,
    /// tryb pracy (solo / plan / orkiestra)
    #[serde(default)]
    pub mode: crate::orchestra::Mode,
    /// drzewo zadan (tury, planer, wykonawca, recenzent, subagenci)
    #[serde(default)]
    pub tasks: Vec<crate::engine::TaskInfo>,
}

/// Naglowek rozmowy do listy w panelu bocznym (bez wiadomosci).
#[derive(Deserialize, Clone)]
pub struct Head {
    pub id: String,
    pub title: String,
    pub updated: i64,
    pub cwd: String,
    #[serde(default = "legacy_engine")]
    pub engine: String,
    #[serde(default)]
    pub session: Option<String>,
}

fn data_dir(env: &str, name: &str) -> PathBuf {
    if let Ok(d) = std::env::var(env) {
        return PathBuf::from(d);
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".local/share/octocode").join(name)
}

/// Katalog starszych rozmow DeepSeek (ds_*).
fn legacy_dir() -> PathBuf {
    data_dir("OCTOCODE_DS_DIR", "deepseek")
}

/// Katalog rozmow OctoCode (oc_*).
fn chats_dir() -> PathBuf {
    data_dir("OCTOCODE_CHATS_DIR", "chats")
}

/// Katalog roboczy pytan pluginow (konfiguracja OpenCode bez narzedzi).
pub fn ask_dir() -> PathBuf {
    data_dir("OCTOCODE_ASK_DIR", "ask")
}

/// Stan misji rozmowy (`id` z pliku rozmowy).
pub fn mission_file(id: &str) -> PathBuf {
    data_dir("OCTOCODE_MISSIONS_DIR", "missions").join(format!("{id}.json"))
}

/// Punkty przywracania misji: katalog obok jej pliku stanu.
pub fn points_dir(mission: &std::path::Path) -> PathBuf {
    mission.with_extension("punkty")
}

fn path_of(id: &str) -> PathBuf {
    let d = if id.starts_with("ds_") { legacy_dir() } else { chats_dir() };
    d.join(format!("{id}.json"))
}

/// id musi byc bezpieczna nazwa pliku ("oc_" albo "ds_" + cyfry).
pub fn valid_id(id: &str) -> bool {
    (id.starts_with("oc_") || id.starts_with("ds_"))
        && id.len() > 3
        && id[3..].chars().all(|c| c.is_ascii_digit())
}

pub fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

pub fn new_id() -> String {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
    format!("oc_{ms}")
}

/// Zapis atomowy (plik tymczasowy + rename), zeby crash nie zostawil uciętego JSON-a.
pub fn save(chat: &SavedChat) -> std::io::Result<()> {
    if !valid_id(&chat.id) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "zle id"));
    }
    let path = path_of(&chat.id);
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(chat).map_err(std::io::Error::other)?)?;
    std::fs::rename(tmp, path)
}

pub fn load(id: &str) -> Option<SavedChat> {
    if !valid_id(id) {
        return None;
    }
    let s = std::fs::read_to_string(path_of(id)).ok()?;
    serde_json::from_str(&s).ok()
}

pub fn delete(id: &str) {
    if valid_id(id) {
        let _ = std::fs::remove_file(path_of(id));
        let _ = std::fs::remove_file(mission_file(id));
        let _ = std::fs::remove_dir_all(points_dir(&mission_file(id)));
    }
}

/// Wszystkie rozmowy, od najnowszej.
pub fn list() -> Vec<Head> {
    let mut v: Vec<Head> = [chats_dir(), legacy_dir()]
        .iter()
        .filter_map(|d| std::fs::read_dir(d).ok())
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().map_or(false, |x| x == "json"))
        .filter_map(|e| std::fs::read_to_string(e.path()).ok())
        .filter_map(|s| serde_json::from_str::<Head>(&s).ok())
        .collect();
    v.sort_by(|a, b| b.updated.cmp(&a.updated));
    v
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Przesuniecie strefy lokalnej wzgledem UTC w sekundach (z `date +%z`).
pub fn local_offset_secs() -> i64 {
    let out = std::process::Command::new("date").arg("+%z").output();
    let s = out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    if s.len() == 5 {
        let sign = if s.starts_with('-') { -1 } else { 1 };
        let h: i64 = s[1..3].parse().unwrap_or(0);
        let m: i64 = s[3..5].parse().unwrap_or(0);
        return sign * (h * 3600 + m * 60);
    }
    0
}

/// Jak `local_offset_secs`, ale liczone raz na uruchomienie (panel boczny pyta co klatke).
pub fn local_offset_secs_cached() -> i64 {
    static OFF: std::sync::OnceLock<i64> = std::sync::OnceLock::new();
    *OFF.get_or_init(local_offset_secs)
}

/// Dzisiejsza data lokalna: RRRR-MM-DD.
pub fn today() -> String {
    let (y, m, d) = civil_from_days((now_secs() + local_offset_secs_cached()).div_euclid(86_400));
    format!("{y}-{m:02}-{d:02}")
}

/// Data w formacie z `opencode session list` ("11/14/2023, 22:13:20"), by dzialalo grupowanie dat.
pub fn date_string(unix: i64, offset: i64) -> String {
    let t = unix + offset;
    let (y, m, d) = civil_from_days(t.div_euclid(86_400));
    let s = t.rem_euclid(86_400);
    format!("{m}/{d}/{y}, {:02}:{:02}:{:02}", s / 3600, s % 3600 / 60, s % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn date_string_matches_known_timestamp() {
        assert_eq!(date_string(1_700_000_000, 0), "11/14/2023, 22:13:20");
        assert_eq!(date_string(1_700_000_000, 3600), "11/14/2023, 23:13:20");
        assert_eq!(date_string(1_700_000_000, 7200), "11/15/2023, 00:13:20");
        assert_eq!(date_string(0, 0), "1/1/1970, 00:00:00");
    }

    #[test]
    fn rejects_bad_ids() {
        assert!(valid_id("ds_123"));
        assert!(valid_id("oc_123"));
        assert!(!valid_id("ds_"));
        assert!(!valid_id("oc_12a"));
        assert!(!valid_id("../etc/passwd"));
        assert!(!valid_id("ds_1/../x"));
        assert!(load("../../etc/passwd").is_none());
    }

    #[test]
    fn save_load_list_delete_roundtrip() {
        let d = std::env::temp_dir().join(format!("octo-ds-test-{}", std::process::id()));
        std::env::set_var("OCTOCODE_DS_DIR", d.join("legacy"));
        std::env::set_var("OCTOCODE_CHATS_DIR", d.join("chats"));
        let mk = |id: &str, updated: i64| SavedChat {
            id: id.into(),
            title: format!("t{id}"),
            created: 1,
            updated,
            cwd: "/tmp".into(),
            agent: "build".into(),
            engine: "deepseek".into(),
            model: String::new(),
            effort: String::new(),
            session: None,
            chat_url: Some("https://chat.deepseek.com/a/chat/s/abc".into()),
            messages: vec![
                SavedMsg { user: true, content: "czesc".into(), ..Default::default() },
                SavedMsg {
                    user: false,
                    content: "hej\n```bash\nls\n```".into(),
                    tools: vec![SavedTool {
                        id: "ds0-0".into(),
                        name: "bash".into(),
                        status: "completed".into(),
                        input: serde_json::json!({"command": "ls"}),
                        output: "a\nb".into(),
                    }],
                    ..Default::default()
                },
            ],
            mode: Default::default(),
            tasks: Vec::new(),
        };
        save(&mk("ds_1", 100)).unwrap();
        save(&mk("ds_2", 200)).unwrap();
        let mut oc = mk("oc_3", 300);
        oc.engine = "opencode".into();
        oc.session = Some("ses_abc".into());
        save(&oc).unwrap();
        assert!(d.join("chats/oc_3.json").exists() && d.join("legacy/ds_1.json").exists());
        let l = list();
        assert_eq!(l.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(), vec!["oc_3", "ds_2", "ds_1"]);
        assert_eq!(l[0].session.as_deref(), Some("ses_abc"));
        assert_eq!(l[1].engine, "deepseek");
        // plik ze starszej wersji (bez engine) czyta sie jako DeepSeek
        std::fs::write(d.join("legacy/ds_9.json"), r#"{"id":"ds_9","title":"x","created":1,"updated":1,"cwd":"/","agent":"nyx"}"#).unwrap();
        assert_eq!(load("ds_9").unwrap().engine, "deepseek");
        let c = load("ds_1").unwrap();
        assert_eq!(c.messages.len(), 2);
        assert_eq!(c.messages[1].tools[0].input["command"], "ls");
        assert_eq!(c.chat_url.as_deref(), Some("https://chat.deepseek.com/a/chat/s/abc"));
        delete("ds_1");
        assert!(load("ds_1").is_none());
        assert_eq!(list().len(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }
}
