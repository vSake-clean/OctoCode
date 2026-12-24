const { exec } = require('octocode')
const KNOWN = { 22: 'SSH', 80: 'HTTP', 443: 'HTTPS', 631: 'CUPS (druk)', 3000: 'serwer dev', 3306: 'MySQL', 5173: 'Vite', 5432: 'PostgreSQL', 6379: 'Redis', 8080: 'HTTP', 8767: 'most OctoCode', 11434: 'Ollama', 25565: 'Minecraft', 27017: 'MongoDB' }
function parse(out) {
  const seen = new Map()
  for (const l of out.split('\n')) {
    const c = l.trim().split(/\s+/), m = c[3]?.match(/^(.*):(\d+)$/)
    if (!m) continue
    const p = l.match(/\(\("([^"]+)",pid=(\d+)/), open = !/^(127\.|\[::1\]|\[::ffff:127\.)/.test(m[1]), old = seen.get(m[2])
    seen.set(m[2], { port: +m[2], open: open || !!old?.open, name: p?.[1] || old?.name || '', pid: p?.[2] || old?.pid || '' })
  }
  return [...seen.values()].sort((a, b) => a.port - b.port)
}
exports.parse = parse
exports.activate = ctx => {
  let was = ''
  const timer = ctx.every(5000, async () => {
    const r = await exec('ss', ['-ltnpH'])
    if (r.code) throw Error('Nie mogę uruchomić programu ss')
    if (r.out === was) return
    was = r.out
    const all = parse(r.out)
    ctx.view({ blocks: [{ type: 'stats', items: [['Porty', all.length], ['Widoczne z sieci', all.filter(p => p.open).length, all.some(p => p.open) ? 'warn' : 'ok']] },
      { type: 'list', id: 'l', title: 'Nasłuchują', items: all.map(p => ({ title: `${p.port} · ${p.name || KNOWN[p.port] || 'inny użytkownik'}`, text: [p.name && KNOWN[p.port], p.pid && 'PID ' + p.pid].filter(Boolean).join(' · '), badge: { text: p.open ? 'Z sieci' : 'Tylko lokalnie', tone: p.open ? 'warn' : 'ok' }, actions: [{ icon: 'Copy', label: 'Kopiuj adres', action: 'copy', value: p.port }] })) },
      { type: 'note', text: '„Z sieci” oznacza nasłuch na wszystkich interfejsach. Zapora może i tak blokować połączenia.' }] })
  })
  return { action(name, port) { if (name === 'copy' && Number.isInteger(port)) ctx.copy('http://localhost:' + port) }, timer }
}
