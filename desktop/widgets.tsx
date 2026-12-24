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
/** Wybór w pasku pod polem wiadomości. `cls` mówi arkuszowi, który napis znika pierwszy, gdy brakuje miejsca. */
export function Choice({ icon, tip, value, options, choose, cls = '', show = x => x }: { icon: Glyph, tip: string, value: string, options: [string, string][], choose: (v: string) => void, cls?: string, show?: (label: string) => string }) {
  const label = options.find(([k]) => k === value)?.[1] || value
  return <label className={'chip ' + cls} title={tip + ': ' + label}><Icon name={icon} /><span>{show(label)}</span><Icon name="ChevronDown" size={12} />
    <select aria-label={tip} value={value} onChange={e => choose(e.target.value)}>
      {options.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </select>
  </label>
}
export const statuses: Record<string, string> = { ready: tr('Gotowe'), completed: tr('Gotowe'), approval: tr('Czeka na zgodę'), running: tr('W toku'), loop: tr('Pętla'), pending: tr('Oczekuje'), error: tr('Błąd'), cancelled: tr('Anulowano') }
export function Copy({ text }: { text: string }) {
  const [done, set] = useState(false)
  return <Button icon={done ? 'Check' : 'Copy'} tip={done ? tr('Skopiowano') : tr('Kopiuj tekst')} click={async () => {
    if (await window.octo.copy(text)) { set(true); setTimeout(() => set(false), 1200) }
  }} />
}
const LINK = /(\x60[^\x60\n]+\x60|\*\*\*[^*\n]+\*\*\*|(?<!\/)\*\*(?!\/)[^*\n]+\*\*|~~[^~\n]+~~|(?<![\p{L}\d*])\*(?=[\p{L}\d"„(\x60])[^*\n]*[^*\s]\*(?![\p{L}\d*])|(?<![\p{L}\d_/])_(?=[\p{L}\d"„(])[^_\n]*[^_\s]_(?![\p{L}\d_/])|\[[^\]\n]{1,200}\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()\x60"']*[^\s<>()\x60"'.,;:!?*])/u
function inline(s: string): ReactNode[] {
  return s.split(LINK).map((w, i) => {
    if (i % 2 === 0) return w
    if (w[0] === '\x60') return <code key={i}>{w.slice(1, -1)}</code>
    if (w.startsWith('***')) return <strong key={i}><em>{inline(w.slice(3, -3))}</em></strong>
    if (w.startsWith('**')) return <strong key={i}>{inline(w.slice(2, -2))}</strong>
    if (w[0] === '~') return <s key={i}>{inline(w.slice(2, -2))}</s>
    if (w[0] === '*' || w[0] === '_') return <em key={i}>{inline(w.slice(1, -1))}</em>
    const m = w.match(/^\[(.+)\]\((.+)\)$/), url = m ? m[2] : w
    return <a key={i} href={url} title={url} onClick={e => { e.preventDefault(); window.octo.open(url) }}>{m ? m[1].split(/\x60([^\x60]+)\x60/).map((x, k) => k % 2 ? <code key={k}>{x}</code> : x) : w}</a>
  })
}
const WORDS = new Set('abstract as async await break case catch class const continue crate def default del do elif else enum except export extends extern final finally fn for from func function go if impl implements import in instanceof interface is lambda let local loop match mod module move mut namespace new not and or of override package pass private protected pub public raise readonly ref require return select self static struct super switch then this throw trait try type typeof union unsafe use using var void where while with yield fi done esac echo true false null undefined None True False nil int float double bool boolean string str char long usize u8 u32 u64 i32 i64 f32 f64 SELECT FROM WHERE INSERT UPDATE DELETE JOIN ORDER GROUP BY CREATE TABLE INTO VALUES AND OR NOT NULL'.split(' '))
/** Proste kolorowanie składni: komentarze, napisy, liczby, słowa kluczowe i wywołania. */
export function paint(code: string, lang = ''): ReactNode {
  const name = lang.trim().toLowerCase().split(/\s/)[0]
  if (code.length > 40000 || /^(te?xt|tekst|md|markdown|plain|log)?$/.test(name)) return code
  if (/^(diff|patch)$/.test(name)) return code.split('\n').map((l, i) => <span key={i} className={l[0] === '+' ? 'x-add' : l[0] === '-' ? 'x-del' : l[0] === '@' ? 'x-com' : ''}>{l + '\n'}</span>)
  const hash = /^(py|python|sh|bash|shell|zsh|fish|ya?ml|toml|rb|ruby|ini|conf|make|makefile|dockerfile|r|perl)$/.test(name)
  const re = new RegExp((hash ? '((?<!\\S)#[^\\n]*)' : name === 'sql' || name === 'lua' ? '(--[^\\n]*)' : '(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/|<!--[\\s\\S]*?-->)')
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
const LANGS: Record<string, string> = { ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX', js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', json: 'JSON', py: 'Python', python: 'Python', rs: 'Rust', rust: 'Rust', sh: 'Shell', shell: 'Shell', zsh: 'Zsh', bash: 'Bash', html: 'HTML', css: 'CSS', sql: 'SQL', yml: 'YAML', yaml: 'YAML', toml: 'TOML', xml: 'XML', md: 'Markdown', markdown: 'Markdown', go: 'Go', java: 'Java', kt: 'Kotlin', kotlin: 'Kotlin', c: 'C', cpp: 'C++', 'c++': 'C++', cs: 'C#', csharp: 'C#', php: 'PHP', rb: 'Ruby', ruby: 'Ruby', swift: 'Swift', lua: 'Lua', diff: 'Diff', patch: 'Diff', dockerfile: 'Dockerfile' }
const FENCE = /^\s*(\x60{3,}|~{3,})(.*)$/, ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(\[[ xX]\]\s+)?(.*)$/, RULE = /^\s*([-*_])(\s*\1){2,}\s*$/, HEAD = /^\s{0,3}(#{1,6}) +(.*?)( +#+)?$/, QUOTE = /^\s{0,3}> ?/
const indent = (s: string) => s.match(/^\s*/)![0].replace(/\t/g, '    ').length
const strip = (s: string, width: number) => { let i = 0; for (let n = 0; n < width && (s[i] === ' ' || s[i] === '\t'); i++) n += s[i] === '\t' ? 4 : 1; return s.slice(i) }
const isTable = (line: string, next = '') => line.includes('|') && next.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(next)
/** Numer wiersza, który zamyka blok kodu otwarty w wierszu `i`. Bez zamknięcia blok sięga końca tekstu. */
function fenceEnd(lines: string[], i: number) {
  const mark = lines[i].match(FENCE)![1]
  while (++i < lines.length && lines[i].trim() !== mark) { }
  return i
}
function Table({ rows }: { rows: string[] }) {
  const cut = (s: string) => s.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(x => x.trim().replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n'))
  const [head, marks, ...body] = rows.map(cut), side = marks.map(m => !m.endsWith(':') ? undefined : m[0] === ':' ? 'center' as const : 'right' as const)
  const cell = (Tag: 'th' | 'td') => (x: string, k: number) => <Tag key={k} style={side[k] && { textAlign: side[k] }}>{inline(x)}</Tag>
  return <div className="table"><table><thead><tr>{head.map(cell('th'))}</tr></thead><tbody>{body.map((r, i) => <tr key={i}>{r.map(cell('td'))}</tr>)}</tbody></table></div>
}
/** Zagnieżdżenie ma granicę, bo tekst pisze model, a nie my. */
function blocks(lines: string[], depth = 0): ReactNode[] {
  if (depth > 9) return [<p key="0">{lines.join('\n')}</p>]
  const out: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], key = i, fence = line.match(FENCE), head = line.match(HEAD), item = !RULE.test(line) && line.match(ITEM)
    if (!line.trim()) continue
    if (fence) {
      const start = i + 1, lang = fence[2].trim()
      i = fenceEnd(lines, i)
      const content = lines.slice(start, i).map(l => strip(l, indent(line))).join('\n')
      out.push(<section className="code" key={key}><header>{LANGS[lang.toLowerCase()] || lang || tr('tekst')}<Copy text={content} /></header><pre>{paint(content, lang)}</pre></section>)
    } else if (isTable(line, lines[i + 1])) {
      const rows = [line, lines[++i]]
      while (lines[i + 1]?.includes('|')) rows.push(lines[++i])
      out.push(<Table key={key} rows={rows} />)
    } else if (head) out.push(<h3 key={key} data-level={head[1].length} aria-level={head[1].length}>{inline(head[2])}</h3>)
    else if (RULE.test(line)) out.push(<hr key={key} />)
    else if (item) {
      const ordered = /\d/.test(item[2]), items: ReactNode[] = []
      for (let m: RegExpMatchArray | null = item; m;) {
        // Do punktu należy wszystko, co stoi pod nim z większym wcięciem: akapity, kod i kolejne listy.
        const at = i, base = indent(m[1]), mark = m[2], check = m[3], own: string[] = []
        for (let n = i + 1; n < lines.length; n++) {
          if (!lines[n].trim()) { if (indent(lines[n + 1] || '') > base && lines[n + 1].trim()) { own.push(''); i = n; continue } break }
          if (indent(lines[n]) <= base) break
          const end = FENCE.test(lines[n]) ? Math.min(fenceEnd(lines, n), lines.length - 1) : n
          own.push(...lines.slice(n, end + 1)); i = n = end
        }
        const first = own.find(l => l.trim()), width = first ? indent(first) : 0
        items.push(<li key={at}><span className={'mark' + (check ? ' check' : '')}>{check ? check[1] === ' ' ? '☐' : '☑' : ordered ? mark : '•'}</span><div>{blocks([m[4], ...own.map(l => strip(l, width))], depth + 1)}</div></li>)
        let next = i + 1
        while (next < lines.length && !lines[next].trim()) next++
        const more: RegExpMatchArray | null = RULE.test(lines[next] || '') ? null : (lines[next] || '').match(ITEM)
        m = more && /\d/.test(more[2]) === ordered ? more : null
        if (m) i = next
      }
      out.push(ordered ? <ol className="list" key={key}>{items}</ol> : <ul className="list" key={key}>{items}</ul>)
    } else if (QUOTE.test(line)) {
      const quote = [line]
      while (QUOTE.test(lines[i + 1] || '')) quote.push(lines[++i])
      out.push(<div className="quote" key={key}>{blocks(quote.map(q => q.replace(QUOTE, '')), depth + 1)}</div>)
    } else {
      const text = [line]
      for (let next = lines[i + 1]; next?.trim() && !FENCE.test(next) && !HEAD.test(next) && !RULE.test(next) && !ITEM.test(next) && !QUOTE.test(next) && !isTable(next, lines[i + 2]); next = lines[i + 1]) { text.push(next); i++ }
      out.push(<p key={key}>{inline(text.join('\n'))}</p>)
    }
  }
  return out
}
// Treść modelu zawsze pozostaje tekstem React. Nie wstawiamy HTML ani zdalnych obrazów.
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="md">{blocks(text.split(/\r?\n/))}</div>
})
/** Zdjęcie zrobione przez agenta. Kliknięcie przełącza miniaturę i pełny rozmiar. */
export function Shot({ file }: { file: string }) {
  const [src, load] = useState(''), [big, grow] = useState(false)
  useEffect(() => { let on = true; void window.octo.shot(file).then(v => { if (on) load(v) }); return () => { on = false } }, [file])
  return src ? <button type="button" className={'shot' + (big ? ' big' : '')} title={big ? tr('Zmniejsz zdjęcie') : tr('Powiększ zdjęcie')} onClick={() => grow(!big)}><img src={src} alt={tr('Zdjęcie strony zrobione przez agenta')} /></button> : null
}
const shots = (output: string) => [...new Set([...output.matchAll(/^\[ZDJECIE\] (\/.+\.png)$/gm)].map(m => m[1]))].slice(-4)
const KINDS: [RegExp, Glyph][] = [[/^bash$/, 'Terminal'], [/^(subagent|ask|task)$/, 'Bot'], [/^(grep|glob|list|websearch|codesearch)$/, 'Search'], [/^(edit|write|patch|multiedit|apply_patch)$/, 'Pencil'], [/^webfetch$/, 'Globe']]
/** Znaki, których nie widać, a które zmieniają sens komendy, pokazujemy jako kod. */
export const visible = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, c => '⟨U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '⟩')
const words = (v: unknown) => typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v, null, 2)
/** Parametry narzędzia bez składni JSON. Zmianę w pliku widać jako wiersze dodane i usunięte. */
function Input({ input }: { input: Record<string, unknown> }) {
  const { oldString, newString, ...rest } = input, edit = typeof oldString === 'string' && typeof newString === 'string'
  const sign = (s: string, c: string) => s ? s.split('\n').map(l => c + l).join('\n') : ''
  return <pre>{Object.entries(rest).map(([k, v]) => <Fragment key={k}><u>{k}</u> {words(v)}{'\n'}</Fragment>)}{edit && paint([sign(oldString, '-'), sign(newString, '+')].filter(Boolean).join('\n'), 'diff')}</pre>
}
function Step({ t, cwd }: { t: Tool, cwd: string }) {
  const live = t.status === 'running', input = (t.input || {}) as Record<string, unknown>, command = words(input.command)
  const short = (s: string) => cwd && s.startsWith(cwd + '/') ? s.slice(cwd.length + 1) : s
  const file = short(words(input.filePath || input.path)), slash = file.lastIndexOf('/') + 1
  const what = command || words(input.task || input.pattern || input.url || input.query || input.description)
  const label = what ? what.trim().replace(/\s*\n\s*/g, ' ↵ ') + (input.pattern && file ? ' · ' + file : '') : ''
  // Przy błędzie ostatni wiersz wyniku mówi zwykle najwięcej, więc widać go bez rozwijania.
  const why = t.status === 'error' ? t.output.trim().split('\n').at(-1)!.trim() : ''
  const state = statuses[t.status] || t.status
  return <details id={'task-' + t.id} className="tool" open={live || undefined}>
    <summary title={tr('Pokaż lub ukryj szczegóły narzędzia')}><Icon name="ChevronRight" size={14} /><Icon name={KINDS.find(([re]) => re.test(t.name))?.[1] || 'FileCode'} size={15} />
      <b>{/^(subagent|ask)$/.test(t.name) ? words(input.engine) || t.name : t.name}</b>
      {label ? <span>{label}</span> : <span className="path"><span>{file.slice(0, slash)}</span><em>{file.slice(slash)}</em></span>}
      <small className={t.status} title={state}>{t.status === 'completed' ? <Icon name="Check" size={14} /> : live ? <Icon name="Loader" size={14} /> : t.status === 'error' ? <Icon name="CircleAlert" size={14} /> : null}<span>{state}</span></small>
      {why && <span className="fail">{why}</span>}
    </summary>
    {command ? <div className="io"><pre className="cmd">{paint(visible(command), 'bash')}</pre><Copy text={command} /></div> : t.input && <div className="io"><Input input={input} /></div>}
    {t.output && <div className="io"><pre className={'log' + (live || why ? ' tail' : '')}><span>{t.output}</span></pre><Copy text={t.output} /></div>}
  </details>
}
/** Kroki agenta w jednej ramce. Gdy tura się skończy, długa lista zwija się do jednego wiersza. */
function Steps({ list, live, cwd }: { list: Tool[], live: boolean, cwd: string }) {
  if (!list.length) return null
  const rows = list.map((t, i) => <Step key={t.id || i} t={t} cwd={cwd} />), bad = list.filter(t => t.status === 'error').length
  const pictures = list.flatMap(t => t.output && t.status !== 'running' && t.status !== 'pending' ? shots(t.output) : [])
  return <>{list.length < 5 ? <div className="steps">{rows}</div> : <details className="steps many" open={live || undefined}>
    <summary title={tr('Pokaż lub ukryj kroki')}><Icon name="ChevronRight" size={14} /><b>{tr('Kroki: ')}{list.length}</b><span>{[...new Set(list.map(t => t.name))].join(', ')}</span>{bad > 0 && <small className="error">{tr('Błędy: ')}{bad}</small>}</summary>
    {rows}</details>}
    {pictures.length > 0 && <div className="shots">{pictures.map((f, i) => <Shot key={f + i} file={f} />)}</div>}</>
}
/** Własna wiadomość. Wklejony log nie zajmuje całej rozmowy. */
function Mine({ text }: { text: string }) {
  const [all, show] = useState(false), long = text.length > 1600 || text.split('\n').length > 18
  return <div className={'md' + (long && !all ? ' cut' : '')}>{long && !all ? <div>{text}</div> : text}{long && <Button icon={all ? 'ArrowUp' : 'ArrowDown'} tip={all ? tr('Zwiń wiadomość') : tr('Pokaż całą wiadomość')} click={() => show(!all)}>{all ? tr('Zwiń') : tr('Pokaż całość')}</Button>}</div>
}
export function Turn({ m, engine, taskId, live = false, cwd = '' }: { m: Message, engine: string, taskId?: string, live?: boolean, cwd?: string }) {
  return <article className={m.user ? 'mine' : ''} id={taskId ? 'task-' + taskId : undefined}>
    <div className="by">{m.user ? tr('Ty') : engine}<Copy text={m.content} /></div>
    {m.reasoning && <details className="thought"><summary title={tr('Pokaż lub ukryj rozumowanie')}><Icon name="ChevronRight" size={14} />{tr('Rozumowanie')}</summary><Markdown text={m.reasoning} /></details>}
    <Steps list={m.tools.filter(t => !isTodo(t.name))} live={live} cwd={cwd} />
    {m.user ? <Mine text={m.content} /> : <Markdown text={m.content} />}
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
