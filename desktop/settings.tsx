import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Icon, type Glyph } from './widgets'
import { SiteTest } from './sites'
import { PhonePane } from './phone'
import type { State, Action, Config, Rank, RemoteView } from './types'
import { lang, setLang, tr } from './lang'

const themes: [string, string][] = [['auto', tr('Jak w systemie')], ['light', tr('Jasny')], ['dark', tr('Ciemny')]]
export const accents: [string, string, string][] = [['violet', tr('Fiolet Octo'), '#7d57ea'], ['blue', tr('Niebieski'), '#2f6fe4'], ['teal', tr('Morski'), '#0b7f8c'], ['green', tr('Zielony'), '#12805a'], ['orange', tr('Pomarańczowy'), '#b9530d'], ['pink', tr('Różowy'), '#c93f86']]
/** Wygląd trzymany lokalnie w oknie: akcent, ruch, wielkość i szerokości paneli. */
export function applyLook() {
  const root = document.documentElement, get = (k: string) => localStorage.getItem(k)
  root.dataset.accent = get('accent') || 'violet'
  root.dataset.motion = get('motion') || 'on'
  for (const k of ['--left', '--right']) if (/^\d+px$/.test(get(k) || '')) root.style.setProperty(k, get(k))
  zoom(0)
}
export function zoom(step: number, reset = false) {
  const now = Number(localStorage.getItem('zoom')) || 1, next = reset ? 1 : Math.min(1.6, Math.max(.7, Math.round((now + step) * 10) / 10))
  localStorage.setItem('zoom', String(next)); window.octo.zoom(next)
  return next
}
export function applyTheme(name = localStorage.getItem('theme') || 'auto') {
  document.documentElement.dataset.theme = name
  localStorage.setItem('theme', name)
}
type Tab = { name: string, icon: Glyph, hint: string, words?: string, now?: boolean }
const tabs: Tab[] = [
  { name: tr('Ogólne'), icon: 'SlidersHorizontal', hint: tr('Gdzie pracuje agent, jakim modelem i o co pyta.') },
  { name: tr('Wygląd'), icon: 'Sparkles', hint: tr('Kolory, wielkość, ruch i język okna.'), now: true },
  { name: tr('Agenci'), icon: 'Bot', hint: tr('Ile zadań idzie naraz, kto planuje i kto sprawdza.') },
  { name: tr('Silniki zapasowe'), icon: 'RotateCcw', hint: tr('Kto przejmuje zadanie, gdy silnik zawiedzie, wyczerpie limit albo się zapętli.') },
  { name: tr('Instrukcje'), icon: 'FileText', hint: tr('Zasady i notatki, które dostaje każdy agent.') },
  { name: tr('Pamięć'), icon: 'Brain', hint: tr('Co agent pamięta o projekcie między rozmowami.') },
  { name: tr('Misja'), icon: 'Workflow', hint: tr('Które silniki robią które zadania i ile mają prób.') },
  { name: tr('Pulpit'), icon: 'Monitor', hint: tr('Czy agenci mogą robić zrzuty ekranu, klikać i pisać na Twoim komputerze.'), words: tr('Sterowanie pulpitem zrzut ekranu mysz klawiatura MCP') },
  { name: tr('Silniki'), icon: 'Globe', hint: tr('Czy strony i OpenCode są gotowe i czy odpowiadają.'), words: tr('Test stron'), now: true },
  { name: tr('Telefon'), icon: 'Smartphone', hint: tr('Steruj OctoCode z telefonu: ten sam widok, dyktowanie i rozmowa głosowa.'), words: tr('Android pilot mikrofon głos'), now: true }]
/** Zakładka z testem stron, otwierana też przez /test-stron. */
export const SITES_TAB = 8, PHONE_TAB = 9
const menu: [string, number[]][] = [['', [0, 1]], [tr('Praca agentów'), [2, 6, 3]], [tr('Wiedza'), [4, 5]], [tr('Połączenia'), [7, SITES_TAB, PHONE_TAB]]]
/** W której zakładce leży pole zapisywane przyciskiem. */
const home: Partial<Record<keyof Config, number>> = {
  show_thinking: 0, approve: 0, max_agents: 2, sub_engine: 2, planner: 2, reviewer: 2, review_rounds: 2, engines: 2,
  fallback_on: 3, fallback: 3, fb_retries: 3, fb_streak: 3, vault_on: 4, vault_path: 4, memory_on: 5, mission: 6, desktop: 7, desktop_cursor: 7
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l')
const fits = (query: string, ...texts: string[]) => fold(query).split(/\s+/).every(w => fold(texts.join(' ')).includes(w))
/** Szukany tekst. Opcja, która do niego nie pasuje, znika, a grupy bez opcji chowa arkusz stylów. */
const Query = createContext('')
/** Jedna opcja: nazwa z opisem i pole. `wide` daje pole pod opisem, `group` jest dla kilku przycisków, bo etykieta kliknęłaby pierwszy z nich. */
export function Opt({ name, hint = '', wide, group, cls = '', children }: { name: string, hint?: string, wide?: boolean, group?: boolean, cls?: string, children: ReactNode }) {
  const css = 'opt ' + (wide ? 'wide ' : '') + cls, about = <span className="what"><b>{name}</b>{hint && <small>{hint}</small>}</span>
  if (!fits(useContext(Query), name, hint)) return null
  return group ? <div className={css} role="group" aria-label={name}>{about}{children}</div> : <label className={css}>{about}{children}</label>
}
const Instant = () => <span className="instant" title={tr('Bez przycisku Zapisz')}>{tr('działa od razu')}</span>
/** Grupa opcji. `now` oznacza, że działa bez zapisywania, choć reszta zakładki czeka na przycisk. */
export const Opts = ({ title, hint, now, children }: { title?: string, hint?: string, now?: boolean, children: ReactNode }) => <section className="opts">
  {title && <h4>{title}{now && <Instant />}</h4>}{hint && <p>{hint}</p>}{children}</section>

const span = (s: number | null) => s == null ? '–' : s < 60 ? s + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' h'
const columns: [string, string, (r: Rank) => ReactNode][] = [
  [tr('Ocena'), tr('Ostrożna ocena: tyle prób silnik zalicza co najmniej, z pewnością 95%'), r => <b>{r.score == null ? '–' : r.score + '%'}</b>],
  [tr('Od razu'), tr('Zaliczone za pierwszym razem'), r => r.first], [tr('Poprawione'), tr('Zaliczone po wcześniejszych nieudanych próbach'), r => r.fixed],
  [tr('Nieudane'), tr('Próby, które nie przeszły sprawdzenia'), r => r.failed], [tr('Awarie'), tr('Brak odpowiedzi albo wyczerpany limit, nie wpływa na ocenę'), r => r.crashes],
  [tr('Czas'), tr('Średni czas próby razem ze sprawdzeniem i czekaniem na zgody'), r => span(r.secs)]]
/** Jak silniki wypadają w misjach. Ocena to dolna granica przedziału, więc kilka prób daje niską. W wąskim oknie wiersz staje się blokiem z podpisanymi liczbami. */
export const Ranking = ({ rows }: { rows: Rank[] }) => <div className="rank"><table>
  <thead><tr><th>{tr('Silnik i poziom')}</th>{columns.map(([name, tip]) => <th key={name} title={tip}>{name}</th>)}</tr></thead>
  <tbody>{rows.map(r => <tr key={r.engine + r.level}><td><b>{r.engine}</b><small>{r.level}</small></td>{columns.map(([name, , cell]) => <td key={name} data-name={name}>{cell(r)}</td>)}</tr>)}</tbody></table>
  <small>{tr('Liczą się tylko próby sprawdzone komendą i plany. Ocena jest ostrożna: im mniej prób, tym niższa.')}</small></div>

/** Polecenia, które dodają serwer MCP octo-pulpit innym agentom. */
function DeskSetup() {
  const [lines, setLines] = useState<Record<string, string>>({})
  // okno na telefonie może jeszcze nie mieć tej funkcji
  useEffect(() => { void window.octo.pulpit?.('setup').then(v => { if (v && typeof v === 'object') setLines(v) }) }, [])
  const names: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' }
  return <>{Object.entries(lines).map(([k, line]) => <Opt key={k} wide name={names[k] || k}><span className="row"><code className="ell">{line}</code>
    <Button icon="Copy" cls="edge" tip={tr('Kopiuj polecenie')} click={() => void window.octo.copy(line)} /></span></Opt>)}</>
}

export function Settings({ s, act, close, notes, saveNotes, gallery, start = 0, remote }: { start?: number, gallery: () => void, s: State, act: Action, close: () => void, notes: string, saveNotes: (v: string) => void, remote?: RemoteView }) {
  // Stan z chwili otwarcia: tylko różnice względem niego są „niezapisane” i tylko one idą do zapisu.
  const [was] = useState({ config: s.config, model: s.model, cwd: s.cwd, notes, fallback: s.config.fallback.join(', ') })
  const [p, set] = useState(was.config), [model, setModel] = useState(was.model), [cwd, setCwd] = useState(was.cwd)
  const [fallback, chain] = useState(was.fallback), [instructions, edit] = useState(notes)
  const [tab, show] = useState(start), [query, search] = useState(''), [wipe, ask] = useState(false), [forget, drop] = useState(false), [, redraw] = useState(0)
  const finder = useRef<HTMLInputElement>(null), pane = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!start) pane.current?.querySelector('input')?.focus() }, [])
  const look = (key: string, value: string) => { localStorage.setItem(key, value); applyLook(); applyTheme(); redraw(n => n + 1) }, has = (key: string, or: string) => localStorage.getItem(key) || or
  const draft: Config = { ...p, fallback: fallback === was.fallback ? was.config.fallback : fallback.split(',').map(x => x.trim()).filter(Boolean) }
  const changed = (Object.keys(home) as (keyof Config)[]).filter(k => JSON.stringify(draft[k]) !== JSON.stringify(was.config[k]))
  const dirty = new Set([...changed.map(k => home[k]!), ...(model !== was.model || cwd !== was.cwd ? [0] : []), ...(instructions !== was.notes ? [4] : [])])
  const visit = (i: number) => { show(i); search(''); pane.current?.scrollTo(0, 0) }

  const number = (k: keyof Config, name: string, min: number, max: number, hint: string) => <Opt name={name} hint={hint}><input type="number" value={String(p[k])} min={min} max={max} onChange={e => set({ ...p, [k]: Number(e.target.value) })} /></Opt>
  const engine = (k: keyof Config, name: string, hint: string, none: string) => <Opt name={name} hint={hint}><input spellCheck={false} value={String(p[k])} placeholder={none} list="engines" onChange={e => set({ ...p, [k]: e.target.value })} /></Opt>
  const toggle = (name: string, on: boolean, flip: (on: boolean) => void, hint = '') => <Opt cls="check" name={name} hint={hint}><input type="checkbox" checked={on} onChange={e => flip(e.target.checked)} /></Opt>
  const option = (k: keyof Config, name: string, hint = '') => toggle(name, !!p[k], on => set({ ...p, [k]: on }), hint)
  const plan = (v: Partial<Config['mission']>) => set({ ...p, mission: { ...p.mission, ...v } })
  // Powrót do poprzedniego zestawu nie jest zmianą, więc silniki trzymają pierwotną kolejność.
  const allow = (key: string, on: boolean) => { const rank = (x: string) => (was.config.engines.indexOf(x) + 1) || 99; set({ ...p, engines: (on ? [...p.engines, key] : p.engines.filter(x => x !== key)).sort((a, b) => rank(a) - rank(b)) }) }
  function store() {
    if (changed.length) act('configure', '', undefined, { ...s.config, ...Object.fromEntries(changed.map(k => [k, draft[k]])) })
    if (model !== was.model) act('model', model)
    if (instructions !== was.notes) { act('instructions', instructions); saveNotes(instructions) }
    if (cwd !== was.cwd) act('send', '/cwd ' + cwd)
  }
  const save = () => { store(); close() }
  // Nowy język wczytuje okno od nowa, więc niezapisane pola zapisujemy tuż przed tym.
  const speak = (choice: string) => { store(); setLang(choice) }

  const panes: (() => ReactNode)[] = [
    () => <>
      <Opts title={tr('Miejsce i model')}>
        <Opt name={tr('Katalog roboczy')} hint={tr('Tu agent czyta i zmienia pliki w tej rozmowie.')} wide><span className="row"><input spellCheck={false} value={cwd} onChange={e => setCwd(e.target.value)} list="recent" />
          <Button icon="FolderOpen" cls="edge" tip={tr('Wybierz folder')} click={async () => { const [f] = await window.octo.pick(true); if (f) setCwd(f) }} /></span></Opt>
        <Opt name={tr('Model OpenCode')} hint={tr('Puste pole zostawia wybór programowi OpenCode.')} wide><input spellCheck={false} placeholder={tr('Domyślny model CLI')} list="models" value={model} onChange={e => setModel(e.target.value)} /></Opt>
      </Opts>
      <Opts title={tr('Rozmowa')}>
        {option('show_thinking', tr('Pokaż rozumowanie OpenCode'), tr('Kroki, którymi model dochodzi do odpowiedzi.'))}
        {option('approve', tr('Pytaj przed uruchomieniem poleceń z czatów WWW'), tr('Dotyczy agentów build i nyx. Bez tego polecenia ze stron ruszają same.'))}
        <p>{tr('OpenCode sam zarządza narzędziami CLI. Tryb build korzysta z uprawnień automatycznych. Tryb plan służy do analizy.')}</p>
      </Opts></>,
    () => <>
      <Opts title={tr('Okno')}>
        <Opt group name={tr('Motyw')}><div className="seg">{themes.map(([k, name]) => <button key={k} type="button" title={name} aria-pressed={has('theme', 'auto') === k} onClick={() => look('theme', k)}>{name}</button>)}</div></Opt>
        <Opt group name={tr('Kolor akcentu')} hint={tr('Oznacza to, co aktywne albo do kliknięcia najpierw.')}><div className="row wrap swatches">{accents.map(([k, name, color]) => <button key={k} type="button" title={name} aria-label={name} aria-pressed={has('accent', 'violet') === k} style={{ background: color }} onClick={() => look('accent', k)}>{has('accent', 'violet') === k && <Icon name="Check" />}</button>)}</div></Opt>
        <Opt group name={tr('Wielkość interfejsu')} hint={tr('Skróty: Ctrl i plus, Ctrl i minus, a Ctrl i 0 przywraca 100%.')}><div className="row"><Button icon="ChevronDown" cls="edge" tip={tr('Zmniejsz')} click={() => { zoom(-.1); redraw(n => n + 1) }}>{tr('Mniejszy')}</Button><b className="size">{Math.round(Number(has('zoom', '1')) * 100)}%</b><Button icon="Plus" cls="edge" tip={tr('Powiększ')} click={() => { zoom(.1); redraw(n => n + 1) }}>{tr('Większy')}</Button></div></Opt>
        <Opt cls="check" name={tr('Animacje w całym oknie')} hint={tr('Ograniczenie ruchu w systemie ma pierwszeństwo.')}><span className="switch"><input type="checkbox" role="switch" checked={has('motion', 'on') === 'on'} onChange={e => look('motion', e.target.checked ? 'on' : 'off')} /><span /></span></Opt>
        <Opt name={tr('Język')} hint={tr('Okno wczyta się od nowa, a niezapisane zmiany zapiszą się same. Agenci odpowiadają w języku, w którym do nich piszesz.')}><select value={has('lang', 'auto')} onChange={e => speak(e.target.value)}><option value="auto">{tr('Jak w systemie')}</option><option value="pl">Polski</option><option value="en">English</option></select></Opt>
      </Opts>
      <Opts title="Octo">
        <Opt name={tr('Octo odgrywa scenki')} hint={tr('Gdy nic się nie dzieje. Kliknięcie Octo działa zawsze.')}><select value={has('octo', 'normal')} onChange={e => look('octo', e.target.value)}><option value="often">{tr('Często')}</option><option value="normal">{tr('Od czasu do czasu')}</option><option value="off">{tr('Tylko po kliknięciu')}</option></select></Opt>
        <Button icon="Smile" cls="edge" tip={tr('Obejrzyj scenki Octo')} click={() => { close(); gallery() }}>{tr('Obejrzyj wszystkie scenki Octo')}</Button>
      </Opts></>,
    () => <>
      <Opts title={tr('Subagenci')}>
        {number('max_agents', tr('Równoległe zadania'), 1, 50, tr('Od 1 do 50. Na stronach WWW każde to osobna karta Firefoksa.'))}
        {engine('sub_engine', tr('Silnik subagentów'), tr('Wykonuje zadania zlecone przez agenta.'), tr('jak w rozmowie'))}
      </Opts>
      <Opts title={tr('Plan i recenzja')}>
        {engine('planner', tr('Planer'), tr('Rozpisuje zadanie na kroki.'), tr('jak w rozmowie'))}{engine('reviewer', tr('Recenzent'), tr('Sprawdza wynik i odsyła go do poprawy.'), tr('bez recenzji'))}{number('review_rounds', tr('Rundy recenzji'), 1, 5, tr('Od 1 do 5. Tyle razy praca może wrócić do poprawy.'))}
      </Opts>
      <Opts>
        <Opt group wide name={tr('Silniki dostępne dla agentów')} hint={tr('Agent zleca zadania tylko zaznaczonym.')}><div className="picks">{s.engines.map(e => <label key={e.key} className="check">
          <input type="checkbox" checked={p.engines.includes(e.key)} onChange={ev => allow(e.key, ev.target.checked)} />{e.name}</label>)}</div></Opt>
      </Opts></>,
    () => <Opts>
      {option('fallback_on', tr('Ponawiaj zadania i używaj zapasowych silników'), tr('Najpierw ponowienia na tym samym silniku, potem kolejny z listy.'))}
      <Opt wide name={tr('Kolejność zapasowych')} hint={tr('Silniki lub modele po przecinku, od pierwszego do wypróbowania.')}><input spellCheck={false} value={fallback} placeholder="opencode, qwen, claude" onChange={e => chain(e.target.value)} /></Opt>
      {number('fb_retries', tr('Ponowienia'), 0, 5, tr('Od 0 do 5, po przejściowym błędzie.'))}{number('fb_streak', tr('Próg błędów'), 2, 20, tr('Od 2 do 20. Tyle nieudanych komend z rzędu oznacza zapętlenie.'))}
    </Opts>,
    () => <>
      <Opts title={tr('Dla wszystkich projektów')}>
        <Opt wide name={tr('Globalny OCTO.md')} hint={tr('Dostaje go każdy agent, razem z OCTO.md z katalogu projektu.')}><textarea rows={11} spellCheck={false} value={instructions} placeholder={tr('Odpowiadaj krótko. Przed commitem uruchom testy.')} onChange={e => edit(e.target.value)} /></Opt>
      </Opts>
      <Opts title={tr('Sejf Obsidian')}>
        {option('vault_on', tr('Dołącz instrukcje sejfu'), tr('Agenci szukają w nim wiedzy i dopisują notatki.'))}
        <Opt wide name={tr('Ścieżka do sejfu')}><input spellCheck={false} value={p.vault_path} onChange={e => set({ ...p, vault_path: e.target.value })} /></Opt>
      </Opts></>,
    () => <>
      <Opts>{option('memory_on', tr('Pamiętaj projekty między rozmowami'), tr('Agent dopisuje, jak działa projekt, co ustalono i co zostało do zrobienia. Tryb plan niczego nie zapisuje.'))}</Opts>
      <Opts title={tr('Notatki tego projektu')} now={!!s.memory?.files.length} hint={s.memory?.files.length ? tr('Leżą w folderze .octocode i możesz je edytować.') : s.memory?.project === false ? tr('Ten katalog nie jest projektem, więc nie ma pamięci.') : tr('Pamięć tego projektu jest jeszcze pusta.')}>
        {s.memory?.files.map(f => <details key={f.name} className="memo"><summary><Icon name="ChevronRight" size={14} />{f.name}<em>{tr(`Wpisy: ${f.entries}`)}</em></summary><pre>{f.text}</pre></details>)}
        {!!s.memory?.files.length && <Button icon="Trash2" cls={'edge' + (wipe ? ' error' : '')} tip={tr('Przenieś notatki do kopii w folderze .octocode')} click={() => { if (wipe) act('send', '/pamiec wyczysc tak'); ask(!wipe) }}>{wipe ? tr('Na pewno? Notatki trafią do kopii') : tr('Wyczyść pamięć projektu')}</Button>}
      </Opts></>,
    () => <>
      <Opts title={tr('Poziomy silników')} hint={tr('Misja zaczyna od pierwszego poziomu, a po nieudanym sprawdzeniu przechodzi wyżej. Wpisuj po przecinku stronę, pełną nazwę modelu albo słowo z nazwy.')}>
        {[tr('1. Podstawa'), tr('2. Rozwój'), tr('3. Trudne części i integracja'), tr('4. Recenzja, naprawy, wykończenie')].map((name, i) => { const [n, list, moved] = s.ladder?.[i] || [0, []]; return <Opt key={name} wide name={name}>
          <input spellCheck={false} value={p.mission.levels[i] || ''} onChange={e => plan({ levels: p.mission.levels.map((x, k) => k === i ? e.target.value : x) })} />
          <small>{n ? tr('Teraz dostępne: ') + list.join(', ') + (n > list.length ? tr(` i jeszcze ${n - list.length}`) : '') : tr('Teraz nic tu nie ma, misja weźmie następny wyższy poziom, a gdy go brak, niższy.')}</small>
          {moved?.map(([who, why]) => <small key={who} className="moved"><Icon name="Repeat2" size={12} /><span><b>{who}</b>: {why}</span></small>)}</Opt> })}
        <p>{tr('Pełna nazwa ma pierwszeństwo, potem najniższy pasujący poziom. Silniki spoza listy trafiają na drugi.')}</p>
        <Opt wide name={tr('Nie używaj w misji')} hint={tr('Modele płatne obciążają Twoje konto u dostawcy. Wpisz tu te, których misja ma nie ruszać.')}><input spellCheck={false} value={p.mission.skip} onChange={e => plan({ skip: e.target.value })} /></Opt>
      </Opts>
      <Opts title={tr('Próby')}>
        <Opt name={tr('Próby na zadanie')} hint={tr('Od 1 do 8.')}><input type="number" min={1} max={8} value={p.mission.tries} onChange={e => plan({ tries: Number(e.target.value) })} /></Opt>
        <Opt name={tr('Limit komendy sprawdzającej w sekundach')} hint={tr('Od 10 do 1800.')}><input type="number" min={10} max={1800} value={p.mission.secs} onChange={e => plan({ secs: Number(e.target.value) })} /></Opt>
      </Opts>
      <Opts title={tr('Wyniki silników')}>
        {toggle(tr('Układaj kolejność według wyników'), !!p.mission.ranked, on => plan({ ranked: on }), tr('Działa po 5 sprawdzonych próbach. Poziom zmienia się najwyżej o jeden i tylko przy wyraźnej różnicy. Pełne nazwy i pominięte zostają bez zmian.'))}
        {s.ranking?.length ? <><Ranking rows={s.ranking} /><div className="row wrap"><Button icon="Trash2" cls={'edge' + (forget ? ' error' : '')} tip={tr('Usuń zapisane wyniki silników')} click={() => { if (forget) act('missionForget'); drop(!forget) }}>{forget ? tr('Na pewno? Wyniki znikną na stałe') : tr('Wyczyść wyniki')}</Button><Instant /></div></>
          : <p>{tr('Nie ma jeszcze wyników. Pojawią się po pierwszej misji.')}</p>}
      </Opts></>,
    () => <>
      <Opts title={tr('Sterowanie pulpitem')} hint={tr('Agent robi zrzuty ekranu i może klikać, pisać, przewijać, przeciągać i przytrzymywać klawisze na Twoim prawdziwym pulpicie. Zrzut trafia do modelu razem ze wszystkim, co widać na ekranie.')}>
        <Opt group name={tr('Co agenci mogą')}><div className="seg">{([['off', tr('Nic')], ['look', tr('Tylko patrzeć')], ['full', tr('Patrzeć i sterować')]] as const).map(([k, name]) => <button key={k} type="button" title={name} aria-pressed={(p.desktop || 'off') === k} onClick={() => set({ ...p, desktop: k })}>{name}</button>)}</div></Opt>
        {toggle(tr('Kolorowy kursor agenta'), p.desktop_cursor !== false, on => set({ ...p, desktop_cursor: on }), tr('Agent ma własną strzałkę w swoim kolorze, która płynnie leci do celu. Twoja mysz skacze tam tylko na czas kliknięcia i wraca na miejsce. Po najechaniu na strzałkę widać, kto steruje, na przykład claude-code albo octocode-subagent-deepseek-1. Wyłączone: agent płynnie jeździ Twoją myszą.'))}
        <p>{tr('Gdy ruszysz myszą, agent przerywa działanie. Gdy OctoCode pyta o zgodę na polecenie, klikanie czeka. Na Waylandzie system raz zapyta, czy pozwolić na sterowanie. Pasek nad rozmową pokazuje, kto używa pulpitu, i ma przycisk Zatrzymaj.')}</p>
      </Opts>
      <Opts title={tr('Inni agenci')} hint={tr('Claude Code, Codex, OpenCode i Antigravity dostają te same narzędzia przez serwer MCP octo-pulpit i słuchają tego samego przełącznika. Uruchom polecenie w terminalu.')}><DeskSetup /></Opts></>,
    () => query ? <Opts><Opt group name={tr('Test stron')} hint={tr('Czy strony i OpenCode są gotowe i czy odpowiadają.')}><Button icon="Globe" cls="edge" tip={tr('Otwórz test stron')} click={() => visit(SITES_TAB)}>{tr('Otwórz')}</Button></Opt></Opts> : <SiteTest s={s} act={act} />,
    () => <PhonePane remote={remote} />]

  const screen = (i: number) => { const t = tabs[i], whole = !!query && fits(query, t.name, t.words || ''); return <Query.Provider key={i} value={whole ? '' : query.trim()}><section className="pane" aria-label={t.name}>
    <h3>{t.name}{t.now && <Instant />}</h3>{!query && <p className="lead">{t.hint}</p>}{panes[i]()}</section></Query.Provider> }
  return <div className="shade" onMouseDown={e => { if (e.currentTarget === e.target) close() }}>
    <section className="modal settings" role="dialog" aria-modal aria-label={tr('Ustawienia')} onKeyDown={e => { if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); finder.current?.focus() } }}>
      <header><Icon name="Settings" /><b>{tr('Ustawienia')}</b><i /><Button icon="X" tip={tr('Zamknij ustawienia')} click={close} /></header>
      <div className="tabs"><nav>
        <label className="finder"><Icon name="Search" /><input ref={finder} spellCheck={false} value={query} placeholder={tr('Szukaj opcji…')} aria-label={tr('Szukaj opcji')} onChange={e => { search(e.target.value); pane.current?.scrollTo(0, 0) }}
          onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); search('') } }} />{query ? <Button icon="X" tip={tr('Wyczyść wyszukiwanie')} click={() => { search(''); finder.current?.focus() }} /> : <kbd>Ctrl F</kbd>}</label>
        {menu.map(([title, list]) => <div key={title} className="set">{title && <h4>{title}</h4>}{list.map(i => <button key={i} type="button" title={tabs[i].name} aria-current={i === tab && !query ? 'page' : undefined} className={i === tab && !query ? 'active' : ''} onClick={() => visit(i)}>
          <Icon name={tabs[i].icon} /><span className="ell">{tabs[i].name}</span>{dirty.has(i) && <><i /><span className="dot pending" title={tr('Niezapisane zmiany')} /></>}</button>)}</div>)}</nav>
      <div className={'fields scroll' + (query.trim() ? ' found' : '')} ref={pane}>
        <datalist id="recent">{s.recent.map(x => <option key={x}>{x}</option>)}</datalist>
        <datalist id="models">{s.models.map(x => <option key={x}>{x}</option>)}</datalist>
        <datalist id="engines">{[...s.engines.map(e => e.key), ...s.models].map(x => <option key={x}>{x}</option>)}</datalist>
        {query.trim() ? <>{menu.flatMap(([, list]) => list).map(screen)}<p className="nothing">{tr('Żadna opcja nie pasuje. Spróbuj innego słowa.')}</p></> : screen(tab)}
      </div></div>
      <footer><small role="status">{dirty.size ? <><span className="dot pending" />{tr('Niezapisane zmiany: ')}{[...dirty].map(i => tabs[i].name).join(', ')}</> : tabs[tab].now && !query ? tr('Ta zakładka działa od razu, bez zapisywania.') : tr('Zmiany zadziałają po zapisaniu.')}</small><i />
        <Button icon="X" cls="edge" tip={dirty.size ? tr('Anuluj zmiany') : tr('Zamknij ustawienia')} click={close}>{dirty.size ? tr('Anuluj') : tr('Zamknij')}</Button><Button icon="Save" tip={tr('Zapisz ustawienia')} cls="primary" disabled={!dirty.size} click={save}>{tr('Zapisz')}</Button></footer>
    </section>
  </div>
}
