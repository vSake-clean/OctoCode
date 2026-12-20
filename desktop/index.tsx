import { useState, useRef, useEffect, useLayoutEffect, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Choice, Diff, Icon, Turn, statuses } from './widgets'
import { Settings } from './settings'
import { Octo } from './octo'
import type { Action, State, Changes, Item, Command } from './types'
import logo from '../assets/octocode.svg'
import './style.css'

const api = window.octo
const narrow = () => window.innerWidth < 1040
const tiny = () => window.innerWidth < 740
const empty: Record<number, string> = {}
const saved = (name: string, defaultOpen: boolean) => localStorage.getItem(name) == null ? defaultOpen : localStorage.getItem(name) === 'true'
const time = (s: number | null) => s == null ? 'trwa' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
function Main() {
  const [s, state] = useState<State>(), [d, diff] = useState<Changes>(), [error, fatal] = useState('')
  const [notes, saveNotes] = useState(''), [drafts, setDrafts] = useState(empty)
  useEffect(() => {
    api.listen(v => {
      if (v.initial != null) setDrafts({ [v.uid]: v.initial })
      if (v.instructions != null) saveNotes(v.instructions)
      state(v)
    }, diff, fatal)
  }, [])
  if (error || !s) return <div className="empty"><img src={logo} alt="OctoCode" />{error || 'Uruchamiam OctoCode…'}</div>
  return <App s={s} d={d?.cwd === s.cwd ? d : undefined} notes={notes} saveNotes={saveNotes}
    draft={drafts[s.uid] || ''} write={val => setDrafts(all => ({ ...all, [s.uid]: val }))} />
}

export function App({ s, d, notes, saveNotes, draft, write }: { s: State, d?: Changes, notes: string, saveNotes: (x: string) => void, draft: string, write: (x: string) => void }) {
  const [left, L] = useState(!tiny() && saved('left', true)), [right, R] = useState(!narrow() && saved('right', true))
  const [query, search] = useState(''), [settings, openSettings] = useState(false), [drag, setDrag] = useState(false)
  const [sel, select] = useState(0), [hide, hideList] = useState(false), [hist, recall] = useState(-1)
  const [tasks, toggleTasks] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null), finder = useRef<HTMLInputElement>(null), feed = useRef<HTMLDivElement>(null), follow = useRef(true)
  const engine = s.engines.find(e => e.key === s.engine)!, web = s.engine !== 'opencode'
  const current = s.items.find(x => x.uid === s.uid)!
  const act: Action = (action, text, key, config) => api.send({ action, text, key, config, uid: s.uid })
  const focus = () => requestAnimationFrame(() => editor.current?.focus())
  const reset = (v = '') => { write(v); select(0); hideList(false); recall(-1); focus() }
  const slash = (v: string) => { act('send', v); focus() }
  const newChat = () => { if (!current.id && !s.busy) reset(); act('new'); if (tiny()) L(false); search(''); focus() }
  const pick = (item: Item) => { act('open', item.id, item.uid); if (tiny()) L(false); focus() }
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
        if (settings) openSettings(false)
        else if (menu.length) hideList(true)
        else if (tasks) toggleTasks(false)
        else if (tiny() && left) L(false)
        else if (narrow() && right) R(false)
        else if (document.activeElement === finder.current) { search(''); focus() }
        else act('stop')
        return
      }
      if (settings || !e.ctrlKey) return
      switch (e.key.toLowerCase()) {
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
  useLayoutEffect(() => { if (follow.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight }, [s])
  useLayoutEffect(() => { document.querySelector('.suggest .selected')?.scrollIntoView({ block: 'nearest' }) }, [index, draft])
  const list = s.items.filter(x => (x.title + ' ' + x.engine + ' ' + x.cwd).toLowerCase().includes(query.toLowerCase()))
  const row = (x: Item) => {
    const provider = s.engines.find(e => e.key === x.engine)
    return <button key={x.uid || x.id} data-status={x.status} className={'session ' + (x.uid === s.uid ? 'active' : '')} onClick={() => pick(x)} title={x.title + ' · ' + statuses[x.status] + ' · ' + x.cwd}>
      <Icon name={x.status === 'approval' ? 'ShieldCheck' : x.status === 'running' ? 'Loader' : 'MessageSquare'} size={14} /><span className={'dot ' + x.status} /><span className="ell">{x.engine !== 'opencode' && <em>{provider?.tag} · </em>}{x.title || 'Bez tytułu'}</span>
      {x.unseen && <b className="plus">●</b>}
      {x.cwd === s.cwd && !!d?.count && <small title="Pliki zmienione w tym katalogu Git (wspólne dla jego sesji)"><Icon name="FileDiff" size={13} />{d.count}</small>}
    </button>
  }
  const offline = web && (s.bridgeError || (!s.connected ? 'Czekam na rozszerzenie Firefoksa' : null))
  return <div className="layout" onDragOver={e => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDrag(true) }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false) }} onDrop={e => {
    e.preventDefault(); setDrag(false)
    for (const f of Array.from(e.dataTransfer.files)) { const p = api.path(f); if (p) act('attach', p) }
  }}>
    {left && <aside className="left">
      <header><Octo agent={s.agent} busy={s.busy} error={!!s.error} cell={3} intro title={'Octo · agent ' + s.agent} /><strong>OctoCode</strong><i /><Button icon="PanelLeft" tip="Zwiń sesje (Ctrl+B)" click={() => side(true, false)} /></header>
      <Button cls="primary new" icon="Plus" tip="Nowe zadanie (Ctrl+N)" click={newChat}>Nowe zadanie<i /><kbd>Ctrl N</kbd></Button>
      <label className="finder"><Icon name="Search" /><input ref={finder} value={query} onChange={e => search(e.target.value)} placeholder="Szukaj sesji…" aria-label="Szukaj sesji" />{query ? <Button icon="X" tip="Wyczyść wyszukiwanie" click={() => search('')} /> : <kbd>Ctrl K</kbd>}</label>
      <div className="scroll sessions">
        {[true, false].map(open => list.some(x => !!x.uid === open) && <section key={String(open)}>
          <h4>{open ? 'Otwarte' : 'Historia'}<i />{list.filter(x => !!x.uid === open).length}</h4>
          {list.filter(x => !!x.uid === open).map(row)}
        </section>)}
        {!list.length && <p>Brak pasujących sesji.</p>}
      </div>
      <footer><button title={'Zmień katalog roboczy · ' + s.cwd} onClick={() => openSettings(true)}><Icon name="FolderOpen" /><span className="ell">{s.cwd.split('/').pop() || '/'}</span></button>
        <Button icon="Settings" tip="Ustawienia" click={() => openSettings(true)} />
        <div className="branch" title={s.cwd}><Icon name="GitBranch" size={14} /><span className="ell">{d?.branch || d?.error || '…'}</span></div>
      </footer>
    </aside>}
    <main>
      <header>
        {!left && <><Button icon="PanelLeft" tip="Pokaż sesje (Ctrl+B)" click={() => side(true, true)} /><Button icon="Plus" tip="Nowe zadanie (Ctrl+N)" click={newChat} /><Octo agent={s.agent} busy={s.busy} error={!!s.error} cell={2} title={'Octo · agent ' + s.agent} /></>}
        <b className="ell">{s.title}</b><i />
        {current.id && <><Button icon="Pencil" tip="Zmień nazwę rozmowy" click={() => reset('/rename ' + s.title)} />
          <Button icon="Download" tip="Eksportuj rozmowę do Markdown" click={() => slash('/export')} />
          <Button icon="Trash2" tip="Usuń zapisaną rozmowę" disabled={s.busy} click={() => { if (confirm('Usunąć rozmowę „' + s.title + '”?')) act('delete', current.id) }} /></>}
        {!left && <Button icon="Settings" tip="Ustawienia" click={() => openSettings(true)} />}
        {!right && <Button icon="PanelRight" tip="Pokaż zmiany" click={() => side(false, true)}>{d?.count || ''}</Button>}
      </header>
      {s.filter && <div className="line"><Icon name="Search" />Filtruję po „{s.filter}”<Button icon="X" tip="Wyłącz filtr" click={() => slash('/search')} /></div>}
      <div className="scroll feed" ref={feed} onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70 }}>
        {!s.messages.length ? <div className="empty hero"><Octo agent={s.agent} busy={s.busy} error={!!s.error} cell={9} title="OctoCode" />
          <h1>{s.loading ? 'Wczytuję rozmowę…' : current.id ? 'Brak widocznych wiadomości' : 'Nad czym pracujemy?'}</h1>
          {!current.id && <><p>Opisz zadanie albo wpisz <code>/</code>, żeby wybrać komendę.</p>
            <div className="row wrap"><Button icon="ListTree" tip="Wybierz agenta plan" click={() => slash('/plan')}>Zaplanuj</Button>
              <Button icon="Code" tip="Wybierz agenta build" click={() => slash('/build')}>Programuj</Button>
              <Button icon="Paperclip" tip="Dodaj pliki do rozmowy" click={attach}>Dodaj pliki</Button></div></>}
        </div> : s.messages.map((m, i) => <Turn m={m} key={s.uid + '-' + i} engine={engine.name} taskId={!s.filter && !m.user ? m.tools.find(t => /^t\d+-/.test(t.id))?.id.split('-')[0] || s.tasks.filter(t => !t.parent).at(Math.floor(i / 2))?.id : undefined} />)}
        {s.busy && <div className="line live"><span className="dot running" />{s.status || 'Pracuję…'}</div>}
      </div>
      <div className="bottom">
        {s.error && <div className="line error">{s.error}<i /><Button icon="X" tip="Zamknij komunikat" click={() => act('dismiss')} /></div>}
        {s.tasks.length > 0 && <div className="tree">
          <Button icon="ListTree" tip="Pokaż drzewo zadań" click={() => toggleTasks(!tasks)}>Zadania · {s.tasks.filter(t => t.status === 'completed').length}/{s.tasks.length}</Button>
          {tasks && <div className="tasklist scroll">{s.tasks.map(t => <button key={t.id} title="Przejdź do zadania" onClick={() => showTask(t.id)} className={t.parent ? 'child' : ''}><Icon name={t.parent ? 'Bot' : 'MessageSquare'} /><span className={'dot ' + t.status} /><b>{t.engine}</b> {t.title} · {statuses[t.status]} · {Math.max(0, (t.ended || Math.floor(Date.now() / 1000)) - t.started)} s</button>)}</div>}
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
        <section className="composer">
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
        <div className="foot"><span className={'dot ' + current.status} /><span className="ell" title={s.status}>{s.status || statuses[current.status]}</span><i /><span className="ell" title={offline || s.usage || ''}>{web ? (offline || 'Firefox · połączono') : s.usage || 'OpenCode CLI'}</span></div>
      </div>
    </main>
    {right && <Diff d={d} close={() => side(false, false)} refresh={() => act('refresh')} />}
    {settings && <Settings s={s} act={act} notes={notes} saveNotes={saveNotes} close={() => openSettings(false)} />}
    {drag && <div className="drop"><Icon name="Paperclip" size={36} />Upuść pliki, żeby je załączyć</div>}
  </div>
}
if (typeof document !== 'undefined') createRoot(document.getElementById('root')!).render(<Main />)
