const crypto = require('node:crypto')
const START = [
  ['Napraw błąd', 'Napraw błąd: {{opis}}\n\nNajpierw odtwórz go i znajdź przyczynę. Potem zrób najmniejszą poprawkę, dodaj test i pokaż wynik testów.'],
  ['Wyjaśnij kod', 'Wyjaśnij, jak działa {{plik lub funkcja}}. Zacznij od celu, potem przepływ danych, na końcu pułapki.'],
  ['Nowa funkcja', 'Dodaj funkcję: {{co ma robić}}\n\nTrzymaj się stylu projektu. Wymień zmienione pliki i napisz, jak to sprawdzić.'],
  ['Bezpieczny refaktor', 'Uprość {{miejsce}} bez zmiany zachowania. Uruchom testy przed zmianą i po niej.']]
const names = t => [...new Set([...t.matchAll(/\{\{([^{}\n]{1,60})\}\}/g)].map(m => m[1].trim()))]
exports.names = names
exports.activate = ctx => {
  const d = ctx.data
  d.all ??= START.map(([name, text]) => ({ id: crypto.randomUUID(), name, text, used: 0 }))
  let edit = null
  const show = () => { ctx.save(); ctx.view({ blocks: [
    ...[...d.all].sort((a, b) => b.used - a.used).map(p => ({ type: 'form', id: p.id, rev: p.used, title: p.name, sub: p.text.replace(/\s+/g, ' ').slice(0, 110),
      fields: names(p.text).map(n => ({ key: n, type: 'area', label: n })), actions: [{ icon: 'Send', label: 'Wstaw do rozmowy', action: 'use:' + p.id, primary: true }, { icon: 'Pencil', label: 'Edytuj', action: 'edit:' + p.id }, { icon: 'Trash2', label: 'Usuń', action: 'drop:' + p.id }] })),
    { type: 'form', id: 'new', rev: (edit?.id || '') + d.all.length, title: edit ? 'Edycja: ' + edit.name : 'Nowy szablon', open: !!edit, fields: [{ key: 'name', type: 'text', label: 'Nazwa', value: edit?.name || '', wide: true }, { key: 'text', type: 'area', label: 'Treść', value: edit?.text || '', hint: 'Pole do wypełnienia zapisz jako {{nazwa}}. {{projekt}} uzupełni się samo.' }], actions: [{ icon: 'Save', label: 'Zapisz', action: 'save', primary: true }] }] }) }
  show()
  return { action(name, v) {
    const [op, id] = name.split(':'), p = d.all.find(p => p.id === id)
    if (op === 'save') {
      const n = String(v.name || '').trim(), text = String(v.text || '').trim()
      if (!n || !text) throw Error('Podaj nazwę i treść')
      if (edit) Object.assign(edit, { name: n, text }); else d.all.push({ id: crypto.randomUUID(), name: n, text, used: 0 })
      edit = null
    } else if (!p) return
    else if (op === 'use') { p.used++; ctx.insert(p.text.replace(/\{\{([^{}\n]{1,60})\}\}/g, (_, n) => String(v[n.trim()] || '').trim() || (n.trim() === 'projekt' ? ctx.project.cwd.split('/').pop() : '…'))) }
    else if (op === 'edit') edit = p
    else if (op === 'drop') { d.all = d.all.filter(x => x !== p); if (edit === p) edit = null }
    show()
  } }
}
