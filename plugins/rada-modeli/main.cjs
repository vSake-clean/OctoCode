const { redact, clock } = require('octocode')
const ALL = [['deepseek', 'DeepSeek'], ['claude', 'Claude'], ['gemini', 'Gemini'], ['chatgpt', 'ChatGPT'], ['qwen', 'Qwen'], ['zai', 'Z.ai'], ['kimi', 'Kimi']]
exports.activate = ctx => {
  const d = ctx.data
  d.on ??= ['deepseek', 'claude', 'gemini']; d.judge ??= 'deepseek'
  let run = 0, round = d.last || null
  const show = () => ctx.view({ blocks: [
    { type: 'form', id: 'f', title: 'Pytanie do rady', open: true, fields: [{ key: 'q', type: 'area', label: 'Pytanie', hint: 'Najlepiej decyzja z kontekstem, a nie drobiazg.' },
      ...ALL.map(([k, n]) => ({ key: k, type: 'check', label: n, value: d.on.includes(k) })), { key: 'judge', type: 'engine', label: 'Sędzia', value: d.judge }],
      actions: [{ icon: 'Play', label: 'Zwołaj radę', action: 'ask', primary: true }, ...(round?.busy ? [{ icon: 'Square', label: 'Przerwij', action: 'stop' }] : [])] },
    ...(round ? [
      ...(round.verdict ? [{ type: 'text', id: 'v' + round.time, title: 'Werdykt', text: round.verdict, open: true, actions: [{ icon: 'Send', label: 'Wstaw do rozmowy', action: 'use' }] }] : []),
      { type: 'list', id: 'l', title: round.q.slice(0, 120) + ' · ' + clock(round.time), items: round.answers.map(a => ({ title: a.name, badge: { text: a.state, tone: { Gotowe: 'ok', Błąd: 'error' }[a.state] || 'live' } })) },
      ...round.answers.filter(a => a.text).map(a => ({ type: 'text', id: a.key + round.time, title: a.name, text: a.text }))] : []),
    { type: 'note', text: 'Pytanie trafi do każdego zaznaczonego serwisu przez Twoje konta w Firefoksie.' }] })
  let abort
  async function ask(q) {
    const my = ++run, r = round = { time: Date.now(), q, busy: true, answers: d.on.map(key => ({ key, name: ALL.find(a => a[0] === key)[1], state: 'Myśli…' })) }
    abort = new AbortController(); show()
    await Promise.all(r.answers.map(async a => {
      try { a.text = await ctx.ask(a.key, q + '\n\nOdpowiedz konkretnie i zaznacz, czego nie jesteś pewien.', abort.signal); a.state = 'Gotowe' } catch (e) { a.state = 'Błąd'; a.text = e.message; a.bad = true }
      if (my === run) show()
    }))
    if (my !== run) return
    const good = r.answers.filter(a => !a.bad)
    if (good.length > 1) try {
      r.verdict = await ctx.ask(d.judge, `Porównaj odpowiedzi kilku modeli. Napisz ${process.env.OCTOCODE_LANG === 'en' ? 'po angielsku, z nagłówkami po angielsku' : 'po polsku'}: **Werdykt** (jedno, dwa zdania), **W czym są zgodni**, **Czym się różnią i kto ma rację**, **Co trzeba sprawdzić samemu**. Nie ufaj większości, oceniaj argumenty.\n\nPYTANIE:\n${q}\n\n${good.map(a => `=== ${a.name} ===\n${a.text.slice(0, 12000)}`).join('\n\n')}`, abort.signal)
    } catch (e) { r.verdict = 'Sędzia nie odpowiedział: ' + e.message }
    if (my !== run) return
    r.busy = false; d.last = r; ctx.save(); show(); ctx.notify('Rada skończyła', q.slice(0, 100))
  }
  show()
  return { async action(name, v) {
    if (name === 'use') return ctx.insert(round?.verdict || '')
    if (name === 'stop') { run++; abort?.abort(); if (round) round.busy = false; return show() }
    const q = redact(String(v.q || '').trim())
    if (!q) throw Error('Wpisz pytanie')
    const on = ALL.map(a => a[0]).filter(k => v[k])
    if (on.length < 2) throw Error('Zaznacz co najmniej dwa modele')
    abort?.abort(); d.on = on; d.judge = v.judge; await ask(q)
  } }
}
