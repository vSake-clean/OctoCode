import { useState } from 'react'
import { Button, Icon } from './widgets'
import type { State, Action, Config } from './types'

export function Settings({ s, act, close, notes, saveNotes }: { s: State, act: Action, close: () => void, notes: string, saveNotes: (v: string) => void }) {
  const [p, set] = useState({ ...s.config }), [model, setModel] = useState(s.model), [cwd, setCwd] = useState(s.cwd)
  const [fallback, chain] = useState(p.fallback.join(', ')), [instructions, edit] = useState(notes)
  const field = (k: keyof Config, label: string, min?: number, max?: number) => <label>{label}
    <input type={min == null ? 'text' : 'number'} value={String(p[k])} min={min} max={max} list={['planner', 'reviewer', 'sub_engine'].includes(k) ? 'engines' : undefined}
      onChange={e => set({ ...p, [k]: min == null ? e.target.value : Number(e.target.value) })} />
  </label>
  const toggle = (k: keyof Config, label: string) => <label className="check"><input type="checkbox" checked={!!p[k]} onChange={e => set({ ...p, [k]: e.target.checked })} />{label}</label>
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
      <div className="fields scroll">
        <label>Katalog roboczy<div className="row"><input autoFocus value={cwd} onChange={e => setCwd(e.target.value)} list="recent" />
          <Button icon="FolderOpen" tip="Wybierz folder" click={async () => { const [f] = await window.octo.pick(true); if (f) setCwd(f) }} /></div></label>
        <datalist id="recent">{s.recent.map(x => <option key={x}>{x}</option>)}</datalist>
        <label>Model OpenCode<input placeholder="Domyślny model CLI" list="models" value={model} onChange={e => setModel(e.target.value)} /></label>
        <datalist id="models">{s.models.map(x => <option key={x}>{x}</option>)}</datalist>
        <datalist id="engines">{[...s.engines.map(e => e.key), ...s.models].map(x => <option key={x}>{x}</option>)}</datalist>
        {toggle('show_thinking', 'Pokaż rozumowanie OpenCode')}
        {toggle('approve', 'Pytaj przed uruchomieniem poleceń z czatów WWW')}
        <p>OpenCode sam zarządza narzędziami CLI. Tryb build korzysta z uprawnień automatycznych. Tryb plan służy do analizy.</p>
        <details><summary>Agenci i orkiestracja</summary>
          {field('max_agents', 'Równoległe zadania', 1, 50)}
          {field('sub_engine', 'Silnik subagentów (puste = jak w rozmowie)')}
          {field('planner', 'Planer')}{field('reviewer', 'Recenzent (puste = bez recenzji)')}{field('review_rounds', 'Rundy recenzji', 1, 5)}
          <p>Silniki dostępne dla agentów</p>
          <div className="row wrap">{s.engines.map(e => <label key={e.key} className="check">
            <input type="checkbox" checked={p.engines.includes(e.key)} onChange={ev => set({ ...p, engines: ev.target.checked ? [...p.engines, e.key] : p.engines.filter(x => x !== e.key) })} />{e.name}
          </label>)}</div>
        </details>
        <details><summary>Zmiana silnika po błędach</summary>
          {toggle('fallback_on', 'Ponawiaj zadania i używaj zapasowych silników')}
          <label>Kolejność silników lub modeli, oddziel przecinkami<input value={fallback} placeholder="opencode, qwen, claude" onChange={e => chain(e.target.value)} /></label>
          {field('fb_retries', 'Ponowienia', 0, 5)}{field('fb_streak', 'Próg błędów', 2, 20)}
        </details>
        <details><summary>Instrukcje i Obsidian</summary>
          <label>Globalny OCTO.md<textarea rows={7} value={instructions} onChange={e => edit(e.target.value)} /></label>
          {toggle('vault_on', 'Dołącz instrukcje sejfu')}{field('vault_path', 'Ścieżka do sejfu')}
        </details>
      </div>
      <footer><Button icon="X" tip="Anuluj zmiany" click={close}>Anuluj</Button><Button icon="Save" tip="Zapisz ustawienia" cls="primary" click={save}>Zapisz</Button></footer>
    </section>
  </div>
}
