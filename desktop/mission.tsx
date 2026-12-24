import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Icon, Markdown, Shot, statuses, type Glyph } from './widgets'
import { Mark } from './todo'
import type { Action, Mission } from './types'
import { tr } from './lang'

type Job = Mission['tasks'][0]
const states: Record<string, [string, string]> = {
  running: [tr('W toku'), 'live'], pausing: [tr('Kończy zadania'), 'warn'], paused: [tr('Wstrzymana'), 'warn'], stopped: [tr('Zatrzymana'), 'warn'], planned: [tr('Plan gotowy'), 'live'],
  blocked: [tr('Wymaga uwagi'), 'error'], unverified: [tr('Bez pełnego sprawdzenia'), 'warn'], done: [tr('Gotowa'), 'ok']
}
/** Czego misja chce od użytkownika. Gdy pracuje sama, tego paska nie ma. */
const calls: Record<string, [Glyph, string, string?]> = {
  pausing: ['Pause', tr('Dokańcza bieżące zadania, nowych nie zaczyna')], paused: ['Pause', tr('Czeka, aż ją wznowisz')], stopped: ['Square', tr('Zatrzymana, czeka na wznowienie')], planned: ['Play', tr('Plan czeka na uruchomienie')],
  blocked: ['CircleAlert', tr('Misja stoi i czeka na Ciebie'), tr('Wznowienie daje zadaniom nowe próby. Wcześniej możesz poprawić pliki albo zmienić modele w ustawieniach.')],
  unverified: ['Eye', tr('Skończona, ale sprawdź ją przed użyciem')], done: ['CircleCheck', tr('Aplikacja gotowa')]
}
const checks: Record<string, [string, string]> = { ok: ['completed', tr('przeszło')], fail: ['error', tr('nie przeszło')], skipped: ['cancelled', tr('pominięto')], '': ['pending', tr('jeszcze nie sprawdzono')] }
const LEVELS = [tr('Podstawa'), tr('Rozwój'), tr('Trudne części'), tr('Wykończenie')]
/** Tyle czekających zadań widać od razu. */
const NEXT = 5

/** Numer trwającej albo ostatniej próby. */
const attempt = (t: Job) => t.tries + (t.status === 'completed' || t.status === 'error' ? 0 : 1)
/** Poziom, od którego zadanie zaczęło. Program podaje tylko bieżący, więc o mocniejszym modelu piszemy, gdy widzieliśmy zmianę. */
const began = new Map<string, number>()
function climbed(root: string, t: Job) {
  const key = root + '-' + t.id, level = LEVELS.indexOf(t.level)
  if (!root || level < 0) return false
  if (!t.tries || !began.has(key)) began.set(key, level)
  return level > began.get(key)!
}
/** Drugie kliknięcie przed zmianą plików: najpierw widać, co się stanie. */
const Sure = ({ title, label, yes, no, children }: { title: string, label: string, yes: () => void, no: () => void, children: ReactNode }) => <div className="sure"><b>{title}</b><ul>{children}</ul>
  <div className="row wrap"><Button icon="RotateCcw" cls="risk" tip={label} click={yes}>{label}</Button><Button icon="X" tip={tr('Zostaw pliki bez zmian')} click={no}>{tr('Anuluj')}</Button></div></div>
/** Nieudana próba i to, co dzieje się po niej. Treść błędu jest pod spodem. */
function Retry({ t, up }: { t: Job, up: boolean }) {
  const n = attempt(t), level = LEVELS.indexOf(t.level) + 1, live = t.status === 'running', [first, ...more] = t.error.split('\n')
  return <><div className="retry"><span className="fell"><Icon name="CircleAlert" size={14} />{tr(`Próba ${t.tries} nie przeszła`)}</span>
    {t.status !== 'error' && <span className={live ? 'go' : 'wait'}><Icon name="ArrowRight" size={14} />{up ? live ? tr(`Próba ${n} na mocniejszym modelu`) : tr(`Próbę ${n} zrobi mocniejszy model`) : live ? tr(`Trwa próba ${n}`) : tr(`Czeka na próbę ${n}`)}
      {level > 0 && <span className="power" role="img" aria-label={tr(`Poziom modelu ${level} z 4`)} title={tr(`Poziom modelu ${level} z 4`) + ': ' + t.level}>{LEVELS.map((name, i) => <i key={name} className={i < level ? 'on' : ''} />)}</span>}</span>}</div>
    {more.length ? <details className="cause" open={t.status === 'error'}><summary title={tr('Pokaż lub ukryj błąd')}><Icon name="ChevronRight" size={13} /><span className="ell">{tr(first)}</span></summary><pre>{more.join('\n')}</pre></details> : <pre>{tr(first)}</pre>}</>
}
/** Podfoldery z własnym Gitem, których cofnięcie nie obejmuje. */
const apart = (repos?: string[] | null) => !!repos?.length && <li className="lost"><Icon name="GitBranch" size={14} /><span>{tr('Bez zmian zostaną foldery z własnym Gitem: ')}{repos.join(', ')}</span></li>
/** Panel misji. Wszystkie liczby pochodzą ze stanu zadań w programie. */
export function MissionPanel({ m, act, root, insert }: { m: Mission, act: Action, root: string, insert: (text: string) => void }) {
  const [name, tone] = states[m.status] || states.running, going = m.status === 'running' || m.status === 'pausing', over = m.status === 'done' || m.status === 'unverified'
  // Pytanie o cofnięcie należy do jednej misji: w innej rozmowie zadanie może mieć ten sam identyfikator.
  const [asked, setAsked] = useState(''), sure = asked.startsWith(root + '|') ? asked.slice(root.length + 1) : '', ask = (id: string) => setAsked(id && root + '|' + id)
  const [all, showAll] = useState(false), [whole, showGoal] = useState(false)
  const paper = useRef<HTMLDetailsElement>(null), wanted = useRef(false)
  // Raport jest na dole panelu, więc po kliknięciu przewijamy do niego.
  useEffect(() => { if (wanted.current && m.report_md) { wanted.current = false; paper.current?.scrollIntoView({ block: 'start' }) } })
  const proven = m.criteria.filter(c => c.state === 'ok').length, own = m.criteria.length - proven
  const call = calls[m.status], long = m.goal.length > 260
  const of = (status: string) => m.tasks.filter(t => t.status === status), live = of('running'), done = of('completed'), wrong = of('error')
  // Zadania po nieudanej próbie idą przed resztą czekających, żeby nie zniknęły pod przyciskiem.
  const rest = m.tasks.filter(t => ![...live, ...done, ...wrong].includes(t)), next = [...rest.filter(t => t.error), ...rest.filter(t => !t.error)]
  const here = m.stages.some(s => s.status === 'running' || s.status === 'error') ? -1 : m.stages.findIndex(s => s.status !== 'completed')
  const at = m.stages.filter((s, i) => s.status === 'running' || s.status === 'error' || i === here).map(s => s.name)
  const look = m.look, judged = look?.judge && (look.differences.length ? tr(`${look.judge}: różnic ${look.differences.length}, runda poprawek ${look.rounds} z 3`) : tr(`${look.judge}: wygląda jak wzór`))
  // Uwaga programu potrafi wymieniać różnice po średniku. Są już na liście pod zdjęciami.
  const note = look?.differences.length ? look.note.split(': ' + look.differences[0])[0] : look?.note
  const job = (t: Job) => { const up = climbed(root, t), again = !!t.error && t.status !== 'completed'
    return <li key={t.id} id={'task-' + root + '-' + t.id} className={t.status + (again ? ' again' : '')} title={t.files.length ? tr('Pliki: ') + t.files.join(', ') : undefined}>
      <Mark status={t.status} /><div><span>{t.title}</span>
        <small>{[t.stage, t.level, t.engine || (t.level ? '' : 'OctoCode'), attempt(t) > 1 ? tr('próba ') + attempt(t) : ''].filter(Boolean).join(' · ')}</small>
        {t.status === 'running' && t.now && <code className="ell now">{t.now}</code>}
        {again && <Retry t={t} up={up} />}
        {!!t.helpers?.length && <ul className="helpers">{t.helpers.map(h => <li key={h.id}><Mark status={h.status} /><span className="ell"><b>{h.engine}</b> {h.title}</span><small>{statuses[h.status] || h.status}</small></li>)}</ul>}
        {!!t.shots?.length && <div className="shots">{t.shots.map(f => <Shot key={f} file={f} />)}</div>}</div>
      {t.undo && <Button icon="RotateCcw" cls="undo" tip={tr('Wróć do stanu sprzed tego zadania')} click={() => ask(sure === t.id ? '' : t.id)} />}
      {t.undo && sure === t.id && <Sure title={tr('Cofnąć do stanu sprzed zadania „') + t.title + '”?'} label={tr('Na pewno? Cofnij')} yes={() => { ask(''); act('missionUndo', t.id) }} no={() => ask('')}>
        <li className="lost"><Icon name="Trash2" size={14} /><span>{tr('Znikną późniejsze zmiany w plikach, także Twoje.')}</span></li>
        {t.undo.gone > 0 && <li className="lost"><Icon name="Trash2" size={14} /><span>{tr('Znikną z listy późniejsze naprawy: ')}{t.undo.gone}</span></li>}
        <li><Icon name="Repeat2" size={14} /><span>{tr('Do kolejki wróci: ')}{t.undo.back.join(', ')}</span></li>
        {apart(t.undo.repos)}
        <li><Icon name="ShieldCheck" size={14} /><span>{tr('Pliki ignorowane przez Git zostaną. Cofnięcie można potem odwrócić.')}</span></li></Sure>}</li> }
  const lot = (title: string, list: Job[], cls = '', count = list.length) => count > 0 && <section className={'lot ' + cls}><h4>{title}<small>{count}</small></h4><ol className="jobs">{list.map(job)}</ol></section>
  const report = () => { wanted.current = true; act('missionReport') }
  return <section className="mission" data-tone={tone} aria-label={tr('Misja')}>
    <header><Icon name="Workflow" /><b>{tr('Misja')}</b><span className={'badge ' + tone} role="status">{name}</span>
      <div className="row wrap">
        {going ? m.status === 'pausing' ? <Button icon="Play" tip={tr('Cofnij pauzę')} click={() => act('missionResume')}>{tr('Cofnij pauzę')}</Button> : <Button icon="Pause" tip={tr('Dokończ bieżące zadania i wstrzymaj misję')} click={() => act('missionPause')}>{tr('Pauza')}</Button>
          : !over && <Button icon="Play" cls="primary" tip={m.status === 'planned' ? tr('Zbuduj aplikację według planu') : tr('Wznów misję')} click={() => act('missionResume')}>{m.status === 'planned' ? tr('Uruchom') : tr('Wznów')}</Button>}
        <Button icon="FileText" tip={tr('Zapisz i pokaż raport')} click={report}>{tr('Raport')}</Button>
        {going && <Button icon="Square" cls="stop" tip={tr('Przerwij misję teraz')} click={() => act('missionStop')}>{tr('Zatrzymaj')}</Button>}
      </div></header>
    <p className={'goal' + (long && !whole ? ' short' : '')}>{m.goal}</p>
    {long && <Button icon={whole ? 'ChevronDown' : 'ChevronRight'} cls="unfold" tip={whole ? tr('Zwiń cel misji') : tr('Pokaż cały cel misji')} click={() => showGoal(!whole)}>{whole ? tr('Zwiń cel') : tr('Cały cel')}</Button>}
    {(call || m.reason) && <div className="why">{call && <Icon name={call[0]} size={18} />}<div>{call && <b>{call[1]}</b>}{m.reason && <p>{m.reason}</p>}{call?.[2] && <p>{call[2]}</p>}
      {over && own > 0 && <p>{tr('Kryteria do sprawdzenia przez Ciebie: ')}{own}</p>}</div></div>}
    {m.undone && (sure === '*' ? <Sure title={tr('Odwrócić cofnięcie zadania „') + m.undone + '”?'} label={tr('Na pewno? Przywróć')} yes={() => { ask(''); act('missionRedo') }} no={() => ask('')}>
      <li><Icon name="History" size={14} /><span>{tr('Pliki i zadania wrócą do stanu sprzed cofnięcia.')}</span></li><li className="lost"><Icon name="Trash2" size={14} /><span>{tr('Zmiany zrobione po cofnięciu znikną z plików.')}</span></li>
      {apart(m.undone_repos)}
      <li><Icon name="ShieldCheck" size={14} /><span>{tr('Obecny stan też zostanie zapisany.')}</span></li></Sure>
      : <div className="row redo"><Button icon="History" tip={tr('Przywróć pliki i zadania sprzed cofnięcia „') + m.undone + '”'} click={() => ask('*')}>{tr('Odwróć cofnięcie')}</Button></div>)}
    {!over && <div className="gauge"><b>{m.percent}%</b><div role="progressbar" aria-label={tr('Postęp misji')} aria-valuenow={m.percent} aria-valuemin={0} aria-valuemax={100}><i style={{ width: m.percent + '%' }} /></div><span>{tr('zostało zadań: ')}<b>{m.total - m.done}</b></span></div>}
    <ol className="stages">{m.stages.map((s, i) => <li key={s.name} className={s.status + (i === here ? ' here' : '')}><Mark status={s.status}>{i + 1}</Mark><span className="name">{s.name}</span></li>)}</ol>
    {at.length > 0 && <p className="stage" aria-hidden="true">{tr('Etap: ')}<b>{at.join(', ')}</b></p>}
    {(going || m.errors > 0) && <dl>{going && <div><dt>{tr('Aktywni agenci')}</dt><dd>{m.agents}/{m.max}</dd></div>}<div className={m.errors ? 'bad' : ''}><dt>{tr('Błędy do rozwiązania')}</dt><dd>{m.errors}</dd></div></dl>}
    <details key={over ? 'po' : 'w toku'} open={!over}><summary title={tr('Pokaż lub ukryj zadania')}><Icon name="ChevronRight" />{tr('Zadania')}<small>{m.done}/{m.total}</small></summary>
      {over ? <ol className="jobs">{m.tasks.map(job)}</ol> : <>
        {lot(tr('Nie przeszły sprawdzenia'), wrong, 'bad')}{lot(tr('Teraz'), live, 'live')}{lot(tr('Dalej'), all ? next : next.slice(0, NEXT), '', next.length)}
        {next.length > NEXT && <Button icon={all ? 'ChevronDown' : 'ChevronRight'} cls="unfold" tip={all ? tr('Pokaż tylko najbliższe zadania') : tr('Pokaż wszystkie czekające zadania')} click={() => showAll(!all)}>{all ? tr('Pokaż mniej') : tr('Pokaż pozostałe: ') + (next.length - NEXT)}</Button>}
        {done.length > 3 ? <details className="lot"><summary title={tr('Pokaż lub ukryj gotowe zadania')}><Icon name="ChevronRight" size={14} />{tr('Gotowe')}<small>{done.length}</small></summary><ol className="jobs">{done.map(job)}</ol></details> : lot(tr('Gotowe'), done)}</>}</details>
    {look?.pattern && <div className="look"><div className="row wrap"><b>{tr('Zgodność ze wzorem')}</b>{look.score != null && <span>{tr('podobieństwo ')}<b>{look.score}/100</b></span>}</div>
      <figure><figcaption>{tr('Wzór')}</figcaption><Shot key={look.pattern} file={look.pattern} /></figure>
      <figure><figcaption>{tr('Aplikacja')}</figcaption>{look.shot ? <Shot key={look.shot} file={look.shot} /> : <div className="blank">{tr('Porównanie po zbudowaniu aplikacji.')}</div>}</figure>
      {note ? <p className="note">{note}</p> : judged && <p>{judged}</p>}
      {look.differences.length > 0 && <ol className="diffs" aria-label={tr('Różnice między wzorem a aplikacją')}>{look.differences.map((d, i) => <li key={i}>{d}</li>)}</ol>}</div>}
    {m.criteria.length > 0 && <details open={over || m.status === 'blocked' || undefined}><summary title={tr('Pokaż lub ukryj kryteria ukończenia')}><Icon name="ChevronRight" />{tr('Kryteria ukończenia')}<small>{proven}/{m.criteria.length}</small></summary>
      <ol className="jobs tests">{m.criteria.map((c, i) => { const [mark, text] = checks[c.state] || checks['']; return <li key={i} className={mark + (over && c.state !== 'ok' ? ' own' : '')}><Mark status={mark} /><div><span>{c.text}</span>
        <small>{c.cmd ? <>{text}{c.state === 'fail' && c.code != null && tr(', kod ') + c.code}</> : tr('bez komendy, sprawdź samodzielnie')}</small>
        {c.cmd && <code>{c.cmd}</code>}{c.state === 'fail' && c.output && <pre>{c.output}</pre>}</div></li> })}</ol></details>}
    {over && <div className="ship"><b>{tr('Wydanie')}</b><p>{tr('Misja niczego nie opublikowała. Następny krok wymaga Twojej zgody.')}</p>{m.run && <p>{tr('Uruchomienie według planu: ')}<code>{m.run}</code></p>}
      <div className="row wrap"><Button icon="Download" tip={tr('Utwórz lokalne archiwum tar.gz')} click={() => act('missionPack')}>{tr('Spakuj lokalnie')}</Button>
        <Button icon="Send" tip={tr('Wstaw do pola prośbę o plan publikacji')} click={() => insert(tr('Przygotuj publikację tej aplikacji. Najpierw pokaż mi plan i komendy, a uruchom je dopiero po mojej zgodzie.'))}>{tr('Zaplanuj publikację')}</Button></div>
      {m.package && <p>{tr('Paczka: ')}<code>{m.package}</code></p>}</div>}
    {m.notes.length > 0 && <details><summary title={tr('Pokaż lub ukryj uwagi')}><Icon name="ChevronRight" />{tr('Uwagi')}<small>{m.notes.length}</small></summary><ul className="notes">{m.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></details>}
    {m.report_md && <details open className="paper" ref={paper}><summary title={tr('Pokaż lub ukryj raport')}><Icon name="ChevronRight" />{tr('Raport')}<small className="ell">{m.report}</small></summary><Markdown text={m.report_md} /></details>}
  </section>
}
/** Miejsce panelu: zaraz za ostatnią turą misji. */
export const missionAt = (messages: { user: boolean, content: string }[]) => {
  const i = messages.map(m => m.user && /^(\/mission |\[misja\])/.test(m.content)).lastIndexOf(true)
  return i < 0 ? messages.length : Math.min(messages.length, i + 2)
}
