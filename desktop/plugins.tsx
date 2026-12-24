import { useState } from 'react'
import icons from './icons.json'
import { Button, Copy, Icon, Markdown, type Glyph } from './widgets'
import type { Block, Field, Installed, PluginAction, PluginInfo, PluginState, State } from './types'
import { tr } from './lang'

export const glyph = (name?: string): Glyph => name && Object.hasOwn(icons, name) ? name as Glyph : 'Plug'
type Run = (op: string, id?: string, name?: string, value?: unknown) => Promise<void>

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l')
/** Lista pluginów: zainstalowane, gotowe do instalacji i instalacja z folderu. */
export function PluginList({ plugins, run, open }: { plugins: PluginState, run: Run, open: (id: string) => void }) {
  const [query, search] = useState(''), [group, pick] = useState('')
  const all = [...plugins.installed, ...plugins.available], groups = [...new Set(all.map(p => p.category || tr('Inne')))].sort((a, b) => a.localeCompare(b, 'pl'))
  const fits = (p: PluginInfo) => (!group || (p.category || tr('Inne')) === group) && fold(p.name + ' ' + p.description).includes(fold(query))
  const mine = plugins.installed.filter(fits), more = plugins.available.filter(fits)
  const access = (p: PluginInfo) => p.permissions.length > 0 && <details className="access"><summary><Icon name="ShieldCheck" size={14} />{tr('Dostęp · ')}{p.permissions.length}</summary><ul>{p.permissions.map(x => <li key={x}>{x}</li>)}</ul></details>
  return <div className="scroll page"><div className="column broad">
    <h1>{tr('Pluginy')}</h1>
    <p className="lead">{tr('Dodają do OctoCode nowe funkcje. Każdy działa w osobnym procesie i możesz go w każdej chwili wyłączyć.')}</p>
    <div className="row wrap filters"><label className="finder"><Icon name="Search" /><input value={query} onChange={e => search(e.target.value)} placeholder={tr('Szukaj pluginu…')} aria-label={tr('Szukaj pluginu')} /></label>
      {['', ...groups].map(g => <button key={g} className={'pill ' + (g === group ? 'on' : '')} aria-pressed={g === group} title={g ? tr(g) : tr('Wszystkie')} onClick={() => pick(g)}><Icon name={glyph({ '': 'Plug', AI: 'Brain', Kod: 'Code', Praca: 'Clock', System: 'Cpu' }[g])} size={14} />{g ? tr(g) : tr('Wszystkie')}</button>)}</div>
    {mine.length > 0 && <h4>{tr('Zainstalowane · ')}{mine.length}</h4>}
    <div className="tiles">{mine.map(p => <section className={'card plugin ' + (p.enabled ? '' : 'off')} key={p.id}>
      <div className="badge-icon"><Icon name={glyph(p.icon)} size={20} /></div>
      <div className="grow">
        <div className="title"><b>{p.name}</b><small>{p.version}</small></div>
        <p>{p.description}</p>
        {p.error && <p className="error">{p.error}</p>}
        <div className="row wrap">
          {p.running && <Button icon="ArrowRight" cls="primary" tip={tr('Otwórz ') + p.name} click={() => open(p.id)}>{tr('Otwórz')}</Button>}
          {p.update && <Button icon="Download" tip={tr('Zaktualizuj do ') + p.update} click={() => run('install', p.id)}>{tr('Zaktualizuj do ')}{p.update}</Button>}
          <Button icon="Trash2" tip={tr('Usuń ') + p.name} click={() => { if (confirm(tr('Usunąć plugin „') + p.name + '” razem z jego danymi?')) void run('remove', p.id) }}>{tr('Usuń')}</Button>
        </div>
      </div>
      <label className="switch" title={p.enabled ? tr('Wyłącz plugin') : tr('Włącz plugin')}><input type="checkbox" role="switch" aria-label={tr('Włączony: ') + p.name} checked={p.enabled} onChange={e => run(e.target.checked ? 'enable' : 'disable', p.id)} /><span /></label>
    </section>)}</div>
    {more.length > 0 && <h4>{tr('Do zainstalowania · ')}{more.length}</h4>}
    <div className="tiles">{more.map(p => <section className="card plugin" key={p.id}>
      <div className="badge-icon"><Icon name={glyph(p.icon)} size={20} /></div>
      <div className="grow">
        <div className="title"><b>{p.name}</b><small>{tr(p.category || '')}</small></div>
        <p>{p.description}</p>
        {access(p)}
        <div className="row"><Button icon="Download" cls="primary" tip={tr('Zainstaluj ') + p.name} click={() => run('install', p.id)}>{tr('Zainstaluj')}</Button></div>
      </div>
    </section>)}</div>
    {!mine.length && !more.length && all.length > 0 && <p>{tr('Nic nie pasuje do wyszukiwania.')}</p>}
    <h4>{tr('Własny plugin')}</h4>
    <section className="card plugin">
      <div className="badge-icon"><Icon name="FolderOpen" size={20} /></div>
      <div className="grow"><b>{tr('Zainstaluj z folderu')}</b><p>{tr('Wskaż folder z plikiem ')}<code>plugin.json</code>{tr('. Zobaczysz, do czego plugin chce mieć dostęp.')}</p></div>
      <Button icon="FolderOpen" tip={tr('Wybierz folder pluginu')} click={() => run('folder')}>{tr('Wybierz folder')}</Button>
    </section>
  </div></div>
}

/** Widok pluginu. Rysujemy tylko znane bloki, a treść zawsze pozostaje tekstem. */
export function PluginPage({ plugin, s, run }: { plugin: Installed, s: State, run: Run }) {
  const act = (a: PluginAction, value?: unknown) => void run('action', plugin.id, a.action, value ?? a.value)
  const blocks = plugin.view?.blocks || [], cards = blocks.filter(b => b.type === 'card').length
  return <div className="scroll page"><div className="column">
    <h1>{plugin.name}</h1>
    <p className="lead">{plugin.description}</p>
    {plugin.error && <div className="line error">{plugin.error}</div>}
    {!plugin.view && !plugin.error && <p>{tr('Uruchamiam plugin…')}</p>}
    {blocks.map((b, i) => b.type === 'form' ? <Form key={[b.id, cards, b.rev].join()} b={b} s={s} act={act} /> : <Item key={'id' in b ? b.id : i} b={b} act={act} />)}
  </div></div>
}
function Item({ b, act }: { b: Exclude<Block, { type: 'form' }>, act: (a: PluginAction) => void }) {
  if (b.type === 'note') return <p className="note">{b.text}</p>
  const buttons = (list?: PluginAction[]) => list?.map((a, i) => <Button key={a.action + i} icon={glyph(a.icon)} cls={a.primary ? 'primary' : ''} tip={a.label} click={() => act(a)}>{a.label}</Button>)
  if (b.type === 'row') return <div className="row wrap acts">{buttons(b.actions)}</div>
  if (b.type === 'stats') return <div className="stats">{b.items.map(([name, value, tone]) => <div className={'card stat ' + (tone || '')} key={name}><small>{name}</small><b>{value}</b></div>)}</div>
  if (b.type === 'bars') {
    const top = b.max || Math.max(1, ...b.items.map(i => i[1])), wide = (n: number) => Math.min(100, Math.max(0, n / top * 100)) + '%'
    return <section className="card"><div className="title"><b>{b.title}</b></div>{b.columns
      ? <><div className="columns" role="img" aria-label={b.title + ': ' + b.items.map(i => i[1]).join(', ')}>{b.items.map(([k, n], i) => <i key={i} title={k + ': ' + n} style={{ height: wide(n) }} />)}</div>{b.items.length > 1 && <div className="ends"><small>{b.items[0][0]}</small><small>{tr('maks. ')}{Math.max(...b.items.map(i => i[1]))}</small><small>{b.items.at(-1)![0]}</small></div>}</>
      : <div className="bars">{b.items.map(([k, n], i) => <div key={i}><span className="ell" title={k}>{k}</span><u><i style={{ width: wide(n) }} /></u><b>{n}</b></div>)}{!b.items.length && <p>{tr('Brak danych.')}</p>}</div>}</section>
  }
  if (b.type === 'list') return <section className="card items"><div className="title"><b className="ell">{b.title}</b></div>
    {!b.items.length && <p>{b.empty || tr('Pusto.')}</p>}
    {b.items.map((x, i) => <div className="entry" key={i}><div className="grow"><span className="name">{x.title}</span>{x.text && <small>{x.text}</small>}</div>{x.meta && <small className="meta">{x.meta}</small>}
      {x.badge && <span className={'badge ' + (x.badge.tone || '')}>{x.badge.text}</span>}{x.actions?.map((a, k) => <Button key={k} icon={glyph(a.icon)} tip={a.label} click={() => act(a)} />)}</div>)}</section>
  if (b.type === 'text') return <details className="card result" open={b.open || undefined}><summary><Icon name="ChevronRight" /><b className="ell">{b.title}</b><i /><Copy text={b.text} /></summary>
    {b.code ? <pre>{b.text}</pre> : b.plain ? <div className="md">{b.text}</div> : <Markdown text={b.text} />}{!!b.actions?.length && <div className="row wrap">{buttons(b.actions)}</div>}</details>
  if (b.type !== 'card') return null
  return <section className="card job">
    <div className="title"><b className="ell">{b.title}</b>{b.badge && <span className={'badge ' + b.badge.tone}>{b.badge.text}</span>}</div>
    {b.text && <p className="now">{b.text}</p>}
    {b.meta && <dl>{b.meta.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {b.quote && <blockquote>{b.quote}</blockquote>}
    <div className="row wrap">{buttons(b.actions)}</div>
    {b.details && <details><summary><Icon name="ChevronRight" />{tr('Instrukcje')}</summary><div className="md">{b.details}</div></details>}
    {!!b.log?.length && <details open><summary><Icon name="ChevronRight" />{tr('Przebieg · ')}{b.log.length}</summary>
      <ol className="log">{[...b.log].reverse().map((l, i) => <li key={b.log!.length - i}><time>{l.time}</time><b>{l.who}</b><span>{l.text}</span></li>)}</ol></details>}
  </section>
}
function Form({ b, s, act }: { b: Extract<Block, { type: 'form' }>, s: State, act: (a: PluginAction, value?: unknown) => void }) {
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
  return <details className="card form" open={b.open || undefined}>
    <summary><Icon name="ChevronRight" /><b>{b.title}</b>{b.sub && <small className="ell">{b.sub}</small>}</summary>
    <div className="fields grid">{b.fields.filter(f => f.type !== 'hidden').map(f => f.type === 'check'
      ? <label className="check wide" key={f.key}><input type="checkbox" checked={!!value(f)} onChange={e => set({ ...values, [f.key]: e.target.checked })} />{f.label}</label>
      : <label key={f.key} className={f.wide ?? (f.type === 'area' || f.options?.length !== 2 && f.type === 'select') ? 'wide' : ''}>{f.label}{input(f)}{f.hint && <small>{f.hint}</small>}</label>)}
    </div>
    <div className="row wrap">{b.actions.map(a => <Button key={a.action} icon={glyph(a.icon)} cls={a.primary ? 'primary' : ''} tip={a.label}
      click={() => act(a, a.plain ? undefined : Object.fromEntries(b.fields.map(f => [f.key, value(f)])))}>{a.label}</Button>)}</div>
  </details>
}
