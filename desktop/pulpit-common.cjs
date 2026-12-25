// Wspólne części sterowania pulpitem: ścieżki, przełącznik w ustawieniach, nazwy klawiszy i klient gniazda.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net')

const MODES = ['off', 'look', 'full']

function paths(env = process.env) {
  const runtime = env.XDG_RUNTIME_DIR && fs.existsSync(env.XDG_RUNTIME_DIR) ? path.join(env.XDG_RUNTIME_DIR, 'octocode') : path.join(os.tmpdir(), 'octocode-' + process.getuid())
  // osobny proces dla każdego ekranu: test na Xvfb nie trafi do procesu prawdziwego pulpitu
  const tag = (env.WAYLAND_DISPLAY ? 'w-' + env.WAYLAND_DISPLAY : 'x-' + (env.DISPLAY || 'brak')).replace(/[^\w.-]/g, '_')
  const socket = env.OCTO_PULPIT_SOCKET || path.join(runtime, `pulpit-${tag}.sock`)
  const config = env.OCTOCODE_CONFIG_DIR || path.join(os.homedir(), '.config/octocode')
  const data = path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'octocode')
  return {
    runtime, socket, state: socket.replace(/\.sock$/, '') + '.json', log: socket.replace(/\.sock$/, '') + '.log',
    hold: env.OCTO_PULPIT_HOLD || path.join(runtime, 'pulpit-wstrzymaj'),
    settings: path.join(config, 'pulpit.json'), token: path.join(data, 'pulpit-portal.json')
  }
}
/** Ustawienia: tryb off (domyślnie), look (tylko zrzuty) albo full oraz kolorowy kursor agenta (domyślnie tak). */
function settings(env = process.env) {
  let s = {}
  try { s = JSON.parse(fs.readFileSync(paths(env).settings, 'utf8')) || {} } catch { }
  return { mode: MODES.includes(s.mode) ? s.mode : 'off', cursor: s.cursor !== false }
}
const mode = (env = process.env) => settings(env).mode
function save(patch, env = process.env) {
  const file = paths(env).settings, next = { ...settings(env), ...patch }
  if (!MODES.includes(next.mode)) throw Error('Nieznany tryb: ' + next.mode)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file + '.tmp', JSON.stringify(next) + '\n')
  fs.renameSync(file + '.tmp', file)
}
const setMode = (m, env = process.env) => save({ mode: m }, env)

/** Nazwa agenta przy kursorze. OctoCode podaje pełną (octocode-subagent-deepseek-1), klienci MCP swoją. */
function agentName(raw) {
  const s = String(raw || '').toLowerCase().trim()
  if (/^octocode-(sub)?agent-[a-z0-9-]+$/.test(s)) return s.slice(0, 60)
  if (/claude/.test(s)) return 'claude-code'
  if (/codex/.test(s)) return 'codex'
  if (/antigravity|^agy\b|jetski/.test(s)) return 'antigravity'
  if (/opencode/.test(s)) return 'opencode'
  if (/octocode/.test(s)) return 'octocode'
  return s.replace(/[^a-z0-9._-]/g, '').slice(0, 40) || 'agent'
}
/** Kolor kursora i napisu: [tło, tekst]. */
function agentColor(name) {
  if (name.startsWith('octocode-subagent')) return ['#AFA9EC', '#26215C']
  if (name.startsWith('octocode')) return ['#534AB7', '#ffffff']
  return { 'claude-code': ['#D85A30', '#ffffff'], codex: ['#444444', '#ffffff'], antigravity: ['#378ADD', '#ffffff'], opencode: ['#BA7517', '#ffffff'] }[name] || ['#5E5E5E', '#ffffff']
}

// keysym z X11; te same numery przyjmuje portal RemoteDesktop
const NAMED = {
  ctrl: 0xffe3, control: 0xffe3, shift: 0xffe1, alt: 0xffe9, altgr: 0xfe03, super: 0xffeb, meta: 0xffeb, win: 0xffeb, cmd: 0xffeb,
  enter: 0xff0d, return: 0xff0d, tab: 0xff09, esc: 0xff1b, escape: 0xff1b, space: 0x20, backspace: 0xff08, delete: 0xffff, del: 0xffff,
  insert: 0xff63, home: 0xff50, end: 0xff57, pageup: 0xff55, pgup: 0xff55, page_up: 0xff55, pagedown: 0xff56, pgdn: 0xff56, page_down: 0xff56,
  left: 0xff51, up: 0xff52, right: 0xff53, down: 0xff54, print: 0xff61, printscreen: 0xff61, menu: 0xff67, capslock: 0xffe5,
  numlock: 0xff7f, scrolllock: 0xff14, pause: 0xff13, plus: 0x2b, minus: 0x2d,
  volumeup: 0x1008ff13, volumedown: 0x1008ff11, mute: 0x1008ff12, play: 0x1008ff14, next: 0x1008ff17, prev: 0x1008ff16
}
for (let i = 1; i <= 24; i++) NAMED['f' + i] = 0xffbe + i - 1
// polskie litery i euro mają w układach klawiatury stare numery, a nie unikodowe
const LEGACY = { ą: 0x1b1, Ą: 0x1a1, ć: 0x1e6, Ć: 0x1c6, ę: 0x1ea, Ę: 0x1ca, ł: 0x1b3, Ł: 0x1a3, ń: 0x1f1, Ń: 0x1d1, ś: 0x1b6, Ś: 0x1a6, ź: 0x1bc, Ź: 0x1ac, ż: 0x1bf, Ż: 0x1af, '€': 0x20ac }
const MODIFIERS = new Set([0xffe3, 0xffe1, 0xffe9, 0xfe03, 0xffeb])

function charSym(ch) {
  if (ch === '\n') return 0xff0d
  if (ch === '\t') return 0xff09
  if (LEGACY[ch]) return LEGACY[ch]
  const cp = ch.codePointAt(0)
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) ? cp : 0x01000000 + cp
}
/** "ctrl+shift+t" -> keysymy. Wielka litera w skrócie znaczy to samo co mała, tak jak w xdotool. */
function combo(text) {
  const parts = String(text).trim().replace(/\+\+$/, '+plus').split('+').filter(Boolean)
  if (!parts.length) throw Error('Pusty skrót klawiszowy')
  return parts.map(p => {
    const k = p.toLowerCase()
    if (NAMED[k] !== undefined) return NAMED[k]
    if (/^0x[0-9a-f]+$/i.test(p)) return parseInt(p, 16)
    if ([...p].length === 1) return charSym(parts.length > 1 ? p.toLowerCase() : p)
    throw Error('Nieznany klawisz: ' + p + '. Przykłady: ctrl+c, alt+f4, super, enter, esc, tab, f5, pageup')
  })
}
/** "ctrl+a delete" -> lista skrótów naciskanych po kolei. */
const combos = text => String(text).trim().split(/\s+/).filter(Boolean).map(combo)

/** Jedno zapytanie do procesu sterowania. */
function ask(socket, msg, ms = 200000) {
  return new Promise((resolve, reject) => {
    const s = net.connect(socket)
    let buf = '', done = false
    const end = (f, v) => { if (!done) { done = true; clearTimeout(t); s.destroy(); f(v) } }
    const t = setTimeout(() => end(reject, Error('Sterowanie pulpitem nie odpowiada')), ms)
    s.on('connect', () => s.write(JSON.stringify(msg) + '\n'))
    s.on('data', d => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { try { end(resolve, JSON.parse(buf.slice(0, i))) } catch (e) { end(reject, e) } } })
    s.on('error', e => end(reject, e))
    s.on('close', () => end(reject, Error('Proces sterowania zamknął połączenie')))
  })
}

module.exports = { paths, settings, mode, save, setMode, agentName, agentColor, MODES, NAMED, MODIFIERS, charSym, combo, combos, ask }
