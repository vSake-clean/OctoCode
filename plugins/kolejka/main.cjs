const crypto = require('node:crypto')
const { clock } = require('octocode')
const NAME = { wait: 'Czeka', run: 'W toku', ok: 'Gotowe', error: 'Błąd', lost: 'Przerwane' }, TONE = { run: 'live', ok: 'ok', error: 'error', lost: 'warn' }
const LIVE = ['running', 'approval']
exports.activate = (ctx, { wait = 30000 } = {}) => {
  const d = ctx.data
  d.jobs ??= []; d.on ??= false
  // Po restarcie numery rozmów są inne, więc zadania w toku nie da się już śledzić.
  for (const j of d.jobs) if (j.state === 'run') j.state = 'lost'
  if (d.jobs.some(j => j.state === 'lost')) d.on = false
  let known = new Set(), note = '', timer
  const show = () => { ctx.save(); ctx.view({ blocks: [
    { type: 'card', id: 'c', title: 'Kolejka', badge: d.on ? { text: 'Działa', tone: 'live' } : { text: 'Zatrzymana', tone: 'warn' }, text: note || (d.on ? 'Zadania idą po kolei.' : 'Dodaj zadania i naciśnij start.'),
      meta: [['Czeka', d.jobs.filter(j => j.state === 'wait').length], ['Zrobione', d.jobs.filter(j => j.state === 'ok').length], ['Błędy', d.jobs.filter(j => j.state === 'error').length]],
      actions: [d.on ? { icon: 'Pause', label: 'Zatrzymaj po bieżącym', action: 'pause' } : { icon: 'Play', label: 'Start', action: 'go', primary: true }, { icon: 'Trash2', label: 'Wyczyść skończone', action: 'clear' }] },
    { type: 'list', id: 'l', title: 'Zadania', empty: 'Pusto.', items: d.jobs.map(j => ({ title: j.text.split('\n')[0].slice(0, 140), text: j.done ? clock(j.done) : '', badge: { text: NAME[j.state], tone: TONE[j.state] }, actions: [
      ...(j.state === 'wait' ? [{ icon: 'ArrowUp', label: 'Wyżej', action: 'up', value: j.id }] : []), ...(['error', 'lost'].includes(j.state) ? [{ icon: 'RotateCcw', label: 'Powtórz', action: 'again', value: j.id }] : []), ...(j.state !== 'run' ? [{ icon: 'X', label: 'Usuń', action: 'drop', value: j.id }] : [])] })) },
    { type: 'form', id: 'f', rev: d.jobs.length, title: 'Dodaj zadania', open: true, fields: [{ key: 'text', type: 'area', label: 'Zadania', hint: 'Oddziel je pustą linią. Każde dostanie nową rozmowę z bieżącym silnikiem, agentem i katalogiem.' }], actions: [{ icon: 'Plus', label: 'Dodaj', action: 'add', primary: true }] }] }) }
  function step(p = ctx.project) {
    const j = d.jobs.find(j => j.state === 'run')
    if (j) {
      if (j.uid == null) { 
        // OctoCode może użyć pustej, otwartej już rozmowy, więc szukamy tej, która właśnie ruszyła.
        const fresh = p.items.filter(i => LIVE.includes(i.status) && !known.has(i.uid)), x = fresh.find(i => i.uid === p.uid) || fresh[0]
        if (!x) return
        j.uid = x.uid; clearTimeout(timer)
      }
      const x = p.items.find(i => i.uid === j.uid)
      if (x?.status === 'running') { j.seen = true; note = ''; return }
      if (x?.status === 'approval') { if (!j.asked) { j.asked = true; note = 'Zadanie czeka na Twoją zgodę w rozmowie.'; ctx.notify('Kolejka czeka na zgodę', j.text.slice(0, 100)); show() } return }
      if (x && !j.seen && x.status !== 'error') return
      j.state = !x ? 'lost' : x.status === 'error' ? 'error' : 'ok'; j.done = Date.now(); note = ''
    }
    if (d.on) {
      const next = d.jobs.find(j => j.state === 'wait')
      if (next) { 
        known = new Set(p.items.filter(i => LIVE.includes(i.status)).map(i => i.uid)); Object.assign(next, { state: 'run', uid: null, seen: false, asked: false }); ctx.task(next.text)
        timer = setTimeout(() => { if (next.uid == null && next.state === 'run') { next.state = 'error'; d.on = false; note = 'Zadanie nie ruszyło. Sprawdź błąd w rozmowie.'; ctx.notify('Kolejka stanęła', next.text.slice(0, 100)); show() } }, wait)
      }
      else { d.on = false; note = 'Wszystko zrobione.'; ctx.notify('Kolejka skończona', `Gotowe: ${d.jobs.filter(j => j.state === 'ok').length}, błędy: ${d.jobs.filter(j => j.state === 'error').length}`) }
    } else if (!j) return
    show()
  }
  show(); ctx.onProject(step)
  return { action(name, v) {
    const i = d.jobs.findIndex(j => j.id === v), j = d.jobs[i]
    if (name === 'add') { const all = String(v.text || '').split(/\n\s*\n/).map(t => t.trim()).filter(Boolean); if (!all.length) throw Error('Wpisz zadanie'); d.jobs.push(...all.map(text => ({ id: crypto.randomUUID(), text, state: 'wait' }))) }
    else if (name === 'go') { if (!d.jobs.some(j => j.state === 'wait')) throw Error('Brak zadań do zrobienia'); d.on = true; note = ''; return step() }
    else if (name === 'pause') d.on = false
    else if (name === 'clear') d.jobs = d.jobs.filter(j => ['wait', 'run'].includes(j.state))
    else if (j && name === 'drop' && j.state !== 'run') d.jobs.splice(i, 1)
    else if (j && name === 'again') j.state = 'wait'
    else if (j && name === 'up') { const k = d.jobs.slice(0, i).findLastIndex(x => x.state === 'wait'); if (k >= 0) [d.jobs[k], d.jobs[i]] = [d.jobs[i], d.jobs[k]] }
    show()
  }, step }
}
