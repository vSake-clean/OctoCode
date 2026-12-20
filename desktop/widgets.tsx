import { createElement, Fragment, useState, type ReactNode } from 'react'
import icons from './icons.json'
import type { Changes, Message, Tool } from './types'

export type Glyph = keyof typeof icons
export function Icon({ name, size = 16 }: { name: Glyph, size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" aria-hidden="true">
    {icons[name].map(([tag, props], i) => createElement(String(tag), { ...Object(props), key: i }))}
  </svg>
}
export function Button({ icon, tip, click, children, cls = '', disabled = false }: {
  icon: Glyph, tip: string, click: () => void, children?: ReactNode, cls?: string, disabled?: boolean
}) {
  return <button type="button" className={cls} disabled={disabled} title={tip} aria-label={tip} onClick={click}>
    <Icon name={icon} />{children}
  </button>
}
export function Choice({ icon, tip, value, options, choose }: { icon: Glyph, tip: string, value: string, options: [string, string][], choose: (v: string) => void }) {
  return <label className="chip" title={tip}><Icon name={icon} /><span>{options.find(([k]) => k === value)?.[1] || value}</span><Icon name="ChevronDown" size={12} />
    <select aria-label={tip} value={value} onChange={e => choose(e.target.value)}>
      {options.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </select>
  </label>
}
export const statuses: Record<string, string> = { ready: 'Gotowe', completed: 'Gotowe', approval: 'Czeka na zgodę', running: 'W toku', loop: 'Pętla', pending: 'Oczekuje', error: 'Błąd', cancelled: 'Anulowano' }
function Copy({ text }: { text: string }) {
  const [done, set] = useState(false)
  return <Button icon={done ? 'Check' : 'Copy'} tip={done ? 'Skopiowano' : 'Kopiuj tekst'} click={async () => {
    await navigator.clipboard.writeText(text); set(true); setTimeout(() => set(false), 1200)
  }} />
}
function inline(s: string) {
  return s.split(/(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*)/).map((w, i) => w.startsWith('\x60') && w.endsWith('\x60') ? <code key={i}>{w.slice(1, -1)}</code> : w.startsWith('**') ? <strong key={i}>{w.slice(2, -2)}</strong> : w)
}
// Treść modelu zawsze pozostaje tekstem React. Nie wstawiamy HTML ani zdalnych obrazów.
function Markdown({ text }: { text: string }) {
  const lines = text.split('\n'), out: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fence = line.match(/^\s*(\x60{3,}|~{3,})(.*)$/)
    if (fence) {
      const start = i + 1
      while (++i < lines.length && lines[i].trim() !== fence[1]) { }
      const content = lines.slice(start, i).join('\n')
      out.push(<section className="code" key={i}><header>{fence[2] || 'tekst'}<Copy text={content} /></header><pre>{content}</pre></section>)
    } else if (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '') && lines[i + 1].includes('|')) {
      const cells = (s: string) => s.trim().replace(/^\||\|$/g, '').split('|').map((x, k) => <td key={k}>{inline(x.trim())}</td>)
      const rows = [<tr key={i}>{cells(line)}</tr>]; i++
      while (lines[i + 1]?.includes('|')) rows.push(<tr key={i}>{cells(lines[++i])}</tr>)
      out.push(<div className="table" key={i}><table><tbody>{rows}</tbody></table></div>)
    } else if (/^#{1,6} /.test(line)) out.push(<h3 key={i}>{inline(line.replace(/^#+ /, ''))}</h3>)
    else out.push(<Fragment key={i}>{inline(line.replace(/^[-*] /, '• '))}{i < lines.length - 1 ? '\n' : ''}</Fragment>)
  }
  return <div className="md">{out}</div>
}
function Step({ t }: { t: Tool }) {
  const task = t.name === 'subagent' || t.name === 'ask', live = t.status === 'running' || t.status === 'pending'
  const label = t.input?.command || t.input?.task || t.input?.filePath || t.input?.path
  return <details id={'task-' + t.id} className="tool" open={live || undefined}>
    <summary title="Pokaż lub ukryj szczegóły narzędzia"><Icon name="ChevronRight" /><Icon name={task ? 'Bot' : t.name === 'bash' ? 'Terminal' : 'FileCode'} />
      <b>{task ? (t.input?.engine || t.name) : t.name}</b><span>{String(label || '')}</span><small className={t.status}>{statuses[t.status] || t.status}</small>
    </summary>
    {t.input && <pre>{t.input.command || JSON.stringify(t.input, null, 2)}</pre>}
    {t.output && <pre className="log">{t.output}</pre>}
  </details>
}
export function Turn({ m, engine, taskId }: { m: Message, engine: string, taskId?: string }) {
  return <article id={taskId ? 'task-' + taskId : undefined}>
    <div className="by"><Icon name={m.user ? 'User' : 'Bot'} size={19} />{m.user ? 'Ty' : engine}<Copy text={m.content} /></div>
    {m.reasoning && <details className="thought"><summary>Rozumowanie</summary><Markdown text={m.reasoning} /></details>}
    {m.tools.map((t, i) => <Step key={t.id || i} t={t} />)}
    {m.user ? <div className="md">{m.content}</div> : <Markdown text={m.content} />}
  </article>
}
export function Diff({ d, close, refresh }: { d?: Changes, close: () => void, refresh: () => void }) {
  const plus = d?.files.reduce((n, f) => n + f.plus, 0), minus = d?.files.reduce((n, f) => n + f.minus, 0)
  return <aside className="right">
    <header><Icon name="FileDiff" size={18} /><b>Zmiany</b><span className="count">{d?.count ?? '…'}</span><i />
      <Button icon="RefreshCw" tip="Odśwież zmiany i sesje" click={refresh} />
      <Button icon="PanelRight" tip="Zwiń zmiany" click={close} /></header>
    {d?.count ? <div className="summary">Katalog roboczy<i /><span className="plus">+{plus}</span><span className="minus">−{minus}</span></div> : null}
    <div className="scroll">
      {!d?.count && <div className="empty"><Icon name="GitBranch" size={26} />{d?.error || (!d ? 'Sprawdzam Git…' : 'Brak zmian w plikach')}</div>}
      {d?.files.map((f, i) => <details className="patch" key={f.file} open={i === 0 || undefined}>
        <summary title={f.file}><Icon name="ChevronRight" /><span className="file">{f.file}</span><b className="plus">+{f.plus}</b><b className="minus">−{f.minus}</b></summary>
        <pre>{f.diff.split('\n').map((line, j) => <div key={j} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : ''}>{line || ' '}</div>)}</pre>
      </details>)}
      {d && d.files.length < d.count && <p>Pokazano {d.files.length} z {d.count} plików.</p>}
    </div>
  </aside>
}
