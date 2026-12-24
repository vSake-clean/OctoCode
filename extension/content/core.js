// OctoCode <-> czat AI w przegladarce: pobiera wiadomości z OctoCode, wpisuje je w czat,
// odsyła odpowiedź (z blokami ```lang). Komendy wykonuje OctoCode, nie ta strona.
// Wszystko, co zalezy od strony (selektory, wpisywanie, wysylka, myslenie), daje adapter
// window.OCTO_SITE z content/sites/<site>.js, ladowany przed tym plikiem.
(function () {
  const A = window.OCTO_SITE;
  if (!A || window.OCTO) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // blad komunikacji z tlem nie moze zabic petli (np. rozszerzenie przeladowane)
  const bg = (path, body) =>
    browser.runtime.sendMessage({ path, body, site: A.key }).catch((e) => ({ error: String(e) }));
  const norm = (s) => (s || "").replace(/\s+/g, "");

  // ---- pomocniki dla adapterow (window.OCTO) ----
  const cls = (el) => (typeof el.className === "string" ? el.className : el.getAttribute("class") || "");

  function visible(el) {
    if (!el || !el.isConnected || el.closest("[hidden]")) return false;
    if (!el.getClientRects().length) return false;
    return getComputedStyle(el).visibility !== "hidden";
  }

  // pierwszy widoczny element; sels to selektor albo lista selektorow w kolejnosci waznosci
  function $(sels, root) {
    for (const s of [].concat(sels)) {
      for (const el of (root || document).querySelectorAll(s)) if (visible(el)) return el;
    }
    return null;
  }
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const label = (el) => (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || "").trim();

  function disabled(el) {
    return !!el && (el.disabled === true || el.getAttribute("aria-disabled") === "true" ||
      /(^|[\s_-])disabled(\s|$)/.test(cls(el)));
  }

  // stan przelacznika: aria-*, data-state albo klasa (active/selected/checked/on, ale nie inactive)
  function isOn(el) {
    const a = el.getAttribute("aria-checked") || el.getAttribute("aria-pressed") || el.getAttribute("aria-selected");
    if (a) return a === "true";
    const st = el.getAttribute("data-state");
    if (st) return /^(checked|on|active)$/.test(st);
    return /(^|[\s_-])(active|selected|checked|on)(\s|$)/.test(cls(el));
  }

  // klik jak myszka (menu Radix itp. reaguja na pointerdown, nie na click)
  function click(el) {
    if (!el) return;
    const o = { bubbles: true, cancelable: true, button: 0 };
    const P = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    el.dispatchEvent(new P("pointerdown", { ...o, buttons: 1, pointerType: "mouse", isPrimary: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { ...o, buttons: 1 }));
    el.dispatchEvent(new P("pointerup", { ...o, pointerType: "mouse", isPrimary: true }));
    el.dispatchEvent(new MouseEvent("mouseup", o));
    el.dispatchEvent(new MouseEvent("click", o));
  }

  const key = (el, k, code, kc) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, keyCode: kc, which: kc, bubbles: true, cancelable: true }));
  const pressEnter = (el) => key(el, "Enter", "Enter", 13);
  const escape = () => key(document.activeElement || document.body, "Escape", "Escape", 27);

  function findButton(re, root) {
    for (const el of $$('button, [role="button"]', root)) if (visible(el) && re.test(label(el))) return el;
    return null;
  }

  // przelacznik po napisie (pierwsza linia tekstu albo aria-label); false = nie znaleziono
  function toggleByText(re, on, root) {
    const el = $$('button, [role="button"], [role="switch"], [role="checkbox"], [role="menuitemcheckbox"]', root)
      .find((e) => visible(e) && re.test(label(e).split("\n")[0].trim()));
    if (!el) return false;
    if (isOn(el) !== on) click(el);
    return true;
  }

  // textarea (React/Vue): natywny setter + zdarzenie input, inaczej framework nie zauwazy zmiany
  function setTextarea(el, text) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function selectAll(el) {
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  // contenteditable (Lexical, ProseMirror): wklejenie przez zdarzenie paste zastepuje zaznaczenie
  // i zachowuje nowe linie; czyszczenie przez beforeinput (Lexical) albo execCommand.
  async function setEditable(el, text) {
    selectAll(el);
    if (norm(el.innerText)) {
      el.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
      await sleep(80);
      if (norm(el.innerText)) {
        selectAll(el);
        document.execCommand("delete");
        await sleep(80);
      }
      selectAll(el);
    }
    // Firefox: DataTransfer z content scriptu jest dla edytora strony pusty, wiec tworzymy go
    // w swiecie strony (wrappedJSObject). Sam tekst, zadnego kodu strony nie wykonujemy.
    const W = window.wrappedJSObject || window;
    try {
      const dt = new W.DataTransfer();
      dt.setData("text/plain", text);
      const o = new W.Object();
      o.clipboardData = dt; o.bubbles = true; o.cancelable = true;
      el.dispatchEvent(new W.ClipboardEvent("paste", o));
    } catch (e) {}
    for (let i = 0; i < 10 && !typed(el, text); i++) await sleep(150);
    // edytor nie przyjal wklejenia: wpisz linia po linii (insertText gubi znaki nowej linii)
    if (!typed(el, text)) {
      selectAll(el);
      document.execCommand("delete");
      text.split("\n").forEach((line, i) => {
        if (i) document.execCommand("insertParagraph");
        if (line) document.execCommand("insertText", false, line);
      });
      await sleep(300);
    }
  }

  const isField = (el) => el.tagName === "TEXTAREA" || el.tagName === "INPUT";
  const readInput = (el) => (isField(el) ? el.value : el.innerText || "");
  // Czy w polu jest nasz tekst. Edytory zamieniaja Markdown na formatowanie (znikaja myslniki, numery
  // i ploty kodu), wiec w contenteditable porownujemy bez znakow skladni.
  const bare = (s) => (s || "").replace(/^[ \t]*\d+[.)][ \t]+/gm, "").replace(/[\s#*`_>|~\[\]()!:.,\u200b\ufeff-]/g, "");
  function typed(el, text) {
    const now = readInput(el);
    if (norm(now) === norm(text)) return true;
    return !isField(el) && !!bare(text) && bare(now) === bare(text);
  }
  const setInput = (el, text) => (isField(el) ? setTextarea(el, text) : setEditable(el, text));

  // wysylka: na zmiane przycisk "wyslij" (gdy jest aktywny) i Enter
  function submitWith(el, sendSels, attempt) {
    const b = sendSels ? $(sendSels) : null;
    if (b && !disabled(b) && attempt % 2 === 0) click(b);
    else pressEnter(el);
  }

  // tekst bloku kodu; edytory CodeMirror maja kazda linie w osobnym .cm-line
  function codeText(el) {
    const cm = el.matches(".cm-content") ? el : el.querySelector(".cm-content");
    if (cm) {
      const lines = cm.querySelectorAll(".cm-line");
      if (lines.length) return Array.from(lines, (l) => l.textContent).join("\n");
    }
    return el.innerText;
  }

  // Wyłącznie sterowanie przy ostatniej odpowiedzi, nigdy „Continue” z logowania.
  function continuation(el, scope) {
    const row = el.closest(scope) || el;
    const candidates = [...$$('button,[role="button"]', row)];
    const next = row.nextElementSibling;
    if (next && !next.matches(scope)) candidates.push(next, ...$$('button,[role="button"]', next));
    return candidates.find(b => b.matches('button,[role="button"]') && visible(b) && !disabled(b)
      && !b.closest('pre,code,form,dialog,[role="dialog"],[contenteditable="true"]')
      && /^(continue(?: generating| response)?|kontynuuj(?: generowanie)?|继续生成|继续)$/i.test(label(b)));
  }

  window.OCTO = {
    continuation, answerAfterSent, isMine, accepts, settleMs, fenceCode, orderOf,
    sleep, visible, $, $$, label, disabled, isOn, click, pressEnter, escape, findButton, toggleByText,
    setTextarea, setEditable, setInput, readInput, typed, submitWith, codeText, toMarkdown,
  };

  // brakujace pola adaptera
  const defaults = {
    name: A.key,
    isHome: () => location.pathname === new URL(A.home).pathname,
    findInput: () => $("textarea"),
    setText: (el, text) => setInput(el, text),
    submit: (el) => pressEnter(el),
    messageNodes: () => [],
    isGenerating: () => null,
  };
  for (const k of Object.keys(defaults)) if (!(k in A)) A[k] = defaults[k];

  // ---- pigulka statusu ----
  let chan = "";
  const pill = document.createElement("div");
  pill.style.cssText = "position:fixed;bottom:10px;right:10px;z-index:99999;background:#111;color:#bbb;font:12px monospace;padding:4px 9px;border-radius:12px;border:1px solid #444";
  const setStatus = (t) => {
    pill.textContent = "OctoCode" + (chan ? " [" + chan + "]" : "") + ": " + t;
    if (!pill.isConnected && document.body) document.body.appendChild(pill); // strona mogla podmienic body
  };
  setStatus("czekam na stronę");

  let field = null, since = 0;
  async function waitForInput(ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      // Ciezkie strony potrafia minutami zostawac w "interactive", choc pole dawno dziala:
      // wystarczy, ze to samo pole stoi 2,5 s.
      const el = document.readyState === "loading" ? null : A.findInput();
      if (el && document.readyState === "complete") return true;
      if (el !== field) { field = el; since = Date.now(); }
      else if (el && Date.now() - since > 2500) return true;
      await sleep(300);
    }
    return false;
  }

  function accepts(list, f) {
    const all = (list || "").toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
    const mime = (f.mime || "").toLowerCase(), name = (f.name || "").toLowerCase();
    return !all.length || all.some((t) => t === "*/*" || t === "*" || (t[0] === "." ? name.endsWith(t) : t.endsWith("/*") ? mime.startsWith(t.slice(0, -1)) : mime === t));
  }

  // Wgrywa zalaczniki (obrazy, PDF...) do czatu: przez ukryte pole pliku, a w razie braku
  // przez zdarzenie drop / paste na polu tekstowym.
  async function attachFiles(files) {
    if (!files || !files.length) return;
    // Pliki i schowek tworzymy w swiecie strony: obiektow z content scriptu Firefox jej nie pokazuje.
    const W = window.wrappedJSObject || window;
    const give = (v) => (typeof cloneInto === "function" ? cloneInto(v, window) : v);
    const dt = new W.DataTransfer();
    for (const f of files) {
      const bin = atob(f.b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      dt.items.add(new W.File(give([u8]), f.name, give({ type: f.mime || "application/octet-stream" })));
    }
    const event = (type, make, key) => {
      const o = new W.Object();
      o[key] = dt; o.bubbles = true; o.cancelable = true;
      return new make(type, o);
    };
    // strony miewaja osobne pola na obrazy i dokumenty: bierzemy pierwsze, ktore przyjmuje te pliki
    // (Gemini dodaje je dopiero kilka sekund po polu tekstowym)
    const find = () => [].concat(A.fileInput || []).flatMap((s) => $$(s)).find((n) => files.every((f) => accepts(n.accept, f)));
    let input = find();
    for (let i = 0; !input && i < 24; i++) { await sleep(500); input = find(); }
    if (input) {
      (input.wrappedJSObject || input).files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const ta = A.findInput();
      const target = (ta && (ta.closest("form,div") || ta)) || document.body;
      try {
        for (const t of ["dragenter", "dragover", "drop"]) target.dispatchEvent(event(t, W.DragEvent, "dataTransfer"));
      } catch (e) {}
      try {
        if (ta) ta.dispatchEvent(event("paste", W.ClipboardEvent, "clipboardData"));
      } catch (e) {}
    }
    await sleep(2500 + 1500 * files.length); // czas na wgranie; Enter i tak ponawiamy, gdy wysylka jest zablokowana
  }

  // Limit wiadomosci (toast lub komunikat przy czacie): krotki tekst poza wiadomosciami,
  // polami i kodem, pasujacy do rateLimitRe adaptera; adapter moze tez dac wlasne rateLimited().
  const COMMON_RL = /too many requests|zbyt wiele (zapyta|żąda|zadan|pr[oó]b|wiadomo)/i;
  const RL_SKIP = ["textarea", "pre", "code", "script", "style", "noscript", "[contenteditable='true']", A.msgSel]
    .filter(Boolean).join(", ");
  function rateLimited() {
    try {
      if (A.rateLimited && A.rateLimited()) return true;
    } catch (e) {}
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = n.nodeValue;
      if (t.length > 150 || !(COMMON_RL.test(t) || (A.rateLimitRe && A.rateLimitRe.test(t)))) continue;
      const p = n.parentElement;
      if (p && !pill.contains(p) && !p.closest(RL_SKIP)) return true;
    }
    return false;
  }

  // Czeka coraz dluzej po limicie strony i mowi o tym OctoCode (zwolni tempo subagentow).
  async function rateBackoff(attempt) {
    await bg("/ratelimit", {});
    const wait = Math.min(15 + 15 * attempt, 90);
    for (let s = wait; s > 0; s--) {
      setStatus(`limit ${A.name}, ponawiam za ${s} s`);
      await sleep(1000);
    }
  }

  // Wpisuje wiadomość i sprawdza, czy poszła (pole czyści się po wysłaniu); ponawia wysyłkę.
  // Przełącznik myślenia ustawia po pierwszym wpisaniu (Qwen pokazuje go dopiero przy tekście).
  // Karta w tle prawie nie dostaje klatek (Firefox) i czesc stron nie wysyla w niej wiadomosci.
  // Wtedy tlo rozszerzenia pokazuje te karte na czas wysylki i wraca do poprzedniej.
  async function sendToChat(text, files, thinking) {
    const stage = { on: false };
    try {
      return await trySend(text, files, thinking, stage);
    } finally {
      if (stage.on) await bg("/__hide", {});
    }
  }
  async function trySend(text, files, thinking, stage) {
    if (!(await waitForInput(30000))) return false;
    if (performance.now() < 4000) await sleep(4000 - performance.now()); // czas na hydrację strony
    await attachFiles(files);
    let thinkDone = thinking === null || thinking === undefined || !A.setThinking;
    for (let attempt = 0; attempt < (files && files.length ? 20 : 6); attempt++) {
      if (attempt && document.hidden && !stage.on) {
        stage.on = true;
        await bg("/__show", {});
        await sleep(600);
      }
      let el = A.findInput();
      if (!el) { await sleep(500); continue; }
      if (!typed(el, text)) {
        await A.setText(el, text);
        await sleep(400);
      }
      if (!thinkDone) {
        thinkDone = true;
        try {
          await A.setThinking(!!thinking);
        } catch (e) {}
        await sleep(400);
        el = A.findInput(); // menu mogło zabrać fokus albo przerysować pole
        if (!el) continue;
        if (!typed(el, text)) {
          await A.setText(el, text);
          await sleep(400);
        }
      }
      // Puste pole mimo wpisania: strona zamienila dlugi tekst na zalacznik albo go nie przyjela.
      // Za wyslane uznajemy to tylko, gdy strona pokazala nowa rozmowe, nigdy na slowo.
      const had = norm(readInput(el)) !== "", count = nodes().length, at = location.href;
      await A.submit(el, attempt);
      await sleep(1500);
      const cur = A.findInput();
      const cleared = !cur || readInput(cur).trim() === "";
      if (had && cleared) return true; // wysłane
      for (let i = 0; !had && i < 8; i++) {
        let gen = false;
        try { gen = A.isGenerating() === true; } catch (e) {}
        if (gen || nodes().length > count || (location.href !== at && A.chatUrlRe.test(location.href))) return true;
        await sleep(500);
      }
      if (rateLimited()) return "rate"; // nie ponawiaj wysyłki - to tylko pogorszy limit
      if (loginWall()) return "login";
    }
    return false;
  }

  // Naglowek bloku zlecenia ma dwa slowa (```subagent qwen, ```ask opencode/model): strona pokazuje go
  // w pasku bloku albo w klasach. Zwraca "" dla zwyklego jezyka.
  const ORDER = /^(subagent|ask)(?:[ \t]+([\w.:\/#-]{1,80}))?$/i;
  const ENGINE = /^(opencode|deepseek|qwen|zai|chatgpt|kimi|claude|gemini)$|\//i;
  function orderOf(text) {
    const m = (text || "").trim().match(ORDER);
    return m ? m[1].toLowerCase() + (m[2] && ENGINE.test(m[2]) ? " " + m[2] : "") : "";
  }

  function fenceCode(lang, code) {
    code = code.replace(/\n$/, "");
    if (!/^[\w+#.-]{1,20}$/.test(lang)) lang = orderOf(lang);
    // plot dluzszy niz najdluzszy ciag ``` w kodzie (np. markdown wpisywany do pliku)
    const run = Math.max(2, ...(code.match(/^[ \t]*`+/gm) || []).map((m) => m.trim().length));
    const f = "`".repeat(run + 1);
    return f + lang + "\n" + code + "\n" + f;
  }

  function fence(box, pre) {
    let code = codeText(pre).replace(/\n$/, "");
    const css = pre.querySelector("code")?.className || "";
    let lang = (css.match(/language-([\w+-]+)/) || [])[1] || "";
    const first = (box.innerText || "").trim().split("\n")[0].trim().toLowerCase();
    const order = orderOf(first) || orderOf((css.match(/language-((?:subagent|ask)(?:\s+[\w.:\/#-]+)?)/i) || [])[1]);
    if (order && (!lang || /^(subagent|ask)$/i.test(lang))) lang = order;
    if (!lang) {
      if (/^[a-z0-9+#-]{1,15}$/.test(first)) lang = first;
    }
    const lines = code.split("\n");
    if (lang && lines[0].trim().toLowerCase() === lang) code = lines.slice(1).join("\n");
    return fenceCode(lang, code);
  }

  // ---- HTML -> Markdown (naglowki, listy, tabele, pogrubienia, linki, cytaty, wzory) ----
  const BLOCK_TAGS = /^(DIV|P|UL|OL|PRE|TABLE|H[1-6]|BLOCKQUOTE|HR|SECTION)$/;
  // fragmenty do pominiecia (myslenie, paski akcji) - wg adaptera
  const skip = (n) => !!A.skipSel && n.matches(A.skipSel);
  const codeBlock = (n) => (A.codeBlock ? A.codeBlock(n) : null);

  function inl(n) {
    if (n.nodeType === 3) return n.textContent.replace(/\s+/g, " ");
    if (n.nodeType !== 1 || skip(n)) return "";
    if (n.classList.contains("katex")) {
      const a = n.querySelector('annotation[encoding="application/x-tex"]');
      return a ? "$" + a.textContent + "$" : n.innerText;
    }
    const kids = () => Array.from(n.childNodes).map(inl).join("");
    const wrap = (m) => {
      const [, l, c, r] = kids().match(/^(\s*)([\s\S]*?)(\s*)$/);
      return c ? l + m + c + m + r : l + r;
    };
    switch (n.tagName.toLowerCase()) {
      case "strong": case "b": return wrap("**");
      case "em": case "i": return wrap("*");
      case "del": case "s": return wrap("~~");
      case "code": return "`" + n.textContent + "`";
      case "br": return "\n";
      case "a": {
        const t = kids().trim(), h = n.getAttribute("href") || "";
        return t && /^https?:/.test(h) ? `[${t}](${h})` : t;
      }
      case "button": case "svg": case "style": case "script": case "noscript": case "template": return "";
      default: return kids();
    }
  }

  // element z blokiem kodu (sam <pre>, kontener z naglowkiem jezyka albo blok wg adaptera)
  const codeish = (c) => c.tagName === "PRE" || !!codeBlock(c) ||
    (!!c.querySelector("pre, .cm-content") && !c.querySelector("p,ul,ol,table"));

  function list(n, depth) {
    const ordered = n.tagName === "OL";
    let idx = parseInt(n.getAttribute("start") || "1", 10);
    const pad = "  ".repeat(depth), out = [];
    for (const li of n.children) {
      if (li.tagName !== "LI") continue;
      const text = [], subs = [];
      for (const c of li.childNodes) {
        if (c.nodeType === 1 && skip(c)) continue;
        if (c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)) subs.push(list(c, depth + 1));
        else if (c.nodeType === 1 && codeish(c)) {
          subs.push(blk(c).split("\n").map((l) => pad + "  " + l).join("\n"));
        } else text.push(c.nodeType === 1 && c.tagName === "P" ? inl(c).trim() + " " : inl(c));
      }
      out.push(pad + (ordered ? idx++ + ". " : "- ") + text.join("").replace(/\s+/g, " ").trim());
      out.push(...subs);
    }
    return out.join("\n");
  }

  function table(n) {
    const rows = Array.from(n.querySelectorAll("tr")).map((tr) =>
      Array.from(tr.children).map((c) => inl(c).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim()));
    if (!rows.length) return "";
    const cols = Math.max(...rows.map((r) => r.length));
    const line = (r) => "| " + Array.from({ length: cols }, (_, i) => r[i] || "").join(" | ") + " |";
    return [line(rows[0]), "|" + " --- |".repeat(cols), ...rows.slice(1).map(line)].join("\n");
  }

  function blk(n) {
    if (n.nodeType === 3) return n.textContent.trim();
    if (n.nodeType !== 1 || skip(n)) return "";
    const cb = codeBlock(n);
    if (cb) return fenceCode(cb.lang || "", cb.code || "");
    const t = n.tagName;
    if (t === "PRE") return fence(n, n);
    if (/^H[1-6]$/.test(t)) return "#".repeat(+t[1]) + " " + inl(n).replace(/\s+/g, " ").trim();
    if (t === "P") return inl(n).trim();
    if (t === "UL" || t === "OL") return list(n, 0);
    if (t === "TABLE") return table(n);
    if (t === "HR") return "---";
    if (t === "BLOCKQUOTE") {
      return Array.from(n.childNodes).map(blk).filter(Boolean).join("\n\n")
        .split("\n").map((l) => "> " + l).join("\n");
    }
    if (n.classList.contains("katex-display")) return inl(n);
    // kontener z blokiem kodu (naglowek z nazwa jezyka + <pre> albo edytor CodeMirror)
    const pre = n.querySelector("pre, .cm-content");
    if (pre && !n.querySelector("p,ul,ol,table,h1,h2,h3,h4,h5,h6")) return fence(n, pre);
    if (Array.from(n.children).some((c) => BLOCK_TAGS.test(c.tagName) || c.querySelector("pre,table"))) {
      return Array.from(n.childNodes).map(blk).filter(Boolean).join("\n\n");
    }
    return inl(n).trim();
  }

  function toMarkdown(el) {
    try {
      const md = Array.from(el.childNodes).map(blk).filter(Boolean).join("\n\n") || el.innerText;
      return A.clean ? A.clean(md) : md;
    } catch (e) {
      return el.innerText;
    }
  }

  // Odpowiedz urwana w srodku bloku kodu (strony robia przerwy przy dlugich komendach) - czekaj dluzej.
  function unclosedFence(md) {
    return (md.match(/^[ \t]*`{3,}/gm) || []).length % 2 === 1;
  }

  // Ile tekst musi stac bez zmian, zeby uznac odpowiedz za skonczona. Odpowiedz konczaca sie
  // blokiem kodu czesto jest jeszcze pisana (strona dopisuje kod partiami, karta w tle rysuje
  // rzadziej), a urwana komenda wykonalaby sie w polowie - wtedy czekamy dluzej.
  // fin: strona sama mowi, czy skonczyla (true/false), null = nie wiadomo. Znakowi "jeszcze pisze"
  // wierzymy dlugo dopiero wtedy, gdy na tej stronie widzielismy juz znak konca (known).
  function settleMs(md, reread, fin = null, known = false) {
    if (fin === true && !unclosedFence(md)) return 2500;
    if (fin === false) return known ? 90000 : 25000;
    if (unclosedFence(md)) return 20000;
    const endsWithCode = /^[ \t]*`{3,}[ \t]*$/.test(md.trimEnd().split("\n").pop() || "");
    if (reread) return 10000;
    return endsWithCode ? 8000 : 3500;
  }

  // Strona pokazuje okno logowania (np. Kimi pod domena, na ktorej nie jestes zalogowany).
  function loginWall() {
    try {
      return !!(A.loginWall && A.loginWall());
    } catch (e) {
      return false;
    }
  }
  const loginError = () => `${A.name}: strona prosi o zalogowanie (${location.origin}). Zaloguj się w tej karcie albo otwórz czat pod domeną, pod którą jesteś zalogowany.`;

  // Nasza wlasna wiadomosc (gdy selektor odpowiedzi zlapie tez dymek uzytkownika):
  // tekst bez znakow Markdown i bialych znakow jest poczatkiem wyslanego tekstu.
  const plain = (s) => (s || "").replace(/[\s#*`_>|~\[\]()!:.,-]/g, "");
  function isEcho(el, sentPlain) {
    const p = plain(el.innerText);
    return p.length >= 20 && sentPlain.startsWith(p.slice(0, 200));
  }

  // Odpowiedz bez znajomosci selektorow strony: najblizszy blok po ostatnim dymku z nasza wiadomoscia.
  let sentText = "";
  // Dymek z nasza wiadomoscia: strona potrafi dolozyc wlasne napisy (np. „Kopiuj” przy kodzie) albo
  // skrocic dlugi tekst, wiec dla dluzszych wystarcza ten sam poczatek i zblizona dlugosc.
  function isMine(shown, sent) {
    const p = plain(shown), want = plain(sent);
    if (p === want) return true;
    if (p.length < 20 || p.slice(0, 5) !== want.slice(0, 5) || p.length < want.length * 0.6 || p.length > want.length * 1.4 + 20) return false;
    const words = (t) => new Set((t || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
    const here = words(shown), mine = [...words(sent)];
    return mine.filter((w) => here.has(w)).length >= mine.length * 0.6;
  }
  function answerAfterSent() {
    const want = plain(sentText), root = document.querySelector("main, [role='main']") || document.body;
    if (want.length < 3 || !root) return [];
    const input = A.findInput();
    const mine = $$("div, p, span, article, section, li", root).filter((e) =>
      !e.closest("nav, aside, form, [contenteditable='true'], textarea") && !(input && e.contains(input)) && visible(e) && isMine(e.innerText, sentText));
    let e = mine[mine.length - 1];
    for (let i = 0; e && e !== root && i < 14; i++, e = e.parentElement) {
      for (let n = e.nextElementSibling; n; n = n.nextElementSibling) {
        if (input && n.contains(input)) return [];
        if (visible(n) && !n.matches("button, form, nav, aside") && plain(n.innerText) && !$$("button", n).some((b) => plain(b.innerText) === plain(n.innerText))) return [n];
      }
    }
    return [];
  }
  // Uklad wokol naszej wiadomosci do diagnostyki: nazwy znacznikow i atrybutow, bez tresci rozmowy.
  function outline() {
    const [a] = answerAfterSent();
    const tag = (e) => e.tagName.toLowerCase() + [...e.attributes].map((x) => /^(data-(testid|turn|message-\w+|role)|role)$/.test(x.name)
      ? `[${x.name}=${x.value.slice(0, 24)}]` : /^data-/.test(x.name) ? `[${x.name}]` : "").join("").slice(0, 160) + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).slice(0, 4).join(".").slice(0, 80) : "");
    const up = [];
    for (let e = a; e && e !== document.body && up.length < 7; e = e.parentElement) up.push(tag(e));
    return a ? `, uklad=${up.join(" < ")} | w srodku: ${$$("*", a).slice(0, 8).map(tag).join(" ")}` : ", uklad=nie znaleziono naszej wiadomosci";
  }

  // Tylko widoczne odpowiedzi: strony trzymają w DOM ukryte kopie rozmowy (szablony, odzysk po
  // nawigacji), a ostatni ukryty węzeł zatrzymałby czekanie na pustym tekście.
  const nodes = () => A.messageNodes().filter((n) => visible(n) && !n.closest("[inert], [data-assistant-revoked], [data-conversation-recovery]"));

  // Co widac zamiast pola: okno, komunikat albo sprawdzanie przegladarki. Tylko napisy samej strony.
  function pageNote() {
    const out = [`stan=${document.readyState}${document.hidden ? ", karta w tle" : ""}`];
    if (/^(just a moment|chwileczk|attention required)/i.test(document.title) ||
      document.querySelector("#challenge-form, #challenge-running, iframe[src*='challenges.cloudflare.com'], iframe[src*='captcha']")) out.push("strona sprawdza, czy to człowiek");
    for (const e of $$('[role="dialog"], dialog[open], [role="alert"], [class*="toast"], [class*="notification-notice"]')) {
      const t = visible(e) && !pill.contains(e) ? (e.innerText || "").replace(/\s+/g, " ").trim() : "";
      if (t && out.length < 5) out.push("okno: " + t.slice(0, 140));
    }
    return ", " + out.join("; ");
  }

  // Dlaczego nie ma pola: czy strona w ogole sie narysowala i czy pola istnieja, ale sa ukryte.
  function fieldNote() {
    const f = $$("textarea, [contenteditable='true']").filter((e) => !pill.contains(e));
    const b = document.body;
    return `; pola=${f.length} (widoczne ${f.filter(visible).length}), tekst=${b ? b.innerText.length : 0} zn., elementy=${$$("*").length}, od startu=${Math.round(performance.now() / 1000)} s`;
  }

  // Krótki opis strony do komunikatów błędów: które selektory adaptera coś znajdują.
  function diag() {
    const q = (sel) => { try { return document.querySelectorAll(sel).length; } catch (e) { return "?"; } };
    const probe = {};
    for (const sel of [].concat(A.probe || [])) probe[sel] = q(sel);
    let all = "?", shown = "?", field = "brak";
    try { all = A.messageNodes().length; shown = nodes().length; } catch (e) {}
    try { const el = A.findInput(); if (el) field = el.tagName.toLowerCase() + "(" + readInput(el).length + " zn.)"; } catch (e) {}
    return ` [diagnostyka ${A.key} v${browser.runtime.getManifest().version}: ${location.pathname}, pole=${field}, odpowiedzi=${shown}/${all}, ${JSON.stringify(probe)}${pageNote()}${sentText ? outline() : ""}]`;
  }

  async function handle(job) {
    if (job.site && job.site !== A.key) {
      await bg("/reply", { id: job.id, text: "", done: true, error: `Zadanie dla strony ${job.site} trafilo do karty ${A.name}` });
      return;
    }
    // nowy czat: wróć na stronę główną (po przeładowaniu zadanie wróci bez flagi new_chat)
    if (job.new_chat && (!A.isHome() || nodes().length)) {
      await bg("/requeue", { id: job.id });
      location.href = A.home;
      await sleep(15000);
      return;
    }
    // wznowiona rozmowa: wróć na jej czat (po przeładowaniu zadanie wróci bez pola goto)
    if (job.goto && A.chatUrlRe.test(job.goto) && location.href.split("#")[0] !== job.goto) {
      await bg("/requeue", { id: job.id });
      location.href = job.goto;
      await sleep(15000);
      return;
    }
    // Ponowny odczyt: OctoCode dostal urwana komende - nic nie wysylamy, tylko czekamy,
    // az ostatnia odpowiedz przestanie sie zmieniac, i odsylamy ja jeszcze raz.
    const reread = !!job.reread;
    // Stan "przed": liczba, ostatni element i jego tekst (liczba sama nie wystarcza,
    // bo strony potrafią podmieniać węzły, a długi czat nie zwiększa licznika).
    const beforeAll = nodes();
    const before = beforeAll.length;
    const beforeEl = beforeAll[before - 1] || null;
    const beforeText = beforeEl ? beforeEl.innerText : "";
    const rlBefore = rateLimited(); // stary komunikat o limicie nie moze wywolac ponownej wysylki
    const sentPlain = plain(job.text);
    if (!reread) sentText = job.text;
    const tooMany = () => bg("/reply", { id: job.id, text: "", done: true,
      error: `${A.name}: limit wiadomosci (za czesto) - za duzo prob. Zmniejsz liczbe subagentow (/agents) i sprobuj pozniej.` });
    setStatus(reread ? "czytam odpowiedź jeszcze raz..." : "wysyłam...");
    let sent = reread, limits = 0;
    while (!reread) {
      sent = await sendToChat(job.text, limits ? [] : job.files, job.thinking);
      if (sent !== "rate") break;
      if (++limits > 6) {
        await tooMany();
        return;
      }
      await rateBackoff(limits);
    }
    if (sent === "login" || (!sent && loginWall())) {
      await bg("/reply", { id: job.id, text: "", done: true, error: loginError() });
      return;
    }
    if (!sent) {
      await bg("/reply", { id: job.id, text: "", done: true, error: `Nie znaleziono pola tekstowego ${A.name} albo wiadomość nie chciała się wysłać (zalogowany?)` + diag() });
      return;
    }
    let t0 = Date.now(), genAt = 0, toldAt = 0;
    let continued = "", continuationAt = 0, continuations = 0, prefix = "";
    let resumedNode = null;
    let last = null, stableSince = Date.now(), finishedKnown = false;
    try {
      finishedKnown = !!A.finished && nodes().slice(0, -1).some((n) => A.finished(n) === true);
    } catch (e) {}
    for (;;) {
      await sleep(700);
      const all = nodes();
      const el = all[all.length - 1];
      // adapter mowi, ze strona generuje (przycisk stop, myslenie); null = nie wie
      let gen = false;
      try {
        gen = A.isGenerating() === true;
      } catch (e) {}
      if (gen) genAt = Date.now();
      let text = null;
      const isNew = el && (reread || el.innerText !== beforeText || (all.length > before && el !== beforeEl));
      if (isNew && (reread || !isEcho(el, sentPlain))) {
        text = toMarkdown(el);
        if (!text.trim()) text = null; // pusty dymek (zaslepka na czas myslenia)
      }
      if (text === null) {
        // limit moze pojawic sie dopiero po wyslaniu (komunikat zamiast odpowiedzi)
        if (!rlBefore && rateLimited()) {
          // Przy ponownym odczycie nie wysyłaj pustej wiadomości.
          if (reread || ++limits > 6) {
            await tooMany();
            return;
          }
          await rateBackoff(limits);
          const again = await sendToChat(job.text, [], null);
          if (again === "rate") continue;
          t0 = Date.now();
          continue;
        }
        const s = Math.round((Date.now() - t0) / 1000);
        if (loginWall()) {
          await bg("/reply", { id: job.id, text: "", done: true, error: loginError() });
          return;
        }
        if (gen && Date.now() - toldAt > 8000) {
          toldAt = Date.now();
          bg("/ping", { working: true });
        }
        setStatus(gen ? `${A.name} pracuje (${s} s)` : `czekam na ${A.name} (${s} s)`);
        // 120 s bez odpowiedzi; gdy strona pokazuje, ze generuje (dlugie myslenie), do 10 min
        if ((Date.now() - t0 > 120000 && Date.now() - genAt > 10000) || Date.now() - t0 > 600000) {
          await bg("/reply", { id: job.id, text: "", done: true,
            error: `Nie wykryłem odpowiedzi ${A.name} (${s} s). Sprawdź, czy wiadomość poszła i czy strona nie czeka na coś (logowanie, limit).` + diag() });
          return;
        }
        continue;
      }
      // Nie kończ tury w połowie bloku bash. Nie powtarzaj kliknięcia dla tej samej treści.
      if (resumedNode && el !== resumedNode && resumedNode.isConnected && all.includes(resumedNode)) {
        prefix = continued;
        resumedNode = null;
      }
      if (prefix && !text.startsWith(prefix)) text = prefix + "\n" + text;
      if (text === continued) {
        if (Date.now() - continuationAt > 90000) {
          await bg("/reply", {id: job.id, text: "", done: true, error: A.name + ": brak dalszej odpowiedzi po Continue."});
          return;
        }
        continue;
      }
      if (text !== last) {
        last = text;
        stableSince = Date.now();
        setStatus("odbieram odpowiedź...");
        const r = await bg("/reply", { id: job.id, text, done: false, url: location.href });
        if (r && r.cancel) return;
      } else {
        // koniec: 3,5 s bez zmian (8 s, gdy konczy sie kodem; 20 s przy otwartym bloku) i strona nie generuje;
        // samemu wskaznikowi "generuje" wierzymy najwyzej 90 s (zly selektor nie zawiesi pracy)
        const stable = Date.now() - stableSince;
        const more = !gen && !reread && A.continuation?.(el);
        if (more && stable > 1000) {
          if (++continuations > 8) {
            await bg("/reply", {id: job.id, text: "", done: true, error: A.name + ": osiągnięto limit 8 kontynuacji."});
            return;
          }
          if ((await bg("/reply", {id:job.id, text, done:false, url:location.href}))?.cancel) return;
          continued = text;
          continuationAt = Date.now();
          resumedNode = el;
          setStatus("kontynuuję odpowiedź…");
          click(more);
          continue;
        }
        let fin = null;
        try {
          if (A.finished) fin = A.finished(el);
        } catch (e) {}
        if (fin === false && Date.now() - toldAt > 8000) {
          toldAt = Date.now();
          bg("/ping", { working: true });
        }
        if (stable > settleMs(text, reread, fin, finishedKnown) && (!gen || stable > 90000)) {
          await bg("/reply", { id: job.id, text, done: true, url: location.href });
          setStatus("połączono");
          return;
        }
      }
    }
  }

  // Dopiero gdy strona jest gotowa (jest pole tekstowe) pytamy OctoCode o zadania. Do tego czasu
  // karta tylko sie melduje: OctoCode wie, ze jest otwarta, ale nie ma pola (logowanie, okienko).
  (async function loop() {
    const t0 = Date.now();
    while (!(await waitForInput(5000))) {
      bg("/ping", { wait: "input", note: "/" + location.pathname.split("/")[1] + pageNote() + fieldNote() });
      if (Date.now() - t0 > 10000) setStatus("nie widzę pola do pisania - zaloguj się albo zamknij okienko");
    }
    // heartbeat: OctoCode wie, ze karta zyje, nawet gdy czekamy na dluga odpowiedz
    setInterval(() => bg("/ping", {}), 10000);
    for (;;) {
      const r = await bg("/poll", {});
      if (!r || r.error) {
        setStatus("uruchom aplikację");
        await sleep(3000);
        continue;
      }
      if (r.chan) chan = r.chan;
      if (r.close) {
        await bg("/__close", {});
        await sleep(5000);
        continue;
      }
      setStatus("połączono");
      if (r.job) {
        try {
          await handle(r.job);
        } catch (e) {
          await bg("/reply", { id: r.job.id, text: "", done: true, error: `${A.name}: blad rozszerzenia: ${e}` });
        }
      }
    }
  })();
})();
