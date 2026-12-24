import { useState, useRef, useEffect, useLayoutEffect, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Choice, Diff, Icon, Turn, statuses } from './widgets'
import { SITES_TAB, Settings, applyLook, applyTheme, zoom } from './settings'
import { PluginList, PluginPage, glyph } from './plugins'
import { Octo } from './octo'
import { TodoList } from './todo'
import { MissionPanel, missionAt } from './mission'
import { Elapsed, Gallery, Grip, Palette, Toasts, type Entry, type Note } from './extras'
import type { Action, State, Changes, Item, Command, PluginState } from './types'
import logo from '../assets/octocode.svg'
import '@fontsource-variable/inter/index.css'
import './style.css'

const api = window.octo
const narrow = () => window.innerWidth < 1040
const tiny = () => window.innerWidth < 740
const empty: Record<number, string> = {}
const noPlugins: PluginState = { installed: [], available: [] }
const saved = (name: string, defaultOpen: boolean) => localStorage.getItem(name) == null ? defaultOpen : localStorage.getItem(name) === 'true'
const DAY = 864e5
/** Dzień ostatniej zmiany: Rust podaje sekundy, a CLI OpenCode datę, liczbę albo nic. */
const stamp = (v?: number | string) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n < 1e11 ? n * 1000 : n : Date.parse(String(v)) || 0 }
export function period(v: number | string | undefined, now = new Date()) {
  const t = stamp(v), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return !t ? 'Historia' : t >= today ? 'Dzisiaj' : t >= today - DAY ? 'Wczoraj' : t >= today - 6 * DAY ? 'Ostatnie 7 dni' : t >= today - 29 * DAY ? 'Ostatnie 30 dni' : 'Starsze'
}
const time = (s: number | null) => s == null ? 'trwa' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
function Main() {
  const [s, state] = useState<State>(), [d, diff] = useState<Changes>(), [error, fatal] = useState('')
  const [notes, saveNotes] = useState(''), [drafts, setDrafts] = useState(empty), [plugins, setPlugins] = useState(noPlugins)
  const [insert, setInsert] = useState<{ text: string }>(), [toast, setToast] = useState<{ text: string }>()
  useEffect(() => {
    api.listen(v => {
      if (v.initial != null) setDrafts({ [v.uid]: v.initial })
      if (v.instructions != null) saveNotes(v.instructions)
      state(v)
    }, diff, fatal, setPlugins, text => setInsert({ text }), text => setToast({ text }))
  }, [])
  if (error || !s) return <div className="empty"><img src={logo} alt="OctoCode" />{error || 'Uruchamiam OctoCode…'}</div>
  return <App s={s} insert={insert} toast={toast} plugins={plugins} d={d?.cwd === s.cwd ? d : undefined} notes={notes} saveNotes={saveNotes}
    draft={drafts[s.uid] || ''} write={val => setDrafts(all => ({ ...all, [s.uid]: val }))} />
}

export function App({ s, d, notes, saveNotes, draft, write, plugins = noPlugins, start = '', insert, toast }: { insert?: { text: string }, toast?: { text: string }, plugins?: PluginState, start?: string, s: State, d?: Changes, notes: string, saveNotes: (x: string) => void, draft: string, write: (x: string) => void }) {
  const [left, L] = useState(!tiny() && saved('left', true)), [right, R] = useState(!narrow() && saved('right', true))
  const [query, search] = useState(''), [settings, openSettings] = useState<boolean | number>(false), [drag, setDrag] = useState(false)
  const [sel, select] = useState(0), [hide, hideList] = useState(false), [hist, recall] = useState(-1)
  const [tasks, toggleTasks] = useState(false)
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
  const focus = () => requestAnimationFrame(() => editor.current?.focus())
  const reset = (v = '') => { write(v); select(0); hideList(false); recall(-1); focus() }
  // Test stron ma własny widok w ustawieniach; warianty z argumentem obsługuje Rust.
  const slash = (v: string) => { if (v === '/test-stron') return openSettings(SITES_TAB); act('send', v); focus() }
  const newChat = () => { if (!current.id && !s.busy) reset(); act('new'); visit(''); if (tiny()) L(false); search(''); focus() }
  const pick = (item: Item) => { act('open', item.id, item.uid); visit(''); if (tiny()) L(false); focus() }
  // Plugin wstawia tekst do pola wiadomości, a okno wraca do rozmowy.
  const paste = (text: string) => { write(draft.trim() ? draft.trimEnd() + '\n\n' + text : text); visit(''); focus() }
  useEffect(() => { if (insert) paste(insert.text) }, [insert])
  useEffect(() => { if (toast) tell(toast.text) }, [toast])
  const before = useRef<Record<number, string>>({})
  useEffect(() => {
    for (const x of s.items) if (x.uid) {
      if (before.current[x.uid] === 'running' && x.uid !== s.uid && x.status !== 'running') tell(statuses[x.status] + ': ' + (x.title || 'rozmowa'), x.status === 'error' ? 'CircleAlert' : x.status === 'approval' ? 'ShieldCheck' : 'Check', () => pick(x))
      before.current[x.uid] = x.status
    }
  }, [s.items])
  function showTask(id: string) {
    const target = document.getElementById('task-' + id)
    if (!target) return
    if (target instanceof HTMLDetailsElement) target.open = true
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
        if (palette) openPalette(false)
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
  useLayoutEffect(() => { follow.current = true; recall(-1); select(0); hideList(false); toggleTasks(false); focus() }, [s.uid])
  useLayoutEffect(() => { if (follow.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight }, [s, view])
  useLayoutEffect(() => { document.querySelector('.suggest .selected')?.scrollIntoView({ block: 'nearest' }) }, [index, draft])
  const list = s.items.filter(x => (x.title + ' ' + x.engine + ' ' + x.cwd).toLowerCase().includes(query.toLowerCase()))
  const row = (x: Item) => {
    const provider = s.engines.find(e => e.key === x.engine)
    return <div className="item" key={x.uid || x.id}><button data-status={x.status} className={'session ' + (x.uid === s.uid && !view ? 'active' : '')} onClick={() => pick(x)} title={x.title + ' · ' + statuses[x.status] + ' · ' + x.cwd}>
      <Icon name={x.status === 'approval' ? 'ShieldCheck' : x.status === 'running' ? 'Loader' : x.status === 'error' ? 'CircleAlert' : 'MessageSquare'} size={15} /><span className="ell">{x.title || 'Bez tytułu'}</span>
      {x.unseen && <span className="dot unseen" />}{x.engine !== 'opencode' && <em>{provider?.tag}</em>}
    </button>{x.id && <Button icon="Star" cls={'pin ' + (pinned(x) ? 'on' : '')} tip={(pinned(x) ? 'Odepnij: ' : 'Przypnij: ') + x.title} click={() => pin(x.id!)} />}</div>
  }
  const entries = (): Entry[] => [
    { group: 'Akcja', name: 'Nowe zadanie', hint: 'Ctrl N', icon: 'Plus', run: newChat },
    { group: 'Akcja', name: 'Załącz plik', icon: 'Paperclip', run: () => { visit(''); void attach() } },
    { group: 'Akcja', name: 'Ustawienia', hint: 'Ctrl ,', icon: 'Settings', run: () => openSettings(true) },
    { group: 'Akcja', name: left ? 'Zwiń sesje' : 'Pokaż sesje', hint: 'Ctrl B', icon: 'PanelLeft', run: () => side(true, !left) },
    { group: 'Akcja', name: right ? 'Zwiń zmiany' : 'Pokaż zmiany', icon: 'PanelRight', run: () => { visit(''); side(false, !right) } },
    { group: 'Akcja', name: 'Test stron', icon: 'Globe', run: () => openSettings(SITES_TAB) },
    { group: 'Akcja', name: 'Pluginy', icon: 'Plug', run: () => visit('plugins') },
    { group: 'Akcja', name: 'Scenki Octo', icon: 'Smile', run: () => visit('octo') },
    ...plugins.installed.filter(p => p.enabled).map((p): Entry => ({ group: 'Plugin', name: p.name, icon: glyph(p.icon), run: () => visit('plugin:' + p.id) })),
    ...s.engines.map((e): Entry => ({ group: 'Silnik', name: e.name, hint: e.key === s.engine ? 'wybrany' : '', icon: e.key === 'opencode' ? 'Terminal' : 'Globe', run: () => slash('/' + e.key) })),
    ...s.items.map((x): Entry => ({ group: 'Sesja', name: x.title || 'Bez tytułu', hint: x.cwd.split('/').pop(), icon: 'MessageSquare', run: () => pick(x) })),
    ...s.commands.map((c): Entry => ({ group: 'Komenda', name: c.name, hint: c.desc, icon: 'Command', run: () => { visit(''); reset(c.name + (c.takes_args ? ' ' : '')) } }))]
  const pinned = (x: Item) => !!x.id && pins.includes(x.id)
  const sections: [string, Item[]][] = [['Przypięte', list.filter(pinned)], ['Otwarte', list.filter(x => x.uid && !pinned(x))]]
  for (const x of list.filter(x => !x.uid && !pinned(x))) { const name = period(x.updated), old = sections.find(p => p[0] === name); old ? old[1].push(x) : sections.push([name, [x]]) }
  const order = ['Przypięte', 'Otwarte', 'Dzisiaj', 'Wczoraj', 'Ostatnie 7 dni', 'Ostatnie 30 dni', 'Starsze', 'Historia']
  sections.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
  // Ostatnie narzędzie w toku decyduje o scence Octo.
  const tool = s.busy ? s.messages.at(-1)?.tools.filter(t => t.status === 'running').at(-1) || s.messages.at(-1)?.tools.at(-1) : undefined
  const offline = web && (s.bridgeError || (!s.connected ? 'Czekam na rozszerzenie Firefoksa' : null))
  const turn = (m: State['messages'][0], i: number) => <Turn m={m} key={s.uid + '-' + i} engine={engine.name} taskId={!s.filter && !m.user ? m.tools.find(t => /^t\d+-/.test(t.id))?.id.split('-')[0] || s.tasks.filter(t => !t.parent).at(Math.floor(i / 2))?.id : undefined} />
  // Panel misji stoi przy swojej turze, a późniejsze wiadomości idą pod nim.
  // zadania misji pokazuje jej panel, więc drugi licznik tylko by mylił
  const missions = s.tasks.filter(t => !t.parent && t.title === 'misja').map(t => t.id), tree = s.tasks.filter(t => !missions.some(m => (t.parent || t.id) === m || t.parent?.startsWith(m + '-')))
  const cut = s.mission ? missionAt(s.messages) : s.messages.length
  return <div className="layout" onDragOver={e => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDrag(true) }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false) }} onDrop={e => {
    e.preventDefault(); setDrag(false)
    for (const f of Array.from(e.dataTransfer.files)) { const p = api.path(f); if (p) act('attach', p) }
  }}>
    {left && <aside className="left">
      <header><Octo agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={3} intro title={'Octo · agent ' + s.agent} /><strong>OctoCode</strong><i /><Button icon="PanelLeft" tip="Zwiń sesje (Ctrl+B)" click={() => side(true, false)} /></header>
      <nav><Button icon="Plus" tip="Nowe zadanie (Ctrl+N)" click={newChat}>Nowe zadanie<i /><kbd>Ctrl N</kbd></Button>
        <Button icon="Command" tip="Paleta poleceń (Ctrl+P)" click={() => openPalette(true)}>Polecenia<i /><kbd>Ctrl P</kbd></Button>
        <Button icon="Plug" cls={view === 'plugins' ? 'active' : ''} tip="Pluginy" click={() => visit('plugins')}>Pluginy</Button>
        {plugins.installed.some(p => p.enabled) && <div className="subs scroll">{plugins.installed.filter(p => p.enabled).map(p => <button key={p.id} title={p.name} className={'sub ' + (plugin?.id === p.id ? 'active' : '')} onClick={() => visit('plugin:' + p.id)}>
          <Icon name={glyph(p.icon)} /><span className="ell">{p.name}</span><i />{p.error ? <span className="dot error" /> : p.view?.blocks.some(b => b.type === 'card' && b.badge?.tone === 'live') && <span className="dot running" />}</button>)}</div>}</nav>
      <label className="finder"><Icon name="Search" /><input ref={finder} value={query} onChange={e => search(e.target.value)} placeholder="Szukaj sesji…" aria-label="Szukaj sesji" />{query ? <Button icon="X" tip="Wyczyść wyszukiwanie" click={() => search('')} /> : <kbd>Ctrl K</kbd>}</label>
      <div className="scroll sessions">
        {sections.map(([name, items]) => items.length > 0 && <section key={name}><h4>{name}<i />{items.length}</h4>{items.map(row)}</section>)}
        {!list.length && <p>Brak pasujących sesji.</p>}
      </div>
      <footer><button title={'Zmień katalog roboczy · ' + s.cwd} onClick={() => openSettings(true)}><Icon name="FolderOpen" /><span className="ell">{s.cwd.split('/').pop() || '/'}</span></button>
        <Button icon="Settings" tip="Ustawienia" click={() => openSettings(true)} />
        <div className="branch" title={s.cwd}><Icon name="GitBranch" size={14} /><span className="ell">{d?.branch || d?.error || '…'}</span></div>
      </footer>
    </aside>}
    {left && <Grip side="left" />}
    <main className={view ? 'plain' : s.messages.length || s.loading || current.id ? '' : 'start'}>
      <header>
        {!left && <><Button icon="PanelLeft" tip="Pokaż sesje (Ctrl+B)" click={() => side(true, true)} /><Button icon="Plus" tip="Nowe zadanie (Ctrl+N)" click={newChat} /><Octo agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={2} title={'Octo · agent ' + s.agent} /></>}
        <b className="ell">{plugin?.name || (view === 'octo' ? 'Scenki Octo' : view ? 'Pluginy' : s.title)}</b><i />
        {view && <Button icon="X" tip="Wróć do rozmowy (Esc)" click={() => { visit(''); focus() }} />}
        {!view && current.id && <><Button icon="Pencil" tip="Zmień nazwę rozmowy" click={() => reset('/rename ' + s.title)} />
          <Button icon="Download" tip="Eksportuj rozmowę do Markdown" click={() => slash('/export')} />
          <Button icon="Trash2" tip="Usuń zapisaną rozmowę" disabled={s.busy} click={() => { if (confirm('Usunąć rozmowę „' + s.title + '”?')) act('delete', current.id) }} /></>}
        {!left && <Button icon="Settings" tip="Ustawienia" click={() => openSettings(true)} />}
        {!view && !right && <Button icon="PanelRight" tip="Pokaż zmiany" click={() => side(false, true)}>{d?.count || ''}</Button>}
      </header>
      {failure && <div className="line error">{failure}<i /><Button icon="X" tip="Zamknij komunikat" click={() => fail('')} /></div>}
      {view ? plugin ? <PluginPage key={plugin.id} plugin={plugin} s={s} run={run} /> : view === 'octo' ? <Gallery agent={s.agent} /> : <PluginList plugins={plugins} run={run} open={id => visit('plugin:' + id)} /> : <>
      {s.filter && <div className="line"><Icon name="Search" />Filtruję po „{s.filter}”<Button icon="X" tip="Wyłącz filtr" click={() => slash('/search')} /></div>}
      <div className="scroll feed" ref={feed} onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70; setAway(!follow.current) }}>
        {!s.messages.length ? <div className="empty hero"><Octo agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={8} title="Kliknij Octo" />
          <h1>{s.loading ? 'Wczytuję rozmowę…' : current.id ? 'Brak widocznych wiadomości' : 'Nad czym pracujemy?'}</h1>
          {!current.id && <p>Opisz zadanie albo wpisz <code>/</code>, żeby wybrać komendę.</p>}
        </div> : s.messages.slice(0, cut).map(turn)}
        {s.mission && <MissionPanel m={s.mission} act={act} root={missions.at(-1) || ''} insert={paste} />}
        {s.messages.slice(cut).map((m, i) => turn(m, i + cut))}
        {s.messages.length > 0 && <div className="line live"><Octo key={'octo' + s.uid} agent={s.agent} busy={s.busy} error={!!s.error} tool={tool} cell={5} title="Kliknij Octo" />
          {s.busy && <><span className="dot running" />{s.status || 'Pracuję…'}<Elapsed key={s.uid} /></>}</div>}
      </div>
      {away && s.messages.length > 0 && <div className="jump"><Button icon="ArrowDown" tip="Przewiń na dół" click={() => { const el = feed.current!; follow.current = true; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }} /></div>}
      <div className="bottom">
        {s.error && <div className="line error">{s.error}<i /><Button icon="X" tip="Zamknij komunikat" click={() => act('dismiss')} /></div>}
        {!!s.todo?.length && <TodoList items={s.todo} />}
        {tree.length > 0 && <div className="tree">
          <Button icon="ListTree" tip="Pokaż drzewo zadań" click={() => toggleTasks(!tasks)}>Zadania · {tree.filter(t => t.status === 'completed').length}/{tree.length}</Button>
          {tasks && <div className="tasklist scroll">{tree.map(t => <button key={t.id} title="Przejdź do zadania" onClick={() => showTask(t.id)} className={t.parent ? 'child' : ''}><Icon name={t.parent ? 'Bot' : 'MessageSquare'} /><span className={'dot ' + t.status} /><b>{t.engine}</b> {t.title} · {statuses[t.status]} · {Math.max(0, (t.ended || Math.floor(Date.now() / 1000)) - t.started)} s</button>)}</div>}
        </div>}
        <div className="extras scroll">
          {s.queue.map((q, i) => <div className="line" key={i}><Icon name="Clock" /><span className="ell">{q}</span><i />
            <Button icon="Play" tip="Wyślij teraz" click={() => act('now', '', i)} />
            <Button icon="Pencil" tip="Edytuj wiadomość" click={() => { reset(q); act('editQueue', '', i) }} />
            <Button icon="X" tip="Usuń z kolejki" click={() => act('dropQueue', '', i)} /></div>)}
          {!!s.queue.length && s.paused && <Button icon="Play" tip="Wznów kolejkę" click={() => act('resume')}>Wznów kolejkę</Button>}
          {s.running.map(([key, cmd]) => <div className="line" key={key}><span className="ell">{cmd}</span><i /><Button icon="SkipForward" tip="Pomiń tylko tę komendę" click={() => act('skip', '', key)}>Pomiń komendę</Button></div>)}
        </div>
        {s.waiting && <section className="approval"><b>Uruchomić w katalogu roboczym?</b><pre>{s.waiting[1]}</pre>
          <div className="row"><Button icon="Check" tip="Zatwierdź tę komendę" cls="primary" click={() => act('allow', '', s.waiting![0])}>Uruchom</Button>
            <Button icon="X" tip="Odrzuć tę komendę" click={() => act('deny', '', s.waiting![0])}>Odrzuć</Button></div></section>}
        <section className={'composer ' + (s.busy ? 'busy' : '')}>
          {!!menu.length && <div className="suggest scroll">{menu.map((c, i) => <button key={c.name} className={i === index ? 'selected' : ''} title={c.desc} onClick={() => accept(c)}>
            <Icon name="Command" size={14} /><b>{c.name}</b><span className="ell">{c.args || c.desc}</span></button>)}</div>}
          {!!s.attachments.length && <div className="row wrap attachments">{s.attachments.map((file, i) => <Button key={i} icon="X" tip={'Odłącz ' + file} click={() => act('detach', '', i)}>{file}</Button>)}</div>}
          <textarea ref={editor} rows={2} placeholder={s.busy ? 'Dodaj wiadomość do kolejki…' : 'Wpisz wiadomość lub /komendę…'} aria-label="Wiadomość" value={draft} onChange={e => { write(e.target.value); hideList(false); select(0); recall(-1) }} onKeyDown={keydown} />
          <div className="bar">
            <Button icon="Paperclip" tip="Załącz plik" click={attach} />
            <Choice icon={web ? 'Globe' : 'Terminal'} tip="Silnik" value={s.engine} options={s.engines.map(e => [e.key, e.name])} choose={k => slash('/' + k)} />
            {!web ? <Choice icon="Cpu" tip="Model OpenCode" value={s.model} options={Array.from(new Set(['', s.model, ...s.models])).map(x => [x, x || 'Domyślny'])} choose={m => act('model', m)} /> :
              !['claude', 'gemini'].includes(s.engine) && <Choice icon="Brain" tip={s.engine === 'deepseek' ? 'DeepThink' : 'Myślenie na stronie'} value={String(s.config.web_thinking)} options={[['null', s.engine === 'deepseek' ? 'DeepThink' : 'Myślenie'], ['true', 'Włączone'], ['false', 'Wyłączone']]} choose={x => act('configure', '', undefined, { ...s.config, web_thinking: x === 'null' ? null : x === 'true' })} />}
            {!web && s.variants.length > 0 && <Choice icon="Brain" tip="Wariant lub budżet rozumowania" value={s.effort} options={[['', 'Auto'], ...s.variants.map((x): [string, string] => [x, x])]} choose={v => act('effort', v)} />}
            <Choice icon="Bot" tip="Agent (Tab)" value={s.agent} options={['plan', 'build', 'nyx'].map(x => [x, x])} choose={a => slash('/' + a)} />
            <Choice icon="Workflow" tip="Tryb pracy" value={s.mode} options={[['solo', 'Solo'], ['plan', 'Planer'], ['orkiestra', 'Orkiestra']]} choose={a => slash('/tryb ' + a)} />
            {web && s.agent !== 'plan' && <Button icon="ShieldCheck" cls={s.config.approve ? 'enabled' : ''} tip={s.config.approve ? 'Wyłącz pytania o zgodę' : 'Pytaj przed wykonaniem komendy'} click={() => slash('/approve')} />}
            <Button icon="Repeat2" cls={s.loop ? 'enabled' : ''} tip={s.loop ? 'Zatrzymaj pętlę' : 'Ustaw pętlę'} click={() => s.loop ? slash('/loop stop') : reset('/loop ')}>{s.loop && ('#' + s.loop.runs + ' · ' + time(s.loop.seconds))}</Button>
            <i />
            {s.busy && <Button icon="Square" cls="stop" tip="Zatrzymaj (Esc)" click={() => act('stop')} />}
            <Button cls="primary send" icon="ArrowUp" disabled={!draft.trim() || s.loading} tip={s.busy ? 'Dodaj do kolejki' : 'Wyślij (Enter)'} click={submit} />
          </div>
        </section>
        {!s.messages.length && !current.id && <div className="row wrap starters"><Button icon="ListTree" tip="Wybierz agenta plan" click={() => slash('/plan')}>Zaplanuj</Button>
          <Button icon="Code" tip="Wybierz agenta build" click={() => slash('/build')}>Programuj</Button>
          <Button icon="Plug" tip="Otwórz pluginy" click={() => visit('plugins')}>Dodaj plugin</Button>
          <Button icon="Smile" tip="Obejrzyj scenki Octo" click={() => visit('octo')}>Scenki Octo</Button></div>}
        <div className="foot"><span className={'dot ' + current.status} /><span className="ell" title={s.status}>{s.status || statuses[current.status]}</span><i /><span className="ell" title={offline || s.usage || ''}>{web ? (offline || 'Firefox · połączono') : s.usage || 'OpenCode CLI'}</span></div>
      </div>
      </>}
    </main>
    {right && !view && <Grip side="right" />}
    {right && !view && <Diff d={d} close={() => side(false, false)} refresh={() => act('refresh')} />}
    {settings !== false && <Settings start={settings === true ? 0 : settings} s={s} act={act} notes={notes} saveNotes={saveNotes} close={() => openSettings(false)} gallery={() => visit('octo')} />}
    {palette && <Palette entries={entries()} close={() => { openPalette(false); focus() }} />}
    <Toasts list={toasts} drop={id => setToasts(all => all.filter(n => n.id !== id))} />
    {drag && <div className="drop"><Icon name="Paperclip" size={36} />Upuść pliki, żeby je załączyć</div>}
  </div>
}
if (typeof document !== 'undefined') { applyTheme(); applyLook(); createRoot(document.getElementById('root')!).render(<Main />) }
