const $ = s => document.querySelector(s)

/** Makes an element. Text goes in as text, never as HTML. Words in backticks become code. */
function make(tag, text = '', className = '') {
  const el = document.createElement(tag)
  if (className) el.className = className
  text.split('`').forEach((part, i) => {
    if (i % 2) el.append(Object.assign(document.createElement('code'), { textContent: part }))
    else if (part) el.append(part)
  })
  return el
}

function row(word) {
  const box = make('div', '', 'word')
  const about = make('dd', word.meaning)
  if (word.also) about.append(make('p', `Also called: ${word.also}`))
  if (word.inRsSdk) about.append(make('p', `Works in rs-sdk? ${word.inRsSdk}`))
  if (word.other) about.append(make('p', `Can also mean: ${word.other}`))
  box.append(make('dt', word.name), about)
  return { box, text: box.textContent.toLowerCase(), name: `${word.name}, ${word.also ?? ''}`.toLowerCase() }
}

const groups = []
function show() {
  const wanted = $('#find').value.trim().toLowerCase()
  // A match in a name is the best answer. Look in the meanings only when no name matches.
  const inName = groups.some(g => g.rows.some(r => r.name.includes(wanted)))
  let found = false
  for (const g of groups) {
    let here = false
    for (const r of g.rows) {
      r.box.hidden = !(inName ? r.name : r.text).includes(wanted)
      if (!r.box.hidden) here = true
    }
    g.section.hidden = !here
    found ||= here
  }
  $('#state').textContent = found ? '' : 'No match. You can add it on the first page.'
}

try {
  const r = await fetch('../api/words')
  if (!r.ok) throw new Error(String(r.status))
  for (const { title, words } of await r.json()) {
    const section = make('section', '', 'panel')
    const list = make('dl')
    const rows = words.map(row)
    list.append(...rows.map(r => r.box))
    section.append(make('h2', title), list)
    groups.push({ section, rows })
  }
  $('#list').append(...groups.map(g => g.section))
  $('#find').addEventListener('input', show)
  show()
} catch {
  $('#state').textContent = 'The words did not load. Reload the page.'
}
