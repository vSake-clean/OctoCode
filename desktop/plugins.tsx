import { useEffect, useRef, useState } from 'react'
import icons from './icons.json'
import { Button, Copy, Icon, Markdown, type Glyph } from './widgets'
import type { Block, Field, Installed, PluginAction, PluginInfo, PluginState, State } from './types'
import { lang, tr } from './lang'

export const glyph = (name?: string): Glyph => name && Object.hasOwn(icons, name) ? name as Glyph : 'Plug'
type Run = (op: string, id?: string, name?: string, value?: unknown) => Promise<void>

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l')
/** Najpilniejsza etykieta: błąd, start albo stan z kart pluginu. Nic, gdy plugin po prostu działa. */
const TONES = ['error', 'warn', 'live', 'ok']
const badges = (p: Installed) => (p.view?.blocks || []).flatMap(b => b.type === 'card' && b.badge ? [b.badge] : [])
function mood(p: Installed): { text: string, tone?: string } | undefined {
  if (p.error) return { text: tr('Błąd'), tone: 'error' }
  if (!p.view) return { text: tr('Uruchamia się') }
  const rank = (tone: string) => TONES.includes(tone) ? TONES.indexOf(tone) : TONES.length
  return badges(p).sort((a, b) => rank(a.tone) - rank(b.tone))[0]
}
const Access = ({ list }: { list: string[] }) => list.length > 0 && <details className="access"><summary><Icon name="ShieldCheck" size={14} />{tr('Dostęp · ')}{list.length}</summary><ul>{list.map(x => <li key={x}>{x}</li>)}</ul></details>
const remove = (p: Installed, run: Run) => { if (confirm(tr('Usunąć plugin „') + p.name + tr('” razem z jego danymi?'))) void run('remove', p.id) }
const GROUPS: Record<string, string> = { '': 'Plug', AI: 'Brain', Kod: 'Code', Praca: 'Clock', System: 'Cpu' }

/** Przełącznik. Kafel po zmianie przechodzi do innej sekcji, więc `held` oddaje mu fokus z klawiatury. */
function Toggle({ p, held, flip }: { p: Installed, held: boolean, flip: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (held) box.current?.focus({ preventScroll: true }) }, [])
  return <label className="switch" title={p.enabled ? tr('Wyłącz plugin') : tr('Włącz plugin')}><input ref={box} type="checkbox" role="switch" aria-label={tr('Włączony: ') + p.name} checked={p.enabled} onChange={e => flip(e.target.checked)} /><span /></label>
}
/** Lista pluginów: włączone, wyłączone, gotowe do instalacji i instalacja z folderu. */
export function PluginList({ plugins, run, open }: { plugins: PluginState, run: Run, open: (id: string) => void }) {
  const [query, search] = useState(''), [group, pick] = useState(''), held = useRef('')
  const kind = (p: PluginInfo) => p.category || tr('Inne')
  const all = [...plugins.installed, ...plugins.available], groups = [...new Set(all.map(kind))].sort((a, b) => a.localeCompare(b, 'pl'))
  const fits = (p: PluginInfo) => (!group || kind(p) === group) && fold(p.name + ' ' + p.description).includes(fold(query))
  const mine = plugins.installed.filter(fits), on = mine.filter(p => p.enabled), off = mine.filter(p => !p.enabled)
  const more = plugins.available.filter(fits).sort((a, b) => groups.indexOf(kind(a)) - groups.indexOf(kind(b)) || a.name.localeCompare(b.name, 'pl'))
  const tile = (p: Installed) => {
    const state = p.enabled ? mood(p) : undefined
    return <section className={'card plugin ' + (p.enabled ? 'on' : 'off') + (p.enabled || p.update ? '' : ' slim')} key={p.id}>
      <div className="badge-icon"><Icon name={glyph(p.icon)} size={20} /></div>
      <div className="grow">
        <div className="title"><b>{p.name}</b>{state && <span className={'badge ' + (state.tone || '')}>{state.text}</span>}</div>
        <p>{p.description}</p>
        {p.error && <p className="error">{p.error}</p>}
      </div>
      <Toggle p={p} held={held.current === p.id} flip={on => { held.current = p.id; void run(on ? 'enable' : 'disable', p.id) }} />
      <div className="row wrap deeds">
        {p.running && <Button icon="ArrowRight" cls="open" tip={tr('Otwórz ') + p.name} click={() => open(p.id)}>{tr('Otwórz')}</Button>}
        {p.enabled && p.error && !p.running && <Button icon="RotateCcw" tip={tr('Uruchom ponownie ') + p.name} click={() => run('enable', p.id)}>{tr('Uruchom ponownie')}</Button>}
        {p.update && <Button icon="Download" tip={tr('Zaktualizuj do ') + p.update} click={() => run('install', p.id)}>{tr('Zaktualizuj do ')}{p.update}</Button>}
        <small>{p.version}</small><Button icon="Trash2" cls="quiet" tip={tr('Usuń ') + p.name} click={() => remove(p, run)} />
      </div>
    </section>
  }
  return <div className="scroll page"><div className="column broad catalog">
    <h1>{tr('Pluginy')}</h1>
    <p className="lead">{tr('Dodają do OctoCode nowe funkcje. Każdy działa w osobnym procesie i możesz go w każdej chwili wyłączyć.')}</p>
    <div className="row wrap filters"><label className="finder"><Icon name="Search" /><input value={query} onChange={e => { held.current = ''; search(e.target.value) }} placeholder={tr('Szukaj pluginu…')} aria-label={tr('Szukaj pluginu')} /></label>
      {['', ...groups].map(g => <button key={g} className={'pill ' + (g === group ? 'on' : '')} aria-pressed={g === group} title={g ? tr(g) : tr('Wszystkie')} onClick={() => pick(g)}><Icon name={glyph(GROUPS[g])} size={14} />{g ? tr(g) : tr('Wszystkie')}<small>{g ? all.filter(p => kind(p) === g).length : all.length}</small></button>)}</div>
    {!plugins.installed.length && more.length > 0 && <p className="blank">{tr('Nie masz jeszcze żadnego pluginu. Zainstaluj pierwszy z listy poniżej, a włączy się od razu.')}</p>}
    {on.length > 0 && <><h4>{tr('Włączone · ')}{on.length}</h4><div className="tiles">{on.map(tile)}</div></>}
    {off.length > 0 && <><h4>{tr('Zainstalowane, ale wyłączone · ')}{off.length}</h4><div className="tiles">{off.map(tile)}</div></>}
    {more.length > 0 && <><h4>{tr('Do zainstalowania · ')}{more.length}</h4><div className="tiles offers">{more.map(p => <section className="plugin offer" key={p.id}>
      <div className="badge-icon"><Icon name={glyph(p.icon)} size={20} /></div>
      <div className="grow">
        <div className="title"><b>{p.name}</b><small>{tr(p.category || '')}</small></div>
        <p>{p.description}</p>
        <Access list={p.permissions} />
      </div>
      <Button icon="Download" tip={tr('Zainstaluj ') + p.name} click={() => run('install', p.id)}>{tr('Zainstaluj')}</Button>
    </section>)}</div></>}
    {!mine.length && !more.length && all.length > 0 && <div className="blank"><p>{tr('Nic nie pasuje do wyszukiwania.')}</p><Button icon="X" tip={tr('Pokaż wszystkie pluginy')} click={() => { search(''); pick('') }}>{tr('Pokaż wszystkie pluginy')}</Button></div>}
    <h4>{tr('Własny plugin')}</h4>
    <section className="plugin offer">
      <div className="badge-icon"><Icon name="FolderOpen" size={20} /></div>
      <div className="grow"><div className="title"><b>{tr('Zainstaluj z folderu')}</b></div><p>{tr('Wskaż folder z plikiem ')}<code>plugin.json</code>{tr('. Zobaczysz, do czego plugin chce mieć dostęp.')}</p></div>
      <Button icon="FolderOpen" tip={tr('Wybierz folder pluginu')} click={() => run('folder')}>{tr('Wybierz folder')}</Button>
    </section>
  </div></div>
}

type Act = (a: PluginAction, value?: unknown) => void
/** Wiersz przycisków z tą samą akcją i różnymi wartościami to wybór, np. 7, 14 albo 30 dni. `primary` oznacza w nim wybrany. */
const choice = (list: PluginAction[] = []) => list.length > 1 && list.every(a => a.action === list[0].action) && new Set(list.map(a => JSON.stringify(a.value))).size === list.length
/** Blok zwinięty na starcie ma własny główny przycisk, bo widać go dopiero po otwarciu. */
const shut = (b: Block) => (b.type === 'form' || b.type === 'text') && !b.open
const leads = (b: Block) => 'actions' in b && !shut(b) && !(b.type === 'row' && choice(b.actions)) && !!b.actions?.some(a => a.primary)
/** Przyciski bloku: najwyżej jeden główny, a usuwanie ciche i odsunięte na koniec wiersza. */
function Deeds({ list = [], main, act, cls = '' }: { list?: PluginAction[], main: boolean, act: Act, cls?: string }) {
  const chief = main ? list.findIndex(a => a.primary) : -1, risky = (a: PluginAction) => a.icon === 'Trash2' && !a.primary
  const button = (a: PluginAction) => { const i = list.indexOf(a); return <Button key={a.action + i} icon={glyph(a.icon)} cls={i === chief ? 'primary' : a.primary ? 'second' : risky(a) ? 'quiet' : ''} tip={a.label} click={() => act(a)}>{a.label}</Button> }
  return list.length > 0 && <div className={'row wrap deeds ' + cls}>{list.filter(a => !risky(a)).map(button)}{list.filter(risky).map(button)}</div>
}

/** Widok pluginu. Rysujemy tylko znane bloki, a treść zawsze pozostaje tekstem. */
export function PluginPage({ plugin, s, run }: { plugin: Installed, s: State, run: Run }) {
  const act: Act = (a, value) => void run('action', plugin.id, a.action, value ?? a.value)
  const blocks = plugin.view?.blocks || [], cards = blocks.filter(b => b.type === 'card').length, chief = blocks.findIndex(leads)
  const state = mood(plugin) || { text: tr('Włączony'), tone: 'ok' }
  // jedyna etykieta mówi o całym pluginie, więc stoi przy jego nazwie, a nie drugi raz na karcie
  const bare = !plugin.error && badges(plugin).length === 1
  // poziome wykresy stojące obok siebie idą parami; ostatni bez pary zajmuje całą szerokość
  const flat = (b?: Block) => b?.type === 'bars' && !b.columns
  const half = (i: number) => {
    let from = i, to = i
    while (flat(blocks[from - 1])) from--
    while (flat(blocks[to + 1])) to++
    return flat(blocks[i]) && to > from && !(i === to && (to - from) % 2 === 0)
  }
  return <div className="scroll page"><div className="column plug">
    <div className="about">
      <div className="badge-icon"><Icon name={glyph(plugin.icon)} size={22} /></div>
      <div className="grow"><div className="title"><h1>{plugin.name}</h1><span className={'badge ' + (state.tone || '')}>{state.text}</span></div><p className="lead">{plugin.description}</p></div>
    </div>
    {plugin.error && <section className="fault" role="alert"><Icon name="CircleAlert" size={18} />
      <div className="grow"><b>{plugin.running ? tr('Coś się nie udało') : tr('Plugin nie działa')}</b><p>{plugin.error}</p></div>
      {!plugin.running && <Button icon="RotateCcw" cls="primary" tip={tr('Uruchom ponownie')} click={() => run('enable', plugin.id)}>{tr('Uruchom ponownie')}</Button>}</section>}
    {!plugin.view && !plugin.error && <p className="blank wait"><Icon name="Loader" />{tr('Uruchamiam plugin…')}</p>}
    <div className="blocks">{blocks.map((b, i) => b.type === 'form' ? <Form key={[b.id, cards, b.rev].join()} b={b} s={s} act={act} main={i === chief || shut(b)} />
      : <Item key={'id' in b ? b.id : i} b={b} act={act} main={i === chief || shut(b)} bare={bare} half={half(i)} />)}</div>
    <div className="manage"><Access list={plugin.permissions} /><small>{tr('Wersja ')}{plugin.version}</small><i />
      <Button icon="Pause" tip={tr('Wyłącz plugin')} click={() => run('disable', plugin.id)}>{tr('Wyłącz plugin')}</Button>
      <Button icon="Trash2" cls="quiet" tip={tr('Usuń ') + plugin.name} click={() => remove(plugin, run)}>{tr('Usuń plugin')}</Button></div>
  </div></div>
}
const num = (n: number) => typeof n === 'number' ? n.toLocaleString(lang === 'pl' ? 'pl-PL' : 'en-US') : n
function Bars({ b, half }: { b: Extract<Block, { type: 'bars' }>, half: boolean }) {
  const values = b.items.map(i => i[1]), n = values.length, last = n - 1
  const top = b.max || Math.max(1, ...values), wide = (v: number) => Math.min(100, Math.max(0, v / top * 100)) + '%'
  // podpis pod co którymś słupkiem; przy gęstym wykresie wartość mają szczyt i ostatni słupek, resztę pokazuje dymek
  const marks = n < 8 ? n : 5, ticks = new Set(Array.from({ length: marks }, (_, i) => Math.round(i * last / Math.max(1, marks - 1)))), peak = values.indexOf(Math.max(...values))
  const empty = !n || b.columns && !b.max && values.every(v => !v)
  return <section className={'card' + (half ? ' half' : '')}><div className="title"><b className="ell" title={b.title}>{b.title}</b></div>
    {empty ? <p className="blank">{tr('Nie ma jeszcze danych. Wykres pojawi się, gdy coś się tu uzbiera.')}</p> : b.columns
      ? <div className="columns" role="img" aria-label={b.title + ': ' + b.items.map(([k, v]) => k + ' ' + num(v)).join(', ')}>{b.items.map(([k, v], i) => <div key={i} className={v ? '' : 'zero'} title={k + ': ' + num(v)}>
        {(n <= 16 || i === peak || i === last) && <b style={{ bottom: wide(v) }}>{num(v)}</b>}<i style={{ height: wide(v) }} />{ticks.has(i) && <small>{k}</small>}</div>)}</div>
      : <div className="bars">{b.items.map(([k, v], i) => <div key={i}><span className="ell" title={k}>{k}</span><u><i style={{ width: wide(v) }} /></u><b>{num(v)}</b></div>)}</div>}</section>
}
const SHORT = 12
function List({ b, act }: { b: Extract<Block, { type: 'list' }>, act: Act }) {
  const [all, show] = useState(false), n = b.items.length, long = n > SHORT + 2, items = long && !all ? b.items.slice(0, SHORT) : b.items
  return <section className="card items"><div className="title"><b className="ell" title={b.title}>{b.title}</b>{n > 0 && !b.title.includes(String(n)) && <small>{n}</small>}</div>
    {!n && <p className="blank">{b.empty || tr('Nic tu jeszcze nie ma. Lista wypełni się po pierwszej akcji.')}</p>}
    {items.map((x, i) => <div className="entry" key={i}><div className="grow"><span className="name">{x.title}</span>{x.text && <small>{x.text}</small>}</div>{x.meta && <small className="meta">{x.meta}</small>}
      {x.badge && <span className={'badge ' + (x.badge.tone || '')}>{x.badge.text}</span>}{x.actions?.map((a, k) => <Button key={k} icon={glyph(a.icon)} tip={a.label} click={() => act(a)} />)}</div>)}
    {long && <Button icon={all ? 'ArrowUp' : 'ArrowDown'} cls="rest" tip={all ? tr('Zwiń listę') : tr('Pokaż całą listę')} click={() => show(!all)}>{all ? tr('Zwiń listę') : <>{tr('Pokaż pozostałe · ')}{n - SHORT}</>}</Button>}</section>
}
function Item({ b, act, main, bare, half }: { b: Exclude<Block, { type: 'form' }>, act: Act, main: boolean, bare: boolean, half: boolean }) {
  if (b.type === 'note') return b.text ? <p className="note">{b.text}</p> : null
  if (b.type === 'row') return choice(b.actions)
    ? <div className="row segments" role="group">{b.actions.map((a, i) => <button type="button" key={i} className={a.primary ? 'on' : ''} aria-pressed={!!a.primary} title={a.label} onClick={() => act(a)}>{a.label}</button>)}</div>
    : <Deeds list={b.actions} main={main} act={act} cls="acts" />
  if (b.type === 'stats') return <div className="stats">{b.items.map(([name, value, tone]) => <div className={'card stat ' + (tone || '')} key={name}><small>{name}</small><b>{value}</b></div>)}</div>
  if (b.type === 'bars') return <Bars b={b} half={half} />
  if (b.type === 'list') return <List b={b} act={act} />
  if (b.type === 'text') return <details className="card result" open={b.open || undefined}><summary><Icon name="ChevronRight" /><b className="ell">{b.title}</b><i /><Copy text={b.text} /></summary>
    {b.code ? <pre>{b.text}</pre> : b.plain ? <div className="md">{b.text}</div> : <Markdown text={b.text} />}<Deeds list={b.actions} main={main} act={act} /></details>
  if (b.type !== 'card') return null
  return <section className="card job">
    <div className="title"><b className="ell" title={b.title}>{b.title}</b>{b.badge && !bare && <span className={'badge ' + b.badge.tone}>{b.badge.text}</span>}</div>
    {b.text && <p className="now">{b.text}</p>}
    {b.meta && <dl>{b.meta.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {b.quote && <blockquote>{b.quote}</blockquote>}
    <Deeds list={b.actions} main={main} act={act} />
    {b.details && <details><summary><Icon name="ChevronRight" />{tr('Instrukcje')}</summary><div className="md">{b.details}</div></details>}
    {!!b.log?.length && <details open><summary><Icon name="ChevronRight" />{tr('Przebieg · ')}{b.log.length}</summary>
      <ol className="log">{[...b.log].reverse().map((l, i) => <li key={b.log!.length - i}><time>{l.time}</time><b>{l.who}</b><span>{l.text}</span></li>)}</ol></details>}
  </section>
}
function Form({ b, s, act, main }: { b: Extract<Block, { type: 'form' }>, s: State, act: Act, main: boolean }) {
  const [values, set] = useState<Record<string, unknown>>({})
  const engines: [string, string][] = [...s.engines.filter(e => e.key !== 'opencode').map((e): [string, string] => [e.key, e.name + ' · Firefox']),
    ...[...s.models].sort((x, y) => Number(/deepseek/i.test(y)) - Number(/deepseek/i.test(x))).map((m): [string, string] => [m, m + ' · OpenCode'])]
  const choices = (f: Field) => f.type === 'engine' ? engines : f.options || []
  const value = (f: Field) => {
    const v = values[f.key] ?? f.value
    if (f.type !== 'select' && f.type !== 'engine') return v ?? ''
    return choices(f).some(([k]) => k === v) ? v : choices(f)[0]?.[0] ?? ''
  }
  const input = (f: Field) => {
    const common = { value: String(value(f)), onChange: (e: { target: { value: string } }) => set({ ...values, [f.key]: e.target.value }) }
    if (f.type === 'area') return <textarea rows={f.rows || 3} {...common} />
    if (f.type === 'number') return <input type="number" min={f.min} max={f.max} {...common} />
    if (f.type === 'secret') return <input type="password" autoComplete="off" placeholder={f.empty} {...common} />
    if (f.type !== 'select' && f.type !== 'engine') return <input type="text" {...common} />
    return choices(f).length ? <select {...common}>{choices(f).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select> : <em>{f.empty || tr('Brak opcji')}</em>
  }
  // pola wyboru stojące obok siebie to jedna zwarta grupa
  const groups: Field[][] = []
  for (const f of b.fields) if (f.type !== 'hidden') f.type === 'check' && groups.at(-1)?.[0].type === 'check' ? groups.at(-1)!.push(f) : groups.push([f])
  return <details className="card form" open={b.open || undefined}>
    <summary><Icon name="ChevronRight" /><b>{b.title}</b>{b.sub && <small className="ell">{b.sub}</small>}</summary>
    <div className="fields grid">{groups.map(([f, ...more]) => f.type === 'check'
      ? <div className="checks wide" key={f.key}>{[f, ...more].map(f => <label className="check" key={f.key}><input type="checkbox" checked={!!value(f)} onChange={e => set({ ...values, [f.key]: e.target.checked })} />{f.label}</label>)}</div>
      : <label key={f.key} className={f.wide ?? (f.type === 'area' || f.options?.length !== 2 && f.type === 'select') ? 'wide' : ''}>{f.label}{input(f)}{f.hint && <small>{f.hint}</small>}</label>)}
    </div>
    <Deeds list={b.actions} main={main} act={a => act(a, a.plain ? undefined : Object.fromEntries(b.fields.map(f => [f.key, value(f)])))} />
  </details>
}
