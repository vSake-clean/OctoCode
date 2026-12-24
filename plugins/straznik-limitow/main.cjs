// Limity Codexa z końcówek najnowszych sesji. Bez łączenia się z siecią.
const fs = require('node:fs')
const { sources, clock } = require('octocode')
function limits(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const { size } = fs.fstatSync(fd), n = Math.min(size, 1 << 20), b = Buffer.alloc(n)
    fs.readSync(fd, b, 0, n, size - n)
    for (const line of b.toString('utf8').split('\n').reverse()) {
      if (!line.includes('"rate_limits"')) continue
      try { const e = JSON.parse(line); if (e.payload?.rate_limits?.primary) return { at: Date.parse(e.timestamp), ...e.payload.rate_limits } } catch { }
    }
  } finally { fs.closeSync(fd) }
}
const label = m => m === 300 ? 'Okno 5 h' : m === 10080 ? 'Tydzień' : m >= 1440 ? `Okno ${Math.round(m / 1440)} dni` : `Okno ${Math.round(m / 60)} h`
exports.activate = (ctx, { now = Date.now } = {}) => {
  const d = ctx.data
  d.level ??= 80; d.watch ??= {}
  function look() {
    const found = sources.codex.list().sort((a, b) => b.updated - a.updated).slice(0, 5).map(f => limits(f.file)).filter(Boolean).sort((a, b) => b.at - a.at)[0]
    const rows = found ? [found.primary, found.secondary].filter(Boolean).map(w => {
      const reset = w.resets_at * 1000, over = reset <= now()
      return { name: label(w.window_minutes), used: over ? 0 : Math.round(w.used_percent), reset, over }
    }) : []
    for (const r of rows) {
      const w = d.watch[r.name] ??= {}
      if (!r.over && r.used >= d.level && w.warned !== r.reset) { w.warned = r.reset; ctx.notify(`${r.name}: ${r.used}% limitu`, 'Odnowienie ' + clock(r.reset)) }
      if (r.over && w.warned === r.reset && w.back !== r.reset) { w.back = r.reset; ctx.notify(`${r.name}: limit odnowiony`, 'Możesz wracać do pracy.') }
    }
    ctx.save()
    ctx.view({ blocks: [
      ...(rows.length ? [{ type: 'stats', items: rows.map(r => [r.name, r.used + '%', r.used >= 100 ? 'error' : r.used >= d.level ? 'warn' : 'ok']) },
        { type: 'bars', title: 'Zużycie', max: 100, items: rows.map(r => [r.over ? r.name + ' · odnowiony' : `${r.name} · do ${clock(r.reset)}`, r.used]) },
        { type: 'note', text: 'Odczyt z ostatniej sesji Codex: ' + clock(found.at) + '. Zużycie poza Codexem pojawi się po następnej wiadomości.' }]
        : [{ type: 'note', text: 'Brak danych o limitach. Napisz coś w Codexie, a odczytam je z zapisu sesji.' }]),
      { type: 'form', id: 'f', title: 'Ustawienia', fields: [{ key: 'level', type: 'number', label: 'Ostrzegaj od (%)', value: d.level, min: 10, max: 100 }], actions: [{ icon: 'Save', label: 'Zapisz', action: 'set', primary: true }] }] })
  }
  const timer = ctx.every(30000, look)
  return { action(name, v) { if (name === 'set') d.level = Math.min(100, Math.max(10, Number(v.level) || 80)); look() }, look, timer }
}
