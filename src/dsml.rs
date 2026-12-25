//! DeepSeek czasem odpowiada wlasnym zapisem wywolan narzedzi (DSML) zamiast blokow ```bash:
//! `<｜DSML｜function_calls><｜DSML｜invoke name="bash"><｜DSML｜parameter name="command">ls</｜DSML｜parameter>...`.
//! Strona pokazuje kreski roznie (`|`, `｜`, podwojnie, ze spacja), wiec znaczniki czytamy luzno.
//! Znane narzedzia zamieniamy na bloki, ktore OctoCode rozumie. Nieznane zostaja, zeby agent dostal prosbe o poprawke.

/// Znacznik DSML: koniec, czy zamykajacy, nazwa i atrybuty.
struct Tag {
    end: usize,
    closing: bool,
    name: String,
    attrs: Vec<(String, String)>,
}

fn bar(c: char) -> bool {
    c == '|' || c == '｜'
}

/// Pomija kreski i odstepy; wymaga co najmniej jednej kreski.
fn bars(s: &str, mut i: usize) -> Option<usize> {
    let start = i;
    let mut seen = false;
    while let Some(c) = s[i..].chars().next() {
        if bar(c) {
            seen = true;
        } else if !c.is_whitespace() {
            break;
        }
        i += c.len_utf8();
    }
    (seen && i > start).then_some(i)
}

fn tag_at(s: &str, i: usize) -> Option<Tag> {
    let rest = &s[i..];
    if !rest.starts_with('<') {
        return None;
    }
    let mut j = i + 1;
    let closing = s[j..].starts_with('/');
    if closing {
        j += 1;
    }
    j = bars(s, j)?;
    if !s[j..].get(..4).is_some_and(|w| w.eq_ignore_ascii_case("dsml")) {
        return None;
    }
    j = bars(s, j + 4)?;
    let name: String = s[j..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
    if name.is_empty() {
        return None;
    }
    j += name.len();
    let close = s[j..].find('>')? + j;
    // atrybuty nie przechodza do nastepnego wiersza
    if s[j..close].contains('\n') {
        return None;
    }
    Some(Tag { end: close + 1, closing, name: name.to_lowercase(), attrs: attrs(&s[j..close]) })
}

fn attrs(s: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = s;
    while let Some(eq) = rest.find("=\"") {
        let key = rest[..eq].split_whitespace().last().unwrap_or("").to_lowercase();
        let after = &rest[eq + 2..];
        let Some(q) = after.find('"') else { break };
        out.push((key, after[..q].to_string()));
        rest = &after[q + 1..];
    }
    out
}

/// Nastepny znacznik DSML od miejsca `from`: (poczatek, znacznik).
fn next_tag(s: &str, mut from: usize) -> Option<(usize, Tag)> {
    while let Some(k) = s[from..].find('<') {
        let at = from + k;
        if let Some(t) = tag_at(s, at) {
            return Some((at, t));
        }
        from = at + 1;
    }
    None
}

fn fence(info: &str, body: &str) -> String {
    let body = body.trim_matches('\n');
    let ticks = if body.contains("```") { "````" } else { "```" };
    format!("{ticks}{info}\n{body}\n{ticks}")
}

fn quote(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

/// Blok dla jednego wywolania albo None, gdy narzedzia nie znamy.
fn block(name: &str, params: &[(String, String)]) -> Option<String> {
    let get = |keys: &[&str]| params.iter().find(|(k, _)| keys.contains(&k.as_str())).map(|(_, v)| v.trim().to_string());
    let first = || params.first().map(|(_, v)| v.trim().to_string());
    match name {
        "bash" | "shell" | "sh" | "terminal" | "run" | "exec" | "execute" | "command" | "run_command" | "execute_command"
        | "run_terminal_cmd" | "run_shell_command" => {
            let cmd = get(&["command", "cmd", "script", "code"]).or_else(first)?;
            (!cmd.is_empty()).then(|| fence("bash", &cmd))
        }
        "ask" => {
            let model = get(&["model", "engine", "silnik", "site"]).unwrap_or_default();
            let q = get(&["prompt", "question", "pytanie", "text", "message", "query"])?;
            Some(fence(format!("ask {model}").trim_end(), &q))
        }
        "subagent" | "task" | "agent" | "delegate" => {
            let engine = get(&["engine", "model", "silnik", "site"]).unwrap_or_default();
            let t = get(&["task", "prompt", "description", "zadanie", "text", "message"])?;
            Some(fence(format!("subagent {engine}").trim_end(), &t))
        }
        "todo" | "todos" | "todo_write" => get(&["list", "items", "todos", "text"]).or_else(first).map(|t| fence("todo", &t)),
        "read" | "read_file" | "view" | "cat" | "open_file" => {
            let p = get(&["path", "file", "file_path", "filename"]).or_else(first)?;
            Some(fence("bash", &format!("cat -- {}", quote(&p))))
        }
        "write" | "write_file" | "create_file" | "save_file" => {
            let p = get(&["path", "file", "file_path", "filename"])?;
            let content = params.iter().find(|(k, _)| ["content", "text", "data", "body"].contains(&k.as_str()))?.1.trim_matches('\n');
            let mut end = "OCTO_EOF".to_string();
            while content.lines().any(|l| l == end) {
                end.push('_');
            }
            Some(fence("bash", &format!("cat > {} <<'{end}'\n{content}\n{end}", quote(&p))))
        }
        _ => None,
    }
}

/// Zamienia wywolania DSML na bloki OctoCode. Tekst bez DSML wraca bez zmian. Niezamkniete wywolanie
/// (strona jeszcze pisze) zostaje jak bylo, zeby nie uruchomic polowy komendy.
pub fn to_fences(text: &str) -> String {
    if !text.contains("DSML") && !text.contains("dsml") {
        return text.to_string();
    }
    let mut out = String::new();
    let mut i = 0;
    while let Some((at, tag)) = next_tag(text, i) {
        out.push_str(&text[i..at]);
        if tag.name != "invoke" || tag.closing {
            // opakowanie (function_calls, calls, tool_calls) i zablakane zamkniecia: pomijamy
            i = tag.end;
            continue;
        }
        let name = tag.attrs.iter().find(|(k, _)| k == "name").map(|(_, v)| v.to_lowercase()).unwrap_or_default();
        // parametry az do zamkniecia invoke
        let mut params = Vec::new();
        let mut j = tag.end;
        let mut closed = None;
        while let Some((_, p)) = next_tag(text, j) {
            if p.name == "invoke" && p.closing {
                closed = Some(p.end);
                break;
            }
            if p.name == "parameter" && !p.closing {
                let key = p.attrs.iter().find(|(k, _)| k == "name").map(|(_, v)| v.to_lowercase()).unwrap_or_default();
                let mut k = p.end;
                let mut value_end = None;
                while let Some((c_at, c)) = next_tag(text, k) {
                    if c.name == "parameter" && c.closing {
                        value_end = Some((c_at, c.end));
                        break;
                    }
                    k = c.end;
                }
                let Some((v_end, after)) = value_end else { break };
                params.push((key, text[p.end..v_end].to_string()));
                j = after;
                continue;
            }
            j = p.end;
        }
        let Some(end) = closed else {
            // niedokonczone wywolanie: reszta bez zmian
            out.push_str(&text[at..]);
            return out;
        };
        match block(&name, &params) {
            Some(b) => {
                if !out.is_empty() && !out.ends_with('\n') {
                    out.push('\n');
                }
                out.push_str(&b);
                out.push('\n');
            }
            None => out.push_str(&text[at..end]),
        }
        i = end;
    }
    out.push_str(&text[i..]);
    out
}

/// W tekscie zostalo wywolanie DSML, ktorego nie umiemy zamienic.
pub fn leftover(text: &str) -> bool {
    next_tag(text, 0).is_some_and(|_| {
        let mut i = 0;
        while let Some((_, t)) = next_tag(text, i) {
            if t.name == "invoke" && !t.closing {
                return true;
            }
            i = t.end;
        }
        false
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // tak, jak to przyszlo ze strony DeepSeek
    const PAGE: &str = "Sprawdzam ekran.\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name=\"bash\">\n<｜｜DSML｜｜ parameter name=\"command\" string=\"true\">cd /tmp && echo \"a b\"</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>";

    #[test]
    fn bash_call_becomes_block() {
        let t = to_fences(PAGE);
        assert_eq!(t, "Sprawdzam ekran.\n\n```bash\ncd /tmp && echo \"a b\"\n```\n\n");
        assert!(!leftover(&t));
    }

    #[test]
    fn official_spelling_ask_and_several_calls() {
        let t = "<｜DSML｜function_calls>\n<｜DSML｜invoke name=\"ask\">\n<｜DSML｜parameter name=\"model\" string=\"true\">gemini</｜DSML｜parameter>\n<｜DSML｜parameter name=\"prompt\" string=\"true\">Co jest na zrzucie /a.png?</｜DSML｜parameter>\n</｜DSML｜invoke>\n<｜DSML｜invoke name=\"Bash\">\n<｜DSML｜parameter name=\"cmd\">ls</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>";
        assert_eq!(to_fences(t), "\n```ask gemini\nCo jest na zrzucie /a.png?\n```\n\n```bash\nls\n```\n\n");
    }

    #[test]
    fn ascii_bars_read_write_and_backticks() {
        let t = "<|DSML|invoke name=\"read_file\"><|DSML|parameter name=\"path\">/tmp/it's.txt</|DSML|parameter></|DSML|invoke>";
        assert_eq!(to_fences(t), "```bash\ncat -- '/tmp/it'\\''s.txt'\n```\n");
        let w = "<|DSML|invoke name=\"write_file\"><|DSML|parameter name=\"path\">a.md</|DSML|parameter><|DSML|parameter name=\"content\">```js\nx\n```</|DSML|parameter></|DSML|invoke>";
        assert_eq!(to_fences(w), "````bash\ncat > 'a.md' <<'OCTO_EOF'\n```js\nx\n```\nOCTO_EOF\n````\n");
    }

    #[test]
    fn unknown_unfinished_and_plain_text() {
        let unknown = "<｜DSML｜invoke name=\"browser\"><｜DSML｜parameter name=\"url\">x</｜DSML｜parameter></｜DSML｜invoke>";
        assert_eq!(to_fences(unknown), unknown);
        assert!(leftover(unknown));
        let half = "Teraz:\n<｜DSML｜function_calls>\n<｜DSML｜invoke name=\"bash\">\n<｜DSML｜parameter name=\"command\">rm -rf /tm";
        assert_eq!(to_fences(half), "Teraz:\n\n<｜DSML｜invoke name=\"bash\">\n<｜DSML｜parameter name=\"command\">rm -rf /tm");
        let plain = "Zwykla odpowiedz z ```bash\nls\n``` i znakiem < oraz slowem DSML.";
        assert_eq!(to_fences(plain), plain);
        assert!(!leftover(plain));
    }
}
