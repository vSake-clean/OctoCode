import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon, type Glyph } from './widgets'
import { Octo } from './octo'
import { ACTS } from './octo-acts'
import { tr } from './lang'

export type Entry = { group: string, name: string, hint?: string, icon: Glyph, run: () => void }
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l')

/** Paleta poleceń: sesje, pluginy, komendy i ustawienia w jednym polu. */
export function Palette({ entries, close }: { entries: Entry[], close: () => void }) {
  const [query, type] = useState(''), [at, move] = useState(0), box = useRef<HTMLDivElement>(null)
  const found = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    const score = (e: Entry) => { const n = fold(e.name), all = n + ' ' + fold((e.hint || '') + ' ' + e.group); return !words.every(w => all.includes(w)) ? -1 : words.length && n.startsWith(words[0]) ? 2 : words.every(w => n.includes(w)) ? 1 : 0 }
    return entries.map(e => [e, score(e)] as const).filter(x => x[1] >= 0).sort((a, b) => b[1] - a[1]).slice(0, 60).map(x => x[0])
  }, [entries, query])
  const index = Math.min(at, found.length - 1), pick = (e?: Entry) => { if (e) { close(); e.run() } }
  useEffect(() => { box.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }) }, [index, query])
  return <div className="shade top" onMouseDown={e => { if (e.currentTarget === e.target) close() }}>
    <section className="palette" role="dialog" aria-modal aria-label={tr('Paleta poleceń')}>
      <label className="finder"><Icon name="Search" /><input autoFocus value={query} placeholder={tr('Czego szukasz?')} aria-label={tr('Szukaj polecenia')} onChange={e => { type(e.target.value); move(0) }} onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) move((index + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length) }
        else if (e.key === 'Enter') { e.preventDefault(); pick(found[index]) }
      }} /><kbd>Esc</kbd></label>
      <div className="scroll" ref={box}>{found.map((e, i) => <button key={e.group + e.name + i} className={i === index ? 'selected' : ''} title={e.name} onMouseMove={() => i !== index && move(i)} onClick={() => pick(e)}>
        <Icon name={e.icon} /><span className="ell">{e.name}</span>{e.hint && <small className="ell">{e.hint}</small>}<i /><small>{e.group}</small></button>)}
        {!found.length && <p>{tr('Nic nie znalazłem.')}</p>}</div>
    </section>
  </div>
}

export type Note = { id: number, text: string, icon: Glyph, run?: () => void }
export function Toasts({ list, drop }: { list: Note[], drop: (id: number) => void }) {
  return <div className="toasts" role="status">{list.map(n => <button key={n.id} title={n.run ? tr('Otwórz') : tr('Zamknij')} onClick={() => { drop(n.id); n.run?.() }}><Icon name={n.icon} /><span>{n.text}</span></button>)}</div>
}

/** Uchwyt do zmiany szerokości panelu. Działa też strzałkami, podwójne kliknięcie przywraca domyślną. */
export function Grip({ side }: { side: 'left' | 'right' }) {
  const key = '--' + side, [min, max] = side === 'left' ? [200, 440] : [280, 900]
  const set = (w: number | null) => {
    const px = w == null ? '' : Math.round(Math.min(max, Math.max(min, w))) + 'px'
    px ? document.documentElement.style.setProperty(key, px) : document.documentElement.style.removeProperty(key)
    px ? localStorage.setItem(key, px) : localStorage.removeItem(key)
  }
  const width = (el: Element) => (side === 'left' ? el.previousElementSibling : el.nextElementSibling)!.getBoundingClientRect().width
  return <div className="grip" role="separator" aria-orientation="vertical" aria-label={tr('Szerokość panelu')} tabIndex={0} title={tr('Przeciągnij, żeby zmienić szerokość')}
    onDoubleClick={() => set(null)}
    onKeyDown={e => { const d = e.key === 'ArrowLeft' ? -20 : e.key === 'ArrowRight' ? 20 : 0; if (d) { e.preventDefault(); set(width(e.currentTarget) + (side === 'left' ? d : -d)) } }}
    onPointerDown={e => {
      const el = e.currentTarget, from = e.clientX, was = width(el)
      el.setPointerCapture(e.pointerId)
      el.onpointermove = m => set(was + (side === 'left' ? m.clientX - from : from - m.clientX))
      el.onpointerup = el.onpointercancel = () => { el.onpointermove = null }
    }} />
}

export function Elapsed(): ReactNode {
  const [from] = useState(Date.now), [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [])
  const s = Math.floor((Date.now() - from) / 1000)
  return <small className="elapsed">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</small>
}

/** Galeria scenek Octo. */
export function Gallery({ agent }: { agent: string }) {
  const [id, show] = useState(ACTS[0].id), act = ACTS.find(a => a.id === id)!
  return <div className="scroll page"><div className="column broad gallery">
    <div className="card podium"><Octo key={id} agent={agent} busy={false} error={false} cell={12} show={id} title={tr(act.name)} /><h1>{tr(act.name)}</h1>
      <p>{tr('Octo odgrywa scenki sam, gdy nic się nie dzieje, i dobiera je do pracy agenta. Możesz go też kliknąć.')}</p></div>
    <div>{[...new Set(ACTS.map(a => a.group))].map(g => <section key={g}><h4>{tr(g)} · {ACTS.filter(a => a.group === g).length}</h4>
      <div className="acts-grid">{ACTS.filter(a => a.group === g).map(a => <button key={a.id} className={a.id === id ? 'on' : ''} title={tr('Pokaż: ') + tr(a.name)} onClick={() => { show(a.id); document.querySelector('.podium')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }}>
        <Octo agent={agent} busy={false} error={false} cell={5} show={a.id} still title={tr(a.name)} /><span>{tr(a.name)}</span></button>)}</div></section>)}</div>
  </div></div>
}
