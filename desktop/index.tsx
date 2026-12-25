import { useState, useRef, useEffect, useLayoutEffect, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Choice, Copy, Diff, Icon, Turn, statuses, visible, type Glyph } from './widgets'
import { PHONE_TAB, SITES_TAB, Settings, applyLook, applyTheme, zoom } from './settings'
import { PluginList, PluginPage, glyph } from './plugins'
import { Octo } from './octo'
import { TodoList } from './todo'
import { MissionPanel, missionAt } from './mission'
import { Elapsed, Gallery, Grip, Palette, Toasts, type Entry, type Note } from './extras'
import { VoiceMode, useDictation } from './voice'
import { PairRequests } from './phone'
import type { Action, State, Changes, Item, Command, PluginState, Desk, RemoteView } from './types'
import logo from '../assets/octocode.svg'
import '@fontsource-variable/inter/index.css'
import './style.css'
import { lang, localPlugins, localState, tr } from './lang'

const api = window.octo
const narrow = () => window.innerWidth < 1040
const tiny = () => window.innerWidth < 740
/** Szkice przeżywają przeładowanie okna, np. po zmianie języka. */
const kept = (): Record<number, string> => { try { return JSON.parse(sessionStorage.getItem('drafts') || '{}') } catch { return {} } }
const noPlugins: PluginState = { installed: [], available: [] }
const saved = (name: string, defaultOpen: boolean) => localStorage.getItem(name) == null ? defaultOpen : localStorage.getItem(name) === 'true'
const DAY = 864e5
/** Dzień ostatniej zmiany: Rust podaje sekundy, a CLI OpenCode datę, liczbę albo nic. */
const stamp = (v?: number | string) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n < 1e11 ? n * 1000 : n : Date.parse(String(v)) || 0 }
export function period(v: number | string | undefined, now = new Date()) {
  const t = stamp(v), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return !t ? tr('Historia') : t >= today ? tr('Dzisiaj') : t >= today - DAY ? tr('Wczoraj') : t >= today - 6 * DAY ? tr('Ostatnie 7 dni') : t >= today - 29 * DAY ? tr('Ostatnie 30 dni') : tr('Starsze')
}
const folder = (cwd: string) => cwd.split('/').pop() || '/'
/** Pierwsze zadania na ekranie startowym: klik wstawia treść do pola, a wysyła ją dopiero użytkownik. */
const IDEAS: [Glyph, string, string][] = [
  ['FolderOpen', tr('Poznaj projekt'), tr('Przejrzyj ten projekt i opisz, z czego się składa, jak go uruchomić i od czego zacząć.')],
  ['CircleAlert', tr('Napraw błąd'), tr('Znajdź przyczynę błędu i ją usuń. Objaw: ')],
  ['FileDiff', tr('Sprawdź zmiany'), tr('Przejrzyj niezatwierdzone zmiany w tym katalogu i wypisz błędy oraz ryzyka. Niczego nie zmieniaj.')],
  ['CircleCheck', tr('Dopisz testy'), tr('Dopisz testy do najważniejszych funkcji, które ich nie mają, i uruchom je.')]]
const time = (s: number | null) => s == null ? tr('trwa') : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
/** Co agent robi na pulpicie, w pasku nad rozmową. */
const deskVerbs: Record<string, string> = {
  screenshot: tr('patrzy na ekran'), windows: tr('sprawdza okna'), cursor: tr('sprawdza kursor'), info: tr('sprawdza ekran'), click: tr('klika'), move: tr('rusza kursorem'),
  drag: tr('przeciąga'), down: tr('trzyma przycisk myszy'), up: tr('puszcza przycisk myszy'), scroll: tr('przewija'), type: tr('pisze'), key: tr('naciska klawisze'),
  hold: tr('przytrzymuje klawisz'), key_down: tr('przytrzymuje klawisz'), key_up: tr('puszcza klawisz'), focus: tr('przełącza okno'), steps: tr('wykonuje kilka działań'),
  clipboard_get: tr('czyta schowek'), clipboard_set: tr('zapisuje schowek'), connect: tr('łączy się z pulpitem'), stop: tr('zatrzymany')
}
function Main() {
  const [s, state] = useState<State>(), [d, diff] = useState<Changes>(), [error, fatal] = useState('')
  const [notes, saveNotes] = useState(''), [drafts, setDrafts] = useState(kept), [plugins, setPlugins] = useState(noPlugins)
  const [insert, setInsert] = useState<{ text: string }>(), [toast, setToast] = useState<{ text: string }>(), [desk, setDesk] = useState<Desk | null>(null), [remote, setRemote] = useState<RemoteView>()
  useEffect(() => sessionStorage.setItem('drafts', JSON.stringify(drafts)), [drafts])
  useEffect(() => {
    api.send({ action: 'lang', text: lang })
    api.listen(v => {
      if (v.initial != null) setDrafts({ [v.uid]: v.initial })
      if (v.instructions != null) saveNotes(v.instructions)
      state(localState(v))
    }, v => diff(v.error ? { ...v, error: tr(v.error) } : v), v => fatal(tr(v)), v => setPlugins(localPlugins(v)), text => setInsert({ text }), text => setToast({ text: tr(text) }), setDesk, setRemote)
  }, [])
  if (error || !s) return <div className="empty"><img src={logo} alt="OctoCode" />{error || tr('Uruchamiam OctoCode…')}</div>
  return <App s={s} insert={insert} toast={toast} desk={desk} plugins={plugins} remote={remote} d={d?.cwd === s.cwd ? d : undefined} notes={notes} saveNotes={saveNotes}
    draft={drafts[s.uid] || ''} write={val => setDrafts(all => ({ ...all, [s.uid]: val }))} />
}

export function App({ s, d, notes, saveNotes, draft, write, plugins = noPlugins, start = '', insert, toast, desk, remote }: { desk?: Desk | null, remote?: RemoteView, insert?: { text: string }, toast?: { text: string }, plugins?: PluginState, start?: string, s: State, d?: Changes, notes: string, saveNotes: (x: string) => void, draft: string, write: (x: string) => void }) {
  const [left, L] = useState(!tiny() && saved('left', true)), [right, R] = useState(!narrow() && saved('right', true))
  const [query, search] = useState(''), [settings, openSettings] = useState<boolean | number>(false), [drag, setDrag] = useState(false)
  const [sel, select] = useState(0), [hide, hideList] = useState(false), [hist, recall] = useState(-1)
  const [tasks, toggleTasks] = useState(false), [talking, talk] = useState(false)
  // '' = rozmowa, 'plugins' = lista pluginów, 'plugin:<id>' = widok pluginu
  const [palette, openPalette] = useState(false), [away, setAway] = useState(false), [toasts, setToasts] = useState<Note[]>([])
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('pins') || '[]') } catch { return [] } })
  const pin = (id: string) => { const next = pins.includes(id) ? pins.filter(x => x !== id) : [...pins, id]; setPins(next); localStorage.setItem('pins', JSON.stringify(next)) }
  const tell = (text: string, icon: Note['icon'] = 'Check', open?: () => void) => {
    const id = Date.now() + Math.random()
    setToasts(all => [...all.slice(-3), { id, text, icon, run: open }]); setTimeout(() => setToasts(all => all.filter(n => n.id !== id)), 5000)
  }
  const [page, go] = useState(start), [failure, fail] = useState('')
  const plugin = plugins.installed.find(p => 'plugin:' + p.id === page && p.enabled), view = plugin ? 'plugin' : page === 'octo' ? 'octo' : page ? 'plugins' : ''
  const run = async (op: string, id?: string, name?: string, value?: unknown) => fail(await api.plugin(op, id, name, value))
  const visit = (to: string) => { go(to); fail(''); if (to && tiny()) L(false) }
  const editor = useRef<HTMLTextAreaElement>(null), finder = useRef<HTMLInputElement>(null), feed = useRef<HTMLDivElement>(null), follow = useRef(true)
  const engine = s.engines.find(e => e.key === s.engine)!, web = s.engine !== 'opencode'
  const current = s.items.find(x => x.uid === s.uid)!
  const act: Action = (action, text, key, config) => api.send({ action, text, key, config, uid: s.uid })
  // na telefonie klawiatura zasłoniłaby pół ekranu po każdym kliknięciu
  const focus = () => { if (!api.phone) requestAnimationFrame(() => editor.current?.focus()) }
  const [dictating, dictate] = useDictation(api.voice, draft, write, text => tell(text, 'CircleAlert'), s.uid)
  // mikrofon ma jednego słuchacza naraz
  const voiceChat = () => { if (dictating) dictate(); talk(true) }
  const reset = (v = '') => { write(v); select(0); hideList(false); recall(-1); focus() }
  // Test stron ma własny widok w ustawieniach; warianty z argumentem obsługuje Rust.
  const slash = (v: string) => { if (v === '/test-stron') return openSettings(SITES_TAB); act('send', v); focus() }
  const newChat = () => { if (!current.id && !s.busy) reset(); act('new'); visit(''); if (tiny()) L(false); search(''); focus() }
  const pick = (item: Item) => { act('open', item.id, item.uid); visit(''); if (tiny()) L(false); focus() }
  // Plugin wstawia tekst do pola wiadomości, a okno wraca do rozmowy.
  const paste = (text: string) => { write(draft.trim() ? draft.trimEnd() + '\n\n' + text : text); visit(''); focus() }
  // Kolejny pomysł zastępuje poprzedni, ale własnego tekstu nie rusza.
  const suggest = (text: string) => !draft.trim() || IDEAS.some(x => x[2] === draft) ? reset(text) : paste(text)
  useEffect(() => { if (insert) paste(insert.text) }, [insert])
  useEffect(() => { if (toast) tell(toast.text) }, [toast])
  const before = useRef<Record<number, string>>({})
  useEffect(() => {
    for (const x of s.items) if (x.uid) {
      if (before.current[x.uid] === 'running' && x.uid !== s.uid && x.status !== 'running') tell(statuses[x.status] + ': ' + (x.title || tr('rozmowa')), x.status === 'error' ? 'CircleAlert' : x.status === 'approval' ? 'ShieldCheck' : 'Check', () => pick(x))
      before.current[x.uid] = x.status
    }
  }, [s.items])
  function showTask(id: string) {
    const target = document.getElementById('task-' + id)
    if (!target) return
    for (let el: Element | null = target; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true
    toggleTasks(false)
    follow.current = false
    requestAnimationFrame(() => target.scrollIntoView({ block: 'center' }))
  }
  function side(l: boolean, on: boolean) {
    if (l) { L(on); if (on && narrow()) R(false) }
    else { R(on); if (on && tiny()) L(false) }
    if (!narrow()) localStorage.setItem(l ? 'left' : 'right', String(on))
  }
  function find() { side(true, true); requestAnimationFrame(() => finder.current?.focus()) }
  const attach = async () => { for (const path of await api.pick(false)) act('attach', path); focus() }
  const menu = !hide && draft.startsWith('/') && !draft.includes('\n') ? s.commands.filter(c => c.name.startsWith(draft.toLowerCase())) : []
  const index = Math.min(sel, menu.length - 1)
  const submit = () => {
    if (dictating) dictate()
    if (!draft.trim() || s.loading) return
    if (draft.trim() === '/attach') void attach()
    else slash(draft.trim())
    reset(); follow.current = true
  }
  function accept(c: Command) {
    if (c.takes_args) reset(c.name + ' ')
    else { slash(c.name); reset() }
  }
  function keydown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return
    const k = e.key
    if (menu.length && ['ArrowUp', 'ArrowDown', 'Enter', 'Tab'].includes(k) && !e.shiftKey) {
      e.preventDefault()
      if (k.startsWith('Arrow')) select((index + (k === 'ArrowDown' ? 1 : -1) + menu.length) % menu.length)
      else if (k === 'Enter' && draft.toLowerCase() === menu[index].name) submit()
      else accept(menu[index])
    } else if (k === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
    else if (k === 'Tab') {
      e.preventDefault()
      const a = ['plan', 'build', 'nyx']; slash('/' + a[(a.indexOf(s.agent) + (e.shiftKey ? 2 : 1)) % 3])
    } else if ((k === 'ArrowUp' || k === 'ArrowDown') && (hist >= 0 || !draft) && s.history.length) {
      e.preventDefault()
      const n = Math.max(-1, Math.min(s.history.length - 1, hist + (k === 'ArrowUp' ? 1 : -1)))
      write(n < 0 ? '' : s.history[s.history.length - 1 - n]); recall(n); hideList(true)
    }
  }
  useEffect(() => {
    function keys(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        if (talking) talk(false)
        else if (palette) openPalette(false)
        else if (settings) openSettings(false)
        else if (menu.length) hideList(true)
        else if (tasks) toggleTasks(false)
        else if (view) { visit(''); focus() }
        else if (tiny() && left) L(false)
        else if (narrow() && right) R(false)
        else if (document.activeElement === finder.current) { search(''); focus() }
        else act('stop')
        return
      }
      if (settings || !e.ctrlKey) return
      if (palette && e.key.toLowerCase() !== 'p') return
      switch (e.key.toLowerCase()) {
        case 'p': openPalette(!palette); break
        case '=': case '+': zoom(.1); break
        case '-': zoom(-.1); break
        case '0': zoom(0, true); break
        case ',': openSettings(true); break
        case 'n': newChat(); break
        case 'w': act('close'); break
        case 'k': find(); break
        case 'b': side(true, !left); break
        case 'pageup': case 'pagedown': {
          const open = s.items.filter(x => x.uid)
          pick(open[(open.indexOf(current) + (e.key === 'PageUp' ? -1 : 1) + open.length) % open.length]); break
        }
        default: return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  useEffect(() => {
    function resize() { if (tiny()) L(false); if (narrow()) R(false) }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useLayoutEffect(() => { follow.current = true; setAway(false); recall(-1); select(0); hideList(false); toggleTasks(false); focus() }, [s.uid])
  useLayoutEffect(() => { if (follow.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight }, [s, view])
  useLayoutEffect(() => { document.querySelector('.suggest .selected')?.scrollIntoView({ block: 'nearest' }) }, [index, draft])
  const list = s.items.filter(x => (x.title + ' ' + x.engine + ' ' + x.cwd).toLowerCase().includes(query.toLowerCase()))
  const row = (x: Item) => {
    const provider = s.engines.find(e => e.key === x.engine), on = x.uid === s.uid && !view
    const tag = x.engine !== 'opencode' && <em>{provider?.tag}</em>
    // Drugi wiersz dostaje tylko sesja, która czegoś chce albo coś robi.
    const note = !['ready', 'completed'].includes(x.status) ? tr(statuses[x.status]) : x.unseen ? tr('Nowa odpowiedź') : ''
    return <div className="item" key={x.uid || x.id}><button data-status={x.status} aria-current={on || undefined} className={'session ' + (on ? 'active' : '')} onClick={() => pick(x)} title={x.title + ' · ' + statuses[x.status] + ' · ' + x.cwd}>
      <Icon name={x.status === 'approval' ? 'ShieldCheck' : x.status === 'running' ? 'Loader' : x.status === 'error' ? 'CircleAlert' : x.status === 'loop' ? 'Repeat2' : 'MessageSquare'} size={15} />
      <span className="label"><span className="ell">{x.title || tr('Bez tytułu')}</span>
        {note && <small>{x.unseen && <span className="dot unseen" />}<span className="ell"><b>{note}</b>{x.cwd !== s.cwd && ' · ' + folder(x.cwd)}</span><i />{tag}</small>}</span>{!note && tag}
    </button>{x.id && <Button icon="Star" cls={'pin ' + (pinned(x) ? 'on' : '')} tip={(pinned(x) ? tr('Odepnij: ') : tr('Przypnij: ')) + x.title} click={() => pin(x.id!)} />}</div>
  }
  const kinds = { act: { group: tr('Akcja'), many: tr('Akcje') }, engine: { group: tr('Silnik'), many: tr('Silniki') }, item: { group: tr('Sesja'), many: tr('Sesje') }, cmd: { group: tr('Komenda'), many: tr('Komendy') } }
  const entries = (): Entry[] => [
    { ...kinds.act, name: tr('Nowe zadanie'), hint: 'Ctrl N', icon: 'Plus', run: newChat },
    { ...kinds.act, name: tr('Załącz plik'), icon: 'Paperclip', run: () => { visit(''); void attach() } },
    { ...kinds.act, name: tr('Ustawienia'), hint: 'Ctrl ,', icon: 'Settings', run: () => openSettings(true) },
    { ...kinds.act, name: left ? tr('Zwiń sesje') : tr('Pokaż sesje'), hint: 'Ctrl B', icon: 'PanelLeft', run: () => side(true, !left) },
    { ...kinds.act, name: right ? tr('Zwiń zmiany') : tr('Pokaż zmiany'), icon: 'PanelRight', run: () => { visit(''); side(false, !right) } },
    { ...kinds.act, name: tr('Test stron'), icon: 'Globe', run: () => openSettings(SITES_TAB) },
    { ...kinds.act, name: tr('Telefon'), icon: 'Smartphone', run: () => openSettings(PHONE_TAB) },
    ...(api.voice ? [{ ...kinds.act, name: tr('Rozmowa głosowa'), icon: 'AudioLines', run: voiceChat } as Entry] : []),
    { ...kinds.act, name: tr('Pluginy'), icon: 'Plug', run: () => visit('plugins') },
    { ...kinds.act, name: tr('Scenki Octo'), icon: 'Smile', run: () => visit('octo') },
    ...plugins.installed.filter(p => p.enabled).map((p): Entry => ({ group: 'Plugin', many: tr('Pluginy'), name: p.name, icon: glyph(p.icon), run: () => visit('plugin:' + p.id) })),
    ...s.engines.map((e): Entry => ({ ...kinds.engine, name: e.name, hint: e.key === s.engine ? tr('wybrany') : '', icon: e.key === 'opencode' ? 'Terminal' : 'Globe', run: () => slash('/' + e.key) })),
    ...s.items.map((x): Entry => ({ ...kinds.item, name: x.title || tr('Bez tytułu'), hint: folder(x.cwd), icon: 'MessageSquare', run: () => pick(x) })),
    ...s.commands.map((c): Entry => ({ ...kinds.cmd, name: c.name, hint: c.desc, icon: 'Command', run: () => { visit(''); reset(c.name + (c.takes_args ? ' ' : '')) } }))]
  const pinned = (x: Item) => !!x.id && pins.includes(x.id)
  const sections: [string, Item[]][] = [[tr('Przypięte'), list.filter(pinned)], [tr('Otwarte'), list.filter(x => x.uid && !pinned(x))]]
  for (const x of list.filter(x => !x.uid && !pinned(x))) { const name = period(x.updated), old = sections.find(p => p[0] === name); old ? old[1].push(x) : sections.push([name, [x]]) }
  const order = [tr('Przypięte'), tr('Otwarte'), tr('Dzisiaj'), tr('Wczoraj'), tr('Ostatnie 7 dni'), tr('Ostatnie 30 dni'), tr('Starsze'), tr('Historia')]
  // Ekran startowy podsuwa je tylko wtedy, gdy lewy panel jest schowany.
  const recent = s.items.filter(x => x.id && x.uid !== s.uid).slice(0, 3)
  sections.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
  // Ostatnie narzędzie w toku decyduje o scence Octo.
  const tool = s.busy ? s.messages.at(-1)?.tools.filter(t => t.status === 'running').at(-1) || s.messages.at(-1)?.tools.at(-1) : undefined
  const offline = web && (s.bridgeError || (!s.connected ? tr('Czekam na rozszerzenie Firefoksa') : null))
  const turn = (m: State['messages'][0], i: number) => <Turn m={m} key={s.uid + '-' + i} engine={engine.name} cwd={s.cwd} live={s.busy && i === s.messages.length - 1} taskId={!s.filter && !m.user ? m.tools.find(t => /^t\d+-/.test(t.id))?.id.split('-')[0] || s.tasks.filter(t => !t.parent).at(Math.floor(i / 2))?.id : undefined} />
  // Panel misji stoi przy swojej turze, a późniejsze wiadomości idą pod nim.
  // zadania misji pokazuje jej panel, więc drugi licznik tylko by mylił
  const missions = s.tasks.filter(t => !t.parent && t.title === 'misja').map(t => t.id), tree = s.tasks.filter(t => !missions.some(m => (t.parent || t.id) === m || t.parent?.startsWith(m + '-')))
  const cut = s.mission ? missionAt(s.messages) : s.messages.length, lines = s.waiting ? s.waiting[1].trimEnd().split('\n').length : 0
  return <div className="layout" onDragOver={e => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDrag(true) }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false) }} onDrop={e => {
    e.preventDefault(); setDrag(false)
    for (const f of Array.from(e.dataTransfer.files)) { const p = api.path(f); if (p) act('attach', p) }
  }}>
    {left && <aside className="left">
      <header><Octo agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={3} intro title={'Octo · agent ' + s.agent} /><strong>OctoCode</strong><i /><Button icon="PanelLeft" tip={tr('Zwiń sesje (Ctrl+B)')} click={() => side(true, false)} /></header>
      <nav><Button icon="Plus" cls="new" tip={tr('Nowe zadanie (Ctrl+N)')} click={newChat}>{tr('Nowe zadanie')}<i /><kbd>Ctrl N</kbd></Button>
        <Button icon="Command" tip={tr('Paleta poleceń (Ctrl+P)')} click={() => openPalette(true)}>{tr('Polecenia')}<i /><kbd>Ctrl P</kbd></Button>
        <Button icon="Plug" cls={view === 'plugins' ? 'active' : ''} tip={tr('Pluginy')} click={() => visit('plugins')}>{tr('Pluginy')}</Button>
        {plugins.installed.some(p => p.enabled) && <div className="subs scroll">{plugins.installed.filter(p => p.enabled).map(p => <button key={p.id} title={p.name} className={'sub ' + (plugin?.id === p.id ? 'active' : '')} onClick={() => visit('plugin:' + p.id)}>
          <Icon name={glyph(p.icon)} /><span className="ell">{p.name}</span><i />{p.error ? <span className="dot error" /> : p.view?.blocks.some(b => b.type === 'card' && b.badge?.tone === 'live') && <span className="dot running" />}</button>)}</div>}</nav>
      <label className="finder"><Icon name="Search" /><input ref={finder} value={query} onChange={e => search(e.target.value)} placeholder={tr('Szukaj sesji…')} aria-label={tr('Szukaj sesji')} />{query ? <Button icon="X" tip={tr('Wyczyść wyszukiwanie')} click={() => search('')} /> : <kbd>Ctrl K</kbd>}</label>
      <div className="scroll sessions">
        {sections.map(([name, items]) => items.length > 0 && <section key={name}><h4>{name}<span>{items.length}</span></h4>{items.map(row)}</section>)}
        {!list.length ? <p>{tr('Brak pasujących sesji.')}</p> : !query && s.items.length === 1 && !current.id && <p>{tr('Tu znajdziesz swoje rozmowy, pogrupowane według dni.')}</p>}
      </div>
      <footer><button title={tr('Zmień katalog roboczy · ') + s.cwd} onClick={() => openSettings(true)}><Icon name="FolderOpen" />
        <span className="label"><span className="ell">{folder(s.cwd)}</span><small className="branch"><Icon name="GitBranch" size={12} /><span className="ell">{d?.branch || d?.error || '…'}</span></small></span></button>
        <Button icon="Settings" tip={tr('Ustawienia')} click={() => openSettings(true)} />
      </footer>
    </aside>}
    {left && <Grip side="left" />}
    {(left || right && !view) && <div className={'veil ' + (right && !view ? 'wide' : '')} onClick={() => { if (tiny()) L(false); R(false); focus() }} />}
    <main className={view ? 'plain' : s.messages.length || s.loading || current.id ? '' : 'start'}>
      {desk && <div className="desk" role="status"><Icon name="MousePointer2" size={15} /><b style={{ background: desk.color[0], color: desk.color[1] }}>{desk.client}</b>
        <span className="ell">{deskVerbs[desk.act] || tr('steruje pulpitem')}</span><i />
        <Button icon="Square" cls="edge error" tip={tr('Zatrzymaj agenta i wyłącz sterowanie pulpitem')} click={() => void window.octo.pulpit?.('stop').then(() => tell(tr('Sterowanie pulpitem wyłączone. Włączysz je w Ustawienia → Pulpit.')))}>{tr('Zatrzymaj')}</Button></div>}
      <header>
        {!left && <><Button icon="PanelLeft" tip={tr('Pokaż sesje (Ctrl+B)')} click={() => side(true, true)} /><Button icon="Plus" tip={tr('Nowe zadanie (Ctrl+N)')} click={newChat} /><Octo agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={2} title={'Octo · agent ' + s.agent} /></>}
        <b className="ell">{plugin?.name || (view === 'octo' ? tr('Scenki Octo') : view ? tr('Pluginy') : s.title)}</b>
        {!left && !view && <button className="where" title={tr('Zmień katalog roboczy · ') + s.cwd} onClick={() => openSettings(true)}><Icon name="FolderOpen" size={14} /><span className="ell">{folder(s.cwd)}</span></button>}<i />
        {view && <Button icon="X" tip={tr('Wróć do rozmowy (Esc)')} click={() => { visit(''); focus() }} />}
        {!view && current.id && <><Button icon="Pencil" tip={tr('Zmień nazwę rozmowy')} click={() => reset('/rename ' + s.title)} />
          <Button icon="Download" tip={tr('Eksportuj rozmowę do Markdown')} click={() => slash('/export')} />
          <Button icon="Trash2" tip={tr('Usuń zapisaną rozmowę')} disabled={s.busy} click={() => { if (confirm(tr('Usunąć rozmowę „') + s.title + '”?')) act('delete', current.id) }} /></>}
        {api.voice && !view && <Button icon="AudioLines" cls="voice-open" tip={tr('Rozmowa głosowa')} click={voiceChat} />}
        {!left && <Button icon="Settings" tip={tr('Ustawienia')} click={() => openSettings(true)} />}
        {!view && !right && <Button icon="PanelRight" tip={tr('Pokaż zmiany')} click={() => side(false, true)}>{d?.count || ''}</Button>}
      </header>
      {failure && <div className="line error">{failure}<i /><Button icon="X" tip={tr('Zamknij komunikat')} click={() => fail('')} /></div>}
      {view ? plugin ? <PluginPage key={plugin.id} plugin={plugin} s={s} run={run} /> : view === 'octo' ? <Gallery agent={s.agent} /> : <PluginList plugins={plugins} run={run} open={id => visit('plugin:' + id)} /> : <>
      {s.filter && <div className="line"><Icon name="Search" />{tr('Filtruję po „')}{s.filter}”<Button icon="X" tip={tr('Wyłącz filtr')} click={() => slash('/search')} /></div>}
      <div className="scroll feed" ref={feed} onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70; setAway(!follow.current) }}>
        {!s.messages.length ? <div className="empty hero"><Octo agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={8} title={tr('Kliknij Octo')} />
          <h1>{s.loading ? tr('Wczytuję rozmowę…') : current.id ? tr('Brak widocznych wiadomości') : tr('Nad czym pracujemy?')}</h1>
          {!current.id && <p>{tr('Opisz zadanie albo wpisz ')}<code>/</code>{tr(', żeby wybrać komendę.')}</p>}
        </div> : s.messages.slice(0, cut).map(turn)}
        {s.mission && <MissionPanel m={s.mission} act={act} root={missions.at(-1) || ''} insert={paste} />}
        {s.messages.slice(cut).map((m, i) => turn(m, i + cut))}
        {s.messages.length > 0 && <div className="line live"><Octo key={'octo' + s.uid} agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={5} title={tr('Kliknij Octo')} />
          {s.busy && <span role="status">{s.status || tr('Pracuję…')}</span>}{s.busy && <Elapsed key={s.uid} />}</div>}
      </div>
      {away && s.messages.length > 0 && <div className="jump"><Button icon="ArrowDown" tip={tr('Przewiń na dół')} click={() => { const el = feed.current!; follow.current = true; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }} /></div>}
      <div className="bottom">
        {s.error && <div className="line error" role="alert"><Icon name="CircleAlert" /><span>{s.error}</span><i /><Button icon="X" tip={tr('Zamknij komunikat')} click={() => act('dismiss')} /></div>}
        {!!s.todo?.length && <TodoList items={s.todo} />}
        {tree.length > 0 && <div className="tree">
          <Button icon="ListTree" tip={tr('Pokaż drzewo zadań')} click={() => toggleTasks(!tasks)}>{tr('Zadania · ')}{tree.filter(t => t.status === 'completed').length}/{tree.length}</Button>
          {tasks && <div className="tasklist scroll">{tree.map(t => <button key={t.id} title={tr('Przejdź do zadania')} onClick={() => showTask(t.id)} className={t.parent ? 'child' : ''}><Icon name={t.parent ? 'Bot' : 'MessageSquare'} /><span className={'dot ' + t.status} /><b>{t.engine}</b> {t.title} · {statuses[t.status]} · {Math.max(0, (t.ended || Math.floor(Date.now() / 1000)) - t.started)} s</button>)}</div>}
        </div>}
        {(s.queue.length > 0 || s.running.length > 0) && <div className="extras scroll">
          {s.running.map(([key, cmd]) => <div className="line" key={key}><Icon name="Terminal" size={15} /><code className="ell" title={cmd}>{cmd}</code><i /><Button icon="SkipForward" tip={tr('Pomiń tylko tę komendę')} click={() => act('skip', '', key)}>{tr('Pomiń komendę')}</Button></div>)}
          {s.queue.length > 0 && <div className="line head"><Icon name="Clock" size={15} /><b>{tr('Kolejka: ')}{s.queue.length}</b>{s.paused && <span>{tr('wstrzymana')}</span>}<i />
            {s.paused && <Button icon="Play" tip={tr('Wznów kolejkę')} click={() => act('resume')}>{tr('Wznów kolejkę')}</Button>}</div>}
          {s.queue.map((q, i) => <div className="line queued" key={i}><small>{i + 1}</small><span className="ell" title={q}>{q}</span><i />
            <Button icon="Play" tip={tr('Wyślij teraz')} click={() => act('now', '', i)} />
            <Button icon="Pencil" tip={tr('Edytuj wiadomość')} click={() => { reset(q); act('editQueue', '', i) }} />
            <Button icon="X" tip={tr('Usuń z kolejki')} click={() => act('dropQueue', '', i)} /></div>)}
        </div>}
        {/* Bez kolorowania: pomyłka mogłaby pokazać fragment komendy jako komentarz. */}
        {s.waiting && <section className="approval" role="group" aria-label={tr('Zgoda na komendę')}><header><Icon name="ShieldCheck" /><b>{tr('Uruchomić tę komendę?')}</b><small className="ell" title={s.waiting[2]}>{s.waiting[2]}</small><i />{lines > 1 && <small>{tr('Wiersze: ')}{lines}</small>}<Copy text={s.waiting[1]} /></header>
          <pre tabIndex={0} aria-label={tr('Komenda do uruchomienia')}>{visible(s.waiting[1])}</pre>
          <div className="row"><Button icon="Check" tip={tr('Zatwierdź tę komendę')} cls="primary" click={() => act('allow', '', s.waiting![0])}>{tr('Uruchom')}</Button>
            <Button icon="X" tip={tr('Odrzuć tę komendę')} click={() => act('deny', '', s.waiting![0])}>{tr('Odrzuć')}</Button></div></section>}
        <section className={'composer ' + (s.busy ? 'busy' : '')}>
          {!!menu.length && <div className="suggest scroll">{menu.map((c, i) => <button key={c.name} className={i === index ? 'selected' : ''} title={c.desc} onClick={() => accept(c)}>
            <Icon name="Command" size={14} /><b>{c.name}</b><span className="ell">{c.args || c.desc}</span></button>)}</div>}
          {!!s.attachments.length && <div className="row wrap attachments">{s.attachments.map((file, i) => <Button key={i} icon="Paperclip" tip={tr('Odłącz ') + file} click={() => act('detach', '', i)}><span className="ell">{file}</span><Icon name="X" size={14} /></Button>)}</div>}
          <textarea ref={editor} rows={2} placeholder={s.busy ? tr('Dodaj wiadomość do kolejki…') : tr('Wpisz wiadomość lub /komendę…')} aria-label={tr('Wiadomość')} value={draft} onChange={e => { write(e.target.value); hideList(false); select(0); recall(-1) }} onKeyDown={keydown} />
          <div className="bar">
            <Button icon="Paperclip" tip={tr('Załącz plik')} click={attach} />
            <Choice icon={web ? 'Globe' : 'Terminal'} tip={tr('Silnik')} value={s.engine} cls="engine" options={s.engines.map(e => [e.key, e.name])} choose={k => slash('/' + k)} />
            {!web ? <Choice icon="Cpu" cls="model" show={x => x.slice(x.lastIndexOf('/') + 1)} tip={tr('Model OpenCode')} value={s.model} options={Array.from(new Set(['', s.model, ...s.models])).map(x => [x, x || tr('Domyślny')])} choose={m => act('model', m)} /> :
              !['claude', 'gemini'].includes(s.engine) && <Choice icon="Brain" cls={'extra' + (s.config.web_thinking ? ' set' : '')} tip={s.engine === 'deepseek' ? 'DeepThink' : tr('Myślenie na stronie')} value={String(s.config.web_thinking)} options={[['null', s.engine === 'deepseek' ? 'DeepThink' : tr('Myślenie')], ['true', tr('Włączone')], ['false', tr('Wyłączone')]]} choose={x => act('configure', '', undefined, { ...s.config, web_thinking: x === 'null' ? null : x === 'true' })} />}
            {!web && s.variants.length > 0 && <Choice icon="Brain" cls={'extra' + (s.effort ? ' set' : '')} tip={tr('Wariant lub budżet rozumowania')} value={s.effort} options={[['', 'Auto'], ...s.variants.map((x): [string, string] => [x, x])]} choose={v => act('effort', v)} />}
            <Choice icon="Bot" cls="agent" tip="Agent (Tab)" value={s.agent} options={['plan', 'build', 'nyx'].map(x => [x, x])} choose={a => slash('/' + a)} />
            <Choice icon="Workflow" cls={'extra' + (s.mode !== 'solo' ? ' set' : '')} tip={tr('Tryb pracy')} value={s.mode} options={[['solo', 'Solo'], ['plan', tr('Planer')], ['orkiestra', tr('Orkiestra')]]} choose={a => slash('/tryb ' + a)} />
            {web && s.agent !== 'plan' && <Button icon="ShieldCheck" cls={s.config.approve ? 'enabled' : ''} tip={s.config.approve ? tr('Wyłącz pytania o zgodę') : tr('Pytaj przed wykonaniem komendy')} click={() => slash('/approve')} />}
            <Button icon="Repeat2" cls={s.loop ? 'enabled' : ''} tip={s.loop ? tr('Zatrzymaj pętlę') : tr('Ustaw pętlę')} click={() => s.loop ? slash('/loop stop') : reset('/loop ')}>{s.loop && ('#' + s.loop.runs + ' · ' + time(s.loop.seconds))}</Button>
            <i />
            {s.busy && <Button icon="Square" cls="stop" tip={tr('Zatrzymaj (Esc)')} click={() => act('stop')} />}
            {api.voice && <Button icon={dictating ? 'MicOff' : 'Mic'} cls={'mic' + (dictating ? ' enabled' : '')} tip={dictating ? tr('Przestań dyktować') : tr('Dyktuj wiadomość')} click={dictate} />}
            <Button cls="primary send" icon="ArrowUp" disabled={!draft.trim() || s.loading} tip={s.busy ? tr('Dodaj do kolejki') : tr('Wyślij (Enter)')} click={submit} />
          </div>
        </section>
        {!s.messages.length && !current.id && <><div className="row wrap starters"><Button icon="ListTree" cls={s.agent === 'plan' ? 'on' : ''} tip={tr('Wybierz agenta plan')} click={() => slash('/plan')}>{tr('Zaplanuj')}</Button>
          <Button icon="Code" cls={s.agent === 'build' ? 'on' : ''} tip={tr('Wybierz agenta build')} click={() => slash('/build')}>{tr('Programuj')}</Button>
          <Button icon="Plug" tip={tr('Otwórz pluginy')} click={() => visit('plugins')}>{tr('Dodaj plugin')}</Button>
          <Button icon="Smile" tip={tr('Obejrzyj scenki Octo')} click={() => visit('octo')}>{tr('Scenki Octo')}</Button></div>
          <section className="ideas"><h4>{tr('Od czego zacząć')}</h4>{IDEAS.map(([icon, name, text]) => <button key={name} title={tr('Wstaw do pola wiadomości: ') + text} onClick={() => suggest(text)}>
            <Icon name={icon} /><span className="label"><b className="ell">{name}</b><small className="ell">{text}</small></span></button>)}</section>
          {!left && recent.length > 0 && <section className="recent"><h4>{tr('Ostatnie rozmowy')}</h4>{recent.map(row)}</section>}</>}
        <div className="foot"><span className={'dot ' + current.status} /><span className="ell" title={s.status}>{s.status || statuses[current.status]}</span><i /><span className="ell" title={offline || s.usage || ''}>{web ? (offline || tr('Firefox · połączono')) : s.usage || 'OpenCode CLI'}</span></div>
      </div>
      </>}
    </main>
    {right && !view && <Grip side="right" />}
    {right && !view && <Diff d={d} close={() => side(false, false)} refresh={() => act('refresh')} />}
    {settings !== false && <Settings start={settings === true ? 0 : settings} s={s} act={act} notes={notes} saveNotes={saveNotes} close={() => openSettings(false)} gallery={() => visit('octo')} remote={remote} />}
    {talking && api.voice && <VoiceMode s={s} act={act} voice={api.voice} slash={slash} close={() => talk(false)} />}
    <PairRequests remote={remote} />
    {palette && <Palette entries={entries()} close={() => { openPalette(false); focus() }} />}
    <Toasts list={toasts} drop={id => setToasts(all => all.filter(n => n.id !== id))} />
    {drag && <div className="drop"><Icon name="Paperclip" size={36} />{tr('Upuść pliki, żeby je załączyć')}</div>}
  </div>
}
if (typeof document !== 'undefined') { applyTheme(); applyLook(); createRoot(document.getElementById('root')!).render(<Main />) }
