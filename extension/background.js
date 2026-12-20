// Pośrednik: content script -> most OctoCode (127.0.0.1:8767). Bez tokena;
// OctoCode akceptuje tylko żądania z Origin tego rozszerzenia.
const BASE = "http://127.0.0.1:8767";

// Strona startowa (nowy czat) kazdej obslugiwanej strony.
const HOME = {
  claude: "https://claude.ai/new",
  gemini: "https://gemini.google.com/app",
  deepseek: "https://chat.deepseek.com/",
  qwen: "https://chat.qwen.ai/",
  zai: "https://chat.z.ai/",
  chatgpt: "https://chatgpt.com/",
  kimi: "https://www.kimi.com/",
};
// Kanal "<site>:<nazwa>", nazwa: main | c<N> | sub<N> (N 1-50)
const CHAN_RE = /^(deepseek|qwen|zai|chatgpt|kimi|claude|gemini):(main|(c|sub)([1-9]|[1-4][0-9]|50))$/;
const PATHS = new Set(["/poll", "/reply", "/requeue", "/ping", "/ratelimit"]);

// Karty otwarte przez rozszerzenie: tabId -> kanał ("qwen:c2", "deepseek:sub3"...).
// Każda inna karta danej strony to kanał "<site>:main".
const tabChan = {};
// Ostatni kontakt każdej karty (także otwartych przez użytkownika): tabId -> { chan, t }
const seen = {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// POST JSON do mostu (Origin rozszerzenia dopisuje Firefox).
async function post(path, body) {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

browser.tabs.onRemoved.addListener((id) => {
  delete tabChan[id];
  delete seen[id];
});

// Kanał ma już kartę: otwartą przez nas albo taką, która odezwała się w ostatnich 30 s
// (heartbeat /ping co 10 s działa także w trakcie długiej odpowiedzi).
function alive(chan) {
  if (Object.values(tabChan).includes(chan)) return true;
  const now = Date.now();
  return Object.values(seen).some((s) => s.chan === chan && now - s.t < 30000);
}

// Adres karty: OctoCode podaje domene, pod ktora uzytkownik jest zalogowany (np. www.kimi.ai
// zamiast www.kimi.com); przyjmujemy tylko adres tej samej strony.
function tabUrl(chan, url) {
  const site = chan.split(":")[0];
  try {
    const u = new URL(url);
    const ok = u.protocol === "https:" && (site === "kimi" ? /^(www\.)?kimi\.(com|ai)$/.test(u.hostname) : u.origin === new URL(HOME[site]).origin);
    if (ok) return site === "kimi" ? u.origin + "/" : HOME[site];
  } catch (e) {}
  return HOME[site];
}

// Karty otwieramy po jednej, co ~1,2 s (kilkadziesiat naraz zamuliloby Firefoksa i strony).
// Karta rozmowy (main, cN) staje sie aktywna - widac ja i mozna sie zalogowac; subagenci w tle.
let spawnChain = Promise.resolve();
const spawning = new Set();
function spawnTab(chan, url) {
  if (typeof chan !== "string" || !CHAN_RE.test(chan) || spawning.has(chan) || alive(chan)) return;
  spawning.add(chan);
  spawnChain = spawnChain
    .then(async () => {
      if (alive(chan)) return;
      const active = !/:sub\d+$/.test(chan);
      const tab = await browser.tabs.create({ url: tabUrl(chan, url), active });
      tabChan[tab.id] = chan;
      await sleep(1200);
    })
    .catch(() => {})
    .then(() => spawning.delete(chan));
}

function spawnAll(j) {
  if (j && Array.isArray(j.spawn)) {
    for (const c of j.spawn) spawnTab(c, j.urls && j.urls[c]);
  }
}

// Tlo samo pyta OctoCode, jakie karty otworzyc - dziala takze bez zadnej otwartej karty czatu.
(async function tabsLoop() {
  for (;;) {
    try {
      const j = await post("/tabs", {});
      spawnAll(j);
      if (!j || !Array.isArray(j.spawn)) await sleep(3000); // starsza wersja OctoCode bez /tabs
    } catch (e) {
      await sleep(3000); // OctoCode nie dziala
    }
  }
})();

browser.runtime.onMessage.addListener(async (msg, sender) => {
  const tabId = sender && sender.tab ? sender.tab.id : -1;
  const site = msg && HOME[msg.site] ? msg.site : "deepseek";
  // karta otwarta pod kanał innej strony (użytkownik przeszedł gdzie indziej) = main tej strony
  const own = tabChan[tabId];
  const chan = own && own.startsWith(site + ":") ? own : site + ":main";
  if (tabId >= 0) seen[tabId] = { chan, t: Date.now() };
  // OctoCode zwolnil te karte: zamykamy ja tylko, gdy otworzylo ja rozszerzenie
  if (msg.path === "/__close") {
    if (own) browser.tabs.remove(tabId).catch(() => {});
    return { ok: true };
  }
  if (!PATHS.has(msg.path)) return { error: "nieznana sciezka" };
  try {
    // origin + own: karta uzytkownika pokazuje OctoCode, pod jaka domena strony jest zalogowany
    let origin = "";
    try {
      origin = new URL(sender.url || (sender.tab && sender.tab.url) || "").origin;
    } catch (e) {}
    const j = await post(msg.path, { ...(msg.body || {}), chan, origin, own: !!own });
    if (msg.path === "/poll" && j && typeof j === "object") {
      spawnAll(j); // OctoCode prosi o karty dla kanalow bez zywej karty
      j.chan = chan; // do podpisu w pigulce statusu
    }
    return j;
  } catch (e) {
    return { error: String(e) };
  }
});
