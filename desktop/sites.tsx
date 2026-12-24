import { useEffect, useState } from 'react'
import { Button } from './widgets'
import type { Action, ProbeMark, State } from './types'

const names: Record<string, [string, string]> = {
  ok: ['Działa', 'ok'], notab: ['Brak karty', 'warn'], noinput: ['Niezalogowany lub brak pola', 'error'], limit: ['Limit', 'warn'], silent: ['Nie odpowiada', 'error'],
  partial: ['Odpowiedź niepełna', 'warn'], busy: ['Pominięta, trwa praca', 'warn'], error: ['Błąd', 'error']
}
const when = (at: number) => new Date(at * 1000).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const messages = (n: number) => n === 1 ? '1 wiadomość' : n + ' wiadomości'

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
    <p>„Sprawdź karty” nic nie wysyła: pokazuje, które strony są otwarte i gotowe do pisania.{checked > 0 && ' Ostatnio: ' + when(checked) + '.'}</p>
    <div className="row wrap probe-acts"><Button icon="RefreshCw" tip="Sprawdź karty bez wysyłania wiadomości" click={() => act('probeCards')}>Sprawdź karty</Button></div>
    {p.note && <div className="line error">{p.note}</div>}
    <div className="probe">{p.rows.map(r => {
      const card = r.card && names[r.card.state], last = r.ask && names[r.ask.state], tip = bad(r.card) || bad(r.ask)
      return <div className="site" key={r.key}>
        <div className="row"><label className="check"><input type="checkbox" checked={on(r)} onChange={e => { pick({ ...picked, [r.key]: e.target.checked }); ask(false) }} />{r.name}</label>
          {r.now ? <span className="badge live">{r.now === 'running' ? 'Czekam na odpowiedź…' : 'W kolejce'}</span>
            : card && <span className={'badge ' + card[1]}>{r.card!.state === 'ok' ? r.key === 'opencode' ? 'CLI gotowe' : 'Karta gotowa' : card[0]}</span>}</div>
        <small>{last ? <>Próbne pytanie: <b className={'tone-' + last[1]}>{last[0]}</b>{r.ask!.ms != null && ' · ' + (r.ask!.ms / 1000).toFixed(1).replace('.', ',') + ' s'} · {when(r.ask!.at)}</> : 'Próbnego pytania jeszcze nie było.'}</small>
        {!r.now && tip && <small className="tip">{tip}</small>}
      </div>
    })}</div>
    <p>Próbne pytanie wysyła krótką wiadomość w nowym czacie do każdej zaznaczonej pozycji i <b>zużywa po jednej wiadomości z limitu Twojego konta</b>. Idą po kolei, do minuty na każdą. Strony z trwającą rozmową są pomijane.</p>
    <div className="row wrap probe-acts">{p.running
      ? <Button icon="Square" cls="stop" tip="Przerwij próbne pytania" disabled={p.stopping} click={() => act('probeStop')}>{p.stopping ? 'Przerywam…' : 'Przerwij'}</Button>
      : <Button icon="Send" cls={sure ? 'primary' : ''} tip="Wyślij próbne pytanie" disabled={!chosen.length} click={() => { if (sure) act('probeAsk', chosen.map(r => r.key).join(',')); ask(!sure) }}>
        {sure ? 'Na pewno? Zużyje ' + messages(chosen.length) : 'Wyślij próbne pytanie (' + chosen.length + ')'}</Button>}</div>
  </>
}
