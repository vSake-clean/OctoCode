import { useState } from 'react'
import { Icon, statuses } from './widgets'
import type { Todo } from './types'
import { tr } from './lang'

const marks: Record<string, string> = { completed: '✓', running: '●', pending: '○', cancelled: '–', error: '!' }
export function Mark({ status }: { status: string }) {
  return <span className={'state ' + status} role="img" aria-label={statuses[status] || status}>{marks[status] || '○'}</span>
}
/** Narzędzia listy zadań nie pokazują się w wiadomości, bo ich wynik widać na liście. */
export const isTodo = (name: string) => /^todo_?(write|read)$/i.test(name)

/** Jedna aktualna lista zadań rozmowy: blok ```todo z czatu WWW albo todowrite z OpenCode. */
export function TodoList({ items }: { items: Todo[] }) {
  const [open, show] = useState(true)
  const done = items.filter(t => t.status === 'completed').length, now = items.find(t => t.status === 'running')
  return <section className="todo" aria-label={tr('Lista zadań')}>
    <button type="button" title={open ? tr('Zwiń listę zadań') : tr('Pokaż listę zadań')} aria-expanded={open} onClick={() => show(!open)}>
      <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={14} /><b>{tr('Lista zadań')}</b><span className="ell">{!open && now?.text}</span><small>{done}/{items.length}</small></button>
    {open && <ol className="scroll">{items.map((t, i) => <li key={i} className={t.status}><Mark status={t.status} /><span>{t.text}</span></li>)}</ol>}
  </section>
}
