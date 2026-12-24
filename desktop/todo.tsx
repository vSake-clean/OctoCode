import { useState, type ReactNode } from 'react'
import { Button, Icon, statuses } from './widgets'
import type { Todo } from './types'
import { tr } from './lang'

/** Znak stanu. Zadanie, które czeka, może pokazać w kółku swój numer. */
export function Mark({ status, children }: { status: string, children?: ReactNode }) {
  return <span className={'state ' + status} role="img" aria-label={statuses[status] || status}>{status === 'completed' ? <Icon name="Check" /> : status === 'error' ? '!' : status === 'cancelled' ? '–' : status === 'running' ? null : children}</span>
}
/** Narzędzia listy zadań nie pokazują się w wiadomości, bo ich wynik widać na liście. */
export const isTodo = (name: string) => /^todo_?(write|read)$/i.test(name)

/** Tyle kroków widać naraz: dłuższa lista pokazuje okolice bieżącego, więc nie trzeba jej przewijać. */
const NEAR = 5
/** Jedna aktualna lista zadań rozmowy: blok ```todo z czatu WWW albo todowrite z OpenCode. */
export function TodoList({ items }: { items: Todo[] }) {
  const done = items.filter(t => t.status === 'completed').length, now = items.find(t => t.status === 'running')
  const over = items.every(t => t.status === 'completed' || t.status === 'cancelled')
  // Skończona lista zwija się sama, dopóki użytkownik nie zdecyduje inaczej.
  const [choice, show] = useState<boolean>(), [full, showAll] = useState(false), open = choice ?? !over
  const long = items.length > NEAR + 2, at = items.findIndex(t => t.status === 'running' || t.status === 'pending')
  const from = !long || full ? 0 : Math.min(Math.max(0, (at < 0 ? items.length : at) - 1), items.length - NEAR), to = !long || full ? items.length : from + NEAR
  return <section className="todo" aria-label={tr('Lista zadań')}>
    <button type="button" title={open ? tr('Zwiń listę zadań') : tr('Pokaż listę zadań')} aria-expanded={open} onClick={() => show(!open)}>
      <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={14} /><b>{tr('Lista zadań')}</b><span className="ell">{!open && (over ? tr('wszystko zrobione') : now?.text)}</span>
      <span className="steps" aria-hidden="true">{items.map((t, i) => <i key={i} className={t.status} />)}</span><small>{done}/{items.length}</small></button>
    {open && <><ol className={full ? 'full scroll' : ''} start={from + 1}>{items.slice(from, to).map((t, i) => <li key={from + i} className={t.status}><Mark status={t.status} /><span>{t.text}</span></li>)}</ol>
      {long && <div className="row more"><Button icon="ListTree" tip={full ? tr('Pokaż tylko okolice bieżącego kroku') : tr('Pokaż wszystkie kroki')} click={() => showAll(!full)}>{full ? tr('Pokaż mniej') : tr('Pokaż wszystkie')}</Button>
        {!full && <small>{[from && tr('wcześniejsze: ') + from, items.length - to && tr('dalsze: ') + (items.length - to)].filter(Boolean).join(' · ')}</small>}</div>}</>}
  </section>
}
