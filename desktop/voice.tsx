import { useEffect, useRef, useState } from 'react'
import { Button, Choice, Icon } from './widgets'
import { Octo } from './octo'
import { VOICE_NOTE, chunk, heardError, join, locale, quiet, speakable } from './speech'
import type { Action, Heard, State, Voice } from './types'
import { lang, tr } from './lang'
import './phone.css'

const speech = locale(lang)

/** Dyktowanie do pola wiadomości. Słucha, aż użytkownik je wyłączy: po każdej pauzie zaczyna od nowa i dopisuje dalej. */
export function useDictation(voice: Voice | undefined, draft: string, write: (v: string) => void, warn: (text: string) => void, uid: number): [boolean, () => void] {
  const [on, set] = useState(false), d = useRef({ on: false, base: '', write })
  d.current.write = write
  const stop = () => { if (!d.current.on) return; d.current.on = false; voice?.stop(); set(false) }
  useEffect(() => () => { if (d.current.on) { d.current.on = false; voice?.cancel() } }, [])
  useEffect(stop, [uid])
  function start() {
    if (!voice) return
    const s = d.current
    s.on = true; s.base = draft; set(true)
    const listen = () => voice.listen(speech, (e: Heard) => {
      if (!s.on) return
      if (e.type === 'partial' || e.type === 'final') s.write(join(s.base, e.text || ''))
      if (e.type === 'final') s.base = join(s.base, e.text || '')
      if (e.type === 'error' && !quiet(e.text)) { s.on = false; set(false); warn(heardError(e.text)) }
      if (e.type === 'end') { if (s.on) setTimeout(() => { if (s.on) listen() }, 120); else set(false) }
    })
    listen()
  }
  return [on, () => on ? stop() : start()]
}

type Phase = 'choose' | 'idle' | 'listening' | 'waiting'
/**
 * Rozmowa głosowa: mówisz, OctoCode wysyła tekst do bieżącego silnika, a odpowiedź czyta na głos zdanie po zdaniu.
 * Tryb bez rąk po odpowiedzi znów słucha. Zgody na komendy dajesz przyciskiem, nigdy głosem.
 */
export function VoiceMode({ s, act, voice, close, slash }: { s: State, act: Action, voice: Voice, close: () => void, slash: (v: string) => void }) {
  const empty = !s.messages.length
  const [phase, setPhase] = useState<Phase>(empty ? 'idle' : 'choose'), [heard, setHeard] = useState(''), [speaking, setSpeaking] = useState(false)
  const [level, setLevel] = useState(0), [problem, setProblem] = useState(''), [auto, setAuto] = useState(localStorage.getItem('voice-auto') !== 'off')
  const t = useRef({ anchor: -1, uid: s.uid, text: '', at: [-1, 0] as [number, number], fresh: empty, finished: true, asked: -1, final: '', awaiting: -1 })
  const live = useRef({ s, act, phase, auto }); live.current = { s, act, phase, auto }
  useEffect(() => {
    voice.speaking(setSpeaking)
    if (empty) listen()
    return () => { voice.cancel(); voice.hush(); voice.speaking(() => { }) }
  }, [])
  function listen() {
    voice.hush()
    setHeard(''); setProblem(''); setLevel(0); setPhase('listening')
    t.current.final = ''
    voice.listen(speech, e => {
      if (e.type === 'partial') setHeard(e.text || '')
      else if (e.type === 'level') setLevel(Math.max(0, Math.min(1, e.level || 0)))
      else if (e.type === 'final') { t.current.final = e.text || ''; setHeard(e.text || '') }
      else if (e.type === 'error') { if (e.text !== 'aborted') setProblem(heardError(e.text)) }
      else if (e.type === 'end') {
        setLevel(0)
        const text = t.current.final.trim()
        if (text) send(text)
        else if (live.current.phase === 'listening') setPhase('idle')
      }
    })
  }
  function send(text: string) {
    const r = t.current, { s, act } = live.current
    r.anchor = s.messages.length; r.uid = s.uid; r.text = text; r.at = [-1, 0]; r.finished = false
    act('send', r.fresh ? VOICE_NOTE() + '\n\n' + text : text)
    r.fresh = false
    setPhase('waiting'); setProblem('')
  }
  // Każda nowa ramka stanu: czytamy to, co agent dopisał od ostatniego razu, kończąc na pełnym zdaniu.
  useEffect(() => {
    const r = t.current
    if (s.waiting && r.asked !== s.waiting[0]) { r.asked = s.waiting[0]; voice.speak(tr('Agent czeka na Twoją zgodę na komendę.'), speech) }
    if (phase !== 'waiting' || r.anchor < 0 || r.finished) return
    if (s.uid !== r.uid) { r.uid = s.uid; r.anchor = 0 }
    const probe = r.text.slice(0, 40), user = s.messages.findIndex((m, i) => i >= r.anchor && m.user && m.content.includes(probe))
    if (user < 0) return
    const replies = s.messages.map((m, i) => [m, i] as const).filter(([m, i]) => i > user && !m.user)
    for (const [m, i] of replies) {
      if (i < r.at[0]) continue
      if (i > r.at[0]) r.at = [i, 0]
      const done = i !== replies.at(-1)![1] || !s.busy
      const [piece, next] = chunk(speakable(m.content), r.at[1], done)
      r.at[1] = next
      if (piece.trim()) voice.speak(piece.trim(), speech)
    }
    if (!s.busy && !s.waiting && !s.queue.length && (replies.length || s.error)) r.finished = true
  }, [s, phase])
  // Nowa rozmowa: słuchamy dopiero, gdy komputer ją założy, żeby wiadomość nie trafiła do poprzedniej.
  useEffect(() => {
    const r = t.current
    if (r.awaiting < 0 || s.uid === r.awaiting) return
    r.awaiting = -1
    listen()
  }, [s.uid])
  // Koniec odpowiedzi i ciszy: w trybie bez rąk słuchamy dalej.
  useEffect(() => {
    if (phase !== 'waiting' || !t.current.finished || speaking) return
    setPhase('idle')
    if (auto) { const timer = setTimeout(() => { if (live.current.phase === 'idle' && live.current.auto) listen() }, 450); return () => clearTimeout(timer) }
  }, [phase, speaking, s.busy])
  function mic() {
    if (phase === 'listening') voice.stop()
    else listen()
  }
  function halt() {
    voice.cancel(); voice.hush()
    if (s.busy) act('stop')
    t.current.finished = true; t.current.anchor = -1
    setPhase('idle')
  }
  function begin(fresh: boolean) {
    const r = t.current
    r.fresh = fresh
    if (!fresh || empty) return listen()
    r.awaiting = s.uid
    setPhase('idle')
    act('new')
    setTimeout(() => { if (r.awaiting >= 0) { r.awaiting = -1; listen() } }, 3000)
  }
  const toggle = () => { localStorage.setItem('voice-auto', auto ? 'off' : 'on'); setAuto(!auto) }
  const last = [...s.messages].reverse().find(m => !m.user && m.content.trim())
  const reply = last && speakable(last.content).trim()
  const status = phase === 'choose' ? tr('Jak chcesz rozmawiać?') : phase === 'listening' ? tr('Słucham…') : speaking ? tr('Mówię…') : phase === 'waiting' || s.busy ? s.waiting ? tr('Czekam na Twoją zgodę') : tr('Myślę…') : auto ? tr('Dotknij mikrofonu albo po prostu zacznij') : tr('Dotknij mikrofonu, żeby mówić')
  return <div className="voice" role="dialog" aria-modal aria-label={tr('Rozmowa głosowa')}>
    <header><Button icon="X" tip={tr('Zamknij rozmowę głosową')} click={() => { voice.cancel(); voice.hush(); close() }} /><b className="ell">{tr('Rozmowa głosowa')}</b><i />
      <Choice icon="Globe" tip={tr('Silnik')} value={s.engine} cls="engine" options={s.engines.map(e => [e.key, e.name])} choose={k => slash('/' + k)} /></header>
    <div className="stage">
      <Octo agent={s.agent} busy={phase === 'listening' || phase === 'waiting' || speaking} error={!!s.error} cell={7} title="Octo" />
      <p className="status" role="status">{status}</p>
      {phase === 'choose' ? <div className="choices">
        <Button icon="Plus" cls="primary" tip={tr('Zacznij nową rozmowę głosową')} click={() => begin(true)}>{tr('Nowa rozmowa głosowa')}</Button>
        <Button icon="MessageSquare" tip={tr('Rozmawiaj z agentem w tej rozmowie')} click={() => begin(false)}>{tr('Mów w tej rozmowie: ')}{s.title}</Button>
        <small>{tr('W tej rozmowie agent może też działać na komputerze, a kod pomijam przy czytaniu.')}</small></div> : <>
        {phase === 'listening' ? <p className="heard">{heard || '…'}</p> : reply && <div className="reply scroll"><p>{reply}</p></div>}
        {problem && <p className="problem" role="alert"><Icon name="CircleAlert" />{problem}</p>}
        {s.error && <p className="problem" role="alert"><Icon name="CircleAlert" />{s.error}</p>}
        {s.waiting && <section className="ask"><b>{tr('Uruchomić tę komendę?')}</b><code className="ell">{s.waiting[1]}</code>
          <div className="row"><Button icon="X" cls="edge" tip={tr('Odrzuć tę komendę')} click={() => act('deny', '', s.waiting![0])}>{tr('Odrzuć')}</Button>
            <Button icon="Check" cls="primary" tip={tr('Zatwierdź tę komendę')} click={() => act('allow', '', s.waiting![0])}>{tr('Uruchom')}</Button></div></section>}</>}
    </div>
    {phase !== 'choose' && <footer>
      <Button icon="Repeat2" cls={'side' + (auto ? ' enabled' : '')} tip={auto ? tr('Wyłącz tryb bez rąk') : tr('Po odpowiedzi słuchaj dalej')} click={toggle}>{tr('Bez rąk')}</Button>
      <button type="button" className={'talk ' + phase + (speaking ? ' speaking' : '')} style={{ ['--level' as string]: level }} aria-pressed={phase === 'listening'}
        title={phase === 'listening' ? tr('Skończ mówić') : tr('Mów')} aria-label={phase === 'listening' ? tr('Skończ mówić') : tr('Mów')} onClick={mic}><Icon name={phase === 'listening' ? 'Square' : 'Mic'} size={30} /></button>
      <Button icon="Square" cls="side" disabled={!s.busy && !speaking && phase !== 'listening'} tip={tr('Zatrzymaj odpowiedź')} click={halt}>{tr('Stop')}</Button>
    </footer>}
  </div>
}
