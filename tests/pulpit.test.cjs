// Sterowanie pulpitem: protokół D-Bus, nazwy klawiszy i agentów, serwer MCP, a w Xvfb i atrapie portalu prawdziwe działania.
const { test } = require('node:test'), assert = require('node:assert/strict'), path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const dbus = require('../desktop/pulpit-dbus.cjs'), common = require('../desktop/pulpit-common.cjs')

test('Ramki D-Bus wracają takie same, jakie poszły', () => {
  const m = { type: 'call', path: '/a', interface: 'x.y', member: 'M', destination: 'org.x', signature: 'oa{sv}uddiasa(ua{sv})', body: ['/p', { t: ['u', 3], s: ['s', 'zażółć'], b: ['b', true], pos: ['(ii)', [-5, 7]] }, 9, 1.5, -2.25, -7, ['a', 'b'], [[44, { size: ['(ii)', [1920, 1080]] }]]] }
  const f = dbus.encode(m, 7), back = dbus.decode(f)
  assert.equal(dbus.frameLength(f), f.length)
  assert.equal(dbus.frameLength(f.subarray(0, f.length - 1)), 0)
  assert.deepEqual(back.body, ['/p', { t: 3, s: 'zażółć', b: true, pos: [-5, 7] }, 9, 1.5, -2.25, -7, ['a', 'b'], [[44, { size: [1920, 1080] }]]])
  assert.equal(back.serial, 7); assert.equal(back.member, 'M')
})
test('Skróty klawiszowe, znaki i nazwy agentów', () => {
  assert.deepEqual(common.combo('ctrl+shift+T'), [0xffe3, 0xffe1, 0x74])
  assert.deepEqual(common.combo('ctrl++'), [0xffe3, 0x2b])
  assert.deepEqual(common.combos('ctrl+a delete'), [[0xffe3, 0x61], [0xffff]])
  assert.deepEqual([common.charSym('A'), common.charSym('ą'), common.charSym('→'), common.charSym('\n')], [0x41, 0x1b1, 0x1002192, 0xff0d])
  assert.throws(() => common.combo('ctrl+nieistnieje'), /Nieznany klawisz/)
  assert.deepEqual(['claude-code', 'codex-mcp-client', 'agy', 'Antigravity', 'opencode', 'octocode-subagent-deepseek-1'].map(common.agentName), ['claude-code', 'codex', 'antigravity', 'antigravity', 'opencode', 'octocode-subagent-deepseek-1'])
  assert.deepEqual(common.agentColor('octocode-subagent-qwen-2'), ['#AFA9EC', '#26215C'])
})
test('Serwer MCP przedstawia się i podaje narzędzia', async () => {
  const p = spawn(process.execPath, [path.join(__dirname, '../desktop/pulpit-cli.cjs'), 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'] })
  let buf = ''
  const got = new Promise(res => p.stdout.on('data', d => { buf += d; if (buf.split('\n').length > 3) res() }))
  for (const [id, method, params] of [[1, 'initialize', { protocolVersion: '2099-01-01', clientInfo: { name: 'codex-mcp-client' } }], [2, 'tools/list', {}], [3, 'nie/ma', {}]]) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  await got; p.stdin.end()
  const [init, list, bad] = buf.trim().split('\n').map(l => JSON.parse(l))
  assert.equal(init.result.serverInfo.name, 'octo-pulpit'); assert.equal(init.result.protocolVersion, '2025-06-18')
  const tools = list.result.tools
  assert.ok(tools.length >= 20 && tools.every(t => t.inputSchema.type === 'object' && t.description))
  assert.equal(tools.find(t => t.name === 'screenshot').annotations.readOnlyHint, true)
  assert.equal(bad.error.code, -32601)
})
test('Na ukrytym ekranie: zrzuty, mysz, klawiatura, kursor agenta, blokady i MCP', t => {
  if (spawnSync('which', ['xvfb-run']).status) return t.skip('potrzebny xvfb-run')
  const r = spawnSync(path.join(__dirname, 'ukryty.sh'), ['node', path.join(__dirname, 'pulpit-okno.cjs')], { encoding: 'utf8', timeout: 240000 })
  assert.match(r.stdout, /^PULPIT OK$/m, r.stdout.slice(-3000) + r.stderr.slice(-800))
})
test('Wayland: portal RemoteDesktop w prywatnej sesji D-Bus', t => {
  if (spawnSync('which', ['dbus-run-session']).status || spawnSync('python3', ['-c', 'import dbus, gi']).status) return t.skip('potrzebne dbus-run-session i python3-dbus z gi')
  const r = spawnSync('dbus-run-session', ['--', 'node', path.join(__dirname, 'pulpit-wayland.cjs')], { encoding: 'utf8', timeout: 120000 })
  assert.match(r.stdout, /^WAYLAND OK$/m, r.stdout.slice(-3000) + r.stderr.slice(-800))
})
test('KDE Wayland: strzałka agenta w ukrytym KWin leci płynnie, nie zabiera fokusu, a mysz wraca do użytkownika', t => {
  if (spawnSync('which', ['kwin_wayland']).status || spawnSync('which', ['dbus-run-session']).status || spawnSync('python3', ['-c', 'import dbus, gi']).status) return t.skip('potrzebne kwin_wayland, dbus-run-session i python3-dbus z gi')
  const r = spawnSync(path.join(__dirname, 'pulpit-kwin.sh'), [], { encoding: 'utf8', timeout: 200000 })
  assert.match(r.stdout, /^KWIN OK$/m, r.stdout.slice(-3000) + r.stderr.slice(-800))
})
