import { useState } from 'react'
import { Button, Icon, type Glyph } from './widgets'
import { SiteTest } from './sites'
import type { State, Action, Config, Rank } from './types'
import { setLang, tr } from './lang'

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
const tabs: [string, Glyph][] = [[tr('Ogólne'), 'SlidersHorizontal'], [tr('Wygląd'), 'Sparkles'], [tr('Agenci'), 'Bot'], [tr('Silniki zapasowe'), 'RotateCcw'], [tr('Instrukcje'), 'FileText'], [tr('Pamięć'), 'Brain'], [tr('Misja'), 'Workflow'], [tr('Silniki'), 'Globe']]
/** Zakładka z testem stron, otwierana też przez /test-stron. */
export const SITES_TAB = tabs.length - 1

const span = (s: number | null) => s == null ? '–' : s < 60 ? s + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1).replace('.', ',') + ' h'
/** Jak silniki wypadają w misjach. Ocena to dolna granica przedziału, więc kilka prób daje niską. */
export const Ranking = ({ rows }: { rows: Rank[] }) => <div className="rank"><div className="table"><table>
  <thead><tr><th>{tr('Silnik i poziom')}</th><th title={tr('Ostrożna ocena: tyle prób silnik zalicza co najmniej, z pewnością 95%')}>{tr('Ocena')}</th><th title={tr('Zaliczone za pierwszym razem')}>{tr('Od razu')}</th><th title={tr('Zaliczone po wcześniejszych nieudanych próbach')}>{tr('Poprawione')}</th><th title={tr('Próby, które nie przeszły sprawdzenia')}>{tr('Nieudane')}</th><th title={tr('Brak odpowiedzi albo wyczerpany limit, nie wpływa na ocenę')}>{tr('Awarie')}</th><th title={tr('Średni czas próby razem ze sprawdzeniem i czekaniem na zgody')}>{tr('Czas')}</th></tr></thead>
  <tbody>{rows.map(r => <tr key={r.engine + r.level}><td><b>{r.engine}</b><small>{r.level}</small></td><td>{r.score == null ? '–' : r.score + '%'}</td><td>{r.first}</td><td>{r.fixed}</td><td>{r.failed}</td><td>{r.crashes}</td><td>{span(r.secs)}</td></tr>)}</tbody></table></div>
  <small>{tr('Liczą się tylko próby sprawdzone komendą i plany. Ocena jest ostrożna: im mniej prób, tym niższa.')}</small></div>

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
    <section className="modal" role="dialog" aria-modal aria-label={tr('Ustawienia')}>
      <header><Icon name="Settings" /><b>{tr('Ustawienia')}</b><i /><Button icon="X" tip={tr('Zamknij ustawienia')} click={close} /></header>
      <div className="tabs"><nav>{tabs.map(([name, icon], i) => <Button key={name} icon={icon} cls={i === tab ? 'active' : ''} tip={name} click={() => show(i)}>{name}</Button>)}</nav>
      <div className="fields scroll">
        {tab === 0 && <>
        <label>{tr('Katalog roboczy')}<div className="row"><input autoFocus spellCheck={false} value={cwd} onChange={e => setCwd(e.target.value)} list="recent" />
          <Button icon="FolderOpen" tip={tr('Wybierz folder')} click={async () => { const [f] = await window.octo.pick(true); if (f) setCwd(f) }} /></div></label>
        <datalist id="recent">{s.recent.map(x => <option key={x}>{x}</option>)}</datalist>
        <label>{tr('Model OpenCode')}<input spellCheck={false} placeholder={tr('Domyślny model CLI')} list="models" value={model} onChange={e => setModel(e.target.value)} /></label>
        <datalist id="models">{s.models.map(x => <option key={x}>{x}</option>)}</datalist>
        {toggle('show_thinking', tr('Pokaż rozumowanie OpenCode'))}
        {toggle('approve', tr('Pytaj przed uruchomieniem poleceń z czatów WWW'))}
        <p>{tr('OpenCode sam zarządza narzędziami CLI. Tryb build korzysta z uprawnień automatycznych. Tryb plan służy do analizy.')}</p>
        </>}
        <datalist id="engines">{[...s.engines.map(e => e.key), ...s.models].map(x => <option key={x}>{x}</option>)}</datalist>
        {tab === 1 && <>
          <label>{tr('Motyw')}<select value={has('theme', 'auto')} onChange={e => look('theme', e.target.value)}>{themes.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
          <p>{tr('Kolor akcentu')}</p>
          <div className="row wrap swatches">{accents.map(([k, name, color]) => <button key={k} type="button" title={name} aria-label={name} aria-pressed={has('accent', 'violet') === k} style={{ background: color }} onClick={() => look('accent', k)}>{has('accent', 'violet') === k && <Icon name="Check" />}</button>)}</div>
          <label>{tr('Wielkość interfejsu')}<div className="row"><Button icon="ChevronDown" tip={tr('Zmniejsz')} click={() => { zoom(-.1); redraw(n => n + 1) }}>{tr('Mniejszy')}</Button><b>{Math.round(Number(has('zoom', '1')) * 100)}%</b><Button icon="Plus" tip={tr('Powiększ')} click={() => { zoom(.1); redraw(n => n + 1) }}>{tr('Większy')}</Button></div></label>
          <label>{tr('Octo odgrywa scenki')}<select value={has('octo', 'normal')} onChange={e => look('octo', e.target.value)}><option value="often">{tr('Często')}</option><option value="normal">{tr('Od czasu do czasu')}</option><option value="off">{tr('Tylko po kliknięciu')}</option></select></label>
          <label>{tr('Język')}<select value={has('lang', 'auto')} onChange={e => setLang(e.target.value)}><option value="auto">{tr('Jak w systemie')}</option><option value="pl">Polski</option><option value="en">English</option></select><small>{tr('Język zmienia się od razu. Agenci odpowiadają w języku, w którym do nich piszesz.')}</small></label>
          <label className="check"><input type="checkbox" checked={has('motion', 'on') === 'on'} onChange={e => look('motion', e.target.checked ? 'on' : 'off')} />{tr('Animacje w całym oknie')}</label>
          <Button icon="Smile" tip={tr('Obejrzyj scenki Octo')} click={() => { close(); gallery() }}>{tr('Obejrzyj wszystkie scenki Octo')}</Button>
          <p>{tr('Zmiany wyglądu działają od razu.')}</p>
        </>}
        {tab === 2 && <>
          {field('max_agents', tr('Równoległe zadania'), 1, 50)}
          {field('sub_engine', tr('Silnik subagentów (puste = jak w rozmowie)'))}
          {field('planner', tr('Planer'))}{field('reviewer', tr('Recenzent (puste = bez recenzji)'))}{field('review_rounds', tr('Rundy recenzji'), 1, 5)}
          <p>{tr('Silniki dostępne dla agentów')}</p>
          <div className="row wrap">{s.engines.map(e => <label key={e.key} className="check">
            <input type="checkbox" checked={p.engines.includes(e.key)} onChange={ev => set({ ...p, engines: ev.target.checked ? [...p.engines, e.key] : p.engines.filter(x => x !== e.key) })} />{e.name}
          </label>)}</div>
        </>}
        {tab === 3 && <>
          {toggle('fallback_on', tr('Ponawiaj zadania i używaj zapasowych silników'))}
          <label>{tr('Kolejność silników lub modeli, oddziel przecinkami')}<input value={fallback} placeholder="opencode, qwen, claude" onChange={e => chain(e.target.value)} /></label>
          {field('fb_retries', tr('Ponowienia'), 0, 5)}{field('fb_streak', tr('Próg błędów'), 2, 20)}
        </>}
        {tab === 4 && <>
          <label>{tr('Globalny OCTO.md')}<textarea rows={12} value={instructions} onChange={e => edit(e.target.value)} /></label>
          {toggle('vault_on', tr('Dołącz instrukcje sejfu'))}{field('vault_path', tr('Ścieżka do sejfu'))}
        </>}
        {tab === 6 && <>
          <p>{tr('Misja zaczyna od pierwszego poziomu, a po nieudanym sprawdzeniu przechodzi wyżej. Wpisz po przecinku nazwę strony, pełną nazwę modelu albo słowo z jego nazwy. Pełna nazwa ma pierwszeństwo, potem najniższy pasujący poziom. Reszta trafia na drugi.')}</p>
          {['1. Podstawa', tr('2. Rozwój'), tr('3. Trudne części i integracja'), tr('4. Recenzja, naprawy, wykończenie')].map((name, i) => { const [n, list, moved] = s.ladder?.[i] || [0, []]; return <label key={name}>{name}
            <input spellCheck={false} value={p.mission.levels[i] || ''} onChange={e => plan({ levels: p.mission.levels.map((x, k) => k === i ? e.target.value : x) })} />
            <small>{n ? tr('Teraz dostępne: ') + list.join(', ') + (n > list.length ? tr(' i jeszcze ') + (n - list.length) : '') : tr('Teraz nic tu nie ma, misja weźmie następny wyższy poziom, a gdy go brak, niższy.')}</small>
            {moved?.map(([who, why]) => <small key={who} className="moved"><Icon name="Repeat2" size={12} /><span><b>{who}</b>: {why}</span></small>)}</label> })}
          <label>{tr('Nie używaj w misji')}<input spellCheck={false} value={p.mission.skip} onChange={e => plan({ skip: e.target.value })} /><small>{tr('Modele płatne obciążają Twoje konto u dostawcy. Wpisz tu te, których misja ma nie ruszać.')}</small></label>
          <label className="check"><input type="checkbox" checked={!!p.mission.ranked} onChange={e => plan({ ranked: e.target.checked })} />{tr('Układaj kolejność według wyników')}</label>
          <p>{tr('Wyniki zmieniają kolejność w poziomie po 5 sprawdzonych próbach, a poziom najwyżej o jeden i dopiero przy wyraźnej przewadze lub słabości. Silniki wpisane przez Ciebie pełną nazwą i lista pominiętych zostają bez zmian.')}</p>
          {s.ranking?.length ? <><Ranking rows={s.ranking} /><Button icon="Trash2" tip={tr('Usuń zapisane wyniki silników')} click={() => { if (forget) act('missionForget'); drop(!forget) }}>{forget ? tr('Na pewno? Wyniki znikną na stałe') : tr('Wyczyść wyniki')}</Button></>
            : <p>{tr('Nie ma jeszcze wyników. Pojawią się po pierwszej misji.')}</p>}
          <label>{tr('Próby na zadanie')}<input type="number" min={1} max={8} value={p.mission.tries} onChange={e => plan({ tries: Number(e.target.value) })} /></label>
          <label>{tr('Limit komendy sprawdzającej w sekundach')}<input type="number" min={10} max={1800} value={p.mission.secs} onChange={e => plan({ secs: Number(e.target.value) })} /></label>
        </>}
        {tab === 5 && <>
          {toggle('memory_on', tr('Pamiętaj projekty między rozmowami'))}
          <p>{tr('Agent sam dopisuje, jak działa projekt, co ustalono i co zostało do zrobienia. Notatki leżą w folderze .octocode i możesz je edytować. Tryb plan niczego nie zapisuje.')}</p>
          {s.memory?.files.map(f => <details key={f.name} className="memo"><summary><Icon name="ChevronRight" size={14} />{f.name}<em>{f.entries}</em></summary><pre>{f.text}</pre></details>)}
          {!s.memory?.files.length ? <p>{s.memory?.project === false ? tr('Ten katalog nie jest projektem, więc nie ma pamięci.') : tr('Pamięć tego projektu jest jeszcze pusta.')}</p>
            : <Button icon="Trash2" tip={tr('Przenieś notatki do kopii w folderze .octocode')} click={() => { if (wipe) act('send', '/pamiec wyczysc tak'); ask(!wipe) }}>{wipe ? tr('Na pewno? Notatki trafią do kopii') : tr('Wyczyść pamięć projektu')}</Button>}
        </>}
        {tab === SITES_TAB && <SiteTest s={s} act={act} />}
      </div></div>
      <footer><Button icon="X" tip={tr('Anuluj zmiany')} click={close}>{tr('Anuluj')}</Button><Button icon="Save" tip={tr('Zapisz ustawienia')} cls="primary" click={save}>{tr('Zapisz')}</Button></footer>
    </section>
  </div>
}
