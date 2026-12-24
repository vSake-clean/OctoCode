// Kronikarz: po zakończeniu sesji prosi wybrany silnik (domyślnie DeepSeek) o streszczenie i zapisuje notatkę w Obsidianie.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { sources, read } = require('octocode')
const note = require('./note.cjs')

const MIN = 60000, DAY = 1440 * MIN
const clock = t => new Date(t).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const number = (v, min, max, def) => Number.isFinite(Number(v)) && v !== '' ? Math.min(max, Math.max(min, Math.round(Number(v)))) : def
const expand = p => String(p || '').trim().replace(/^~(?=\/|$)/, os.homedir())
function defaultVault() {
  for (const dir of [process.env.XDG_DATA_HOME && path.join(process.env.XDG_DATA_HOME, 'octocode'), path.join(os.homedir(), '.local/share/octocode')]) {
    try { const v = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).vault_path; if (v) return v } catch { }
  }
  return path.join(os.homedir(), 'Projekty/Obsidian')
}

function activate(ctx, { now = Date.now, every = 20000 } = {}) {
  const d = ctx.data
  d.done ??= {}; d.log ??= []; d.count ??= 0
  d.set ??= { vault: defaultVault(), folder: 'Sesje AI', engine: 'deepseek', octocode: true, codex: true, claude: false, idle: 15, days: 0, daily: true, exclude: '' }
  let status = d.on ? 'Szukam zakończonych sesji…' : 'Naciśnij start, gdy wybierzesz źródła i sejf.'
  let busy = false, retry = 0, failures = 0, abort = null, shown = '', force = false, left = 0
  const log = (who, text) => { d.log.push({ time: now(), who, text }); if (d.log.length > 80) d.log.shift() }

  function pending() {
    const out = []
    for (const kind of Object.keys(sources)) {
      if (!d.set[kind]) continue
      for (const item of sources[kind].list()) {
        const key = kind + ':' + path.basename(item.file), old = d.done[key]
        if (item.updated < d.since || (old && old.updated >= item.updated)) continue
        out.push({ ...item, kind, key, old, ready: force || now() - item.updated >= d.set.idle * MIN })
      }
    }
    return out.sort((a, b) => a.updated - b.updated)
  }

  async function describe(item) {
    const mark = extra => { d.done[item.key] = { ...item.old, updated: item.updated, ...extra }; ctx.save() }
    const label = sources[item.kind].label
    let s
    try { s = read(item.kind, item) } catch (e) { log('pominięto', path.basename(item.file) + ': ' + e.message); return mark() }
    const said = s.messages.filter(m => !m.tool), size = said.reduce((n, m) => n + m.text.length, 0)
    // Zmiana nazwy lub sam zapis pliku nie jest nową treścią.
    if (item.old?.size === size) return mark()
    if (!said.some(m => m.user) || !said.some(m => !m.user)) return mark({ size })
    const blocked = d.set.exclude.split(/[,\n]/).map(expand).filter(Boolean)
    if (blocked.some(b => s.cwd === b || s.cwd.startsWith(b.replace(/\/$/, '') + '/'))) return mark({ size })
    note.checkVault(d.set.vault)
    const own = item.old?.note && path.basename(item.old.note, '.md'), notes = note.names(d.set.vault).filter(n => n !== own)
    status = `${d.set.engine === 'deepseek' ? 'DeepSeek' : d.set.engine} opisuje: ${s.title}`; render()
    abort = new AbortController()
    const mine = abort, timer = setTimeout(() => mine.abort(), 10 * MIN)
    let reply
    try { reply = await ctx.ask(d.set.engine, note.prompt(s, notes), mine.signal) } catch (e) { e.engine = true; throw e } finally { clearTimeout(timer); abort = null }
    if (!d.on) return
    let n
    try { n = note.parse(reply, notes) } catch (e) {
      const bad = (item.old?.bad || 0) + 1
      if (bad < 3) { d.done[item.key] = { ...item.old, updated: item.old?.updated ?? 0, bad }; throw e }
      log('pominięto', `${s.title}: trzy złe odpowiedzi`); return mark({ size, bad: 0 })
    }
    if (n.skip) { log('pominięto', s.title + ': nic do zapisania'); return mark({ size, bad: 0 }) }
    const file = note.save(d.set.vault, d.set.folder, s, n, label, item.old?.note)
    if (!file) { log('pominięto', `${path.basename(item.old.note, '.md')}: notatka usunięta, przeniesiona albo bez znaczników`); return mark({ size, bad: 0 }) }
    if (!item.old?.note) d.count++
    mark({ size, bad: 0, note: file })
    log(item.old?.note ? 'uzupełniono' : 'zapisano', path.basename(file, '.md'))
    if (d.set.daily) try { note.daily(d.set.vault, s.created, file, n.summary) } catch (e) { log('dziennik', e.message) }
  }

  async function tick() {
    if (!d.on || busy || now() < retry) return
    busy = true
    try {
      for (;;) {
        const all = pending(), next = all.find(x => x.ready)
        left = all.length
        if (!next || !d.on) break
        await describe(next)
        failures = 0
      }
      if (d.on) {
        force = false
        status = left ? `Sesje w toku: ${left}. Opiszę je po ${d.set.idle} min bez zmian.` : 'Wszystko opisane. Czekam na następne sesje.'
      }
    } catch (e) {
      if (d.on) {
        retry = now() + Math.min(60, 2 ** failures * 2) * MIN
        status = `${e.message}. Ponowię ${clock(retry)}.`
        if (++failures === 3) ctx.notify('Kronikarz ma problem', e.message)
      }
    } finally { busy = false }
    render()
  }

  function render() {
    const s = d.set, act = (icon, label, action, primary) => ({ icon, label, action, primary })
    const view = {
      blocks: [
        ...(d.since == null ? [] : [{
          type: 'card', id: 'state', title: 'Kronika', badge: d.on ? { text: 'Działa', tone: 'live' } : { text: 'Wstrzymana', tone: 'warn' }, text: status,
          meta: [['Notatki', d.count], ['Sejf', s.vault.replace(os.homedir(), '~')], ['Źródła', Object.keys(sources).filter(k => s[k]).map(k => sources[k].label).join(', ')]],
          actions: d.on ? [act('Play', 'Opisz teraz', 'now', true), act('Pause', 'Wstrzymaj', 'pause')] : [act('Play', 'Wznów', 'resume', true)],
          log: d.log.slice(-40).map(l => ({ ...l, time: clock(l.time) }))
        }]),
        {
          type: 'form', id: 'set', title: d.since == null ? 'Ustaw i uruchom' : 'Ustawienia', open: d.since == null,
          fields: [
            { key: 'vault', type: 'text', label: 'Sejf Obsidiana', value: s.vault },
            { key: 'folder', type: 'text', label: 'Folder na notatki', value: s.folder },
            { key: 'engine', type: 'engine', label: 'Kto pisze', value: s.engine },
            { key: 'idle', type: 'number', label: 'Sesja skończona po (minut bez zmian)', value: s.idle, min: 1, max: 1440 },
            { key: 'days', type: 'number', label: 'Opisz też starsze sesje z ostatnich (dni)', value: s.days, min: 0, max: 3650, hint: '0 = tylko sesje od teraz' },
            { key: 'exclude', type: 'text', label: 'Pomijaj foldery', value: s.exclude, hint: 'Ścieżki po przecinku. Te sesje nigdzie nie trafią' },
            ...Object.entries(sources).map(([k, v]) => ({ key: k, type: 'check', label: 'Sesje: ' + v.label, value: s[k] })),
            { key: 'daily', type: 'check', label: 'Dopisuj odnośniki do notatki dziennej', value: s.daily }
          ],
          actions: [act(d.since == null ? 'Play' : 'Save', d.since == null ? 'Uruchom kronikę' : 'Zapisz i uruchom', 'start', true)]
        },
        { type: 'note', text: 'Treść wybranych sesji trafia do silnika, który pisze notatki. Typowe klucze i hasła są wcześniej wycinane, ale filtr nie rozpozna każdego sekretu. Własne dopiski rób poza znacznikami kronikarza, wtedy aktualizacja ich nie ruszy.' }
      ]
    }
    const text = JSON.stringify(view)
    if (text !== shown) { shown = text; ctx.view(view); ctx.save() }
  }

  const actions = {
    start(v = {}) {
      const set = {
        vault: expand(v.vault), folder: String(v.folder || '').trim() || 'Sesje AI', engine: String(v.engine || 'deepseek'), idle: number(v.idle, 1, 1440, 15), days: number(v.days, 0, 3650, 0),
        exclude: String(v.exclude || ''), daily: v.daily === true, octocode: v.octocode === true, codex: v.codex === true, claude: v.claude === true
      }
      note.checkVault(set.vault); note.inside(set.vault, set.folder)
      if (!Object.keys(sources).some(k => set[k])) throw Error('Wybierz co najmniej jedno źródło sesji')
      const since = now() - set.days * DAY
      // Nowo włączone źródło nie wysyła swojej historii, chyba że użytkownik poda liczbę dni.
      for (const k of Object.keys(sources)) if (d.since != null && set[k] && !d.set[k] && !set.days) for (const i of sources[k].list()) d.done[k + ':' + path.basename(i.file)] ??= { updated: i.updated }
      d.since = d.since == null || set.days ? Math.min(d.since ?? since, since) : d.since
      d.set = set; actions.resume()
    },
    resume() { d.on = true; retry = failures = 0; status = 'Szukam zakończonych sesji…' },
    pause() { d.on = false; status = 'Wstrzymana przez Ciebie. Sesje z tego czasu opiszę po wznowieniu.'; abort?.abort() },
    now() { force = true; retry = 0 }
  }
  render(); void tick()
  const timer = setInterval(tick, every)
  return {
    async action(name, value) {
      if (!Object.hasOwn(actions, name)) throw Error('Nieznana akcja')
      actions[name](value); render()
      void tick()
    },
    tick, data: d, stop: () => clearInterval(timer)
  }
}
module.exports = { activate }
