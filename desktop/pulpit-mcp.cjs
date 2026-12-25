// Serwer MCP (stdio) ze sterowaniem pulpitem dla Claude Code, Codex, OpenCode, Antigravity i innych klientów MCP.
// Każde narzędzie idzie do tego samego procesu sterowania co polecenie octo-pulpit, więc obowiązuje ten sam przełącznik.
const readline = require('node:readline')
const cli = require('./pulpit-cli.cjs')

const VERSION = require('../package.json').version
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const XY = { x: { type: 'number', description: 'X in pixels of the full screenshot' }, y: { type: 'number', description: 'Y in pixels of the full screenshot' } }
const BUTTON = { type: 'string', enum: ['left', 'right', 'middle', 'back', 'forward'], default: 'left' }
const SHOT = { screenshot_after: { type: 'boolean', description: 'Take a screenshot after the action and return it' } }
const KEYS = { type: 'string', description: 'Key combo like "ctrl+s", "alt+f4", "super", "enter", "esc", "shift+tab", "f5", "pageup". Several combos in order: "ctrl+a delete"' }
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const look = { readOnlyHint: true, openWorldHint: false }

const TOOLS = [
  ['screenshot', 'Take a screenshot of the whole screen, or zoom into a region at full resolution. Coordinates for every other tool are pixels of the full screenshot. Start here before clicking.', obj({
    region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[x, y, width, height] of the full screenshot to zoom into' },
    grid: { type: 'boolean', description: 'Overlay a grid labelled with screen coordinates' }
  }), 'screenshot', a => a, look],
  ['click', 'Click at a point. Use count 2 for a double click, 3 for a triple click (select a line).', obj({ ...XY, button: BUTTON, count: { type: 'integer', minimum: 1, maximum: 3, default: 1 }, modifiers: { type: 'array', items: { type: 'string' }, description: 'Keys held during the click, e.g. ["ctrl"] or ["shift"]' }, ...SHOT }, ['x', 'y']), 'click', a => a],
  ['move_mouse', 'Move the pointer without clicking (hover).', obj({ ...XY, ...SHOT }, ['x', 'y']), 'move', a => a],
  ['drag', 'Press a mouse button at one point, move smoothly to another and release (drag and drop, sliders, selecting text, drawing).', obj({
    from_x: { type: 'number' }, from_y: { type: 'number' }, to_x: { type: 'number' }, to_y: { type: 'number' }, button: BUTTON, duration_ms: { type: 'integer', minimum: 50, maximum: 10000, default: 500 }, ...SHOT
  }, ['from_x', 'from_y', 'to_x', 'to_y']), 'drag', a => ({ x1: a.from_x, y1: a.from_y, x2: a.to_x, y2: a.to_y, button: a.button, ms: a.duration_ms })],
  ['mouse_down', 'Press and keep holding a mouse button, optionally after moving to x, y. Release it with mouse_up. Released automatically after 60 s.', obj({ ...XY, button: BUTTON }), 'down', a => a],
  ['mouse_up', 'Release a mouse button, optionally after moving to x, y.', obj({ ...XY, button: BUTTON, ...SHOT }), 'up', a => a],
  ['scroll', 'Scroll with the mouse wheel, optionally after moving to x, y.', obj({ ...XY, direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, amount: { type: 'integer', minimum: 1, maximum: 50, default: 3, description: 'Wheel steps' }, ...SHOT }, ['direction']), 'scroll', a => a],
  ['type_text', 'Type text into the focused field. paste=true puts it on the clipboard and presses ctrl+v (faster, best for long or non-ASCII text); terminal=true uses ctrl+shift+v.', obj({ text: { type: 'string' }, paste: { type: 'boolean' }, terminal: { type: 'boolean' }, ...SHOT }, ['text']), 'type', a => a],
  ['press_keys', 'Press a key or key combo.', obj({ keys: KEYS, repeat: { type: 'integer', minimum: 1, maximum: 100, default: 1 }, ...SHOT }, ['keys']), 'key', a => a],
  ['hold_keys', 'Hold a key or combo down for a while, then release (games, long press, shift while clicking).', obj({ keys: KEYS, duration_ms: { type: 'integer', minimum: 10, maximum: 30000, default: 1000 } }, ['keys']), 'hold', a => ({ keys: a.keys, ms: a.duration_ms })],
  ['key_down', 'Press and keep holding a key until key_up. Released automatically after 60 s.', obj({ keys: KEYS }, ['keys']), 'key_down', a => a],
  ['key_up', 'Release a key pressed with key_down.', obj({ keys: KEYS }, ['keys']), 'key_up', a => a],
  ['cursor_position', 'Where the mouse pointer is, in screenshot pixels.', obj({}), 'cursor', a => a, look],
  ['wait', 'Wait for the screen to settle (page loads, animations).', obj({ ms: { type: 'integer', minimum: 0, maximum: 30000, default: 1000 } }), 'wait', a => a, look],
  ['list_windows', 'List open windows with id, app, title, position and size (X11 and KDE).', obj({}), 'windows', a => a, look],
  ['focus_window', 'Bring a window from list_windows to the front.', obj({ id: { type: 'string' }, ...SHOT }, ['id']), 'focus', a => a],
  ['screen_info', 'Desktop backend, size, coordinate scale and whether control is on.', obj({}), 'info', a => a, look],
  ['clipboard_read', 'Read text from the clipboard.', obj({}), 'clipboard_get', a => a],
  ['clipboard_write', 'Put text on the clipboard.', obj({ text: { type: 'string' } }, ['text']), 'clipboard_set', a => a],
  ['run_steps', 'Run up to 50 actions in one call and get one screenshot at the end. Much faster than separate calls. Each step is {"action": <tool name above without screenshot_after>, ...its arguments}. Stops at the first failing step.', obj({
    steps: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', properties: { action: { type: 'string' } }, required: ['action'] } },
    screenshot: { type: 'boolean', default: true }, grid: { type: 'boolean' }
  }, ['steps']), 'steps', a => ({ list: a.steps.map(cli.step), shot: a.screenshot !== false, grid: a.grid })],
  ['release_all', 'Release every key and mouse button this server holds.', obj({}), 'release', a => a],
  ['connect_desktop', 'Ask for desktop control permission now (Wayland shows a system dialog once).', obj({}), 'connect', a => a]
]
const BY = new Map(TOOLS.map(t => [t[0], t]))
const INSTRUCTIONS = 'Controls the real desktop of the user\'s Linux computer. Take a screenshot first: coordinates for all tools are pixels of the full screenshot. Zoom with screenshot region when targets are small. Prefer run_steps for several actions. If the user moves the mouse, actions stop: take a new screenshot. Nothing works until the user turns control on in OctoCode (Settings → Desktop) or with "octo-pulpit on".'

function content(r) {
  const out = [{ type: 'text', text: r.text || '' }]
  if (r.png) out.push({ type: 'image', data: r.png, mimeType: 'image/png' })
  return out
}
async function tool(name, args = {}) {
  const t = BY.get(name)
  if (!t) return { content: [{ type: 'text', text: 'Unknown tool: ' + name }], isError: true }
  try {
    const r = await cli.call(t[3], t[4](args))
    const parts = content(r)
    if (args.screenshot_after && t[3] !== 'screenshot') {
      await new Promise(res => setTimeout(res, 300))
      parts.push(...content(await cli.call('screenshot', {})))
    }
    return { content: parts, isError: false }
  } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true } }
}

function serve() {
  const write = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', async line => {
    let m
    try { m = JSON.parse(line) } catch { return write({ id: null, error: { code: -32700, message: 'Parse error' } }) }
    if (m.id === undefined || m.id === null) return
    const ok = result => write({ id: m.id, result }), fail = (code, message) => write({ id: m.id, error: { code, message } })
    switch (m.method) {
      case 'initialize': {
        cli.setClient(String(m.params?.clientInfo?.name || cli.whoCalls()))
        const want = m.params?.protocolVersion
        return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[1], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'octo-pulpit', title: 'OctoCode desktop control', version: VERSION }, instructions: INSTRUCTIONS })
      }
      case 'ping': return ok({})
      case 'tools/list': return ok({ tools: TOOLS.map(([name, description, inputSchema, , , annotations]) => ({ name, description, inputSchema, ...(annotations ? { annotations } : {}) })) })
      case 'tools/call': return ok(await tool(m.params?.name, m.params?.arguments || {}))
      case 'resources/list': return ok({ resources: [] })
      case 'prompts/list': return ok({ prompts: [] })
      default: return fail(-32601, 'Method not found: ' + m.method)
    }
  })
  rl.on('close', () => process.exit(0))
}

module.exports = { serve, TOOLS }
