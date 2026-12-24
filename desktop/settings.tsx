import { useState } from 'react'
import { Button, Icon, type Glyph } from './widgets'
import { SiteTest } from './sites'
import type { State, Action, Config, Rank } from './types'

const themes: [string, string][] = [['auto', 'Jak w systemie'], ['light', 'Jasny'], ['dark', 'Ciemny']]
export const accents: [string, string, string][] = [['violet', 'Fiolet Octo', '#7d57ea'], ['blue', 'Niebieski', '#2f6fe4'], ['teal', 'Morski', '#0b7f8c'], ['green', 'Zielony', '#12805a'], ['orange', 'Pomarańczowy', '#b9530d'], ['pink', 'Różowy', '#c93f86']]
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
const tabs: [string, Glyph][] = [['Ogólne', 'SlidersHorizontal'], ['Wygląd', 'Sparkles'], ['Agenci', 'Bot'], ['Silniki zapasowe', 'RotateCcw'], ['Instrukcje', 'FileText'], ['Pamięć', 'Brain'], ['Misja', 'Workflow'], ['Silniki', 'Globe']]
/** Zakładka z testem stron, otwierana też przez /test-stron. */
export const SITES_TAB = tabs.length - 1

const span = (s: number | null) => s == null ? '–' : s < 60 ? s + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1).replace('.', ',') + ' h'
/** Jak silniki wypadają w misjach. Ocena to dolna granica przedziału, więc kilka prób daje niską. */
export const Ranking = ({ rows }: { rows: Rank[] }) => <div className="rank"><div className="table"><table>
  <thead><tr><th>Silnik i poziom</th><th title="Ostrożna ocena: tyle prób silnik zalicza co najmniej, z pewnością 95%">Ocena</th><th title="Zaliczone za pierwszym razem">Od razu</th><th title="Zaliczone po wcześniejszych nieudanych próbach">Poprawione</th><th title="Próby, które nie przeszły sprawdzenia">Nieudane</th><th title="Brak odpowiedzi albo wyczerpany limit, nie wpływa na ocenę">Awarie</th><th title="Średni czas próby razem ze sprawdzeniem i czekaniem na zgody">Czas</th></tr></thead>
  <tbody>{rows.map(r => <tr key={r.engine + r.level}><td><b>{r.engine}</b><small>{r.level}</small></td><td>{r.score == null ? '–' : r.score + '%'}</td><td>{r.first}</td><td>{r.fixed}</td><td>{r.failed}</td><td>{r.crashes}</td><td>{span(r.secs)}</td></tr>)}</tbody></table></div>
  <small>Liczą się tylko próby sprawdzone komendą i plany. Ocena jest ostrożna: im mniej prób, tym niższa.</small></div>

export function Settings({ s, act, close, notes, saveNotes, gallery, start = 0 }: { start?: number, gallery: () => void, s: State, act: Action, close: () => void, notes: string, saveNotes: (v: string) => void }) {
  const [p, set] = useState({ ...s.config }), [model, setModel] = useState(s.model), [cwd, setCwd] = useState(s.cwd)
  const [fallback, chain] = useState(p.fallback.join(', ')), [instructions, edit] = useState(notes)
  const [tab, show] = useState(start), [wipe, ask] = useState(false), [forget, drop] = useState(false), [, redraw] = useState(0)
  const look = (key: string, value: string) => { localStorage.setItem(key, value); applyLook(); applyTheme(); redraw(n => n + 1) }, has = (key: string, or: string) => localStorage.getItem(key) || or
  const field = (k: keyof Config, label: string, min?: number, max?: number) => <label>{label}
    <input spellCheck={false} type={min == null ? 'text' : 'number'} value={String(p[k])} min={min} max={max} list={['planner', 'reviewer', 'sub_engine'].includes(k) ? 'engines' : undefined}
      onChange={e => set({ ...p, [k]: min == null ? e.target.value : Number(e.target.value) })} />
  </label>
  const toggle = (k: keyof Config, label: string) => <label className="check"><input type="checkbox" checked={!!p[k]} onChange={e => set({ ...p, [k]: e.target.checked })} />{label}</label>
  const plan = (v: Partial<Config['mission']>) => set({ ...p, mission: { ...p.mission, ...v } })
  function save() {
    act('configure', '', undefined, { ...p, fallback: fallback.split(',').map(x => x.trim()).filter(Boolean) })
    if (model !== s.model) act('model', model)
    if (notes !== instructions) { act('instructions', instructions); saveNotes(instructions) }
    if (cwd !== s.cwd) act('send', '/cwd ' + cwd)
    close()
  }
  return <div className="shade" onMouseDown={e => { if (e.currentTarget === e.target) close() }}>
    <section className="modal" role="dialog" aria-modal aria-label="Ustawienia">
      <header><Icon name="Settings" /><b>Ustawienia</b><i /><Button icon="X" tip="Zamknij ustawienia" click={close} /></header>
      <div className="tabs"><nav>{tabs.map(([name, icon], i) => <Button key={name} icon={icon} cls={i === tab ? 'active' : ''} tip={name} click={() => show(i)}>{name}</Button>)}</nav>
      <div className="fields scroll">
        {tab === 0 && <>
        <label>Katalog roboczy<div className="row"><input autoFocus spellCheck={false} value={cwd} onChange={e => setCwd(e.target.value)} list="recent" />
          <Button icon="FolderOpen" tip="Wybierz folder" click={async () => { const [f] = await window.octo.pick(true); if (f) setCwd(f) }} /></div></label>
        <datalist id="recent">{s.recent.map(x => <option key={x}>{x}</option>)}</datalist>
        <label>Model OpenCode<input spellCheck={false} placeholder="Domyślny model CLI" list="models" value={model} onChange={e => setModel(e.target.value)} /></label>
        <datalist id="models">{s.models.map(x => <option key={x}>{x}</option>)}</datalist>
        {toggle('show_thinking', 'Pokaż rozumowanie OpenCode')}
        {toggle('approve', 'Pytaj przed uruchomieniem poleceń z czatów WWW')}
        <p>OpenCode sam zarządza narzędziami CLI. Tryb build korzysta z uprawnień automatycznych. Tryb plan służy do analizy.</p>
        </>}
        <datalist id="engines">{[...s.engines.map(e => e.key), ...s.models].map(x => <option key={x}>{x}</option>)}</datalist>
        {tab === 1 && <>
          <label>Motyw<select value={has('theme', 'auto')} onChange={e => look('theme', e.target.value)}>{themes.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
          <p>Kolor akcentu</p>
          <div className="row wrap swatches">{accents.map(([k, name, color]) => <button key={k} type="button" title={name} aria-label={name} aria-pressed={has('accent', 'violet') === k} style={{ background: color }} onClick={() => look('accent', k)}>{has('accent', 'violet') === k && <Icon name="Check" />}</button>)}</div>
          <label>Wielkość interfejsu<div className="row"><Button icon="ChevronDown" tip="Zmniejsz" click={() => { zoom(-.1); redraw(n => n + 1) }}>Mniejszy</Button><b>{Math.round(Number(has('zoom', '1')) * 100)}%</b><Button icon="Plus" tip="Powiększ" click={() => { zoom(.1); redraw(n => n + 1) }}>Większy</Button></div></label>
          <label>Octo odgrywa scenki<select value={has('octo', 'normal')} onChange={e => look('octo', e.target.value)}><option value="often">Często</option><option value="normal">Od czasu do czasu</option><option value="off">Tylko po kliknięciu</option></select></label>
          <label className="check"><input type="checkbox" checked={has('motion', 'on') === 'on'} onChange={e => look('motion', e.target.checked ? 'on' : 'off')} />Animacje w całym oknie</label>
          <Button icon="Smile" tip="Obejrzyj scenki Octo" click={() => { close(); gallery() }}>Obejrzyj wszystkie scenki Octo</Button>
          <p>Zmiany wyglądu działają od razu.</p>
        </>}
        {tab === 2 && <>
          {field('max_agents', 'Równoległe zadania', 1, 50)}
          {field('sub_engine', 'Silnik subagentów (puste = jak w rozmowie)')}
          {field('planner', 'Planer')}{field('reviewer', 'Recenzent (puste = bez recenzji)')}{field('review_rounds', 'Rundy recenzji', 1, 5)}
          <p>Silniki dostępne dla agentów</p>
          <div className="row wrap">{s.engines.map(e => <label key={e.key} className="check">
            <input type="checkbox" checked={p.engines.includes(e.key)} onChange={ev => set({ ...p, engines: ev.target.checked ? [...p.engines, e.key] : p.engines.filter(x => x !== e.key) })} />{e.name}
          </label>)}</div>
        </>}
        {tab === 3 && <>
          {toggle('fallback_on', 'Ponawiaj zadania i używaj zapasowych silników')}
          <label>Kolejność silników lub modeli, oddziel przecinkami<input value={fallback} placeholder="opencode, qwen, claude" onChange={e => chain(e.target.value)} /></label>
          {field('fb_retries', 'Ponowienia', 0, 5)}{field('fb_streak', 'Próg błędów', 2, 20)}
        </>}
        {tab === 4 && <>
          <label>Globalny OCTO.md<textarea rows={12} value={instructions} onChange={e => edit(e.target.value)} /></label>
          {toggle('vault_on', 'Dołącz instrukcje sejfu')}{field('vault_path', 'Ścieżka do sejfu')}
        </>}
        {tab === 6 && <>
          <p>Misja zaczyna od pierwszego poziomu, a po nieudanym sprawdzeniu przechodzi wyżej. Wpisz po przecinku nazwę strony, pełną nazwę modelu albo słowo z jego nazwy. Pełna nazwa ma pierwszeństwo, potem najniższy pasujący poziom. Reszta trafia na drugi.</p>
          {['1. Podstawa', '2. Rozwój', '3. Trudne części i integracja', '4. Recenzja, naprawy, wykończenie'].map((name, i) => { const [n, list, moved] = s.ladder?.[i] || [0, []]; return <label key={name}>{name}
            <input spellCheck={false} value={p.mission.levels[i] || ''} onChange={e => plan({ levels: p.mission.levels.map((x, k) => k === i ? e.target.value : x) })} />
            <small>{n ? 'Teraz dostępne: ' + list.join(', ') + (n > list.length ? ' i jeszcze ' + (n - list.length) : '') : 'Teraz nic tu nie ma, misja weźmie następny wyższy poziom, a gdy go brak, niższy.'}</small>
            {moved?.map(([who, why]) => <small key={who} className="moved"><Icon name="Repeat2" size={12} /><span><b>{who}</b>: {why}</span></small>)}</label> })}
          <label>Nie używaj w misji<input spellCheck={false} value={p.mission.skip} onChange={e => plan({ skip: e.target.value })} /><small>Modele płatne obciążają Twoje konto u dostawcy. Wpisz tu te, których misja ma nie ruszać.</small></label>
          <label className="check"><input type="checkbox" checked={!!p.mission.ranked} onChange={e => plan({ ranked: e.target.checked })} />Układaj kolejność według wyników</label>
          <p>Wyniki zmieniają kolejność w poziomie po 5 sprawdzonych próbach, a poziom najwyżej o jeden i dopiero przy wyraźnej przewadze lub słabości. Silniki wpisane przez Ciebie pełną nazwą i lista pominiętych zostają bez zmian.</p>
          {s.ranking?.length ? <><Ranking rows={s.ranking} /><Button icon="Trash2" tip="Usuń zapisane wyniki silników" click={() => { if (forget) act('missionForget'); drop(!forget) }}>{forget ? 'Na pewno? Wyniki znikną na stałe' : 'Wyczyść wyniki'}</Button></>
            : <p>Nie ma jeszcze wyników. Pojawią się po pierwszej misji.</p>}
          <label>Próby na zadanie<input type="number" min={1} max={8} value={p.mission.tries} onChange={e => plan({ tries: Number(e.target.value) })} /></label>
          <label>Limit komendy sprawdzającej w sekundach<input type="number" min={10} max={1800} value={p.mission.secs} onChange={e => plan({ secs: Number(e.target.value) })} /></label>
        </>}
        {tab === 5 && <>
          {toggle('memory_on', 'Pamiętaj projekty między rozmowami')}
          <p>Agent sam dopisuje, jak działa projekt, co ustalono i co zostało do zrobienia. Notatki leżą w folderze .octocode i możesz je edytować. Tryb plan niczego nie zapisuje.</p>
          {s.memory?.files.map(f => <details key={f.name} className="memo"><summary><Icon name="ChevronRight" size={14} />{f.name}<em>{f.entries}</em></summary><pre>{f.text}</pre></details>)}
          {!s.memory?.files.length ? <p>{s.memory?.project === false ? 'Ten katalog nie jest projektem, więc nie ma pamięci.' : 'Pamięć tego projektu jest jeszcze pusta.'}</p>
            : <Button icon="Trash2" tip="Przenieś notatki do kopii w folderze .octocode" click={() => { if (wipe) act('send', '/pamiec wyczysc tak'); ask(!wipe) }}>{wipe ? 'Na pewno? Notatki trafią do kopii' : 'Wyczyść pamięć projektu'}</Button>}
        </>}
        {tab === SITES_TAB && <SiteTest s={s} act={act} />}
      </div></div>
      <footer><Button icon="X" tip="Anuluj zmiany" click={close}>Anuluj</Button><Button icon="Save" tip="Zapisz ustawienia" cls="primary" click={save}>Zapisz</Button></footer>
    </section>
  </div>
}
