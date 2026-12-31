import { expect, test } from 'vitest'
import { applyChanges, type Change, listWords, meaningOf, nameKey, parseGlossary } from '../src/glossary'
import { fx } from './fixtures/glossary'

const change = (c: Partial<Change>): Change => ({
  kind: 'term', action: 'add', section: 'Parts of rs-sdk', name: 'Zone', meaning: 'A block of tiles.',
  alsoCalled: [], otherMeaning: '', isRsSdkPart: false, pastes: [1], conflict: '', ...c,
})
const player = (name: string, c: Partial<Change> = {}) =>
  change({ kind: 'player', section: 'Items', name, meaning: 'A healing potion.', ...c })
const lines = (s: string) => s.split('\n')
/** The lines of `after` once the lines shared with `before` at both ends are gone. */
function added(before: string, after: string) {
  const a = lines(before), b = lines(after)
  let i = 0
  while (a[i] === b[i] && i < a.length) i++
  let j = 0
  while (j < a.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return { removed: a.slice(i, a.length - j), added: b.slice(i, b.length - j) }
}

test('counts terms and player words, not watch rows', () => expect(parseGlossary(fx).count).toBe(5))
test('lists sections and player groups', () => {
  const g = parseGlossary(fx)
  expect(g.sections).toEqual(['Parts of rs-sdk', 'Running bots'])
  expect(g.playerGroups).toEqual(['Items'])
})
test('case, plural and spacing do not make a new name', () => {
  for (const n of ['lite client', 'Lite Clients', ' LITE  CLIENT ']) expect(nameKey(n)).toBe(nameKey('Lite client'))
  expect(nameKey('Boss')).not.toBe(nameKey('Bos'))
})
test('also-called names count as known names', () => {
  const { names } = parseGlossary(fx)
  expect(names.get(nameKey('headless client'))).toBe('term')
  expect(names.get(nameKey('tent'))).toBe('player')
  expect(names.get(nameKey('bot'))).toBe('watch')
})
test('an added term goes at the end of its section', () => {
  const r = applyChanges(fx, [change({ alsoCalled: ['chunk', 'block'] })])
  expect(added(fx, r.text).removed).toEqual([])
  expect(r.text).toContain('headless client, lite runner\n\n**Zone**:\nA block of tiles.\n_Also called_: chunk, block\n\n## Running bots')
})
test('two adds to one section keep their order', () => {
  const r = applyChanges(fx, [change({ name: 'Aa' }), change({ name: 'Bb' })])
  expect(r.text.indexOf('**Aa**')).toBeLessThan(r.text.indexOf('**Bb**'))
})
test('an update replaces only that block', () => {
  const r = applyChanges(fx, [change({ action: 'update', section: '', name: 'fleets', meaning: 'New.' })])
  expect(added(fx, r.text)).toEqual({ removed: ['All the bots that one owner runs.'], added: ['New.'] })
})
test('a term update adds new other names and keeps the old ones', () => {
  const r = applyChanges(fx, [change({ action: 'update', name: 'Lite client', meaning: 'M.', alsoCalled: ['Lite runner', 'bare client'] })])
  expect(r.text).toContain('**Lite client**:\nM.\n_Also called_: headless client, lite runner, bare client\n')
})
test('a new player word says Not checked', () =>
  expect(applyChanges(fx, [player('Brew')]).text).toContain('50%. |\n| Brew | A healing potion. | Not checked |\n\n## Words to watch'))
test('a player word update keeps its name and rs-sdk column', () => {
  const r = applyChanges(fx, [player('tent', { action: 'update', meaning: 'A whip.' })])
  expect(r.text).toContain('| Whip, tent | A whip. | Yes. The spec costs 50%. |')
})
test('a watch row is added, and a known one is replaced', () => {
  const w = (name: string, action: 'add' | 'update') => change({ kind: 'watch', section: '', action, name, meaning: 'Here', otherMeaning: 'There' })
  expect(applyChanges(fx, [w('Job', 'add')]).text).toContain('| Bot | The game character | A Discord bot |\n| Job | Here | There |\n')
  expect(applyChanges(fx, [w('Bot', 'update')]).text).toContain('| Bot | Here | There |')
})
test('a term can also get a watch row', () =>
  expect(applyChanges(fx, [change({ kind: 'watch', name: 'Fleet', otherMeaning: 'x' })]).applied).toHaveLength(1))
test('an add with a known name is skipped', () => {
  for (const c of [change({ name: 'Lite Clients' }), player('Fleet')])
    expect(applyChanges(fx, [c]).skipped[0]?.reason).toBe('already in the glossary')
  expect(applyChanges(fx, [change({}), change({ name: 'zones' })]).skipped).toHaveLength(1)
})
test('a missing section is skipped, not a crash', () => {
  expect(applyChanges(fx, [change({ section: 'Gone' })]).skipped[0]?.reason).toBe('section not found')
  expect(applyChanges(fx, [player('X', { section: 'Gone' })]).skipped[0]?.reason).toBe('section not found')
  expect(applyChanges('# Empty\n', [change({ kind: 'watch' })]).skipped[0]?.reason).toBe('section not found')
})
test('an update of an unknown name is skipped', () =>
  expect(applyChanges(fx, [change({ action: 'update' })]).skipped[0]?.reason).toBe('not in the glossary'))
test('another name that belongs to another entry is left out', () => {
  const add = applyChanges(fx, [change({ alsoCalled: ['Gateway', 'tents, chunk', 'zones'] })])
  expect(add.text).toContain('A block of tiles.\n_Also called_: chunk\n')
  const up = applyChanges(fx, [change({ action: 'update', name: 'Run', meaning: 'M.', alsoCalled: ['fleet', 'try'] })])
  expect(up.text).toContain('**Run**:\nM.\n_Also called_: try\n')
})
test('a player word with one known name is skipped', () =>
  expect(applyChanges(fx, [player('Lash, tent')]).skipped[0]?.reason).toBe('already in the glossary'))
test('other names of a player word go in its first cell', () => {
  const add = applyChanges(fx, [player('Brew', { alsoCalled: ['sara brew', 'tent'] })])
  expect(add.text).toContain('| Brew, sara brew | A healing potion. | Not checked |')
  const up = applyChanges(fx, [player('tent', { action: 'update', meaning: 'M.', alsoCalled: ['lash'] })])
  expect(up.text).toContain('| Whip, tent, lash | M. | Yes. The spec costs 50%. |')
})
test('applied shows what the file really got', () => {
  const { applied } = applyChanges(fx, [change({ alsoCalled: ['Gateway', 'chunk'] }), player('Brew', { alsoCalled: ['sara brew'] })])
  expect(applied.map(c => [c.name, c.alsoCalled])).toEqual([['Zone', ['chunk']], ['Brew, sara brew', []]])
})
test('an update that changes nothing is skipped', () => {
  const same = change({ action: 'update', name: 'Fleet', meaning: 'All the bots that one owner runs.' })
  expect(applyChanges(fx, [same]).skipped[0]?.reason).toBe('no change')
})
test('a hand edit with spaces or a meaning on the same line is still read', () => {
  const edited = fx.replace('**Fleet**:\n', '**Fleet**:  \n').replace('**Run**:\n', '**Run**: ').replace('lite runner\n', 'lite runner  \n')
  const g = parseGlossary(edited)
  expect(g.count).toBe(5)
  expect([...g.names.keys()].sort()).toEqual([...parseGlossary(fx).names.keys()].sort())
  expect(applyChanges(edited, [change({ name: 'Fleet' }), change({ name: 'Run' })]).applied).toEqual([])
  expect(meaningOf(edited, change({ name: 'Run' }))).toBe('One attempt or test, with its own start, end and logs.')
  const up = applyChanges(edited, [change({ action: 'update', name: 'Run', meaning: 'New.' })])
  expect(up.text).toContain('**Run**:\nNew.\n\n## Words players say')
})
test('the word list for the site has each word once, player words first', () => {
  const groups = listWords(fx)
  expect(groups.map(g => g.title)).toEqual(['Items', 'Parts of rs-sdk', 'Running bots', 'Words to watch'])
  expect(groups[0]!.words).toEqual([{ name: 'Whip, tent', meaning: 'Abyssal whip.', inRsSdk: 'Yes. The spec costs 50%.' }])
  expect(groups[1]!.words[1]).toEqual({ name: 'Lite client', meaning: 'A game client that draws nothing and needs no browser.', also: 'headless client, lite runner' })
  expect(groups[3]!.words).toEqual([{ name: 'Bot', meaning: 'The game character', other: 'A Discord bot' }])
})
test('a dash means that there is no rule to show', () => {
  expect(listWords(fx.replace('Yes. The spec costs 50%.', '-'))[0]!.words[0]).toEqual({ name: 'Whip, tent', meaning: 'Abyssal whip.' })
})
test('CRLF input gives LF output', () => expect(applyChanges(fx.replaceAll('\n', '\r\n'), []).text).toBe(fx))
