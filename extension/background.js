// Pośrednik: content script -> most OctoCode (127.0.0.1:8767). Bez tokena;
// OctoCode akceptuje tylko żądania z Origin tego rozszerzenia.
const BASE = "http://127.0.0.1:8767";

// Strona startowa (nowy czat) kazdej obslugiwanej strony.
const HOME = {
  deepseek: "https://chat.deepseek.com/",
  qwen: "https://chat.qwen.ai/",
  zai: "https://chat.z.ai/",
  chatgpt: "https://chatgpt.com/",
  kimi: "https://www.kimi.com/",
};
// Kanal "<site>:<nazwa>", nazwa: main | c<N> | sub<N> (N 1-50)
const CHAN_RE = /^(deepseek|qwen|zai|chatgpt|kimi):(main|(c|sub)([1-9]|[1-4][0-9]|50))$/;
const PATHS = new Set(["/poll", "/reply", "/requeue", "/ping", "/ratelimit"]);

// Karty otwarte przez rozszerzenie: tabId -> kanał ("qwen:c2", "deepseek:sub3"...).
// Każda inna karta danej strony to kanał "<site>:main".
const tabChan = {};
// Ostatni kontakt każdej karty (także otwartych przez użytkownika): tabId -> { chan, t }
const seen = {};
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

// Karty otwieramy po jednej, co ~1,2 s (kilkadziesiat naraz zamuliloby Firefoksa i strony).
let spawnChain = Promise.resolve();
const spawning = new Set();
function spawnTab(chan) {
  if (typeof chan !== "string" || !CHAN_RE.test(chan) || spawning.has(chan) || alive(chan)) return;
  spawning.add(chan);
  spawnChain = spawnChain
    .then(async () => {
      if (alive(chan)) return;
      const tab = await browser.tabs.create({ url: HOME[chan.split(":")[0]], active: false });
      tabChan[tab.id] = chan;
      await new Promise((r) => setTimeout(r, 1200));
    })
    .catch(() => {})
    .then(() => spawning.delete(chan));
}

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
    const r = await fetch(BASE + msg.path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(msg.body || {}), chan }),
    });
    const j = await r.json();
    if (msg.path === "/poll" && j && typeof j === "object") {
      // OctoCode prosi o karty dla kanałów (otwieramy w tle, bez zabierania fokusu)
      if (Array.isArray(j.spawn)) {
        for (const c of j.spawn) spawnTab(c);
      }
      j.chan = chan; // do podpisu w pigulce statusu
    }
    return j;
  } catch (e) {
    return { error: String(e) };
  }
});
