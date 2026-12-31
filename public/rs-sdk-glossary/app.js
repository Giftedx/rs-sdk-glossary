const $ = s => document.querySelector(s)
const projectId = crypto.randomUUID()

// Load the prompts now, so that a click can copy at once.
const load = async n => {
  const r = await fetch(`prompt-${n}.txt`)
  if (!r.ok) throw new Error(`prompt ${n}: ${r.status}`)
  return (await r.text()).replace('{ID}', projectId)
}
const prompts = {}
for (const n of ['1', '3']) load(n).then(text => { prompts[n] = text }, () => {})

function showPrompt(button, text) {
  const step = button.closest('.step')
  let box = step.querySelector('.fallback')
  if (!box) {
    box = document.createElement('textarea')
    box.className = 'fallback'
    box.rows = 8
    box.readOnly = true
    box.setAttribute('aria-label', 'Prompt. Copy this text.')
    step.append(box)
  }
  box.value = text
  box.focus()
  box.select()
}

for (const button of document.querySelectorAll('[data-copy]')) {
  const label = button.textContent
  button.addEventListener('click', async () => {
    const n = button.dataset.copy
    try {
      prompts[n] ??= await load(n)
    } catch {
      button.textContent = 'Try again'
      return
    }
    try {
      await navigator.clipboard.writeText(prompts[n])
      button.textContent = 'Copied'
      setTimeout(() => { button.textContent = label }, 2000)
    } catch {
      button.textContent = 'Copy it below'
      showPrompt(button, prompts[n])
    }
  })
}

$('#share').addEventListener('submit', async e => {
  e.preventDefault()
  const send = $('button[form=share]')
  const answer = $('#answer')
  send.disabled = true
  answer.textContent = ''
  let ok = false
  try {
    const r = await fetch('api/paste', { method: 'POST', body: $('#paste').value })
    ok = r.ok
    answer.textContent = r.ok ? 'Sent. A person checks it next.' : r.status < 500 ? await r.text() : 'It did not send. Try again.'
  } catch {
    answer.textContent = 'It did not send. Try again.'
  }
  answer.className = ok ? '' : 'bad'
  if (ok) $('#paste').value = ''
  send.disabled = false
})

fetch('api/count').then(r => r.ok ? r.json() : null).then(r => {
  if (r) $('#count').textContent = r.count
}).catch(() => {})
