import { useEffect, useState } from 'react'
import { Button } from './widgets'
import type { Action, ProbeMark, State } from './types'
import { lang, tr } from './lang'

const names: Record<string, [string, string]> = {
  ok: [tr('Działa'), 'ok'], notab: [tr('Brak karty'), 'warn'], noinput: [tr('Niezalogowany lub brak pola'), 'error'], limit: ['Limit', 'warn'], silent: [tr('Nie odpowiada'), 'error'],
  partial: [tr('Odpowiedź niepełna'), 'warn'], busy: [tr('Pominięta, trwa praca'), 'warn'], error: [tr('Błąd'), 'error']
}
const when = (at: number) => new Date(at * 1000).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const secs = (ms: number) => (ms / 1000).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' s'
const messages = (n: number) => n === 1 ? tr('1 wiadomość') : n + tr(' wiadomości')

/** Test stron i OpenCode. „Sprawdź karty” nic nie wysyła, pytanie idzie dopiero po potwierdzeniu. */
export function SiteTest({ s, act }: { s: State, act: Action }) {
  const [picked, pick] = useState<Record<string, boolean>>({}), [sure, ask] = useState(false)
  useEffect(() => act('probeCards'), [])
  const p = s.probe
  if (!p) return null
  const on = (r: typeof p.rows[0]) => picked[r.key] ?? r.card?.state === 'ok'
  const chosen = p.rows.filter(on), checked = Math.max(0, ...p.rows.map(r => r.card?.at || 0))
  const bad = (m?: ProbeMark | null) => m && m.state !== 'ok' ? m.tip : ''
  return <>
    <section className="opts">
      <div className="row probe-acts"><p>{tr('„Sprawdź karty” nic nie wysyła: pokazuje, które strony są otwarte i gotowe do pisania.')}{checked > 0 && ' ' + tr('Ostatnio: ') + when(checked) + '.'}</p>
        <Button icon="RefreshCw" cls="edge" tip={tr('Sprawdź karty bez wysyłania wiadomości')} click={() => act('probeCards')}>{tr('Sprawdź karty')}</Button></div>
      {p.note && <div className="line error">{p.note}</div>}
      <div className="probe">{p.rows.map(r => {
        const card = r.card && names[r.card.state], last = r.ask && names[r.ask.state], tip = bad(r.card) || bad(r.ask)
        return <div className="site" key={r.key}>
          <label className="check"><input type="checkbox" checked={on(r)} onChange={e => { pick({ ...picked, [r.key]: e.target.checked }); ask(false) }} /><span className="ell">{r.name}</span></label>
          {r.now ? <span className="badge live">{r.now === 'running' ? tr('Czekam na odpowiedź…') : tr('W kolejce')}</span>
            : card && <span className={'badge ' + card[1]}>{r.card!.state === 'ok' ? r.key === 'opencode' ? tr('CLI gotowe') : tr('Karta gotowa') : card[0]}</span>}
          <small>{last ? <>{tr('Próbne pytanie: ')}<b className={'tone-' + last[1]}>{last[0]}</b>{r.ask!.ms != null && ' · ' + secs(r.ask!.ms)} · {when(r.ask!.at)}</> : tr('Próbnego pytania jeszcze nie było.')}</small>
          {!r.now && tip && <small className="tip">{tip}</small>}
        </div>
      })}</div>
    </section>
    <section className="opts">
      <h4>{tr('Próbne pytanie')}</h4>
      <p>{tr('Próbne pytanie wysyła krótką wiadomość w nowym czacie do każdej zaznaczonej pozycji i ')}<b>{tr('zużywa po jednej wiadomości z limitu Twojego konta')}</b>{tr('. Idą po kolei, do minuty na każdą. Strony z trwającą rozmową są pomijane.')}</p>
      <div className="row wrap">{p.running
        ? <Button icon="Square" cls="edge error" tip={tr('Przerwij próbne pytania')} disabled={p.stopping} click={() => act('probeStop')}>{p.stopping ? tr('Przerywam…') : tr('Przerwij')}</Button>
        : <Button icon="Send" cls={sure ? 'primary' : 'edge'} tip={tr('Wyślij próbne pytanie')} disabled={!chosen.length} click={() => { if (sure) act('probeAsk', chosen.map(r => r.key).join(',')); ask(!sure) }}>
          {sure ? tr('Na pewno? Zużyje ') + messages(chosen.length) : tr('Wyślij próbne pytanie (') + chosen.length + ')'}</Button>}</div>
    </section>
  </>
}
