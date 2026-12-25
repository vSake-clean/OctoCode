// Parowanie telefonu z komputerem. W aplikacji na Androida szukanie w sieci i połączenie robi OctoNative,
// a w przeglądarce strona prosi komputer o dostęp zwykłym zapytaniem i dostaje ciasteczko.
(() => {
  'use strict'
  const native = window.OctoNative, $ = id => document.getElementById(id)
  const pl = /^pl\b/i.test(navigator.language || '')
  const EN = {
    'Telefon jako pilot komputera': 'Your phone as the computer’s remote', 'Komputer nie odpowiada': 'The computer does not answer',
    'OctoCode musi być włączony na komputerze.': 'OctoCode must be running on the computer.', 'W Ustawieniach → Telefon musi być włączone połączenie.': 'Phone access must be on in Settings → Phone.',
    'Telefon i komputer muszą być w tej samej sieci.': 'The phone and the computer must be on the same network.', 'Spróbuj ponownie': 'Try again', 'Inny komputer': 'Another computer',
    'Wybierz komputer': 'Choose a computer', 'Na komputerze otwórz OctoCode → Ustawienia → Telefon i włącz połączenie.': 'On the computer open OctoCode → Settings → Phone and turn access on.',
    'Szukam w sieci…': 'Searching the network…', 'Szukaj ponownie': 'Search again', 'Wpisz adres ręcznie': 'Enter the address by hand', 'Połącz': 'Connect',
    'Adres widać w ustawieniach na komputerze. Przez Tailscale działa też poza domem.': 'The address is shown in the computer’s settings. Over Tailscale it also works away from home.',
    'Połącz tę przeglądarkę': 'Connect this browser', 'Nazwa urządzenia': 'Device name', 'Poproś komputer o dostęp': 'Ask the computer for access',
    'Pełna aplikacja na Androida ma też dyktowanie i rozmowę głosową bez ostrzeżeń przeglądarki.': 'The Android app also has dictation and voice chat, without browser warnings.',
    'Potwierdź na komputerze': 'Confirm on the computer', 'Kliknij Zezwól tylko wtedy, gdy komputer pokazuje ten sam kod.': 'Click Allow only if the computer shows the same code.', 'Anuluj': 'Cancel',
    'Nie znalazłem komputera. Sprawdź, czy połączenie jest włączone, albo wpisz adres ręcznie.': 'No computer found. Check that access is on, or enter the address by hand.',
    'Na komputerze pojawiła się prośba od „{}”. Kliknij tam Zezwól.': 'A request from “{}” appeared on the computer. Click Allow there.',
    'Nie mogę połączyć się z komputerem {}.': 'I cannot reach the computer {}.', 'Zły adres': 'Wrong address', 'Brak połączenia z komputerem': 'No connection to the computer',
    'Odrzucono na komputerze': 'Declined on the computer', 'Nikt nie potwierdził na komputerze': 'Nobody confirmed on the computer', 'Za dużo prób, spróbuj za minutę': 'Too many attempts, try again in a minute',
    'Ten adres nie należy do OctoCode': 'This address does not belong to OctoCode', 'Inny certyfikat niż przy parowaniu': 'A different certificate than when pairing', 'Zła odpowiedź komputera': 'Bad answer from the computer', 'Zła prośba o parowanie': 'Bad pairing request', 'Telefon': 'Phone', 'Przeglądarka': 'Browser'
  }
  const say = (s, v = '') => (pl ? s : EN[s] || s).replace('{}', v)
  if (!pl) { document.documentElement.lang = 'en'; for (const el of document.querySelectorAll('[data-t]')) el.textContent = say(el.dataset.t) }
  const show = id => { for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== id; $('error').hidden = true }
  const fail = text => { $('error').textContent = say(text); $('error').hidden = false }
  let back = 'find'

  function wait(device, code) {
    show('wait')
    $('wait-text').textContent = say('Na komputerze pojawiła się prośba od „{}”. Kliknij tam Zezwól.', device)
    $('code').textContent = code ? code.slice(0, 3) + ' ' + code.slice(3) : ''
    $('code').hidden = $('code-hint').hidden = !code
  }

  if (native) {
    const found = new Map()
    window.__octoFound = (text, done) => {
      for (const pc of JSON.parse(text)) found.set(pc.fp, pc)
      const list = $('found')
      list.replaceChildren(...[...found.values()].map(pc => {
        const b = document.createElement('button')
        b.className = 'pc'
        b.innerHTML = '<b></b><small></small>'
        b.querySelector('b').textContent = pc.name
        b.querySelector('small').textContent = pc.host + ':' + pc.port
        b.onclick = () => connect(pc.host, pc.port)
        return b
      }))
      if (done) { $('searching').hidden = true; if (!found.size) fail('Nie znalazłem komputera. Sprawdź, czy połączenie jest włączone, albo wpisz adres ręcznie.') }
    }
    window.__octoPair = text => {
      const e = JSON.parse(text)
      if (e.type === 'code') wait(native.deviceName(), e.code)
      else if (e.type === 'error') { show(back); fail(e.text) }
    }
    const search = () => { found.clear(); $('found').replaceChildren(); $('searching').hidden = false; $('error').hidden = true; native.discover() }
    const connect = (host, port) => { back = 'find'; native.pair(host, Number(port) || 8768, native.deviceName()) }
    $('again').onclick = search
    $('manual').onsubmit = e => {
      e.preventDefault()
      const m = /^\s*\[?([\w.:-]+?)\]?(?::(\d{1,5}))?\s*$/.exec($('address').value)
      if (!m) return fail('Zły adres')
      connect(m[1], m[2])
    }
    $('cancel').onclick = () => { native.cancelPair(); show(back) }
    $('other').onclick = () => { show('find'); search() }
    $('retry').onclick = () => native.retry()
    const saved = native.saved() && JSON.parse(native.saved())
    if (new URLSearchParams(location.search).has('offline') && saved) {
      back = 'offline'
      show('offline')
      $('offline-text').textContent = say('Nie mogę połączyć się z komputerem {}.', saved.name + ' (' + saved.host + ':' + saved.port + ')')
    } else { show('find'); search() }
  } else {
    show('web')
    back = 'web'
    const ua = navigator.userAgent
    $('device').value = (/Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : say('Przeglądarka')) + ' · ' + (/Firefox/.test(ua) ? 'Firefox' : /Edg/.test(ua) ? 'Edge' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : say('Przeglądarka'))
    let stop
    $('cancel').onclick = () => { stop?.abort(); show('web') }
    $('ask').onclick = async () => {
      const device = $('device').value.trim() || say('Telefon'), nonce = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
      stop = new AbortController()
      wait(device, '')
      try {
        const r = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device, nonce, web: true }), signal: stop.signal })
        const v = await r.json().catch(() => ({}))
        if (!r.ok) throw Error(v.error || 'Brak połączenia z komputerem')
        location.replace('/')
      } catch (error) {
        if (error.name === 'AbortError') return
        show('web'); fail(error.message)
      }
    }
  }
})()
