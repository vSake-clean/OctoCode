// Atrapa Web Speech API dla okna telefonu w teście: rozpoznaje zdania z window.__heard, a „czytanie” zapisuje w window.__spoken.
window.__heard = []
window.__spoken = []
class Recognition {
  start() {
    const text = window.__heard.shift()
    if (!text) { setTimeout(() => { this.onerror?.({ error: 'no-speech' }); this.onend?.() }, 250); return }
    const result = (t, isFinal) => ({ results: [Object.assign([{ transcript: t }], { isFinal })] })
    setTimeout(() => this.onresult?.(result(text.split(' ').slice(0, 2).join(' '), false)), 120)
    setTimeout(() => this.onresult?.(result(text, true)), 300)
    setTimeout(() => this.onend?.(), 380)
  }
  stop() { }
  abort() { this.onend?.() }
}
const synth = {
  speaking: false, pending: false,
  speak(u) { window.__spoken.push(u.text); synth.speaking = true; u.onstart?.(); setTimeout(() => { synth.speaking = false; u.onend?.() }, 60) },
  cancel() { synth.speaking = false }
}
window.SpeechRecognition = window.webkitSpeechRecognition = Recognition
Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
