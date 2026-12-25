// Polecenie octo-pulpit: sterowanie pulpitem dla agentów. Zrzuty trafiają do .octocode/zdjecia i do rozmowy.
// Uruchamiane przez bin/octo-pulpit w trybie Node Electrona; proces sterowania (pulpit.cjs) startuje przy pierwszym poleceniu.
const fs = require('node:fs'), path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const common = require('./pulpit-common.cjs')

const root = path.join(__dirname, '..'), BIN = path.join(root, 'bin/octo-pulpit')
const HELP = `Użycie: octo-pulpit <działanie> [argumenty]   Sterowanie prawdziwym pulpitem: zrzuty, mysz, klawiatura.
Współrzędne to piksele pełnego zrzutu ekranu. Najpierw zrób zrzut, potem klikaj.

Patrzenie
  screenshot [--region X,Y,W,H] [--grid]   zrzut ekranu albo zbliżenie obszaru; --grid rysuje podpisaną siatkę
  cursor | windows | info                  pozycja kursora, lista okien, rozmiar pulpitu i tryb
Mysz
  click X Y [--right|--middle] [--double|--triple] [--with ctrl+shift]
  move X Y
  drag X1 Y1 X2 Y2 [--ms 500] [--right]
  down [X Y] [--right]    up [X Y] [--right]     wciśnij i puść przycisk osobno
  scroll [X Y] up|down|left|right [ILE]
Klawiatura
  type "tekst" [--paste] [--terminal]      wpisz tekst albo wklej go przez schowek
  key ctrl+s [--repeat N]                  skrót; kilka po kolei: "ctrl+a delete"
  hold shift [--ms 1000]                   przytrzymaj klawisz
  key-down ctrl    key-up ctrl
Inne
  focus ID          aktywuj okno z listy windows
  clipboard [TEKST] odczytaj albo zapisz schowek
  wait MS           odczekaj (najwyżej 30000)
  steps '<JSON>'    do 50 działań naraz, na końcu zrzut: '[{"action":"click","x":10,"y":20},{"action":"type","text":"hej"}]'
  connect           od razu poproś o zgodę w okienku systemu (Wayland)
  release | stop | status
  --shot            po każdym działaniu zrób zrzut

Dla człowieka w terminalu
  on | look | off   tryb: pełne sterowanie, tylko podgląd, wyłączone (to samo co w OctoCode → Ustawienia → Pulpit)
  setup claude|codex|opencode|antigravity [--print]   podłącz serwer MCP do innego agenta
  mcp               serwer MCP na stdin/stdout`

// polskie nazwy działają tak samo
const ALIAS = {
  zrzut: 'screenshot', klik: 'click', kliknij: 'click', ruch: 'move', przeciagnij: 'drag', wcisnij: 'down', pusc: 'up', przewin: 'scroll',
  pisz: 'type', wpisz: 'type', klawisz: 'key', przytrzymaj: 'hold', 'wcisnij-klawisz': 'key_down', 'pusc-klawisz': 'key_up', 'key-down': 'key_down', 'key-up': 'key_up',
  kursor: 'cursor', okna: 'windows', okno: 'focus', ekran: 'info', schowek: 'clipboard', czekaj: 'wait', kroki: 'steps', polacz: 'connect', pusc_wszystko: 'release',
  wlacz: 'on', podglad: 'look', wylacz: 'off', podlacz: 'setup', mouse_down: 'down', mouse_up: 'up', move_mouse: 'move', type_text: 'type', press_keys: 'key',
  hold_keys: 'hold', cursor_position: 'cursor', list_windows: 'windows', focus_window: 'focus', screen_info: 'info', run_steps: 'steps', release_all: 'release'
}

/** Kroki od agentów mogą używać nazw z MCP albo z polecenia. */
function step(s) {
  const o = { ...s, action: ALIAS[s.action] || s.action }
  if (o.from_x !== undefined) Object.assign(o, { x1: o.from_x, y1: o.from_y, x2: o.to_x, y2: o.to_y })
  if (o.duration_ms !== undefined) o.ms = o.duration_ms
  if (o.action === 'clipboard') o.action = o.text === undefined ? 'clipboard_get' : 'clipboard_set'
  return o
}

function electron() {
  if (process.env.OCTO_ELECTRON) return process.env.OCTO_ELECTRON
  if (process.versions.electron) return process.execPath
  return [path.join(root, 'electron/octocode'), path.join(root, 'node_modules/electron/dist/electron')].find(f => fs.existsSync(f))
}
/** Łączy się z procesem sterowania, a gdy go nie ma, uruchamia go w tle. */
async function ensure(P = common.paths()) {
  try { return await common.ask(P.socket, { act: 'ping' }, 3000) } catch { }
  const exe = electron()
  if (!exe) throw Error('Nie znalazłem Electrona OctoCode')
  fs.mkdirSync(path.dirname(P.socket), { recursive: true, mode: 0o700 })
  const log = fs.openSync(P.log, 'a', 0o600)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  // bez kursora agenta proces na Waylandzie nie potrzebuje połączenia z kompozytorem
  const headless = process.env.WAYLAND_DISPLAY && (process.env.OCTO_PULPIT_KURSOR === '0' || !common.settings().cursor)
  const args = headless ? ['--ozone-platform=headless', path.join(__dirname, 'pulpit.cjs')] : [path.join(__dirname, 'pulpit.cjs')]
  spawn(exe, args, { detached: true, stdio: ['ignore', log, log], env, cwd: '/' }).unref()
  fs.closeSync(log)
  for (let i = 0; i < 100; i++) {
    await new Promise(r => setTimeout(r, 150))
    try { return await common.ask(P.socket, { act: 'ping' }, 2000) } catch { }
  }
  let tail = ''
  try { tail = fs.readFileSync(P.log, 'utf8').trim().split('\n').slice(-3).join(' | ') } catch { }
  throw Error('Proces sterowania pulpitem nie wystartował' + (tail ? ': ' + tail.slice(0, 300) : ''))
}
/** Kto woła: OctoCode podaje OCTO_AGENT, a innych agentów poznajemy po procesie, który nas uruchomił. */
function whoCalls() {
  if (process.env.OCTO_AGENT) return process.env.OCTO_AGENT
  const known = [[/claude/, 'claude-code'], [/codex/, 'codex'], [/(^|\s)agy($|\s)|antigravity/, 'antigravity'], [/opencode/, 'opencode'], [/octocode/, 'octocode']]
  let pid = process.ppid
  for (let i = 0; i < 12 && pid > 1; i++) {
    let stat
    try { stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8') } catch { break }
    const comm = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')).toLowerCase()
    // tylko nazwa programu i pierwszy argument: treść komendy w bash -c nie może udawać agenta
    let cmd = ''
    try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').slice(0, 2).map(a => path.basename(a)).join(' ').toLowerCase() } catch { }
    const hit = known.find(([re]) => re.test(comm) || re.test(cmd))
    if (hit) return hit[1]
    pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
  }
  return 'octo-pulpit'
}
let client = whoCalls()
async function call(act, args = {}) {
  const P = common.paths()
  await ensure(P)
  const r = await common.ask(P.socket, { act, args, client })
  if (!r.ok) throw Error(r.text)
  return r
}

function setup(tool, print) {
  const oc = process.env.OCTOCODE_OPENCODE || [path.join(process.env.HOME || '', '.opencode/bin/opencode')].find(f => fs.existsSync(f)) || 'opencode'
  const cmds = {
    claude: ['claude', ['mcp', 'add', '--scope', 'user', 'octo-pulpit', '--', BIN, 'mcp']],
    codex: ['codex', ['mcp', 'add', 'octo-pulpit', '--', BIN, 'mcp']],
    opencode: [oc, ['mcp', 'add', '--global', 'octo-pulpit', '--', BIN, 'mcp']],
    antigravity: ['agy', ['mcp', 'add', 'octo-pulpit', BIN, 'mcp']]
  }
  const c = cmds[String(tool).toLowerCase()]
  if (!c) throw Error('Podaj: claude, codex, opencode albo antigravity')
  const line = [c[0], ...c[1]].map(a => /^[\w./:=-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`).join(' ')
  if (print) return line
  const r = spawnSync(c[0], c[1], { stdio: 'inherit' })
  if (r.error) throw Error(`Nie znalazłem programu ${c[0]}. Dodaj serwer ręcznie:\n  ${line}`)
  if (r.status) throw Error(`${c[0]} zakończył się kodem ${r.status}`)
  return `Gotowe: ${tool} widzi teraz narzędzia octo-pulpit. Włącz sterowanie w OctoCode (Ustawienia → Pulpit) albo: octo-pulpit on`
}

/** argumenty: pozycyjne i flagi --nazwa [wartość] */
function parse(argv) {
  const pos = [], flag = {}
  const takes = new Set(['--region', '--with', '--ms', '--repeat', '--amount', '--delay'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (takes.has(a)) flag[a.slice(2)] = argv[++i]
    else if (/^--[a-z-]+$/.test(a)) flag[a.slice(2)] = true
    else pos.push(a)
  }
  return { pos, flag }
}
function request(name, pos, f) {
  const btn = f.right ? 'right' : f.middle ? 'middle' : f.back ? 'back' : f.forward ? 'forward' : 'left'
  const need = (n, what) => { if (pos.length < n) throw Error(`Brak argumentów: ${what}\n\n${HELP}`) }
  switch (name) {
    case 'screenshot': return { region: f.region, grid: !!f.grid }
    case 'click': need(2, 'X Y'); return { x: pos[0], y: pos[1], button: btn, count: f.triple ? 3 : f.double ? 2 : 1, modifiers: f.with || '' }
    case 'move': need(2, 'X Y'); return { x: pos[0], y: pos[1] }
    case 'drag': need(4, 'X1 Y1 X2 Y2'); return { x1: pos[0], y1: pos[1], x2: pos[2], y2: pos[3], button: btn, ms: f.ms }
    case 'down': case 'up': return { button: btn, ...(pos.length >= 2 ? { x: pos[0], y: pos[1] } : {}) }
    case 'scroll': {
      const at = pos.length >= 3 ? { x: pos[0], y: pos[1] } : {}, rest = pos.length >= 3 ? pos.slice(2) : pos
      return { ...at, direction: rest[0] || 'down', amount: rest[1] ?? f.amount }
    }
    case 'type': need(1, '"tekst"'); return { text: pos.join(' '), paste: !!f.paste, terminal: !!f.terminal, delay: f.delay }
    case 'key': need(1, 'skrót, np. ctrl+s'); return { keys: pos.join(' '), repeat: f.repeat }
    case 'hold': need(1, 'klawisz'); return { keys: pos[0], ms: f.ms }
    case 'key_down': case 'key_up': need(1, 'klawisz'); return { keys: pos[0] }
    case 'focus': need(1, 'ID okna'); return { id: pos[0] }
    case 'wait': return { ms: pos[0] ?? f.ms }
    case 'steps': need(1, "'[{...}]'"); {
      let list
      try { list = JSON.parse(pos.join(' ')) } catch (e) { throw Error('Kroki muszą być tablicą JSON: ' + e.message) }
      if (!Array.isArray(list)) throw Error('Kroki muszą być tablicą JSON')
      return { list: list.map(step), grid: !!f.grid, shot: !f['no-shot'] }
    }
    default: return {}
  }
}
/** Zrzut z procesu sterowania zapisany tam, gdzie OctoCode szuka zdjęć. */
function picture(r) {
  if (!r.png) return r.text
  const file = require('./zdjecia.cjs').save(Buffer.from(r.png, 'base64'))
  return `[ZDJECIE] ${file}\n${r.text}`
}

async function main(argv) {
  const [first, ...rest] = argv
  if (!first || first === '-h' || first === '--help' || first === 'help') return console.log(HELP)
  let name = ALIAS[first] || first
  if (name === 'mcp') return require('./pulpit-mcp.cjs').serve()
  const { pos, flag } = parse(rest)
  if (name === 'setup') return console.log(setup(pos[0], !!flag.print))
  if (name === 'on' || name === 'look' || name === 'off') {
    // agent nie ma terminala, więc tryb zmienia tylko człowiek
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Tryb sterowania zmienia tylko człowiek: w OctoCode (Ustawienia → Pulpit) albo w terminalu')
    common.setMode({ on: 'full', look: 'look', off: 'off' }[name])
    if (name === 'off') await common.ask(common.paths().socket, { act: 'stop', client }, 3000).catch(() => {})
    return console.log({ on: 'Sterowanie pulpitem włączone', look: 'Tryb tylko podgląd: zrzuty tak, klikanie nie', off: 'Sterowanie pulpitem wyłączone' }[name])
  }
  if (name === 'stop') { const r = await common.ask(common.paths().socket, { act: 'stop', client }, 5000).catch(() => ({ text: 'Proces sterowania nie działa' })); return console.log(r.text) }
  if (name === 'clipboard') name = pos.length ? 'clipboard_set' : 'clipboard_get'
  const args = name === 'clipboard_set' ? { text: pos.join(' ') } : request(name, pos, flag)
  const r = await call(name, args)
  console.log(picture(r))
  if (flag.shot && name !== 'screenshot' && name !== 'steps') {
    await new Promise(res => setTimeout(res, 300))
    console.log(picture(await call('screenshot', { grid: !!flag.grid })))
  }
}

// eksport przed startem: serwer MCP wczytuje ten plik z powrotem, gdy działa jako polecenie
Object.assign(module.exports, { ensure, call, step, setup, whoCalls, setClient: c => { client = c }, BIN })
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.log('Błąd: ' + e.message); process.exitCode = 1 })
