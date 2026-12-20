//! Drobne funkcje pomocnicze: tekst, daty, interwaly, sciezki, stan aplikacji.

use crate::*;

pub(crate) fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len() / 3 * 4 + 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

pub(crate) fn mime_for(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" | "md" | "rs" | "py" | "js" | "json" | "toml" | "sh" => "text/plain",
        _ => "application/octet-stream",
    }
}


pub(crate) fn truncate(s: &str, n: usize) -> String {
    let s = s.replace('\n', " ");
    if s.chars().count() > n {
        let t: String = s.chars().take(n.saturating_sub(1)).collect();
        format!("{t}...")
    } else {
        s
    }
}

/// Dni od 1970-01-01 dla daty kalendarzowej (algorytm "days from civil").
pub(crate) fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Dzisiejsza data lokalna (z `date`, zeby uwzglednic strefe czasowa).
pub(crate) fn today_days() -> Option<i64> {
    let out = std::process::Command::new("date").arg("+%Y-%m-%d").output().ok()?;
    let s = String::from_utf8_lossy(&out.stdout);
    let mut it = s.trim().split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (it.next()??, it.next()??, it.next()??);
    Some(days_from_civil(y, m, d))
}

/// Data z `opencode session list` ("10/18/2026, 6:09:49 PM") -> dni od epoki.
pub(crate) fn parse_session_day(s: &str) -> Option<i64> {
    let date = s.split(',').next()?.trim();
    let mut it = date.split('/').map(|x| x.trim().parse::<i64>().ok());
    let (m, d, y) = (it.next()??, it.next()??, it.next()??);
    Some(days_from_civil(y, m, d))
}

pub(crate) fn date_group(today: Option<i64>, date: &str) -> &'static str {
    match (today, parse_session_day(date)) {
        (Some(t), Some(d)) => match t - d {
            i64::MIN..=0 => "DZISIAJ",
            1 => "WCZORAJ",
            2..=6 => "OSTATNI TYDZIEN",
            7..=30 => "OSTATNI MIESIAC",
            _ => "STARSZE",
        },
        _ => "STARSZE",
    }
}


/// Dodaje prompt do historii: bez duplikatu z rzedu, max 200 wpisow.
pub(crate) fn history_push(h: &mut Vec<String>, text: &str) {
    let t = text.trim();
    if t.is_empty() || h.last().map(|x| x.as_str()) == Some(t) {
        return;
    }
    h.push(t.to_string());
    if h.len() > 200 {
        h.remove(0);
    }
}

/// Pierwsze slowo wiadomosci jest komenda ("/loop"), a nie sciezka ("/home/x").
pub(crate) fn is_slash_word(word: &str) -> bool {
    let mut it = word.chars();
    it.next() == Some('/')
        && it.next().map_or(false, |c| c.is_ascii_alphabetic())
        && word[1..].chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Pozycja listy komend "/": wbudowana albo wlasna (z pliku Markdown).
#[derive(Clone, Debug, Serialize)]
pub(crate) struct SlashItem {
    pub(crate) name: String,
    pub(crate) args: String,
    pub(crate) desc: String,
    pub(crate) takes_args: bool,
}

/// Komendy wbudowane i wlasne (wbudowane pierwsze).
pub(crate) fn slash_items(custom: &[custom::Command]) -> Vec<SlashItem> {
    let builtin = SLASH.iter().map(|(name, args, desc, takes)| SlashItem {
        name: name.to_string(),
        args: args.to_string(),
        desc: desc.to_string(),
        takes_args: *takes,
    });
    let own = custom.iter().map(|c| {
        let takes = c.body.contains("$ARGUMENTS") || (1..=9).any(|i| c.body.contains(&format!("${i}")));
        SlashItem {
            name: format!("/{}", c.name),
            args: if takes { "[argumenty]".into() } else { String::new() },
            desc: format!("{} · {}", c.desc, custom::tilde(c.source.parent().unwrap_or(&c.source))),
            takes_args: takes,
        }
    });
    builtin.chain(own).collect()
}

/// Komendy, ktorych nazwa zaczyna sie od wpisanego tekstu ("/" = wszystkie).
pub(crate) fn slash_filter(input: &str, items: &[SlashItem]) -> Vec<usize> {
    if !input.starts_with('/') || input.contains('\n') {
        return Vec::new();
    }
    let q = input.to_lowercase();
    items.iter().enumerate().filter(|(_, it)| it.name.starts_with(&q)).map(|(i, _)| i).collect()
}


/// "30s" / "5m" / "2h" -> Duration.
pub(crate) fn parse_interval(tok: &str) -> Option<Duration> {
    let unit = tok.chars().last()?;
    let n: u64 = tok[..tok.len() - unit.len_utf8()].parse().ok()?;
    let mult = match unit {
        's' => 1,
        'm' => 60,
        'h' => 3600,
        _ => return None,
    };
    let d = Duration::from_secs(n.checked_mul(mult)?);
    (n > 0 && Instant::now().checked_add(d).is_some()).then_some(d)
}

pub(crate) fn fmt_dur(d: Duration) -> String {
    let s = d.as_secs();
    if s % 3600 == 0 {
        format!("{}h", s / 3600)
    } else if s % 60 == 0 {
        format!("{}m", s / 60)
    } else {
        format!("{s}s")
    }
}

/// Liczba tokenow w skrocie: 950 -> "950", 18140 -> "18.1k", 200000 -> "200k", 1048576 -> "1M".
pub(crate) fn fmt_tokens(n: u64) -> String {
    let short = |v: f64, unit: &str| {
        let t = if v >= 100.0 || (v - v.round()).abs() < 0.05 { format!("{v:.0}") } else { format!("{v:.1}") };
        format!("{t}{unit}")
    };
    if n >= 1_000_000 {
        short(n as f64 / 1_000_000.0, "M")
    } else if n >= 1000 {
        short(n as f64 / 1000.0, "k")
    } else {
        n.to_string()
    }
}

pub(crate) fn fmt_clock(s: u64) -> String {
    format!("{}:{:02}", s / 60, s % 60)
}

/// Szuka ostatniej linii `[LOOP: ...]`. Zwraca (Some(None)=stop | Some(Some(czas)) | None, tekst bez tej linii).
pub(crate) fn parse_loop_marker(text: &str) -> (Option<Option<Duration>>, String) {
    let lines: Vec<&str> = text.lines().collect();
    for (i, line) in lines.iter().enumerate().rev() {
        let t = line.trim().trim_matches('`').trim();
        let up = t.to_uppercase();
        if up.starts_with("[LOOP:") && t.ends_with(']') {
            let val = t[6..t.len() - 1].trim().to_lowercase();
            let parsed = if matches!(val.as_str(), "stop" | "koniec" | "off") {
                Some(None)
            } else {
                parse_interval(&val).map(Some)
            };
            if parsed.is_some() {
                let rest: Vec<&str> = lines
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != i)
                    .map(|(_, l)| *l)
                    .collect();
                return (parsed, rest.join("\n").trim_end().to_string());
            }
        }
    }
    (None, text.to_string())
}

pub(crate) fn short_id(id: &str) -> String {
    id.chars().rev().take(6).collect::<String>().chars().rev().collect()
}

/// Skraca "opencode/deepseek-v4.1-flash-free" -> "deepseek-v4.1-flash-free".
pub(crate) fn short_model(m: &str) -> String {
    m.split_once('/').map(|(_, r)| r.to_string()).unwrap_or_else(|| m.to_string())
}

pub(crate) fn short_path(p: &str) -> String {
    if let Ok(home) = std::env::var("HOME") {
        if let Some(rest) = p.strip_prefix(&home) {
            return format!("~{rest}");
        }
    }
    p.to_string()
}

pub(crate) fn state_path() -> PathBuf {
    let base = std::env::var("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
                .join(".local/share")
        });
    base.join("octocode")
}

pub(crate) fn load_state() -> Persisted {
    let f = state_path().join("state.json");
    std::fs::read_to_string(f)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub(crate) fn save_state(p: &Persisted) {
    let dir = state_path();
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(s) = serde_json::to_string_pretty(p) {
        let tmp = dir.join(format!("state.{}.tmp",std::process::id()));
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(tmp, dir.join("state.json"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_counts_are_short() {
        assert_eq!(fmt_tokens(950), "950");
        assert_eq!(fmt_tokens(18_140), "18.1k");
        assert_eq!(fmt_tokens(39_000), "39k");
        assert_eq!(fmt_tokens(262_144), "262k");
        assert_eq!(fmt_tokens(1_048_576), "1M");
        assert_eq!(fmt_tokens(2_500_000), "2.5M");
    }
}
