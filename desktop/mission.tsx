import { useState } from 'react'
import { Button, Icon, Markdown, Shot, statuses } from './widgets'
import { Mark } from './todo'
import type { Action, Mission } from './types'
import { tr } from './lang'

const states: Record<string, [string, string]> = {
  running: [tr('W toku'), 'live'], pausing: [tr('Kończy zadania'), 'warn'], paused: [tr('Wstrzymana'), 'warn'], stopped: [tr('Zatrzymana'), 'warn'], planned: [tr('Plan gotowy'), 'live'],
  blocked: [tr('Wymaga uwagi'), 'error'], unverified: [tr('Bez pełnego sprawdzenia'), 'warn'], done: [tr('Gotowa'), 'ok']
}
const checks: Record<string, [string, string]> = { ok: ['completed', tr('przeszło')], fail: ['error', tr('nie przeszło')], skipped: ['cancelled', tr('pominięto')], '': ['pending', tr('jeszcze nie sprawdzono')] }

/** Numer trwającej albo ostatniej próby. */
const attempt = (t: Mission['tasks'][0]) => t.tries + (t.status === 'completed' || t.status === 'error' ? 0 : 1)
/** Drugie kliknięcie przed zmianą plików: najpierw widać, co się stanie. */
const Sure = ({ text, label, yes, no }: { text: string, label: string, yes: () => void, no: () => void }) => <div className="sure"><p>{text}</p>
  <div className="row wrap"><Button icon="RotateCcw" cls="primary" tip={label} click={yes}>{label}</Button><Button icon="X" tip={tr('Zostaw pliki bez zmian')} click={no}>{tr('Anuluj')}</Button></div></div>
const rewind = (u: { back: string[], gone: number }) => tr('Pliki wrócą do stanu sprzed tego zadania. Znikną też późniejsze zmiany, także Twoje. Pliki ignorowane przez Git zostaną. ')
  + tr('Do kolejki wróci: ') + u.back.join(', ') + '.' + (u.gone ? tr(' Późniejsze naprawy znikną z listy.') : '') + tr(' Cofnięcie można potem odwrócić.')
/** Panel misji. Wszystkie liczby pochodzą ze stanu zadań w programie. */
export function MissionPanel({ m, act, root, insert }: { m: Mission, act: Action, root: string, insert: (text: string) => void }) {
  const [name, tone] = states[m.status] || states.running, going = m.status === 'running' || m.status === 'pausing', over = m.status === 'done' || m.status === 'unverified'
  const [sure, ask] = useState('')
  const proven = m.criteria.filter(c => c.state === 'ok').length
  return <section className="mission" aria-label={tr('Misja')}>
    <header><Icon name="Workflow" /><b>{tr('Misja')}</b><span className={'badge ' + tone} role="status">{name}</span>
      <div className="row wrap">
        {going ? m.status === 'pausing' ? <Button icon="Play" tip={tr('Cofnij pauzę')} click={() => act('missionResume')}>{tr('Cofnij pauzę')}</Button> : <Button icon="Pause" tip={tr('Dokończ bieżące zadania i wstrzymaj misję')} click={() => act('missionPause')}>{tr('Pauza')}</Button>
          : !over && <Button icon="Play" cls="primary" tip={m.status === 'planned' ? tr('Zbuduj aplikację według planu') : tr('Wznów misję')} click={() => act('missionResume')}>{m.status === 'planned' ? tr('Uruchom') : tr('Wznów')}</Button>}
        <Button icon="FileText" tip={tr('Zapisz i pokaż raport')} click={() => act('missionReport')}>{tr('Raport')}</Button>
        {going && <Button icon="Square" cls="stop" tip={tr('Przerwij misję teraz')} click={() => act('missionStop')}>{tr('Zatrzymaj')}</Button>}
      </div></header>
    <p className="goal">{m.goal}</p>
    <div className="gauge"><div role="progressbar" aria-label={tr('Postęp misji')} aria-valuenow={m.percent} aria-valuemin={0} aria-valuemax={100}><i style={{ width: m.percent + '%' }} /></div><b>{m.percent}%</b></div>
    <ul className="stages">{m.stages.map(s => <li key={s.name} className={s.status}><Mark status={s.status} />{s.name}</li>)}</ul>
    <dl><div><dt>{tr('Aktywni agenci')}</dt><dd>{m.agents}/{m.max}</dd></div><div><dt>{tr('Zakończone zadania')}</dt><dd>{m.done}/{m.total}</dd></div><div className={m.errors ? 'bad' : ''}><dt>{tr('Błędy do rozwiązania')}</dt><dd>{m.errors}</dd></div></dl>
    {m.reason && <p className="why">{m.reason}</p>}
    {m.undone && (sure === '*' ? <Sure text={tr('Pliki i zadania wrócą do stanu sprzed cofnięcia zadania „') + m.undone + tr('”. Obecny stan też zostanie zapisany.')} label={tr('Na pewno? Przywróć')} yes={() => { ask(''); act('missionRedo') }} no={() => ask('')} />
      : <div className="row redo"><Button icon="History" tip={tr('Przywróć pliki i zadania sprzed cofnięcia „') + m.undone + '”'} click={() => ask('*')}>{tr('Odwróć cofnięcie')}</Button></div>)}
    {m.look?.pattern && <div className="look"><figure><figcaption>{tr('Wzór')}</figcaption><Shot key={m.look.pattern} file={m.look.pattern} /></figure>
      {m.look.shot && <figure><figcaption>{tr('Aplikacja')}{m.look.score != null && <>{tr(' · podobieństwo ')}{m.look.score}/100</>}</figcaption><Shot key={m.look.shot} file={m.look.shot} /></figure>}
      <small>{m.look.note || (m.look.judge ? m.look.differences.length ? tr(`${m.look.judge}: różnic ${m.look.differences.length}, runda poprawek ${m.look.rounds} z 3`) : tr(`${m.look.judge}: wygląda jak wzór`) : tr('Porównanie po zbudowaniu aplikacji.'))}</small></div>}
    <details key={over ? 'po' : 'w toku'} open={!over}><summary title={tr('Pokaż lub ukryj zadania')}><Icon name="ChevronRight" />{tr('Zadania')}<small>{m.done}/{m.total}</small></summary>
      <ol className="jobs scroll">{m.tasks.map(t => <li key={t.id} id={'task-' + root + '-' + t.id} className={t.status} title={t.files.length ? tr('Pliki: ') + t.files.join(', ') : undefined}>
        <Mark status={t.status} /><div><span>{t.title}</span>
          <small>{[t.stage, t.level, t.engine || (t.level ? '' : 'OctoCode'), attempt(t) > 1 ? tr('próba ') + attempt(t) : ''].filter(Boolean).join(' · ')}</small>
          {t.status === 'running' && t.now && <small className="ell now">{t.now}</small>}
          {!!t.helpers?.length && <ul className="helpers">{t.helpers.map(h => <li key={h.id}><Mark status={h.status} /><span className="ell"><b>{h.engine}</b> {h.title}</span><small>{statuses[h.status] || h.status}</small></li>)}</ul>}
          {!!t.shots?.length && <div className="shots">{t.shots.map(f => <Shot key={f} file={f} />)}</div>}
          {t.error && <pre>{t.error}</pre>}
          {t.undo && sure === t.id && <Sure text={rewind(t.undo)} label={tr('Na pewno? Cofnij')} yes={() => { ask(''); act('missionUndo', t.id) }} no={() => ask('')} />}</div>
        {t.undo && <Button icon="RotateCcw" cls="undo" tip={tr('Wróć do stanu sprzed tego zadania')} click={() => ask(sure === t.id ? '' : t.id)} />}</li>)}</ol></details>
    {m.criteria.length > 0 && <details open={over || m.status === 'blocked' || undefined}><summary title={tr('Pokaż lub ukryj kryteria ukończenia')}><Icon name="ChevronRight" />{tr('Kryteria ukończenia')}<small>{proven}/{m.criteria.length}</small></summary>
      <ol className="jobs scroll">{m.criteria.map((c, i) => { const [mark, text] = checks[c.state] || checks['']; return <li key={i} className={mark}><Mark status={mark} /><div><span>{c.text}</span>
        <small>{c.cmd ? <><code>{c.cmd}</code> {text}{c.state === 'fail' && c.code != null && tr(', kod ') + c.code}</> : tr('bez komendy, sprawdź samodzielnie')}</small>
        {c.state === 'fail' && c.output && <pre>{c.output}</pre>}</div></li> })}</ol></details>}
    {m.report_md && <details open className="paper"><summary title={tr('Pokaż lub ukryj raport')}><Icon name="ChevronRight" />{tr('Raport')}<small className="ell">{m.report}</small></summary><Markdown text={m.report_md} /></details>}
    {over && <div className="ship"><b>{tr('Wydanie')}</b><p>{tr('Misja niczego nie opublikowała. Następny krok wymaga Twojej zgody.')}</p>{m.run && <p>{tr('Uruchomienie według planu: ')}<code>{m.run}</code></p>}
      <div className="row wrap"><Button icon="Download" tip={tr('Utwórz lokalne archiwum tar.gz')} click={() => act('missionPack')}>{tr('Spakuj lokalnie')}</Button>
        <Button icon="Send" tip={tr('Wstaw do pola prośbę o plan publikacji')} click={() => insert(tr('Przygotuj publikację tej aplikacji. Najpierw pokaż mi plan i komendy, a uruchom je dopiero po mojej zgodzie.'))}>{tr('Zaplanuj publikację')}</Button></div>
      {m.package && <p>{tr('Paczka: ')}<code>{m.package}</code></p>}</div>}
    {m.notes.length > 0 && <details><summary title={tr('Pokaż lub ukryj uwagi')}><Icon name="ChevronRight" />{tr('Uwagi')}<small>{m.notes.length}</small></summary><ul className="notes">{m.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></details>}
  </section>
}
/** Miejsce panelu: zaraz za ostatnią turą misji. */
export const missionAt = (messages: { user: boolean, content: string }[]) => {
  const i = messages.map(m => m.user && /^(\/mission |\[misja\])/.test(m.content)).lastIndexOf(true)
  return i < 0 ? messages.length : Math.min(messages.length, i + 2)
}
