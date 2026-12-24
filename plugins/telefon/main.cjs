// Powiadomienia na telefon. Domyślnie milczy: kanał rusza dopiero po udanym „Wyślij próbne”.
const crypto = require('node:crypto')
const { clock, number } = require('octocode')
const send = require('./send.cjs')

const ABC = 'abcdefghjkmnpqrstuvwxyz23456789', NAME = { ntfy: 'ntfy', telegram: 'Telegram' }
const topic = () => 'octo-' + Array.from({ length: 24 }, () => ABC[crypto.randomInt(ABC.length)]).join('')
const END = { done: 'end', unverified: 'end', planned: 'end', blocked: 'stuck' }
// Widok tłumaczy okno, ale na telefon idzie gotowy tekst. Angielskie słowa są te same co w desktop/en.json.
const TEXT = {
  pl: {
    done: 'Misja skończona', unverified: 'Misja skończona bez pełnego sprawdzenia', planned: 'Plan misji gotowy', blocked: 'Misja utknęła i czeka na Ciebie',
    ask: 'Komenda czeka na zgodę', reply: 'Odpowiedź gotowa', error: 'Odpowiedź przerwana błędem', test: 'To jest próbne powiadomienie', more: n => `i jeszcze ${n}`
  },
  en: {
    done: 'Mission finished', unverified: 'Mission finished without a full check', planned: 'Mission plan ready', blocked: 'The mission is stuck and waiting for you',
    ask: 'A command waits for approval', reply: 'Reply ready', error: 'The reply ended with an error', test: 'This is a test notification', more: n => `and ${n} more`
  }
}
const PER_HOUR = 30
exports.activate = (ctx, { api, waits, gap = 15000, second = 1000, now = Date.now } = {}) => {
  const d = ctx.data, say = TEXT[process.env.OCTOCODE_LANG] || TEXT.pl
  d.ntfy ??= { server: 'https://ntfy.sh', topic: topic(), on: false }
  d.telegram ??= { token: '', chat: '', on: false }
  d.when ??= { end: true, stuck: true, ask: true, wait: 60, long: false, min: 5, title: false }
  // sent: klucze zdarzeń, które już poszły; live: misje w toku; times: chwile ostatnich wysyłek
  d.sent ??= []; d.live ??= []; d.times ??= []; d.log ??= []
  const queue = [], asks = new Map(), runs = new Map()
  const rev = { ntfy: 0, telegram: 0, when: 0 }
  let busy = false, testing = ''
  const born = Math.floor(now() / 1000), done = new Set()

  const kinds = () => Object.keys(NAME), active = () => kinds().filter(k => d[k].on)
  const ready = k => k === 'ntfy' ? d.ntfy.topic : d.telegram.token && d.telegram.chat
  const state = k => testing === k ? 'Wysyłam próbne…' : d[k].on ? d[k].error || 'Działa' : ready(k) ? 'Czeka na próbne' : 'Nieustawiony'
  const shared = () => d.ntfy.server === 'https://ntfy.sh'
  const show = () => { ctx.save(); ctx.view({ blocks: [
    { type: 'card', id: 'c', title: 'Powiadomienia', badge: active().some(k => !d[k].error) ? { text: 'Działają', tone: 'live' } : { text: active().length ? 'Nie dochodzą' : 'Wyłączone', tone: 'warn' },
      text: active().length ? 'Dam znać na telefon, gdy coś się skończy albo będzie Cię potrzebować.' : 'Nic nie wysyłam. Ustaw jeden z kanałów i naciśnij „Wyślij próbne”.',
      meta: kinds().map(k => [NAME[k], state(k)]), actions: active().map(k => ({ icon: 'Pause', label: 'Wyłącz ' + NAME[k], action: 'off', value: k })) },
    { type: 'form', id: 'ntfy', rev: rev.ntfy, title: 'ntfy', sub: 'aplikacja ntfy, bez konta', open: !d.ntfy.on, fields: [
      { key: 'server', type: 'text', label: 'Serwer', value: d.ntfy.server, wide: true, hint: 'Własny serwer też zadziała. Zwykłe http tylko w sieci lokalnej.' },
      { key: 'topic', type: 'text', label: 'Temat', value: d.ntfy.topic, wide: true, hint: (shared() ? 'Na ntfy.sh temat jest publiczny: kto go zna, przeczyta powiadomienia i wyśle Ci własne. ' : '') + 'Zostaw długi, losowy temat i wpisz go w aplikacji ntfy na telefonie.' }],
      actions: [{ icon: 'Send', label: 'Wyślij próbne', action: 'test:ntfy', primary: true }, { icon: 'Save', label: 'Zapisz', action: 'set:ntfy' }, { icon: 'RefreshCw', label: 'Wylosuj nowy temat', action: 'topic', plain: true }] },
    { type: 'form', id: 'telegram', rev: rev.telegram, title: 'Telegram', sub: 'własny bot', open: !!d.telegram.token && !d.telegram.on, fields: [
      { key: 'token', type: 'secret', label: 'Token bota', empty: d.telegram.token ? 'zapisany' : '', wide: true, hint: 'Dostaniesz go od @BotFather. Zostaje na tym komputerze i trafia tylko do api.telegram.org.' },
      { key: 'chat', type: 'text', label: 'Id czatu', value: d.telegram.chat, wide: true, hint: 'Najpierw napisz coś do swojego bota. Swoje id poda Ci np. @userinfobot.' }],
      actions: [{ icon: 'Send', label: 'Wyślij próbne', action: 'test:telegram', primary: true }, { icon: 'Save', label: 'Zapisz', action: 'set:telegram' }, ...(d.telegram.token ? [{ icon: 'Trash2', label: 'Usuń token', action: 'forget', plain: true }] : [])] },
    { type: 'form', id: 'when', rev: rev.when, title: 'Kiedy powiadamiać', open: true, fields: [
      { key: 'end', type: 'check', label: 'Misja się skończyła', value: d.when.end }, { key: 'stuck', type: 'check', label: 'Misja utknęła', value: d.when.stuck },
      { key: 'ask', type: 'check', label: 'Komenda czeka na zgodę', value: d.when.ask }, { key: 'long', type: 'check', label: 'Skończyła się dłuższa odpowiedź', value: d.when.long },
      { key: 'title', type: 'check', label: 'Dodaj tytuł rozmowy (zobaczy go serwer powiadomień)', value: d.when.title },
      { key: 'wait', type: 'number', label: 'Czekanie na zgodę (s)', value: d.when.wait, min: 5, max: 3600 }, { key: 'min', type: 'number', label: 'Dłuższa odpowiedź od (min)', value: d.when.min, min: 1, max: 240 }],
      actions: [{ icon: 'Save', label: 'Zapisz', action: 'when', primary: true }] },
    { type: 'list', id: 'l', title: 'Ostatnie powiadomienia', empty: 'Jeszcze nic nie wysłano.', items: d.log.map(l => ({ title: l.text, text: l.error || '', meta: clock(l.at), badge: { text: NAME[l.to], tone: l.error ? 'error' : 'ok' } })) },
    { type: 'note', text: 'Treść jest ogólna, np. „Misja skończona”, bez nazwy projektu i komend. Działa tylko, gdy OctoCode jest włączony, a zgody na komendę udzielisz w OctoCode, nie z telefonu.' }] }) }

  async function out(to, text, opts) {
    d.times = [...d.times, now()].filter(t => now() - t < 36e5); ctx.save()
    const all = await Promise.all(to.map(async k => [k, await send[k](d[k], text, { api, waits, ...opts })]))
    for (const [k, error] of all) { d[k].error = error; d.log.unshift({ at: now(), to: k, text, error }) }
    d.log.length = Math.min(d.log.length, 12); show()
    return all[0]?.[1]
  }
  /** Ile poczekać: odstęp między wysyłkami i limit na godzinę. To, co się w tym czasie zbierze, idzie jedną wiadomością. */
  const pause = () => { const t = d.times.filter(t => now() - t < 36e5); return Math.max(0, (t.at(-1) ?? -gap) + gap - now(), t.length >= PER_HOUR ? t[t.length - PER_HOUR] + 36e5 - now() : 0) }
  async function flush() {
    if (busy) return
    busy = true
    try {
      while (queue.length) {
        await null // zdarzenia z tej samej chwili idą razem
        for (let ms; (ms = pause());) await new Promise(r => setTimeout(r, ms))
        const lines = queue.splice(0).filter(e => e.still?.() !== false).map(e => e.text), one = [...new Set(lines)], to = active()
        if (one.length && to.length) await out(to, one.slice(0, 5).map(t => { const n = lines.filter(x => x === t).length; return n > 1 ? `${t} (${n})` : t }).join('\n') + (one.length > 5 ? '\n' + say.more(one.length - 5) : ''))
      }
    } finally { busy = false }
  }
  /** Klucz zapisujemy przed wysłaniem, więc to samo zdarzenie nie pójdzie drugi raz, także po restarcie. */
  function event(key, text, title, still) {
    if (!active().length || d.sent.includes(key)) return
    d.sent = [...d.sent, key].slice(-300); ctx.save()
    const name = d.when.title ? String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    queue.push({ text: name ? `${text}: ${name}` : text, still }); void flush()
  }
  function look(p) {
    const waiting = new Set(), open = new Set()
    for (const x of p.items) {
      // `stuck`: misja wstrzymała się sama. Pauza użytkownika nie jest zdarzeniem.
      const m = x.mission?.stuck ? { ...x.mission, status: 'blocked' } : x.mission, on = ['running', 'approval'].includes(x.status), key = x.ask
      open.add(x.uid)
      // Skończona misja z historii nie jest zdarzeniem. Liczy się ta, którą widzieliśmy w toku, i nowa, która skończyła się, zanim przyszedł jej stan.
      if (m?.status === 'running') { if (!d.live.includes(m.created)) { d.live = [...d.live, m.created].slice(-50); ctx.save() } }
      else if (m && END[m.status] && (d.live.includes(m.created) || m.created >= born && !done.has(m.created))) {
        done.add(m.created); d.live = d.live.filter(t => t !== m.created); ctx.save()
        if (d.when[END[m.status]]) event(['misja', m.created, m.ended, m.status].join(':'), say[m.status], x.title)
      }
      if (key) {
        waiting.add(key)
        if (!asks.has(key)) asks.set(key, setTimeout(() => { if (d.when.ask) event('zgoda:' + key, say.ask, x.title, () => asks.has(key)) }, d.when.wait * second))
      }
      if (on && !runs.has(x.uid)) runs.set(x.uid, { at: now() })
      const r = runs.get(x.uid)
      if (on && m?.status === 'running') r.mission = true
      if (!on && r) {
        runs.delete(x.uid)
        if (d.when.long && !r.mission && now() - r.at >= d.when.min * 60 * second) event(`odp:${x.uid}:${r.at}`, x.status === 'error' ? say.error : say.reply, x.title)
      }
    }
    for (const [k, t] of asks) if (!waiting.has(k)) { clearTimeout(t); asks.delete(k) }
    for (const uid of runs.keys()) if (!open.has(uid)) runs.delete(uid)
  }

  /** Zapis kanału. Każda zmiana wyłącza go do następnej udanej próby. */
  function set(k, v) {
    const next = k === 'ntfy' ? { server: send.server(v?.server), topic: String(v?.topic || '').trim() } : { token: String(v?.token || '').trim() || d.telegram.token, chat: String(v?.chat || '').trim() }
    if (k === 'ntfy' && !/^[\w-]{1,64}$/.test(next.topic)) throw Error('Temat to do 64 liter bez polskich znaków, cyfr, myślników i podkreśleń')
    if (k === 'telegram' && !/^\d{5,16}:[\w-]{30,64}$/.test(next.token)) throw Error(next.token ? 'To nie wygląda na token bota. Skopiuj go z rozmowy z @BotFather' : 'Wpisz token bota')
    if (k === 'telegram' && !/^(-?\d{1,20}|@[A-Za-z]\w{3,31})$/.test(next.chat)) throw Error('Wpisz id czatu: liczbę albo @nazwę kanału')
    if (Object.keys(next).some(f => next[f] !== d[k][f])) d[k] = { ...next, on: false }
    rev[k]++; show()
  }
  async function test(k, v) {
    if (testing) throw Error('Poprzednie próbne jeszcze trwa')
    set(k, v)
    if (now() - (d.times.at(-1) ?? 0) < Math.min(gap, 3000)) throw Error('Poczekaj chwilę przed następnym próbnym')
    const c = d[k]
    testing = k; show()
    let error
    try { error = await out([k], say.test, { waits: [] }) } finally { testing = '' }
    if (d[k] === c) c.on = !error
    show()
    if (error) throw Error(NAME[k] + ': ' + error)
  }
  show(); look(ctx.project); ctx.onProject(look)
  return { look, action(name, v) {
    const [op, k] = String(name).split(':')
    if (k && !Object.hasOwn(NAME, k)) return
    if (op === 'test') return test(k, v)
    if (op === 'set') return set(k, v)
    if (op === 'off' && Object.hasOwn(NAME, v)) d[v].on = false
    else if (op === 'topic') { d.ntfy = { ...d.ntfy, topic: topic(), on: false }; rev.ntfy++ }
    else if (op === 'forget') { d.telegram = { token: '', chat: d.telegram.chat, on: false }; rev.telegram++ }
    else if (op === 'when') { rev.when++; d.when = { ...Object.fromEntries(['end', 'stuck', 'ask', 'long', 'title'].map(k => [k, !!v[k]])), wait: number(v.wait, 5, 3600, 60), min: number(v.min, 1, 240, 5) } }
    show()
  } }
}
