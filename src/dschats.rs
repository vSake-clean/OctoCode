//! Zapis rozmow z DeepSeekiem: jeden plik JSON na rozmowe w
//! ~/.local/share/octocode/deepseek/<id>.json (id = "ds_<unix_ms>").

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

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct SavedChat {
    pub id: String,
    pub title: String,
    pub created: i64,
    pub updated: i64,
    pub cwd: String,
    pub agent: String,
    /// adres czatu na chat.deepseek.com - dzieki niemu mozna kontynuowac rozmowe
    #[serde(default)]
    pub chat_url: Option<String>,
    #[serde(default)]
    pub messages: Vec<SavedMsg>,
}

/// Naglowek rozmowy do listy w panelu bocznym (bez wiadomosci).
#[derive(Deserialize, Clone)]
pub struct Head {
    pub id: String,
    pub title: String,
    pub updated: i64,
    pub cwd: String,
}

pub fn dir() -> PathBuf {
    if let Ok(d) = std::env::var("OCTOCODE_DS_DIR") {
        return PathBuf::from(d);
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".local/share/octocode/deepseek")
}

/// id musi byc bezpieczna nazwa pliku ("ds_" + cyfry).
fn valid_id(id: &str) -> bool {
    id.starts_with("ds_") && id[3..].chars().all(|c| c.is_ascii_digit()) && id.len() > 3
}

pub fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

pub fn new_id() -> String {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
    format!("ds_{ms}")
}

/// Zapis atomowy (plik tymczasowy + rename), zeby crash nie zostawil uciętego JSON-a.
pub fn save(chat: &SavedChat) -> std::io::Result<()> {
    if !valid_id(&chat.id) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "zle id"));
    }
    let d = dir();
    std::fs::create_dir_all(&d)?;
    let path = d.join(format!("{}.json", chat.id));
    let tmp = d.join(format!("{}.json.tmp", chat.id));
    std::fs::write(&tmp, serde_json::to_vec(chat).map_err(std::io::Error::other)?)?;
    std::fs::rename(tmp, path)
}

pub fn load(id: &str) -> Option<SavedChat> {
    if !valid_id(id) {
        return None;
    }
    let s = std::fs::read_to_string(dir().join(format!("{id}.json"))).ok()?;
    serde_json::from_str(&s).ok()
}

pub fn delete(id: &str) {
    if valid_id(id) {
        let _ = std::fs::remove_file(dir().join(format!("{id}.json")));
    }
}

/// Wszystkie rozmowy, od najnowszej.
pub fn list() -> Vec<Head> {
    let mut v: Vec<Head> = std::fs::read_dir(dir())
        .into_iter()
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
        assert!(!valid_id("ds_"));
        assert!(!valid_id("../etc/passwd"));
        assert!(!valid_id("ds_1/../x"));
        assert!(load("../../etc/passwd").is_none());
    }

    #[test]
    fn save_load_list_delete_roundtrip() {
        let d = std::env::temp_dir().join(format!("octo-ds-test-{}", std::process::id()));
        std::env::set_var("OCTOCODE_DS_DIR", &d);
        let mk = |id: &str, updated: i64| SavedChat {
            id: id.into(),
            title: format!("t{id}"),
            created: 1,
            updated,
            cwd: "/tmp".into(),
            agent: "build".into(),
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
        };
        save(&mk("ds_1", 100)).unwrap();
        save(&mk("ds_2", 200)).unwrap();
        let l = list();
        assert_eq!(l.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(), vec!["ds_2", "ds_1"]);
        let c = load("ds_1").unwrap();
        assert_eq!(c.messages.len(), 2);
        assert_eq!(c.messages[1].tools[0].input["command"], "ls");
        assert_eq!(c.chat_url.as_deref(), Some("https://chat.deepseek.com/a/chat/s/abc"));
        delete("ds_1");
        assert!(load("ds_1").is_none());
        assert_eq!(list().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }
}
