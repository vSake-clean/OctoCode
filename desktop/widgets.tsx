import { createElement, Fragment, memo, useEffect, useState, type ReactNode } from 'react'
import icons from './icons.json'
import { isTodo } from './todo'
import type { Changes, Message, Tool } from './types'
import { tr } from './lang'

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
export const statuses: Record<string, string> = { ready: tr('Gotowe'), completed: tr('Gotowe'), approval: tr('Czeka na zgodę'), running: 'W toku', loop: tr('Pętla'), pending: tr('Oczekuje'), error: tr('Błąd'), cancelled: tr('Anulowano') }
export function Copy({ text }: { text: string }) {
  const [done, set] = useState(false)
  return <Button icon={done ? 'Check' : 'Copy'} tip={done ? tr('Skopiowano') : tr('Kopiuj tekst')} click={async () => {
    if (await window.octo.copy(text)) { set(true); setTimeout(() => set(false), 1200) }
  }} />
}
const LINK = /(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\[[^\]\n]{1,200}\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()\x60"']*[^\s<>()\x60"'.,;:!?])/
function inline(s: string) {
  return s.split(LINK).map((w, i) => {
    if (i % 2 === 0) return w
    if (w[0] === '\x60') return <code key={i}>{w.slice(1, -1)}</code>
    if (w[0] === '*') return <strong key={i}>{w.slice(2, -2)}</strong>
    const m = w.match(/^\[(.+)\]\((.+)\)$/), url = m ? m[2] : w
    return <a key={i} href={url} title={url} onClick={e => { e.preventDefault(); window.octo.open(url) }}>{m ? m[1] : w}</a>
  })
}
const WORDS = new Set('abstract as async await break case catch class const continue crate def default del do elif else enum except export extends extern final finally fn for from func function go if impl implements import in instanceof interface is lambda let local loop match mod module move mut namespace new not and or of override package pass private protected pub public raise readonly ref require return select self static struct super switch then this throw trait try type typeof union unsafe use using var void where while with yield fi done esac echo true false null undefined None True False nil int float double bool boolean string str char long usize u8 u32 u64 i32 i64 f32 f64 SELECT FROM WHERE INSERT UPDATE DELETE JOIN ORDER GROUP BY CREATE TABLE INTO VALUES AND OR NOT NULL'.split(' '))
/** Proste kolorowanie składni: komentarze, napisy, liczby, słowa kluczowe i wywołania. */
export function paint(code: string, lang = ''): ReactNode {
  const name = lang.trim().toLowerCase().split(/\s/)[0]
  if (code.length > 40000 || /^(te?xt|tekst|md|markdown|plain|log)?$/.test(name)) return code
  if (/^(diff|patch)$/.test(name)) return code.split('\n').map((l, i) => <span key={i} className={l[0] === '+' ? 'x-add' : l[0] === '-' ? 'x-del' : l[0] === '@' ? 'x-com' : ''}>{l + '\n'}</span>)
  const hash = /^(py|python|sh|bash|shell|zsh|fish|ya?ml|toml|rb|ruby|ini|conf|make|makefile|dockerfile|r|perl)$/.test(name)
  const re = new RegExp((hash ? '(#[^\\n]*)' : name === 'sql' || name === 'lua' ? '(--[^\\n]*)' : '(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/|<!--[\\s\\S]*?-->)')
    + '|("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|\\x60(?:\\\\.|[^\\x60\\\\])*\\x60)|(\\b\\d[\\w.]*\\b)|([A-Za-z_$][\\w$]*)', 'g')
  const out: ReactNode[] = []
  let at = 0, m: RegExpExecArray | null
  while ((m = re.exec(code))) {
    const kind = m[1] ? 'com' : m[2] ? 'str' : m[3] ? 'num' : WORDS.has(m[4]) ? 'key' : code[re.lastIndex] === '(' ? 'fn' : /^[A-Z]/.test(m[4]) ? 'type' : ''
    if (!kind) continue
    if (m.index > at) out.push(code.slice(at, m.index))
    out.push(<span key={m.index} className={'x-' + kind}>{m[0]}</span>); at = re.lastIndex
  }
  out.push(code.slice(at))
  return out
}
// Treść modelu zawsze pozostaje tekstem React. Nie wstawiamy HTML ani zdalnych obrazów.
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const lines = text.split('\n'), out: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fence = line.match(/^\s*(\x60{3,}|~{3,})(.*)$/), item = line.match(/^(\s*)([-*+]|\d{1,3}[.)]) +(\[[ xX]\] )?(.*)$/)
    let block = true
    if (fence) {
      const start = i + 1
      while (++i < lines.length && lines[i].trim() !== fence[1]) { }
      const content = lines.slice(start, i).join('\n')
      out.push(<section className="code" key={i}><header>{fence[2] || tr('tekst')}<Copy text={content} /></header><pre>{paint(content, fence[2])}</pre></section>)
    } else if (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '') && lines[i + 1].includes('|')) {
      const cells = (s: string) => s.trim().replace(/^\||\|$/g, '').split('|').map((x, k) => <td key={k}>{inline(x.trim())}</td>)
      const rows = [<tr key={i}>{cells(line)}</tr>]; i++
      while (lines[i + 1]?.includes('|')) rows.push(<tr key={i}>{cells(lines[++i])}</tr>)
      out.push(<div className="table" key={i}><table><tbody>{rows}</tbody></table></div>)
    } else if (/^#{1,6} /.test(line)) out.push(<h3 key={i} data-level={line.indexOf(' ')}>{inline(line.replace(/^#+ /, ''))}</h3>)
    else if (/^\s*([-*_])\1{2,}\s*$/.test(line)) out.push(<hr key={i} />)
    else if (item) out.push(<div className="li" key={i} style={{ marginLeft: Math.min(6, Math.floor(item[1].replace(/\t/g, '  ').length / 2)) * 18 }}>
      <span className="mark">{item[3] ? item[3][1] === ' ' ? '☐' : '☑' : /\d/.test(item[2]) ? item[2] : '•'}</span><span>{inline(item[4])}</span></div>)
    else if (/^> ?/.test(line)) {
      const quote = [line.replace(/^> ?/, '')]
      while (/^> ?/.test(lines[i + 1] || '')) quote.push(lines[++i].replace(/^> ?/, ''))
      out.push(<div className="quote" key={i}>{quote.map((q, k) => <Fragment key={k}>{inline(q)}{'\n'}</Fragment>)}</div>)
    } else { block = false; out.push(<Fragment key={i}>{inline(line)}{i < lines.length - 1 ? '\n' : ''}</Fragment>) }
    // Odstęp po bloku daje arkusz stylów, więc pusta linia za nim nie dokłada drugiego.
    if (block && lines[i + 1] === '') i++
  }
  return <div className="md">{out}</div>
})
/** Zdjęcie zrobione przez agenta. Kliknięcie przełącza miniaturę i pełny rozmiar. */
export function Shot({ file }: { file: string }) {
  const [src, load] = useState(''), [big, grow] = useState(false)
  useEffect(() => { let on = true; void window.octo.shot(file).then(v => { if (on) load(v) }); return () => { on = false } }, [file])
  return src ? <button type="button" className={'shot' + (big ? ' big' : '')} title={big ? tr('Zmniejsz zdjęcie') : tr('Powiększ zdjęcie')} onClick={() => grow(!big)}><img src={src} alt={tr('Zdjęcie strony zrobione przez agenta')} /></button> : null
}
const shots = (output: string) => [...new Set([...output.matchAll(/^\[ZDJECIE\] (\/.+\.png)$/gm)].map(m => m[1]))].slice(-4)
function Step({ t }: { t: Tool }) {
  const task = t.name === 'subagent' || t.name === 'ask', live = t.status === 'running' || t.status === 'pending'
  const label = t.input?.command || t.input?.task || t.input?.filePath || t.input?.path
  const taken = t.output && !live ? shots(t.output) : []
  return <><details id={'task-' + t.id} className="tool" open={live || undefined}>
    <summary title={tr('Pokaż lub ukryj szczegóły narzędzia')}><Icon name="ChevronRight" /><Icon name={task ? 'Bot' : t.name === 'bash' ? 'Terminal' : 'FileCode'} />
      <b>{task ? (t.input?.engine || t.name) : t.name}</b><span>{String(label || '')}</span><small className={t.status}>{statuses[t.status] || t.status}</small>
    </summary>
    {t.input && <pre>{t.input.command || JSON.stringify(t.input, null, 2)}</pre>}
    {t.output && <pre className="log">{t.output}</pre>}
  </details>{taken.length > 0 && <div className="shots">{taken.map(f => <Shot key={f} file={f} />)}</div>}</>
}
export function Turn({ m, engine, taskId }: { m: Message, engine: string, taskId?: string }) {
  return <article className={m.user ? 'mine' : ''} id={taskId ? 'task-' + taskId : undefined}>
    <div className="by">{m.user ? tr('Ty') : engine}<Copy text={m.content} /></div>
    {m.reasoning && <details className="thought"><summary>{tr('Rozumowanie')}</summary><Markdown text={m.reasoning} /></details>}
    {m.tools.filter(t => !isTodo(t.name)).map((t, i) => <Step key={t.id || i} t={t} />)}
    {m.user ? <div className="md">{m.content}</div> : <Markdown text={m.content} />}
  </article>
}
type Row = { kind: 'add' | 'del' | 'hunk' | 'note' | '', n?: number, text: string, part?: [number, number] }
/** Wspólny początek i koniec pary wierszy wyznacza zmieniony środek. Gdy zmieniło się prawie wszystko, nie ma czego wyróżniać. */
function middle(a: Row, b: Row) {
  const most = Math.min(a.text.length, b.text.length)
  let from = 0, end = 0
  while (from < most && a.text[from] === b.text[from]) from++
  while (end < most - from && a.text.at(-1 - end) === b.text.at(-1 - end)) end++
  if (a.text.slice(0, from).trim().length + end < most * .4) return
  // Całe słowa: „60” i „300” zamiast samej różnej cyfry.
  while (from && /\w/.test(a.text[from - 1])) from--
  while (end && /\w/.test(a.text.at(-end)!)) end--
  a.part = [from, a.text.length - end]; b.part = [from, b.text.length - end]
}
/** Różnica z Gita jako wiersze z numerami. Usunięte mają numer ze starej wersji, reszta z nowej. */
export function diffRows(diff: string): Row[] {
  // Bez „@@” Git opisał plik zamiast go pokazać.
  if (/^diff --git/.test(diff)) return [{ kind: 'note', text: /^Binary files/m.test(diff) ? tr('Plik binarny, bez podglądu.') : /^old mode/m.test(diff) ? tr('Zmieniły się tylko uprawnienia pliku.') : tr('Pusty plik.') }]
  const rows: Row[] = [], pair = () => {
    let k = rows.length, add = 0, del = 0
    while (rows[k - 1]?.kind === 'add') { k--; add++ }
    while (rows[k - 1]?.kind === 'del') { k--; del++ }
    for (let i = 0; i < Math.min(add, del); i++) middle(rows[k + i], rows[k + del + i])
  }
  let old = 0, now = 0
  for (const line of diff.split('\n')) {
    const at = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/), text = line.slice(1)
    if (line[0] !== '+' && line[0] !== '-') pair()
    if (at) { old = +at[1]; now = +at[2]; if (rows.length || at[3]) rows.push({ kind: 'hunk', text: at[3] }) }
    else if (line[0] === '+') rows.push({ kind: 'add', n: now++, text })
    else if (line[0] === '-') rows.push({ kind: 'del', n: old++, text })
    else if (line[0] === ' ') { rows.push({ kind: '', n: now++, text }); old++ }
    else if (line && line[0] !== '\\') rows.push({ kind: 'note', text: tr(line) })
  }
  pair()
  return rows
}
const Patch = memo(function Patch({ diff }: { diff: string }) {
  return <pre>{diffRows(diff).map(({ kind, n, text, part }, i) => <div key={i} className={kind}>{kind !== 'note' && <><u>{kind === 'hunk' ? '⋯' : n}</u><s>{kind === 'add' ? '+' : kind === 'del' ? '−' : ''}</s></>}
    <span>{part ? <>{text.slice(0, part[0])}{part[1] > part[0] && <mark>{text.slice(...part)}</mark>}{text.slice(part[1])}</> : text || ' '}</span></div>)}</pre>
})
const OPEN_LINES = 80
/** Pliki otwarte od razu: pierwszy i następne, dopóki całość mieści się w około 80 wierszach. */
const roomy = (files: Changes['files']) => { let sum = 0; return new Set(files.filter((f, i) => (sum += f.plus + f.minus) <= OPEN_LINES || !i).map(f => f.file)) }
export function Diff({ d, close, refresh }: { d?: Changes, close: () => void, refresh: () => void }) {
  const [picked, pick] = useState<Record<string, boolean>>({}), files = d?.files || [], first = roomy(files)
  // Wybór pamiętamy z katalogiem, bo README.md ma każdy projekt.
  const id = (file: string) => d?.cwd + '/' + file, open = (file: string) => picked[id(file)] ?? first.has(file), all = files.every(f => open(f.file))
  const plus = files.reduce((n, f) => n + f.plus, 0), minus = files.reduce((n, f) => n + f.minus, 0)
  return <aside className="right">
    <header><Icon name="FileDiff" size={18} /><b>{tr('Zmiany')}</b>{!!d?.count && <span className="count">{d.count}</span>}<i />
      <Button icon="RefreshCw" tip={tr('Odśwież zmiany i sesje')} click={refresh} />
      <Button icon="PanelRight" tip={tr('Zwiń zmiany')} click={close} /></header>
    {d?.count ? <div className="summary"><Icon name="GitBranch" size={14} /><span className="ell" title={d.branch}>{d.branch}</span><i /><span className="plus">+{plus}</span><span className="minus">−{minus}</span>
      <Button icon="ListTree" tip={all ? tr('Zwiń wszystkie pliki') : tr('Rozwiń wszystkie pliki')} click={() => pick({ ...picked, ...Object.fromEntries(files.map(f => [id(f.file), !all])) })} /></div>
      : <p className="none">{d && !d.error && <Icon name="Check" />}{d?.error || (!d ? tr('Sprawdzam Git…') : tr('Brak zmian'))}</p>}
    <div className="scroll">
      {files.map(f => {
        const cut = f.file.lastIndexOf('/') + 1, mark = f.state === '??' || f.state.includes('A') ? tr('nowy') : f.state.includes('D') ? tr('usunięty') : ''
        return <details className="patch" key={f.file} open={open(f.file)}>
          <summary title={f.file} onClick={e => { e.preventDefault(); pick({ ...picked, [id(f.file)]: !open(f.file) }) }}><Icon name="ChevronRight" /><span className="file"><b>{f.file.slice(cut)}</b>{mark && <em>{mark}</em>}{cut > 0 && <small>{f.file.slice(0, cut - 1)}</small>}</span>
            {f.plus + f.minus > 0 && <><span className={f.plus ? 'plus' : 'zero'}>+{f.plus}</span><span className={f.minus ? 'minus' : 'zero'}>−{f.minus}</span></>}</summary>
          {open(f.file) && <Patch diff={f.diff} />}
        </details>
      })}
      {d && files.length < d.count && <p>{tr(`Pokazano ${files.length} z ${d.count} plików.`)}</p>}
    </div>
  </aside>
}
