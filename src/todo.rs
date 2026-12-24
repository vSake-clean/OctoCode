//! Lista TODO w czacie: blok ```todo z odpowiedzi modelu albo narzedzie todowrite z OpenCode.
//! Rozmowa ma jedna aktualna liste, liczona z zapisanych wiadomosci, wiec przezywa ponowne otwarcie.

use crate::conv::{Message, Role};
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Item {
    pub text: String,
    /// pending | running | completed | cancelled
    pub status: &'static str,
}

/// Dopisek do instrukcji agentow WWW.
pub const WEB_HELP: &str = "- Tylko przy zadaniu na 3 lub wiecej krokow prowadz liste zadan: osobny blok ```todo, w kazdym wierszu `[ ] krok` (czeka), `[~] krok` (w toku, najwyzej jeden) albo `[x] krok` (zrobione). Po kazdej zmianie wyslij cala liste od nowa, takze obok bloku ```bash. OctoCode pokazuje ja uzytkownikowi jako jedna aktualna liste. To nie jest polecenie, wiec dziala tez w trybie plan.\n";
/// Dopisek dla OpenCode, ktory ma wlasne narzedzie.
pub const OC_HELP: &str = "- Tylko przy zadaniu na 3 lub wiecej krokow prowadz liste zadan narzedziem todowrite i aktualizuj ja po kazdym kroku. OctoCode pokazuje ja uzytkownikowi. Gdy nie masz tego narzedzia, uzyj bloku ```todo z wierszami `[ ] krok`, `[~] krok` (w toku), `[x] krok` (zrobione).\n";

const MAX_ITEMS: usize = 60;

fn line(l: &str) -> Option<Item> {
    let l = l.trim().trim_start_matches(['-', '*', '+']).trim_start();
    let mut it = l.strip_prefix('[')?.chars();
    let status = match it.next()? {
        ' ' => "pending",
        '~' | '>' | '/' => "running",
        'x' | 'X' | '✓' => "completed",
        '-' => "cancelled",
        _ => return None,
    };
    let text = it.as_str().strip_prefix(']')?.trim();
    (!text.is_empty()).then(|| Item { text: text.chars().take(300).collect(), status })
}

fn parse(body: &str) -> Vec<Item> {
    body.lines().filter_map(line).take(MAX_ITEMS).collect()
}

/// Dzieli tekst na czesc do pokazania i ostatnia zamknieta liste. Blok, ktory strona jeszcze pisze,
/// tez znika z tekstu, ale nie podmienia listy. Bloki wewnatrz innych blokow zostaja nietkniete.
pub fn split(text: &str) -> (String, Option<Vec<Item>>) {
    if !text.contains("```") {
        return (text.to_string(), None);
    }
    let (mut out, mut list) = (String::new(), None);
    // (dlugosc plotka, glebokosc zagniezdzenia, czy to todo, czy naglowek pusty, surowy tekst, tresc)
    let mut cur: Option<(usize, usize, bool, bool, String, String)> = None;
    for raw in text.split_inclusive('\n') {
        let t = raw.trim();
        let ticks = t.chars().take_while(|&c| c == '`').count();
        let rest = t[ticks..].trim();
        match cur.as_mut() {
            None if ticks >= 3 => cur = Some((ticks, 0, rest.eq_ignore_ascii_case("todo"), rest.is_empty(), raw.into(), String::new())),
            None => out.push_str(raw),
            Some((n, depth, todo, bare, all, body)) => {
                all.push_str(raw);
                let close = ticks >= *n && rest.is_empty();
                if close && *depth == 0 {
                    let items = if *todo || *bare { parse(body) } else { Vec::new() };
                    // strona potrafi zgubic nazwe jezyka: blok z samych wierszy listy to tez lista
                    let lines = body.lines().filter(|l| !l.trim().is_empty()).count();
                    if *todo || (*bare && lines > 0 && items.len() == lines) {
                        list = Some(items);
                    } else {
                        out.push_str(all);
                    }
                    cur = None;
                    continue;
                }
                if close {
                    *depth -= 1;
                } else if ticks >= 3 && !rest.is_empty() && *n == 3 {
                    *depth += 1;
                }
                body.push_str(raw);
            }
        }
    }
    if let Some((_, _, todo, _, all, _)) = cur {
        if !todo {
            out.push_str(&all);
        }
    }
    if out.len() != text.len() {
        out = out.trim_end().to_string();
        while out.contains("\n\n\n") {
            out = out.replace("\n\n\n", "\n\n");
        }
    }
    (out, list)
}

/// Lista z wywolania todowrite (OpenCode): {"todos":[{"content","status"}]}.
pub fn from_tool(name: &str, input: &Value) -> Option<Vec<Item>> {
    if !matches!(name.to_lowercase().as_str(), "todowrite" | "todo_write") {
        return None;
    }
    let todos = input.get("todos")?;
    // czesc modeli podaje liste jako tekst JSON
    let parsed: Value = todos.as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or_else(|| todos.clone());
    Some(
        parsed
            .as_array()?
            .iter()
            .filter_map(|t| {
                let text = ["content", "text", "title"].iter().find_map(|k| t[*k].as_str())?.trim();
                let status = match t["status"].as_str().unwrap_or("") {
                    "in_progress" | "running" | "active" => "running",
                    "completed" | "done" => "completed",
                    "cancelled" => "cancelled",
                    _ => "pending",
                };
                (!text.is_empty()).then(|| Item { text: text.chars().take(300).collect(), status })
            })
            .take(MAX_ITEMS)
            .collect(),
    )
}

/// Aktualna lista rozmowy. Skonczona znika, gdy uzytkownik poprosi o cos nowego.
pub(crate) fn current(msgs: &[Message]) -> Vec<Item> {
    let mut asked = false;
    for m in msgs.iter().rev() {
        if m.role == Role::User {
            asked = true;
            continue;
        }
        let tool = m.tools.iter().rev().filter(|t| t.status != "error").find_map(|t| from_tool(&t.name, &t.input));
        if let Some(l) = tool.or_else(|| split(&m.content).1) {
            let done = l.iter().all(|i| matches!(i.status, "completed" | "cancelled"));
            return if asked && done { Vec::new() } else { l };
        }
    }
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conv::ToolChip;
    use serde_json::json;

    fn say(text: &str) -> Message {
        let mut m = Message::empty_assistant();
        m.content = text.into();
        m
    }

    #[test]
    fn todo_block_is_hidden_and_last_one_wins() {
        let (text, l) = split("Plan:\n\n```todo\n[x] Odczyt\n[~] Zmiana\n- [ ] Test\nsmiec\n```\n\n```bash\nls\n```\n```todo\n[x] Odczyt\n[x] Zmiana\n[ ] Test\n```");
        assert_eq!(text, "Plan:\n\n```bash\nls\n```");
        let l = l.unwrap();
        assert_eq!(l.iter().map(|i| i.status).collect::<Vec<_>>(), ["completed", "completed", "pending"]);
        assert_eq!(l[2].text, "Test");
        // strona jeszcze pisze: surowy blok nie miga, lista czeka na koniec
        assert_eq!(split("Start\n```todo\n[ ] A\n[ ] B"), ("Start".into(), None));
        // zgubiona nazwa jezyka
        assert_eq!(split("```\n[ ] A\n[x] B\n```").1.unwrap().len(), 2);
    }

    #[test]
    fn other_blocks_stay_untouched() {
        for t in ["````bash\ncat > a.md <<'E'\n```todo\n[ ] A\n```\nE\n````\nkoniec", "```js\nx\n```\n", "```\nlog [ ] a\n```", "bez blokow\n\n\n\nx", "```bash\nls"] {
            assert_eq!(split(t), (t.to_string(), None), "{t}");
        }
    }

    #[test]
    fn todowrite_and_current_list() {
        let input = json!({"todos":[{"content":"A","status":"completed"},{"content":"B","status":"in_progress"},{"content":" ","status":"pending"}]});
        let l = from_tool("todowrite", &input).unwrap();
        assert_eq!(l.iter().map(|i| (i.text.as_str(), i.status)).collect::<Vec<_>>(), [("A", "completed"), ("B", "running")]);
        assert_eq!(from_tool("todowrite", &json!({"todos": input["todos"].to_string()})).unwrap().len(), 2);
        assert!(from_tool("bash", &input).is_none());
        let mut m = say("robie");
        m.tools.push(ToolChip { id: "1".into(), name: "todowrite".into(), status: "completed".into(), input, output: String::new() });
        let mut msgs = vec![Message::user("a".into()), say("```todo\n[ ] stare\n```"), Message::user("b".into()), m];
        assert_eq!(current(&msgs).len(), 2);
        msgs.push(Message::user("c".into()));
        assert_eq!(current(&msgs).len(), 2, "nieskonczona zostaje");
        msgs.push(say("```todo\n[x] A\n[x] B\n```"));
        assert_eq!(current(&msgs).len(), 2);
        msgs.push(Message::user("nowe".into()));
        assert!(current(&msgs).is_empty(), "skonczona znika przy nowym pytaniu");
    }
}
