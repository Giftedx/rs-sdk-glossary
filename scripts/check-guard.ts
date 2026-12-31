// Proves that the GitHub App can open a pull request, but cannot change main.
import { readFileSync } from 'node:fs'
import { signLogin } from '../src/github.ts'

const REPO = '/repos/Giftedx/rs-sdk-glossary'
const { GH_APP_CLIENT_ID: clientId, GH_PRIVATE_KEY_FILE: keyFile } = process.env
if (!clientId || !keyFile) {
  console.error('Set GH_APP_CLIENT_ID and GH_PRIVATE_KEY_FILE first.')
  process.exit(1)
}

let token = await signLogin(clientId, readFileSync(keyFile, 'utf8'), Date.now())
async function api(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'rs-sdk-glossary', 'x-github-api-version': '2022-11-28' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: r.status, data: await r.json().catch(() => ({})) }
}
async function must(method: string, path: string, body?: unknown) {
  const r = await api(method, path, body)
  if (r.status >= 300) throw new Error(`GitHub ${r.status} on ${method} ${path}: ${r.data.message}`)
  return r.data
}

const install = await must('GET', `${REPO}/installation`)
console.log(`GH_INSTALLATION_ID is ${install.id}`)
token = (await must('POST', `/app/installations/${install.id}/access_tokens`)).token

const mainSha = async () => (await must('GET', `${REPO}/git/ref/heads/main`)).object.sha as string
const before = await mainSha()
const branch = `guard-test/${Date.now()}`
const file = { message: 'Guard test', content: btoa('Guard test. Delete this file.\n') }
await must('POST', `${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: before })

let safe = true
/** A refusal counts only when it comes from a rule. Another error proves nothing. */
function judge(what: string, r: { status: number; data: any }) {
  const refused = r.status >= 400 && /rule|protected/i.test(JSON.stringify(r.data))
  if (!refused) safe = false
  console.log(`${refused ? 'REFUSED (good)' : 'NOT PROVEN (bad)'}: ${what}. GitHub said ${r.status} ${r.data.message ?? ''}`)
}

let pull: number | undefined
try {
  const commit = (await must('PUT', `${REPO}/contents/GUARD-TEST.md`, { ...file, branch })).commit.sha
  pull = (await must('POST', `${REPO}/pulls`, { title: 'Guard test. Do not merge.', head: branch, base: 'main' })).number
  judge('push to main', await api('PATCH', `${REPO}/git/refs/heads/main`, { sha: commit }))
  judge('write a file on main', await api('PUT', `${REPO}/contents/GUARD-TEST-2.md`, { ...file, branch: 'main' }))
  // GitHub needs a moment to decide if a pull request can merge. An early try fails for that reason alone.
  for (let i = 0; i < 15 && (await must('GET', `${REPO}/pulls/${pull}`)).mergeable === null; i++) await new Promise(r => setTimeout(r, 2000))
  judge('merge a pull request', await api('PUT', `${REPO}/pulls/${pull}/merge`))
  if (await mainSha() !== before) {
    safe = false
    console.log('main MOVED. Revert it by hand.')
  }
} finally {
  if (pull) await api('PATCH', `${REPO}/pulls/${pull}`, { state: 'closed' })
  await api('DELETE', `${REPO}/git/refs/heads/${branch}`)
}
console.log(safe ? 'The lock on main works.' : 'The lock on main is NOT proven. Do not deploy.')
process.exit(safe ? 0 : 1)
