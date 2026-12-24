exports.activate = (ctx, { now = Date.now } = {}) => {
  const d = ctx.data
  d.work ??= 25; d.rest ??= 5; d.days ??= {}; d.phase ??= 'idle'
  const day = t => new Date(t).toLocaleDateString('sv')
  const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') }
  const left = () => d.phase === 'idle' ? d.work * 60000 : d.paused ?? d.end - now()
  const begin = phase => { d.phase = phase; d.paused = null; d.end = now() + (phase === 'work' ? d.work : d.rest) * 60000 }
  function show() {
    ctx.view({ blocks: [
      { type: 'stats', items: [[{ idle: 'Gotowy', work: 'Praca', rest: 'Przerwa' }[d.phase], fmt(left()), d.phase === 'rest' ? 'ok' : 'live'], ['Rundy dzisiaj', d.days[day(now())] || 0]] },
      { type: 'row', actions: d.phase === 'idle' ? [{ icon: 'Play', label: 'Start', action: 'go', primary: true }] : [d.paused != null ? { icon: 'Play', label: 'Wznów', action: 'resume', primary: true } : { icon: 'Pause', label: 'Pauza', action: 'pause' }, { icon: 'SkipForward', label: 'Pomiń', action: 'skip' }, { icon: 'Square', label: 'Zakończ', action: 'stop' }] },
      { type: 'bars', title: 'Ostatnie 7 dni', items: Array.from({ length: 7 }, (_, i) => { const t = now() - (6 - i) * 864e5; return [new Date(t).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric' }), d.days[day(t)] || 0] }) },
      { type: 'form', id: 'f', title: 'Długość', fields: [{ key: 'work', type: 'number', label: 'Praca (min)', value: d.work, min: 1, max: 180 }, { key: 'rest', type: 'number', label: 'Przerwa (min)', value: d.rest, min: 1, max: 60 }], actions: [{ icon: 'Save', label: 'Zapisz', action: 'set', primary: true }] }] })
  }
  function tick() {
    if (d.phase !== 'idle' && d.paused == null && now() >= d.end) {
      if (d.phase === 'work') { const k = day(d.end); d.days[k] = (d.days[k] || 0) + 1; ctx.notify('Przerwa', `Odpocznij ${d.rest} min.`); begin('rest') } else { ctx.notify('Koniec przerwy', 'Naciśnij start, gdy wrócisz.'); d.phase = 'idle' }
      ctx.save()
    }
    show()
  }
  const timer = ctx.every(1000, tick)
  return { action(name, v) {
    if (name === 'go') begin('work'); else if (name === 'pause') d.paused ??= left(); else if (name === 'resume') { d.end = now() + d.paused; d.paused = null }
    else if (name === 'skip') begin(d.phase === 'work' ? 'rest' : 'work'); else if (name === 'stop') d.phase = 'idle'
    else if (name === 'set') { d.work = Math.min(180, Math.max(1, +v.work || 25)); d.rest = Math.min(60, Math.max(1, +v.rest || 5)) }
    ctx.save(); show()
  }, tick, timer }
}
