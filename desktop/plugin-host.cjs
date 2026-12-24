// Proces jednego pluginu. Moduł eksportuje activate(ctx) i zwraca { action(nazwa, wartość) }.
const { exec } = require('./plugin-lib.cjs')
let plugin, ctx, next = 0, shown = ''
const waiting = new Map()
const send = m => { if (process.connected) process.send(m) }
const fail = e => send({ type: 'error', text: e?.message || String(e) })

process.on('message', async m => {
  if (m.type === 'start') {
    ctx = {
      data: m.data,
      /** Bieżąca rozmowa: { cwd, title, uid, items } (uprawnienie project). onProject(fn) woła przy każdej zmianie. */
      project: m.project || { cwd: '', title: '', items: [] },
      onProject: fn => { ctx.changed = fn },
      run: exec,
      /** Powtarza fn bez nakładania się przebiegów; błąd pokazuje nad widokiem. */
      every: (ms, fn) => {
        let busy = false
        const go = async () => { if (busy) return; busy = true; try { await fn() } catch (e) { fail(e) } finally { busy = false } }
        void go()
        return setInterval(go, ms)
      },
      insert: text => send({ type: 'insert', text }),
      copy: text => send({ type: 'copy', text }),
      /** Zleca zadanie w nowej rozmowie OctoCode (uprawnienie chat). */
      task: text => send({ type: 'task', text }),
      save: () => send({ type: 'save', data: ctx.data }),
      view: view => { const text = JSON.stringify(view); if (text !== shown) { shown = text; send({ type: 'view', view }) } },
      notify: (title, body) => send({ type: 'notify', title, body }),
      /** Pytanie do silnika OctoCode. `signal` przerywa oczekiwanie i pracę silnika. */
      ask: (engine, text, signal) => new Promise((resolve, reject) => {
        const id = ++next
        waiting.set(id, { resolve, reject })
        signal?.addEventListener('abort', () => {
          if (waiting.delete(id)) { send({ type: 'cancel', id }); reject(Error('Przerwano')) }
        }, { once: true })
        send({ type: 'ask', id, engine, text })
      })
    }
    try { plugin = await require(m.main).activate(ctx) } catch (e) { fail(e); process.exitCode = 1; process.disconnect() }
  } else if (m.type === 'project') {
    if (ctx) { ctx.project = m.project; try { await ctx.changed?.(m.project) } catch (e) { fail(e) } }
  } else if (m.type === 'answer') {
    const w = waiting.get(m.id)
    waiting.delete(m.id)
    if (w) m.ok ? w.resolve(m.text) : w.reject(Error(m.text))
  } else if (m.type === 'action') {
    try { await plugin?.action?.(m.name, m.value) } catch (e) { fail(e) }
  }
})
process.on('disconnect', () => process.exit())
