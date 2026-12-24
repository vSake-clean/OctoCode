// Uruchamiany przez Electron na przykładowym projekcie. Przechodzi przez interfejs jak użytkownik i zapisuje docs/screenshots.
const { app } = require('electron')
const { fixture } = require('./fixture.cjs')
const fs = require('node:fs')
const path = require('node:path')
const f = fixture()
// Atrapa Codexa: jedna sesja, w której trwa tura.
const rollout = f.home + '/sesja.jsonl', event = payload => JSON.stringify({ type: 'event_msg', payload }) + '\n'
f.write(rollout, event({ type: 'task_started', turn_id: 'a' }) + event({ type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Zbuduj koszyk' }] } }))
f.write(f.home + '/codex', `#!${process.env.NODE || '/usr/bin/env node'}
require('readline').createInterface({ input: process.stdin }).on('line', l => { const m = JSON.parse(l); if (!m.id) return
  console.log(JSON.stringify({ id: m.id, result: m.method === 'thread/list' ? { data: [{ id: 'th', name: 'Sklep Atlas: koszyk i płatności', cwd: ${JSON.stringify(f.cwd)}, path: ${JSON.stringify(rollout)}, updatedAt: 1 }] } : {} })) })
`)
fs.chmodSync(f.home + '/codex', 0o700)
fs.mkdirSync(f.home + '/Projekty/Obsidian/.obsidian', { recursive: true })
Object.assign(process.env, f.env, { CODEX_HOME: f.home + '/.codex', OCTOCODE_CODEX: f.home + '/codex' })
app.setPath('userData', f.home)
app.on('quit', f.dispose)
const deadline = setTimeout(() => { console.error('Zrzuty nie powstały w 58 s'); app.exit(1) }, 58000)
app.on('browser-window-created', (_, win) => {
  const web = win.webContents
  web.on('render-process-gone', () => app.exit(1))
  web.on('console-message', e => { if (e.level === 'error') console.error(e.message) })
  web.once('did-finish-load', async () => {
    const js = code => web.executeJavaScript(code), sleep = ms => new Promise(r => setTimeout(r, ms))
    const waitFor = async code => {
      for (const end = Date.now() + 9000; Date.now() < end; await sleep(80)) if (await js(code)) return
      throw Error('Nie doczekano się: ' + code)
    }
    const click = title => js(`document.querySelector('button[title="${title}"]').click()`)
    const size = async (w, h) => { win.setContentSize(w, h); await waitFor(`innerWidth===${w}&&innerHeight===${h}`) }
    let previous = ''
    const shot = async name => {
      await js('document.fonts.ready.then(()=>new Promise(d=>setTimeout(()=>requestAnimationFrame(()=>d(true)),450)))')
      const over = await js('document.documentElement.scrollWidth>innerWidth')
      if (over) throw Error('Poziome przewijanie: ' + name)
      // Xvfb potrafi oddać poprzednią klatkę: czekamy na zmianę i bierzemy następną.
      let image
      for (let i = 0; i < 8; i++) {
        web.invalidate(); await sleep(100)
        image = await web.capturePage()
        if (image.toDataURL() !== previous) break
      }
      await sleep(150); web.invalidate(); await sleep(60)
      image = await web.capturePage()
      previous = image.toDataURL()
      if (image.isEmpty()) throw Error('Pusty zrzut')
      fs.writeFileSync(path.resolve(__dirname, '../docs/screenshots/' + name + '.png'), image.toPNG())
    }
    // React śledzi wartość pola, więc zmieniamy ją natywnym setterem i zdarzeniem.
    const fill = (label, value) => js(`(()=>{const l=[...document.querySelectorAll('.form label')].find(x=>x.textContent.startsWith(${JSON.stringify(label)})),e=l.querySelector('input,textarea');
      Object.getOwnPropertyDescriptor(e.constructor.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    try {
      await size(1340, 840)
      await js("localStorage.setItem('theme','dark');document.documentElement.dataset.theme='dark'")
      await waitFor("document.querySelectorAll('article').length===2 && document.querySelectorAll('.patch').length===2")
      await js("document.querySelectorAll('.tool')[1].open=true")
      await shot('chat')
      await js("document.documentElement.dataset.theme='light'"); await shot('light')
      await js("document.documentElement.dataset.theme='dark'")
      await click('Pluginy'); await waitFor("document.querySelector('.plugin')")
      await shot('plugins')
      await click('Zainstaluj Nadzorca Codex')
      await waitFor(`document.querySelector('button[title="Otwórz Nadzorca Codex"]')`)
      await click('Otwórz Nadzorca Codex')
      await waitFor("document.querySelector('.form select option')?.textContent.includes('Sklep')")
      await shot('supervisor-new')
      await fill('Instrukcje dla nadzorcy', 'Dokończ koszyk i płatności testowe. Koniec, gdy npm test przechodzi, a README opisuje uruchomienie. Nie zmieniaj wyglądu strony.')
      await fill('Pisz też cyklicznie', '300')
      await click('Uruchom nadzór')
      await waitFor("document.querySelector('.job .now')?.textContent.includes('pracuje')")
      await shot('supervisor')
      await click('Wstrzymaj'); await waitFor("document.querySelector('.badge')?.textContent==='Wstrzymane'")
      await click('Pluginy'); await waitFor(`document.querySelector('button[title="Zainstaluj Kronikarz Obsidian"]')`)
      await click('Zainstaluj Kronikarz Obsidian'); await waitFor(`document.querySelector('button[title="Otwórz Kronikarz Obsidian"]')`)
      await click('Otwórz Kronikarz Obsidian'); await waitFor(`document.querySelector('button[title="Uruchom kronikę"]')`); await shot('chronicler-new')
      await click('Uruchom kronikę'); await waitFor("document.querySelector('.job .now')?.textContent.includes('Wszystko opisane')"); await shot('chronicler')
      for (const [name, file, ready] of [['Monitor systemu', 'monitor', "document.querySelector('.columns')"], ['Statystyki', 'stats', "document.querySelectorAll('.bars').length===3"], ['Łowca TODO', 'todo', "document.querySelector('.items')"]]) {
        await click('Pluginy'); await waitFor(`document.querySelector('button[title="Zainstaluj ${name}"]')`); await click('Zainstaluj ' + name)
        await waitFor(`document.querySelector('button[title="Otwórz ${name}"]')`); await click('Otwórz ' + name); await waitFor(ready); await sleep(file === 'monitor' ? 3300 : 200); await shot(file)
      }
      await click('Paleta poleceń (Ctrl+P)'); await waitFor("document.querySelector('.palette .selected')"); await shot('palette')
      await js("document.querySelector('.palette button.selected').click()"); await waitFor("!document.querySelector('.palette')")
      await click('Obejrzyj scenki Octo'); await waitFor("document.querySelectorAll('.acts-grid button').length===80"); await click('Pokaż: Święty Octo'); await sleep(900); await shot('octo')
      await click('Ustawienia'); await waitFor("document.querySelector('.modal')"); await js("document.querySelector('.fields input').value='~/Projekty/Atlas'"); await shot('settings'); await js("document.querySelector('.tabs button[title=\"Wygląd\"]').click()"); await shot('look'); await click('Morski'); await waitFor("document.documentElement.dataset.accent==='teal'&&getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()==='#0b7f8c'"); await click('Fiolet Octo')
      await click('Zamknij ustawienia')
      await js("document.querySelector('.pin').click()"); await waitFor("document.querySelector('.sessions h4').textContent.startsWith('Przypięte')"); await js("document.querySelector('.pin.on').click()"); await waitFor("!document.querySelector('.pin.on')")
      await click('Nowe zadanie (Ctrl+N)'); await waitFor("document.querySelector('.hero') && !document.querySelector('.job')"); await shot('start')
      await js("[...document.querySelectorAll('.session')].find(x=>x.textContent.includes('Wydłuż')).click()")
      await waitFor("document.querySelectorAll('article').length===2")
      await click('Pluginy'); await waitFor(`document.querySelector('button[title="Zainstaluj Biblioteka promptów"]')`); await click('Zainstaluj Biblioteka promptów')
      await waitFor(`document.querySelector('button[title="Otwórz Biblioteka promptów"]')`); await click('Otwórz Biblioteka promptów'); await waitFor("document.querySelector('.form')")
      await js("document.querySelector('.form').open=true"); await click('Wstaw do rozmowy'); await waitFor("document.querySelector('.composer textarea')?.value.startsWith('Napraw błąd')")
      await js("(()=>{const e=document.querySelector('.composer textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'');e.dispatchEvent(new Event('input',{bubbles:true}))})()")
      await size(500, 740); await waitFor("!document.querySelector('aside')")
      web.focus(); await js("document.querySelector('.composer textarea').focus()"); await web.insertText('/lo')
      await waitFor("document.querySelectorAll('.suggest button').length===2")
      await shot('narrow')
      clearTimeout(deadline); console.log('Zrzuty gotowe'); win.close()
    } catch (e) { console.error(e); app.exit(1) }
  })
})
require('../desktop/main.cjs')
