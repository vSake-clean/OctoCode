// Nadzorca: obserwuje sesję Codex, pyta wybrany silnik (domyślnie DeepSeek) o ocenę i dopisuje wiadomości do kolejki sesji.
const crypto = require('node:crypto')
const codexApi = require('./codex.cjs')
const judge = require('./judge.cjs')

const MIN = 60000
const REFUSALS = 2 // tyle wyjaśnień po odmowie, potem decyduje użytkownik
const LABEL = { done: 'Cel osiągnięty', continue: 'Następny krok', off_topic: 'Powrót na temat', refused: 'Wyjaśnienie po odmowie', needs_user: 'Potrzebna decyzja' }
const clock = t => new Date(t).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const number = (v, min, max, def) => Number.isFinite(Number(v)) && v !== '' ? Math.min(max, Math.max(min, Math.round(Number(v)))) : def

function activate(ctx, { codex = codexApi, now = Date.now, every = 4000 } = {}) {
  const jobs = ctx.data.jobs ??= []
  const live = new Map() // stan ulotny: czytnik sesji, przerwanie pytania
  let sessions = [], problem = '', loading = false, shown = ''
  const state = j => { let s = live.get(j.id); if (!s) live.set(j.id, s = { session: new codex.Session(j.path) }); return s }
  const log = (j, who, text) => { j.log.push({ time: now(), who, text }); if (j.log.length > 60) j.log.shift() }
  const halt = (j, status, note, tell = true) => {
    j.status = status; j.note = note; j.proposal = null
    live.get(j.id)?.abort?.abort()
    if (tell) ctx.notify(j.title, note)
  }

  async function refresh() {
    loading = true; render()
    try { sessions = await codex.threads(); problem = '' } catch (e) { problem = e.message }
    loading = false; render()
  }

  async function deliver(j, decision, message) {
    j.proposal = null
    if (j.sent >= j.max) return halt(j, 'paused', `Osiągnięto limit ${j.max} wiadomości.`)
    // Zapis przed wysłaniem: po awarii lepiej pominąć wiadomość, niż wysłać ją dwa razy.
    j.sent++; j.sentAt = now(); j.waitAfter = j.judged; j.lastMessage = message; j.nudged = false
    if (decision === 'refused') j.refusals++
    ctx.save()
    try { await codex.queue(j.thread, message) } catch (e) {
      j.sentAt = 0; j.waitAfter = null
      return halt(j, 'paused', 'Nie udało się dodać wiadomości: ' + e.message)
    }
    log(j, 'nadzorca', message)
    j.note = LABEL[decision] + ' · wysłano ' + clock(j.sentAt)
  }

  async function review(j, trigger) {
    const s = state(j), turns = s.session.turns.slice(-6), abort = s.abort = new AbortController()
    const target = s.session.last.id
    j.note = 'Nadzorca ocenia odpowiedź…'
    s.busy = true; render()
    const timer = setTimeout(() => abort.abort(), 10 * MIN)
    let v
    try {
      v = judge.parse(await ctx.ask(j.engine, judge.prompt(j, turns, trigger), abort.signal))
    } catch (e) {
      if (j.status !== 'active') return
      j.failures++
      if (j.failures >= 4) return halt(j, 'paused', 'Nadzorca nie odpowiada: ' + e.message)
      s.retry = now() + j.failures * MIN
      j.note = `${e.message}. Ponowię ${clock(s.retry)}.`
      return
    } finally { clearTimeout(timer); s.busy = false; s.abort = null }
    if (j.status !== 'active') return
    // Rozmowa poszła dalej w trakcie oceny (np. pisał użytkownik), więc decyzja jest nieaktualna.
    if (s.session.read().last.id !== target) return
    j.failures = 0; j.judged = target; j.resume = false; j.cycleAt = j.every ? now() + j.every * MIN : 0
    log(j, 'ocena', LABEL[v.decision] + (v.reason ? ': ' + v.reason : ''))
    if (v.decision === 'needs_user') return halt(j, 'paused', v.reason || 'Potrzebna Twoja decyzja.')
    const forced = trigger === 'cycle' || trigger === 'limit'
    if (v.decision === 'done' && !(trigger === 'cycle' && v.message)) {
      if (!j.every) return halt(j, 'done', v.reason || 'Instrukcje spełnione.')
      j.note = 'Gotowe. Następna wiadomość ' + clock(j.cycleAt); return
    }
    if (v.decision === 'continue' && j.mode === 'watch' && !forced) { j.note = 'Na temat. Obserwuję dalej.'; return }
    if (v.decision === 'refused' && j.refusals >= REFUSALS) {
      return halt(j, 'paused', `ChatGPT podtrzymuje odmowę mimo ${REFUSALS} wyjaśnień. Zmień zakres lub dopisz fakty i wznów.`)
    }
    if (!v.message) return halt(j, 'paused', 'Nadzorca nie podał treści wiadomości.')
    if (v.message === j.lastMessage && !forced) return halt(j, 'paused', 'Nadzorca powtarza tę samą wiadomość, więc nie wysyłam jej ponownie.')
    if (j.confirm) {
      j.proposal = { decision: v.decision, message: v.message, turn: target }
      j.note = 'Wiadomość czeka na Twoją zgodę.'
      ctx.notify(j.title, j.note)
    } else await deliver(j, v.decision, v.message)
  }

  async function step(j) {
    const s = state(j)
    if (j.status !== 'active' || s.busy || s.retry > now()) return
    s.session.read()
    const last = s.session.last
    if (!last) { j.note = 'Sesja nie ma jeszcze żadnej tury. Napisz w niej pierwszą wiadomość.'; return }
    if (last.status === 'running') { j.note = 'ChatGPT pracuje…'; if (j.proposal) j.proposal = null; return }
    if (j.proposal) {
      if (j.proposal.turn === last.id) return
      j.proposal = null
    }
    if (j.waitAfter && last.id === j.waitAfter) {
      if (!j.nudged && now() - j.sentAt > 3 * MIN) {
        j.nudged = true
        j.note = 'Wiadomość czeka w kolejce. Otwórz tę sesję w aplikacji ChatGPT.'
        ctx.notify(j.title, j.note)
      }
      return
    }
    j.waitAfter = null
    if (last.limited && last.id !== j.judged) {
      if (!j.limits) return halt(j, 'paused', 'Limit użycia ChatGPT wyczerpany.')
      if (j.limitTurn !== last.id) { j.limitTurn = last.id; j.limitAt = (s.session.resetAt(now()) || now() + 60 * MIN) + MIN }
      if (now() < j.limitAt) { j.note = 'Limit wyczerpany. Wznowię ' + clock(j.limitAt); return }
      return review(j, 'limit')
    }
    const full = s.session.resetAt(now())
    if (full) {
      if (!j.limits) return halt(j, 'paused', 'Limit użycia ChatGPT wyczerpany.')
      j.note = 'Limit wyczerpany. Wznowię ' + clock(full + MIN); return
    }
    if (last.id !== j.judged) {
      // Przerwanie tury to decyzja użytkownika w aplikacji ChatGPT. Nie przepychamy jej automatem.
      if (last.status === 'interrupted' && !j.resume) return halt(j, 'paused', 'Tura przerwana w ChatGPT. Wznów, gdy nadzór ma działać dalej.')
      return review(j, 'turn')
    }
    if (j.every && now() >= j.cycleAt) return review(j, 'cycle')
  }

  let ticking = false
  async function tick() {
    if (ticking) return
    ticking = true
    await Promise.all(jobs.map(j => step(j).catch(e => halt(j, 'paused', 'Nie mogę odczytać sesji: ' + e.message))))
    ticking = false
    render()
  }

  function render() {
    const tone = { active: 'live', paused: 'warn', done: 'ok' }, name = { active: 'Działa', paused: 'Wstrzymane', done: 'Gotowe' }
    const act = (icon, label, action, id, primary) => ({ icon, label, action, value: { id }, primary })
    const view = {
      blocks: [
        ...jobs.map(j => ({
          type: 'card', id: j.id, title: j.title, badge: { text: name[j.status], tone: tone[j.status] }, text: j.note,
          meta: [['Nadzorca', j.engine === 'deepseek' ? 'DeepSeek' : j.engine], ['Wysłane', j.sent + ' / ' + j.max], ['Tryb', j.mode === 'watch' ? 'pilnuje tematu' : 'prowadzi do celu'], ...(j.every ? [['Cykl', 'co ' + j.every + ' min']] : [])],
          quote: j.proposal?.message, details: j.goal,
          actions: [
            ...(j.proposal ? [act('Send', 'Wyślij', 'approve', j.id, true), act('X', 'Odrzuć', 'reject', j.id)] : []),
            j.status === 'active' ? act('Pause', 'Wstrzymaj', 'pause', j.id) : act('Play', 'Wznów', 'resume', j.id, true),
            act('Trash2', 'Usuń', 'remove', j.id)
          ],
          log: j.log.slice(-30).map(l => ({ time: clock(l.time), who: l.who, text: l.text }))
        })),
        {
          type: 'form', id: 'new', title: jobs.length ? 'Nowy nadzór' : 'Uruchom pierwszy nadzór', open: !jobs.length,
          fields: [
            { key: 'thread', type: 'select', label: 'Sesja Codex', options: sessions.map(t => [t.id, t.title + ' · ' + t.cwd.split('/').pop()]), empty: loading ? 'Wczytuję sesje…' : problem || 'Brak sesji. Zacznij rozmowę w Codex.' },
            { key: 'goal', type: 'area', label: 'Instrukcje dla nadzorcy', hint: 'Co ma powstać, czego pilnować i po czym poznać, że to koniec.' },
            { key: 'context', type: 'area', label: 'Fakty o projekcie (opcjonalnie)', hint: 'Do czego służy i kto na to pozwolił. Z tego nadzorca korzysta, gdy ChatGPT odmówi.' },
            { key: 'mode', type: 'select', label: 'Tryb', value: 'goal', options: [['goal', 'Prowadź do celu'], ['watch', 'Tylko pilnuj tematu']] },
            { key: 'engine', type: 'engine', label: 'Kto nadzoruje', value: 'deepseek' },
            { key: 'every', type: 'number', label: 'Pisz też cyklicznie co (minut)', value: 0, min: 0, max: 10080, hint: '0 = wyłączone, 300 = co 5 godzin' },
            { key: 'max', type: 'number', label: 'Najwięcej wiadomości', value: 20, min: 1, max: 200 },
            { key: 'limits', type: 'check', label: 'Po odnowieniu limitu wznów pracę', value: true },
            { key: 'confirm', type: 'check', label: 'Pytaj mnie przed wysłaniem każdej wiadomości', value: false }
          ],
          actions: [{ icon: 'Play', label: 'Uruchom nadzór', action: 'create', primary: true }, { icon: 'RefreshCw', label: 'Odśwież sesje', action: 'refresh', plain: true }]
        },
        { type: 'note', text: 'Fragmenty sesji trafiają do wybranego nadzorcy. Wiadomości wchodzą do kolejki Codexa, więc aplikacja ChatGPT ma być włączona, a sesja otwarta. Codex wykonuje je z uprawnieniami ustawionymi w tej sesji.' }
      ]
    }
    const text = JSON.stringify(view)
    if (text === shown) return
    shown = text
    ctx.view(view); ctx.save()
  }

  const find = v => { const j = jobs.find(j => j.id === v?.id); if (!j) throw Error('Nie ma takiego nadzoru'); return j }
  const actions = {
    refresh,
    create(v = {}) {
      const t = sessions.find(t => t.id === v.thread), goal = String(v.goal || '').trim()
      if (!t) throw Error('Wybierz sesję Codex')
      if (!goal) throw Error('Wpisz instrukcje dla nadzorcy')
      if (jobs.some(j => j.thread === t.id && j.status === 'active')) throw Error('Ta sesja ma już nadzór')
      const j = {
        id: crypto.randomUUID(), thread: t.id, title: t.title, path: t.path, goal: goal.slice(0, 20000), context: String(v.context || '').trim().slice(0, 20000),
        mode: v.mode === 'watch' ? 'watch' : 'goal', engine: String(v.engine || 'deepseek'), every: number(v.every, 0, 10080, 0), max: number(v.max, 1, 200, 20),
        limits: v.limits !== false, confirm: v.confirm === true, status: 'active', note: 'Startuję…', log: [], sent: 0, refusals: 0, failures: 0, judged: null, resume: true, cycleAt: 0
      }
      jobs.unshift(j)
    },
    pause(v) { halt(find(v), 'paused', 'Wstrzymane przez Ciebie.', false) },
    resume(v) {
      const j = find(v)
      if (jobs.some(o => o !== j && o.thread === j.thread && o.status === 'active')) throw Error('Ta sesja ma już nadzór')
      // Ostatnia tura zostanie oceniona od nowa, a liczniki ruszają od zera.
      Object.assign(j, { status: 'active', note: 'Wznawiam…', judged: null, waitAfter: null, limitTurn: null, sent: 0, refusals: 0, failures: 0, lastMessage: '', resume: true })
      state(j).retry = 0
    },
    remove(v) { const j = find(v); halt(j, 'paused', '', false); jobs.splice(jobs.indexOf(j), 1); live.delete(j.id) },
    async approve(v) { const j = find(v), p = j.proposal; if (p && j.status === 'active') await deliver(j, p.decision, p.message) },
    reject(v) { const j = find(v); if (j.proposal) halt(j, 'paused', 'Odrzucono wiadomość. Zmień kierunek w ChatGPT i wznów.', false) }
  }
  render(); void refresh(); void tick()
  const timer = setInterval(tick, every)
  return {
    async action(name, value) {
      if (!Object.hasOwn(actions, name)) throw Error('Nieznana akcja')
      await actions[name](value)
      render(); await tick()
    },
    tick, jobs, stop: () => clearInterval(timer)
  }
}
module.exports = { activate }
