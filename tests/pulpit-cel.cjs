// Okno, w które klika test sterowania pulpitem. Każde zdarzenie wypisuje jako wiersz "EV {json}".
const { app, BrowserWindow } = require('electron')
app.disableHardwareAcceleration()
const page = `<!doctype html><meta charset="utf-8"><title>Cel pulpitu</title>
<style>body{margin:0;background:#1d7a5c;font:14px sans-serif;overflow:hidden;width:1400px;height:960px}
#b{position:absolute;left:100px;top:100px;width:200px;height:60px}#t{position:absolute;left:100px;top:200px;width:400px;height:120px}
#s{position:absolute;left:600px;top:100px;width:300px;height:200px;overflow:auto;background:#fff}#s div{height:3000px}
#d{position:absolute;left:600px;top:400px;width:500px;height:300px;background:#ffd23f}</style>
<button id="b">Przycisk</button><textarea id="t"></textarea><div id="s"><div>przewiń</div></div><div id="d"></div>
<script>
const log = (type, o = {}) => console.log('EV ' + JSON.stringify({ type, t: Math.round(performance.now()), ...o }))
const b = document.getElementById('b'), t = document.getElementById('t'), s = document.getElementById('s'), d = document.getElementById('d')
// ruchy myszy bez przycisku przed kliknięciem: płynny dojazd daje ich kilka, skok jeden
let free = 0
addEventListener('mousemove', e => { if (!e.buttons) free++ })
b.addEventListener('click', e => { log('click', { x: e.clientX, y: e.clientY, detail: e.detail, ctrl: e.ctrlKey, shift: e.shiftKey, free }); free = 0 })
b.addEventListener('dblclick', e => log('dblclick', { x: e.clientX, y: e.clientY }))
b.addEventListener('contextmenu', e => { e.preventDefault(); log('contextmenu', { x: e.clientX, y: e.clientY }) })
b.addEventListener('auxclick', e => log('auxclick', { button: e.button }))
t.addEventListener('input', () => log('input', { value: t.value }))
s.addEventListener('scroll', () => log('scroll', { top: s.scrollTop }))
let moves = 0
d.addEventListener('mousedown', e => { moves = 0; log('down', { x: e.clientX, y: e.clientY, button: e.button }) })
d.addEventListener('mousemove', e => { if (e.buttons) moves++ })
d.addEventListener('mouseup', e => log('up', { x: e.clientX, y: e.clientY, moves }))
addEventListener('keydown', e => { if (e.target !== t || e.ctrlKey || e.key.length > 1) log('keydown', { key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, repeat: e.repeat }) })
addEventListener('keyup', e => { if (e.key.length > 1) log('keyup', { key: e.key }) })
</script>`
app.whenReady().then(async () => {
  const win = new BrowserWindow({ x: 0, y: 0, width: 1400, height: 960, frame: false, useContentSize: true, show: true, webPreferences: { backgroundThrottling: false } })
  win.webContents.on('console-message', e => { if (String(e.message).startsWith('EV ')) process.stdout.write(e.message + '\n') })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
  win.focus()
  setTimeout(() => process.stdout.write('GOTOWE\n'), 800)
})
