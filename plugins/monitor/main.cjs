const fs = require('node:fs')
const os = require('node:os')
const { size } = require('octocode')
const times = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y); return [a[0] + t - c.times.idle, a[1] + t] }, [0, 0])
const mem = () => { try { const m = fs.readFileSync('/proc/meminfo', 'utf8'); return 1 - m.match(/MemAvailable:\s+(\d+)/)[1] / m.match(/MemTotal:\s+(\d+)/)[1] } catch { return 1 - os.freemem() / os.totalmem() } }
const heat = () => { let top = 0; try { for (const z of fs.readdirSync('/sys/class/thermal')) if (z.startsWith('thermal_zone')) try { top = Math.max(top, +fs.readFileSync(`/sys/class/thermal/${z}/temp`, 'utf8') / 1000) } catch { } } catch { } return top }
exports.activate = ctx => {
  let last = times(), hist = [], warned = {}, first = true
  const warn = (k, bad, title, body) => { if (bad && !warned[k]) ctx.notify(title, body); warned[k] = bad }
  const timer = ctx.every(3000, () => {
    const t = times(), cpu = t[1] > last[1] ? Math.round((t[0] - last[0]) / (t[1] - last[1]) * 100) : 0, m = Math.round(mem() * 100), s = fs.statfsSync(os.homedir()), free = s.bavail * s.bsize, disk = Math.round((1 - s.bavail / s.blocks) * 100), c = Math.round(heat())
    last = t; if (!first) hist.push(cpu); first = false; hist = hist.slice(-20)
    warn('m', m >= 93, 'Kończy się pamięć', `Zajęte ${m}%`); warn('d', free < 3 * (1 << 30), 'Kończy się miejsce na dysku', 'Wolne ' + size(free))
    const tone = (v, a, b) => v >= b ? 'error' : v >= a ? 'warn' : 'ok'
    ctx.view({ blocks: [
      { type: 'stats', items: [['Procesor', cpu + '%', tone(cpu, 70, 92)], ['Pamięć', m + '%', tone(m, 80, 93)], ['Dysk', disk + '%', tone(disk, 85, 95)], ...(c ? [['Temperatura', c + '°C', tone(c, 80, 92)]] : [])] },
      { type: 'bars', title: 'Procesor, ostatnia minuta', max: 100, columns: true, items: hist.map((v, i) => [`${(hist.length - 1 - i) * 3} s temu`, v]) },
      { type: 'card', id: 'c', title: os.hostname(), meta: [['Rdzenie', os.cpus().length], ['RAM', size(os.totalmem())], ['Wolne miejsce', size(free)], ['Obciążenie', os.loadavg()[0].toFixed(2)], ['Działa od', Math.floor(os.uptime() / 3600) + ' h']] }] })
  })
  return { timer }
}
