const fs = require('node:fs')
const path = require('node:path')
const { git, exec, clock, tilde } = require('octocode')
async function print(cwd) {
  const files = (await git(cwd, 'ls-files', '-mo', '--exclude-standard', '-z')).split('\0').filter(Boolean).slice(0, 2000)
  const head = await git(cwd, 'rev-parse', '-q', '--verify', 'HEAD').catch(() => '')
  return head + files.map(f => { try { const s = fs.statSync(path.join(cwd, f)); return f + s.mtimeMs + s.size } catch { return f } }).join('|')
}
function guess(cwd) {
  const has = f => fs.existsSync(path.join(cwd, f))
  return !cwd ? '' : has('test.sh') ? './test.sh' : has('package.json') ? 'npm test' : has('Cargo.toml') ? 'cargo test' : has('pyproject.toml') || has('pytest.ini') ? 'pytest -q' : has('gradlew') ? './gradlew test' : has('go.mod') ? 'go test ./...' : ''
}
exports.activate = (ctx, { every = 4000 } = {}) => {
  const d = ctx.data
  d.runs ??= []
  let state = d.on ? 'Czekam na zmiany.' : '', seen = '', settled = '', busy = false
  const show = () => ctx.view({ blocks: [
    ...(d.cmd ? [{ type: 'card', id: 'c', title: tilde(d.cwd), badge: !d.on ? { text: 'Wstrzymany', tone: 'warn' } : busy ? { text: 'Testuje', tone: 'live' } : d.runs[0] ? d.runs[0].ok ? { text: 'Przechodzą', tone: 'ok' } : { text: 'Padają', tone: 'error' } : { text: 'Czuwa', tone: 'live' },
      text: state, meta: [['Polecenie', d.cmd], ...(d.runs[0] ? [['Ostatnio', clock(d.runs[0].time)], ['Czas', d.runs[0].sec + ' s']] : [])],
      actions: [{ icon: 'Play', label: 'Uruchom teraz', action: 'now', primary: true }, d.on ? { icon: 'Pause', label: 'Wstrzymaj', action: 'pause' } : { icon: 'Play', label: 'Wznów', action: 'resume' }],
      log: d.runs.slice(0, 20).map(r => ({ time: clock(r.time), who: r.ok ? 'przeszły' : 'padły', text: r.sec + ' s' })).reverse() }] : []),
    ...(d.runs[0] && !d.runs[0].ok ? [{ type: 'text', id: 'o' + d.runs[0].time, title: 'Wynik', code: true, open: true, text: d.runs[0].out, actions: [{ icon: 'Send', label: 'Wstaw do rozmowy', action: 'use' }] }] : []),
    { type: 'form', id: 'f', rev: ctx.project.cwd, title: d.cmd ? 'Zmień projekt' : 'Zacznij pilnować', open: !d.cmd, fields: [{ key: 'cwd', type: 'text', label: 'Katalog', value: ctx.project.cwd }, { key: 'cmd', type: 'text', label: 'Polecenie testów', value: guess(ctx.project.cwd) }], actions: [{ icon: 'Play', label: 'Pilnuj', action: 'start', primary: true }] }] })
  async function test() {
    if (busy) return
    busy = true; state = 'Testy w toku…'; show()
    const t = Date.now(), r = await exec('bash', ['-c', d.cmd], { cwd: d.cwd, timeout: 600000, env: { CI: '1', NO_COLOR: '1' } }), was = d.runs[0]?.ok, ok = r.code === 0
    d.runs.unshift({ time: t, ok, sec: Math.round((Date.now() - t) / 1000), out: ok ? '' : (r.out + '\n' + r.err).replace(/\x1b\[[\d;]*m/g, '').trim().slice(-6000) }); d.runs.length = Math.min(30, d.runs.length)
    for (const x of d.runs.slice(1)) x.out = ''
    busy = false; state = 'Czekam na zmiany.'; ctx.save(); show()
    if (!ok && was !== false) ctx.notify('Testy padły', d.cmd); else if (ok && was === false) ctx.notify('Testy znowu przechodzą', d.cmd)
  }
  // Zmiana musi się utrzymać przez jeden odczyt, żeby nie testować w połowie zapisu.
  async function look() {
    if (!d.on || busy) return
    let p
    try { p = await print(d.cwd) } catch (e) { d.on = false; state = e.message; return show() }
    if (!seen) { seen = settled = p; return }
    if (p !== seen && p === settled) { seen = p; await test(); seen = settled = await print(d.cwd).catch(() => p) }
    settled = p
  }
  show(); ctx.onProject(show); const timer = ctx.every(every, look)
  return { async action(name, v) {
    if (name === 'start') {
      const cwd = path.resolve(v.cwd || '.'), cmd = String(v.cmd || '').trim()
      if (!cmd) throw Error('Wpisz polecenie testów')
      await git(cwd, 'rev-parse')
      Object.assign(d, { cwd, cmd, on: true, runs: [] }); seen = ''; await test()
    } else if (name === 'pause') { d.on = false; state = 'Wstrzymany.' } else if (name === 'resume') { d.on = true; seen = ''; state = 'Czekam na zmiany.' }
    else if (name === 'now') await test()
    else if (name === 'use') ctx.insert(`Testy (${d.cmd}) padają. Znajdź przyczynę i napraw:\n\n\`\`\`\n${d.runs[0].out}\n\`\`\``)
    ctx.save(); show()
  }, look, timer }
}
