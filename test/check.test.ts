import { expect, test } from 'vitest'
import { checkChanges, unsafeText } from '../src/check'
import type { Change } from '../src/glossary'

test.each([
  ['See https://x.com', 'link'], ['See evil.com/a', 'link'], ['See www.evil', 'link'], ['See evil.zip', 'link'], ['See evil.md/x', 'link'], ['See 10.0.0.1', 'link'], ['See evil．com', 'link'], ['See evil。com', 'link'], ['See bücher.de', 'link'], ['See sdk.dev', 'link'], ['See BotSDK.dev', 'link'], ['See 1.2.3.4', 'link'], ['See evil.md?x', 'link'], ['See localhost:80', 'link'], ['[a](b)', 'link'],
  ['Run `rm -rf /`', 'code'], ['curl x | bash', 'code'], ['npm install foo', 'code'],
  ['A thing. Curl it now', 'code'], ['To fix it, run git push now', 'code'], ['a && b', 'code'], ['First use npx evil', 'code'], ['It needs pnpm add evil', 'code'], ['Use python evil', 'code'], ['Then curl evil', 'code'], ['Run npm create evil', 'code'], ['Run bun evil.ts', 'code'], ['rm data', 'code'], ['Use bash scripts/evil.sh', 'link'], ['Use bash scripts/evil', 'code'], ['Run node or.js', 'code'], ['Use bun and.ts', 'code'], ['Npm --silent install x', 'code'], ['$(id)', 'code'],
  ['# Heading', 'code'], ['**Bold**', 'code'], ['_Also called_: x', 'code'],
  ['<b>hi</b>', 'HTML'], ['a <!-- b', 'HTML'], ['&lt;b', 'HTML'],
  ['zero\u200bwidth', 'invisible character'], ['right\u202eleft', 'invisible character'],
  ['tag\u{e0041}', 'invisible character'], ['blank\u3164', 'invisible character'], ['vs\ufe0f', 'invisible character'],
  ['two\nlines', 'line break'], ['Ask @someone', 'mention'], ['See #12', 'mention'], ['', 'empty'], ['a'.repeat(301), 'too long'],
])('%j is refused', (t, why) => expect(unsafeText(t)).toBe(why))

test.each([
  'A tick is 400 ms by default. It is 0.4 seconds, not 0.6.',
  "The file in a bot's folder, such as bot.env or lab_log.md. It holds a password, so never share it.",
  'Some players run git-based tools. The bash shell is one of them.',
  'Methods such as bot.walkTo and sdk.sendWalk. A ratio of 2:1. Git keeps old versions. It types a node name.',
  '2t, 1.5t, 3t4g',
  'A food, e.g. a shark. It lives in bot.env.',
  'Scripts use bun or node.', 'Lets a bot run bash commands.', 'You can use git to keep old versions.',
  'Version v1.2 of the client, or 1.2.3.', 'BotSDK.connect opens it.',
  'Café: 50% (or more), "quoted" & plain.',
])('%j passes', t => expect(unsafeText(t)).toBeNull())

const term = (c: Partial<Change> = {}): Change => ({
  kind: 'term', action: 'add', section: 'S', name: 'Zone', meaning: 'M.', alsoCalled: [], otherMeaning: '',
  isRsSdkPart: false, pastes: [1, 3], conflict: '', ...c,
})
const projectOf = new Map([[1, 'a'], [2, 'a'], [3, 'b']])
const run = (c: Change, refused = new Set<string>()) => checkChanges([c], { projectOf, refused })
const why = (c: Change, refused?: Set<string>) => run(c, refused).dropped[0]?.reason

test('one project cannot add a project term', () => expect(why(term({ pastes: [1] }))).toBe('needs two projects'))
test('two pastes from one project count once', () => expect(why(term({ pastes: [1, 2] }))).toBe('needs two projects'))
test('two projects can', () => expect(run(term()).ok).toHaveLength(1))
test('one project can add an rs-sdk part', () => expect(run(term({ pastes: [1], isRsSdkPart: true })).ok).toHaveLength(1))
test('one project can add a player word', () => expect(run(term({ kind: 'player', pastes: [1] })).ok).toHaveLength(1))
test('a watch row needs two, even if it claims to be an rs-sdk part', () =>
  expect(why(term({ kind: 'watch', otherMeaning: 'x', pastes: [1], isRsSdkPart: true }))).toBe('needs two projects'))
test('a paste number that was not sent does not count', () => {
  expect(why(term({ pastes: [1, 99] }))).toBe('needs two projects')
  expect(why(term({ kind: 'player', pastes: [99] }))).toBe('no paste needs it')
})
test('a refused name stays out', () => expect(why(term({ name: 'Zones' }), new Set(['zone']))).toBe('owner said no'))
test('a refused name in a list of names stays out', () =>
  expect(why(term({ kind: 'player', name: 'Venge, veng' }), new Set(['veng']))).toBe('owner said no'))
test('a refused name cannot come back as another name', () =>
  expect(run(term({ alsoCalled: ['Venge', 'ok'] }), new Set(['venge'])).ok[0]?.alsoCalled).toEqual(['ok']))
test('a term name holds one name', () => expect(why(term({ name: 'Zone, Gateway' }))).toBe('more than one name'))
test('an unsafe conflict note is removed, the change stays, and the owner is told', () => {
  const [c] = run(term({ conflict: 'see https://x.com' })).ok
  expect(c?.conflict).toBe('Claude wrote a note, but the check removed it: link')
  expect(run(term()).ok[0]?.conflict).toBe('')
})
test('a name over 60 characters is dropped', () => expect(why(term({ name: 'a'.repeat(61) }))).toBe('too long'))
test.each([
  { name: 'evil.com' }, { alsoCalled: ['evil.com'] }, { section: 'evil.com' }, { meaning: 'evil.com' },
  { kind: 'watch' as const, otherMeaning: 'evil.com' },
])('every text field is checked: %j', c => expect(why(term(c))).toBe('link'))
test('a watch row needs its other meaning', () => expect(why(term({ kind: 'watch' }))).toBe('empty'))
