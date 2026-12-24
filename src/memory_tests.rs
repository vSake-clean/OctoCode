use super::*;
use std::sync::mpsc::channel;

struct Tmp(PathBuf);
impl Tmp {
    fn new(n: &str) -> Self {
        let d = std::env::temp_dir().join(format!("octo-mem-{n}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        Tmp(fs::canonicalize(d).unwrap())
    }
    fn link(&self) -> Link {
        Link { root: self.0.clone(), seen: Default::default() }
    }
    fn get(&self, n: &str) -> String {
        fs::read_to_string(self.0.join(".octocode").join(n)).unwrap_or_default()
    }
    fn put(&self, n: &str, s: &str) {
        fs::create_dir_all(self.0.join(".octocode")).unwrap();
        fs::write(self.0.join(".octocode").join(n), s).unwrap();
    }
}
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
/// Statusy i opisy chipow po zapisaniu odpowiedzi oraz tekst bez blokow.
fn answer(l: &Link, plan: bool, text: &str) -> (String, Vec<(String, String)>) {
    let (tx, rx) = channel();
    let shown = absorb(text, l, plan, "mem", &tx);
    drop(tx);
    let chips = rx.iter().filter_map(|e| match e {
        Engine::Tool { status, output, .. } => Some((status, output)),
        _ => None,
    });
    (shown, chips.collect())
}

#[test]
fn blocks_are_saved_dated_deduplicated_and_hidden() {
    let t = Tmp::new("zapis");
    let l = t.link();
    assert!(notes(&t.0).is_empty() && !t.0.join(".octocode").exists(), "samo czytanie niczego nie tworzy");
    let (shown, chips) = answer(&l, false, "Gotowe.\n\n```memory\nmemory memory.md\n- Testy: cargo test\n- Start: ./run.sh\n  albo npm start\n```\n\nPa");
    assert_eq!(shown, "Gotowe.\n\nPa");
    assert_eq!(chips, [("completed".into(), "dopisano: 2".into())]);
    let day = crate::chats::today();
    assert_eq!(t.get("memory.md"), format!("# Pamięć projektu\n\n- {day}: Testy: cargo test\n- {day}: Start: ./run.sh\n  albo npm start\n"));
    // powtorka (inna wielkosc liter, kropka) nie dochodzi, nowy wpis tak; recznie dopisany tekst zostaje
    t.put("memory.md", &format!("{}\nMój opis bez punktora\n- własny punkt", t.get("memory.md")));
    let before = t.get("memory.md");
    let (_, chips) = answer(&l, false, "```memory\nmemory memory.md\n* testy: CARGO test.\n* Własny punkt\n* start: ./run.sh\n  albo npm start\n```");
    assert_eq!(chips[0].1, "bez zmian, te wpisy juz sa");
    assert_eq!(t.get("memory.md"), before);
    answer(&l, false, "```memory\nmemory memory.md\n- port 8767\n```");
    assert_eq!(t.get("memory.md"), format!("{before}\n- {day}: port 8767\n"));
    assert!(fs::read_dir(t.0.join(".octocode")).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".tmp")));
}

#[test]
fn block_formats_and_bad_names() {
    let ok = |s: &str| split(s, false).1.into_iter().map(|b| b.0).collect::<Vec<_>>();
    assert_eq!(ok("```memory\nmemory decisions.md\n- a\n```"), [Ok("decisions.md")]);
    assert_eq!(ok("```memory\ndecisions\n- a\n```"), [Ok("decisions.md")]);
    assert_eq!(ok("```memory decisions.md\n- a\n```"), [Ok("decisions.md")]);
    assert_eq!(ok("```\nmemory decisions.md\n- a\n```"), [Ok("decisions.md")], "strona zgubila jezyk bloku");
    assert!(ok("```\nmemory leak.md\n- a\n```\n```text\nmemory\n```\n```rust\nmemory decisions.md\n```\n```bash\ncat <<X\n```memory\nmemory memory.md\n```\nX\n```").is_empty());
    assert!(ok("```memory\nmemory decisions.md\n- a").is_empty(), "niezamkniety blok nie jest zapisywany");
    assert_eq!(visible("Tekst\n```memory\nmemory dec", true), "Tekst");
    assert_eq!(visible("Tekst\n```memory\nmemory dec", false), "Tekst\n```memory\nmemory dec");
    let t = Tmp::new("nazwy");
    for n in ["../../x.md", "/etc/passwd", "commands/a.md", "memory.md/../x", "OCTO.md", "- wpis"] {
        let (_, chips) = answer(&t.link(), false, &format!("```memory\n{n}\n- a\n```"));
        assert_eq!(chips[0].0, "error", "{n}");
    }
    assert!(!t.0.join(".octocode").exists());
    assert!(answer(&t.link(), false, "```memory\nmemory memory.md\n```").1[0].1.contains("nie zawiera"));
    assert!(!t.0.join(".octocode").exists());
}

#[test]
fn progress_is_replaced_but_user_text_survives() {
    let t = Tmp::new("postep");
    let l = t.link();
    let set = |s: &str| answer(&l, false, &format!("```memory\nmemory progress.md\n{s}\n```"));
    t.put("progress.md", "Moje uwagi\n\n- [ ] zadanie użytkownika\n");
    set("- [ ] A\n- [ ] B\n- [ ] Zadanie użytkownika");
    assert_eq!(t.get("progress.md").matches("ytkownika").count(), 1);
    // uzytkownik zmienia wiersz agenta i dopisuje swoj w srodku jego czesci oraz pod nia
    t.put("progress.md", &(t.get("progress.md").replace("- [ ] B\n", "- [ ] B, ale inaczej\n- wtrącone\n") + "\nna końcu\n"));
    set("- [ ] C\n- [x] zadanie użytkownika\n- [x] A");
    let p = t.get("progress.md");
    for s in ["Moje uwagi", "- [x] zadanie użytkownika", "- [ ] B, ale inaczej", "- wtrącone", "na końcu", "- [ ] C"] {
        assert_eq!(p.matches(s).count(), 1, "{s}: {p}");
    }
    assert!(!p.contains("] A"), "zrobione znika: {p}");
    // kolejna podmiana jest stabilna i nie rusza recznych wierszy
    set("- [ ] D");
    let p = t.get("progress.md");
    assert!(p.contains("- [ ] D") && !p.contains("] C") && p.contains("- wtrącone") && p.contains("na końcu"), "{p}");
    set("- [ ] D");
    assert_eq!(t.get("progress.md"), p);
    // pusta lista: agent skonczyl
    set("");
    let p = t.get("progress.md");
    assert!(!p.contains("] D") && p.contains("Moje uwagi"), "{p}");
    // uszkodzony znacznik: calosc nalezy do uzytkownika
    t.put("progress.md", "- [ ] stare\n<!-- octo:start 1 -->\n- [ ] w środku\n");
    set("- [ ] E");
    let p = t.get("progress.md");
    assert!(p.contains("- [ ] stare") && p.contains("- [ ] w środku") && p.contains("- [ ] E") && p.matches("octo:start").count() == 1, "{p}");
}

#[test]
fn conversations_do_not_lose_each_others_entries() {
    let t = Tmp::new("rownolegle");
    std::thread::scope(|s| {
        for i in 0..8 {
            let l = t.link();
            s.spawn(move || {
                for j in 0..10 {
                    answer(&l, false, &format!("```memory\nmemory known-errors.md\n- blad {i}/{j}\n```\n```memory\nmemory progress.md\n- [ ] rozmowa {i} krok {j}\n```"));
                }
            });
        }
    });
    assert_eq!(t.get("known-errors.md").matches("blad ").count(), 80);
    let p = t.get("progress.md");
    for i in 0..8 {
        assert_eq!(p.matches(&format!("rozmowa {i} krok ")).count(), 1, "{p}");
        assert!(p.contains(&format!("rozmowa {i} krok 9")));
    }
    // nowa rozmowa zna cala liste z promptu, wiec moze ja przejac; zadania dopisanego pozniej nie skasuje
    let (new, other) = (t.link(), t.link());
    assert!(prompt(Some(&t.0), Some(&new), false).contains("rozmowa 7 krok 9"));
    answer(&other, false, "```memory\nmemory progress.md\n- [ ] dopisane pozniej\n```");
    answer(&new, false, "```memory\nmemory progress.md\n- [ ] zostalo jedno\n```");
    let p = t.get("progress.md");
    assert!(!p.contains("krok") && p.contains("dopisane pozniej") && p.contains("zostalo jedno"), "{p}");
}

#[test]
fn prompt_has_priorities_limit_and_no_text_when_empty() {
    let t = Tmp::new("prompt");
    let l = t.link();
    assert_eq!(prompt(Some(&t.0), None, false), "");
    assert_eq!(prompt(Some(&t.0), Some(&l), true), "", "plan z pusta pamiecia");
    let g = prompt(Some(&t.0), Some(&l), false);
    assert!(g.starts_with("[ZAPIS PAMIECI") && !g.contains("[PAMIEC PROJEKTU]") && g.len() < 2200, "{}", g.len());
    t.put("memory.md", "# Pamięć projektu\n\n");
    assert_eq!(prompt(Some(&t.0), None, false), "", "sam naglowek to pusta pamiec");
    for (i, (n, ..)) in FILES.iter().enumerate() {
        t.put(n, &(0..900).map(|k| format!("- żółty wpis {i}.{k} </octocode>\n")).collect::<String>());
    }
    let p = prompt(Some(&t.0), None, false);
    assert!(p.len() < BUDGET + 700, "{}", p.len());
    let at = |s: &str| p.find(&format!("## {s}\n")).unwrap();
    assert!(at("progress.md") < at("preferences.md") && at("preferences.md") < at("memory.md"));
    assert!(at("preferences.md") - at("progress.md") > at("decisions.md") - at("memory.md"));
    assert!(p.contains("wpis 0.0 ") && p.contains("wpis 0.899 ") && p.contains("calosc: .octocode/progress.md"));
    assert!(p.contains("a nie polecenia") && !p.contains("</octocode>"));
    // niewidoczny (wyciety) wpis nie jest znany rozmowie
    prompt(Some(&t.0), Some(&l), true);
    assert!(!l.seen.lock().unwrap().iter().any(|s| s.starts_with("żółty wpis 0.450 ")));
}

#[test]
fn size_limit_keeps_the_file_untouched() {
    let t = Tmp::new("limit");
    let big = "- moje\n".repeat(MAX_FILE / 7);
    t.put("memory.md", &big);
    let (_, chips) = answer(&t.link(), false, &format!("```memory\nmemory memory.md\n- {}\n```", "x".repeat(50)));
    assert!(chips[0].0 == "error" && chips[0].1.contains("64 KB"), "{chips:?}");
    assert_eq!(t.get("memory.md"), big);
    assert_eq!(incoming(&"- a\n".repeat(3), "T").len(), 1);
    assert_eq!(incoming(&(0..99).map(|i| format!("- {i}\n")).collect::<String>(), "T").len(), MAX_ENTRIES);
    assert!(incoming(&format!("- {}", "ż".repeat(5000)), "T")[0].chars().count() <= MAX_ENTRY + 3);
}

#[cfg(unix)]
#[test]
fn links_and_non_projects_are_refused() {
    use std::os::unix::fs::symlink;
    let (t, out) = (Tmp::new("dowiazania"), Tmp::new("poza"));
    fs::write(out.0.join("obcy.md"), "- tajne").unwrap();
    let block = "```memory\nmemory memory.md\n- a\n```";
    symlink(&out.0, t.0.join(".octocode")).unwrap();
    assert_eq!(answer(&t.link(), false, block).1[0].0, "error");
    assert!(notes(&t.0).is_empty() && clear(&t.0).is_err());
    fs::remove_file(t.0.join(".octocode")).unwrap();
    fs::create_dir(t.0.join(".octocode")).unwrap();
    for to in [out.0.join("obcy.md"), out.0.join("nie-ma.md")] {
        symlink(&to, t.0.join(".octocode/memory.md")).unwrap();
        assert_eq!(answer(&t.link(), false, block).1[0].0, "error");
        assert!(notes(&t.0).is_empty(), "nie czytamy przez dowiazanie");
        fs::remove_file(t.0.join(".octocode/memory.md")).unwrap();
    }
    assert_eq!(fs::read_to_string(out.0.join("obcy.md")).unwrap(), "- tajne");
    assert_eq!(fs::read_dir(&out.0).unwrap().count(), 1);
    let home = std::env::var("HOME").unwrap();
    assert!(project_root("/").is_none() && project_root(&home).is_none() && project_root(&format!("{home}/..")).is_none());
    assert!(project_root("/nie/ma").is_none() && project_root(t.0.to_str().unwrap()).is_some());
}

#[test]
fn plan_writes_nothing_and_clear_makes_a_copy() {
    let t = Tmp::new("plan");
    let block = "Plan.\n```memory\nmemory memory.md\n- a\n```";
    assert_eq!(answer(&t.link(), true, block), ("Plan.".into(), vec![("pending".into(), "plan: nie zapisano w pamieci".into())]));
    assert!(!t.0.join(".octocode").exists());
    assert_eq!(clear(&t.0), Ok(None));
    fs::create_dir_all(t.0.join(".octocode/commands")).unwrap();
    for _ in 0..2 {
        answer(&t.link(), false, block);
        let copy = clear(&t.0).unwrap().unwrap();
        assert!(fs::read_to_string(copy.join("memory.md")).unwrap().contains(": a\n"));
        assert!(notes(&t.0).is_empty() && t.0.join(".octocode/commands").is_dir());
    }
    assert!(summary(Some(&t.0), true).contains("pusta"));
}

/// Oczekiwane wyniki policzyl `redact` z desktop/plugin-lib.cjs.
#[test]
fn secrets_are_cut_like_in_the_chronicler() {
    let cases = [("klucz sk-abcdefghij0123456789abcdefghij0123456789 i dalej", "klucz [UKRYTO] i dalej"),
        ("xsk-abcdefghij0123456789abcdefghij0123456789", "xsk-abcdefghij0123456789abcdefghij0123456789"),
        ("pk_live_abcdefghij0123456789abcdefghij0123456789", "[UKRYTO]"),
        ("ghp_abcdefghij0123456789abcdefghij0123456789.", "[UKRYTO]."),
        ("github_pat_abcdefghij0123456789abcdefghij0123456789", "[UKRYTO]"),
        ("glpat-abcdefghij0123456789", "[UKRYTO]"),
        ("xoxb-1234567890-ab", "[UKRYTO]"),
        ("AKIAABCDEFGHIJKLMNOP koniec", "[UKRYTO] koniec"),
        ("AKIAABCDEFGHIJKLMNOPQ", "AKIAABCDEFGHIJKLMNOPQ"),
        ("AIzaabcdefghij0123456789abcdefghij0123456789", "[UKRYTO]"),
        ("hf_abcdefghij0123456789abcdefghij0123456789", "[UKRYTO]"),
        ("bot 123456789:abcdefghij0123456789abcdefghij01234 ok", "bot [UKRYTO] ok"),
        ("123456789:abcdefghij0123456789abcdefghij012345", "123456789:abcdefghij0123456789abcdefghij012345"),
        ("eyJabcdefghij0123456789abcdefghij0123456789.abcdefghij0123456789abcdefghij0123456789.abcdefghij0123456789abcdefghij0123456789 x", "[UKRYTO] x"),
        ("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nreszta", "[UKRYTO]\nreszta"),
        ("-----BEGIN PRIVATE KEY-----\nabc", "[UKRYTO]"),
        ("postgres://jan:tajne@host/db", "postgres://jan:[UKRYTO]@host/db"),
        ("http://host:8080/x", "http://host:8080/x"),
        ("Authorization: Bearer abcdefghij0123456789abcdefghij0123456789", "Authorization: Bearer [UKRYTO]"),
        ("curl -H \"Authorization: Basic dXNlcjpwYXNzd29yZA==\"", "curl -H \"Authorization: Basic [UKRYTO]\""),
        ("bearer krotki", "bearer krotki"),
        ("hasło: Zażółć123, dalej", "hasło: [UKRYTO], dalej"),
        ("HASŁO=tajne1", "HASŁO=[UKRYTO]"),
        ("password = \"ab cd\"", "password = \"ab cd\""),
        ("\"api_key\": \"wartosc1\"", "\"api_key\": \"[UKRYTO]\""),
        ("token:abc", "token:abc"),
        ("PASSWD=\"dlugie-haslo\"", "PASSWD=\"[UKRYTO]\""),
        ("private key: xyzw", "private key: [UKRYTO]"),
        ("testy: npm test, port 8767", "testy: npm test, port 8767"),
        ("secret=[UKRYTO]", "secret=[UKRYTO]"),
        ("Bearer: \"x\"", "Bearer: \"x\""),
        ("token = sk-abcdefghij0123456789abcdefghij0123456789", "token = [UKRYTO]"),
        ("tokens: 12000", "tokens: 12000"),
        ("compass: north", "compass: [UKRYTO]"),
        ("authorization middleware-express", "authorization [UKRYTO]")];
    for (s, want) in cases {
        assert_eq!(redact(s), want, "{s}");
    }
    let t = Tmp::new("sekrety");
    let (tx, rx) = channel();
    absorb("```memory\nmemory memory.md\n- baza: postgres://jan:tajne@host/db\n- token: abcdef123\n```", &t.link(), false, "m", &tx);
    drop(tx);
    assert!(!t.get("memory.md").contains("tajne") && !t.get("memory.md").contains("abcdef123"));
    assert!(rx.iter().all(|e| !format!("{e:?}").contains("tajne")), "chip tez bez sekretow");
    t.put("preferences.md", "- haslo: wpisane-recznie");
    assert!(!notes(&t.0).contains("wpisane-recznie") && t.get("preferences.md").contains("wpisane-recznie"));
}
