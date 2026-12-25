// Warstwa telefonu: daje oknu OctoCode to samo window.octo co Electron, tylko przez sieć do komputera.
// W aplikacji na Androida transport, mikrofon i mowę daje OctoNative. W zwykłej przeglądarce: fetch i Web Speech API.
(() => {
  'use strict'
  const native = window.OctoNative
  const on = {}, latest = {}
  let state = null, link = 'connecting', info = { name: '', device: '' }, seq = 0
  const watchers = new Set(), calls = new Map()
  const deliver = (kind, v) => { latest[kind] = v; on[kind]?.(v) }
  const setLink = v => { if (v === link) return; link = v; bar(); for (const w of watchers) w(link) }

  // --- zapytania do komputera
  function request(route, body) {
    if (native) return new Promise((ok, fail) => { const id = ++seq; calls.set(id, { ok, fail }); native.request(id, route, JSON.stringify(body ?? {})) })
    return fetch(route, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Octo': '1' }, body: JSON.stringify(body ?? {}) })
      .then(async r => { const t = await r.text(), v = t ? JSON.parse(t) : null; if (r.status === 401) location.replace('/'); if (!r.ok) throw Error(v?.error || 'HTTP ' + r.status); return v })
  }
  window.__octoReply = (id, ok, text) => {
    const c = calls.get(id)
    if (!c) return
    calls.delete(id)
    let v = null
    try { v = text ? JSON.parse(text) : null } catch { v = { error: text } }
    ok ? c.ok(v) : c.fail(Error(v?.error || 'Brak połączenia z komputerem'))
  }

  // --- zdarzenia z komputera: jedna ramka JSON na linię
  function frame(f) {
    switch (f.t) {
      case 'hello': info = { name: f.name, device: f.device }; state = null; setLink('online'); break
      case 's': apply(f); break
      case 'diff': case 'plugins': case 'insert': case 'toast': case 'fatal': case 'pulpit': deliver(f.t, f.v); break
    }
  }
  /** Stan przychodzi jako różnice: zmienione klucze, usunięte klucze i wiadomości od pierwszej zmienionej. */
  function apply(f) {
    const next = { ...state }
    if (f.p) Object.assign(next, f.p)
    if (f.d) for (const k of f.d) delete next[k]
    if ('f' in f) next.messages = (state?.messages || []).slice(0, f.f).concat(f.m)
    state = next
    if (state.uid != null && state.messages) deliver('state', state)
  }
  window.__octoEvent = line => { try { frame(JSON.parse(line)) } catch { } }
  window.__octoLink = v => setLink(v)

  async function stream() {
    for (let wait = 500; ;) {
      const stop = new AbortController()
      let quiet
      const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => stop.abort(), 45e3) }
      try {
        alive()
        const r = await fetch('/api/events', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Octo': '1' }, signal: stop.signal })
        if (r.status === 401) return location.replace('/')
        if (!r.ok || !r.body) throw Error('HTTP ' + r.status)
        wait = 500
        const reader = r.body.getReader(), text = new TextDecoder()
        let buf = ''
        for (; ;) {
          const { value, done } = await reader.read()
          if (done) break
          alive()
          buf += text.decode(value, { stream: true })
          for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) window.__octoEvent(line) }
        }
      } catch { }
      clearTimeout(quiet)
      setLink('offline')
      await new Promise(r => setTimeout(r, wait))
      wait = Math.min(wait * 2, 8000)
    }
  }

  // --- pasek stanu połączenia nad oknem
  let banner
  function bar() {
    if (!document.body) return
    if (!banner) { banner = document.createElement('div'); banner.className = 'phone-link'; banner.setAttribute('role', 'status'); document.body.append(banner) }
    banner.dataset.state = link
    banner.textContent = link === 'online' ? '' : say(link === 'connecting' ? 'Łączę z komputerem…' : 'Brak połączenia z komputerem. Łączę ponownie…')
  }
  const pl = () => (localStorage.getItem('lang') || navigator.language || '').startsWith('pl') && localStorage.getItem('lang') !== 'en'
  const EN = {
    'Łączę z komputerem…': 'Connecting to the computer…', 'Brak połączenia z komputerem. Łączę ponownie…': 'No connection to the computer. Reconnecting…',
    'Wybierz folder na komputerze': 'Choose a folder on the computer', 'Wybierz ten folder': 'Choose this folder', 'Anuluj': 'Cancel', 'W górę': 'Up', 'Brak podfolderów': 'No subfolders',
    'Wysyłam plik na komputer…': 'Sending the file to the computer…'
  }
  const say = s => pl() ? s : EN[s] || s

  // --- wybór folderu na komputerze, w stylu okna ustawień
  function folders() {
    return new Promise(done => {
      const shade = document.createElement('div'), box = document.createElement('section')
      shade.className = 'shade phone-dirs'; box.className = 'modal'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', say('Wybierz folder na komputerze'))
      shade.append(box); document.body.append(shade)
      const close = v => { shade.remove(); done(v) }
      shade.addEventListener('mousedown', e => { if (e.target === shade) close([]) })
      shade.close = () => close([])
      async function show(where) {
        let r
        try { r = await request('/api/dirs', { path: where }) } catch (error) { r = { path: where, parent: where, dirs: [], error: error.message } }
        box.replaceChildren()
        const head = document.createElement('header'), title = document.createElement('b'), list = document.createElement('div'), foot = document.createElement('footer')
        title.textContent = r.path; title.className = 'ell'
        head.append(title)
        list.className = 'scroll'
        const row = (label, go, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.onclick = go; list.append(b) }
        if (r.parent !== r.path) row('↑ ' + say('W górę'), () => show(r.parent), 'up')
        for (const d of r.dirs) row(d, () => show(r.path.replace(/\/$/, '') + '/' + d))
        if (r.error || !r.dirs.length) { const p = document.createElement('p'); p.textContent = r.error || say('Brak podfolderów'); list.append(p) }
        const cancel = document.createElement('button'), pick = document.createElement('button')
        cancel.type = pick.type = 'button'; cancel.className = 'edge'; pick.className = 'primary'
        cancel.textContent = say('Anuluj'); pick.textContent = say('Wybierz ten folder')
        cancel.onclick = () => close([]); pick.onclick = () => close([r.path])
        foot.append(cancel, pick)
        box.append(head, list, foot)
      }
      void show(state?.cwd || '')
    })
  }
  // --- pliki z telefonu trafiają na komputer, a okno załącza je jak zwykłe pliki
  function files() {
    if (native) return new Promise(ok => { const id = ++seq; calls.set(id, { ok: v => ok(Array.isArray(v) ? v : []), fail: () => ok([]) }); native.pickFiles(id) })
    return new Promise(ok => {
      const input = document.createElement('input')
      input.type = 'file'; input.multiple = true
      input.onchange = async () => {
        const out = []
        for (const f of input.files || []) {
          const r = await fetch('/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', credentials: 'same-origin', headers: { 'X-Octo': '1' }, body: f }).then(r => r.json()).catch(() => null)
          if (r?.path) out.push(r.path)
        }
        ok(out)
      }
      input.click()
    })
  }

  // --- mowa
  let heard = null, talking = null
  window.__octoVoice = text => {
    let e
    try { e = JSON.parse(text) } catch { return }
    if (e.type === 'speaking') talking?.(!!e.on)
    else heard?.(e)
  }
  function webVoice() {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Rec || !('speechSynthesis' in window)) return undefined
    let rec = null, said = 0
    const synth = window.speechSynthesis, tick = () => talking?.(synth.speaking || synth.pending)
    return {
      listen(lang, cb) {
        heard = cb
        rec?.abort()
        rec = new Rec()
        rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1
        rec.onresult = e => { const r = e.results[e.results.length - 1]; heard?.({ type: r.isFinal ? 'final' : 'partial', text: Array.from(e.results).map(x => x[0].transcript).join('') }) }
        rec.onerror = e => heard?.({ type: 'error', text: e.error })
        rec.onend = () => { rec = null; heard?.({ type: 'end' }) }
        rec.start()
      },
      stop() { rec?.stop() },
      cancel() { heard = null; rec?.abort() },
      speak(text, lang) {
        const u = new SpeechSynthesisUtterance(text)
        u.lang = lang; u.onstart = tick; u.onend = u.onerror = () => setTimeout(tick, 30)
        said++; synth.speak(u); talking?.(true)
      },
      hush() { synth.cancel(); setTimeout(tick, 30) },
      speaking(cb) { talking = cb }
    }
  }
  const voice = native ? {
    listen(lang, cb) { heard = cb; native.listen(lang) },
    stop() { native.stopListening() },
    cancel() { heard = null; native.cancelListening() },
    speak(text, lang) { native.speak(text, lang) },
    hush() { native.hush() },
    speaking(cb) { talking = cb }
  } : webVoice()

  // --- przycisk Wstecz w Androidzie zamyka to, co otwarte. Bez otwartego okna nic nie zatrzymuje agenta.
  window.__octoBack = () => {
    const dirs = document.querySelector('.phone-dirs')
    if (dirs) { dirs.close(); return true }
    if (!document.querySelector('.shade, .veil, .voice, .palette, .suggest, .tasklist, main.plain')) return false
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return true
  }

  window.octo = {
    phone: {
      name: () => info.name, link: () => link,
      watch(cb) { watchers.add(cb); return () => watchers.delete(cb) },
      async unpair() {
        try { await request('/api/unpair') } catch { }
        if (native) native.forget()
        else location.replace('/')
      }
    },
    voice,
    send(v) { if (v && v.action !== 'lang') request('/api/action', v).catch(e => deliver('toast', e.message)) },
    path: () => '',
    pick: dir => dir ? folders() : files(),
    copy: async text => native ? !!native.copy(String(text)) : navigator.clipboard ? navigator.clipboard.writeText(text).then(() => true, () => false) : false,
    shot: file => request('/api/shot', { file }).then(r => r?.data || '', () => ''),
    open: url => { if (native) native.open(url); else window.open(url, '_blank', 'noopener,noreferrer') },
    zoom: factor => { document.documentElement.style.zoom = String(factor) },
    plugin: (op, id, name, value) => request('/api/plugin', { op, id, name, value }).then(r => r?.error || '', e => e.message),
    remote: async () => '',
    pulpit: op => request('/api/pulpit', { op }).then(r => r?.v ?? null, () => null),
    listen(state, diff, fatal, plugins, insert, toast, desk) {
      Object.assign(on, { state, diff, fatal, plugins, insert, toast, pulpit: desk })
      // okno mogło wystartować po pierwszych ramkach
      for (const [kind, v] of Object.entries(latest)) if (kind !== 'insert' && kind !== 'toast') on[kind]?.(v)
    }
  }
  document.documentElement.classList.add('phone')
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bar)
  else bar()
  if (native) native.ready()
  else void stream()
})()
