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
  delete born[id];
  void hideTab(id);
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
// Nasza karta, ktora od 45 s milczy, choc OctoCode na nia czeka (uspiona przez Firefoksa przy braku
// pamieci albo zawieszona strona): odswiez ja zamiast czekac w nieskonczonosc.
const born = {};
function revive(chan) {
  const id = Object.keys(tabChan).find((k) => tabChan[k] === chan);
  if (!id || Date.now() - Math.max(born[id] || 0, seen[id] ? seen[id].t : 0) < 45000) return;
  born[id] = Date.now();
  browser.tabs.reload(Number(id)).catch(() => {});
}
function spawnTab(chan, url) {
  if (typeof chan === "string") revive(chan);
  if (typeof chan !== "string" || !CHAN_RE.test(chan) || spawning.has(chan) || alive(chan)) return;
  spawning.add(chan);
  spawnChain = spawnChain
    .then(async () => {
      if (alive(chan)) return;
      const active = !/:sub\d+$/.test(chan);
      const tab = await browser.tabs.create({ url: tabUrl(chan, url), active });
      tabChan[tab.id] = chan;
      born[tab.id] = Date.now();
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

// Pokazanie karty na czas wysylki: po jednej naraz, najwyzej 15 s, potem powrot do karty uzytkownika.
let stage = Promise.resolve(), shown = null;
async function showTab(tabId) {
  let free;
  const before = stage;
  stage = new Promise((r) => (free = r));
  await before;
  const mine = { tabId, was: null, free };
  shown = mine;
  mine.timer = setTimeout(() => hideTab(tabId), 15000);
  try {
    const tab = await browser.tabs.get(tabId);
    const [was] = await browser.tabs.query({ windowId: tab.windowId, active: true });
    if (was && was.id !== tabId) {
      mine.was = was.id;
      await browser.tabs.update(tabId, { active: true });
    }
  } catch (e) {
    await hideTab(tabId);
  }
}
async function hideTab(tabId) {
  const s = shown;
  if (!s || s.tabId !== tabId) return;
  shown = null;
  clearTimeout(s.timer);
  try {
    // uzytkownik mogl sam przejsc na inna karte: wtedy nic nie zmieniamy
    if (s.was !== null && (await browser.tabs.get(tabId)).active) await browser.tabs.update(s.was, { active: true });
  } catch (e) {}
  s.free();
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
  if (msg.path === "/__show" || msg.path === "/__hide") {
    if (tabId >= 0) await (msg.path === "/__show" ? showTab : hideTab)(tabId);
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
