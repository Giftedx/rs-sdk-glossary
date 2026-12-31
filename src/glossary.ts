export type Change = {
  kind: 'term' | 'player' | 'watch'
  action: 'add' | 'update'
  /** A "## " heading for a term, a "### " heading for a player word, '' for a watch row. */
  section: string
  name: string
  /** For a watch row: the meaning in this glossary. */
  meaning: string
  alsoCalled: string[]
  /** Watch rows only: what the word can also mean. */
  otherMeaning: string
  isRsSdkPart: boolean
  /** Paste numbers from the Claude request. */
  pastes: number[]
  conflict: string
}
export type Kind = Change['kind']
export type Glossary = {
  text: string
  sections: string[]
  playerGroups: string[]
  names: Map<string, Kind>
  /** Terms and player words. */
  count: number
}
export type Skipped = { change: Change; reason: string }

const PLAYERS = 'Words players say'
const WATCH = 'Words to watch'
// A hand edit can leave spaces at the end, or put the meaning on the same line.
const TERM = /^\*\*(.+?)\*\*:\s*(.*)$/
const ALSO = /^_Also called_: (.+?)\s*$/

export function nameKey(name: string): string {
  const key = name.trim().toLowerCase().replace(/\s+/g, ' ')
  return /[^s]s$/.test(key) ? key.slice(0, -1) : key
}

type Block = { kind: Kind; section: string; names: string[]; start: number; end: number }

const splitNames = (list: string) => list.split(',').map(n => n.trim()).filter(Boolean)
const cells = (row: string) => row.split('|').slice(1, -1).map(c => c.trim())
const isRow = (line: string | undefined) => line !== undefined && line.startsWith('|')

function termMeaning(lines: string[], b: Block): string {
  const inline = TERM.exec(lines[b.start]!)![2]!
  return [inline, ...lines.slice(b.start + 1, b.end).filter(l => !ALSO.test(l))].map(l => l.trim()).filter(Boolean).join(' ')
}

/** Finds each entry by line number, so that a change can leave all other text alone. */
function scan(lines: string[]) {
  const blocks: Block[] = []
  const sections: string[] = []
  const playerGroups: string[] = []
  let h2 = '', h3 = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.startsWith('## ')) {
      h2 = line.slice(3).trim()
      h3 = ''
      if (h2 !== PLAYERS && h2 !== WATCH) sections.push(h2)
    } else if (line.startsWith('### ')) {
      h3 = line.slice(4).trim()
      if (h2 === PLAYERS) playerGroups.push(h3)
    } else if (h2 === PLAYERS || h2 === WATCH) {
      // A table is a header row, a |---| row, and then the entries.
      if (!isRow(line) || !/^\|[\s:|-]+\|$/.test(lines[i - 1] ?? '') && !isEntry(blocks, i)) continue
      const kind = h2 === PLAYERS ? 'player' : 'watch'
      blocks.push({ kind, section: h3, names: splitNames(cells(line)[0] ?? ''), start: i, end: i + 1 })
    } else {
      const name = TERM.exec(line)?.[1]
      if (!name) continue
      let end = i + 1
      while (end < lines.length && lines[end]!.trim() !== '' && !lines[end]!.startsWith('#')) end++
      const also = lines.slice(i, end).map(l => ALSO.exec(l)?.[1]).find(Boolean)
      blocks.push({ kind: 'term', section: h2, names: [name, ...splitNames(also ?? '')], start: i, end })
      i = end - 1
    }
  }
  return { blocks, sections, playerGroups }
}

/** True when the row above is an entry, so this row belongs to the same table. */
const isEntry = (blocks: Block[], line: number) => {
  const last = blocks.at(-1)
  return last !== undefined && last.kind !== 'term' && last.end === line
}

export function parseGlossary(text: string): Glossary {
  const { blocks, sections, playerGroups } = scan(text.replaceAll('\r\n', '\n').split('\n'))
  const names = new Map<string, Kind>()
  for (const kind of ['watch', 'player', 'term'] as const)
    for (const b of blocks) if (b.kind === kind) for (const n of b.names) names.set(nameKey(n), kind)
  return { text, sections, playerGroups, names, count: blocks.filter(b => b.kind !== 'watch').length }
}

/** The entry that a change is about. A watch row may repeat the name of a term. */
function find(blocks: Block[], c: Pick<Change, 'kind' | 'name'>) {
  const keys = splitNames(c.name).map(nameKey)
  const same = blocks.filter(b => (b.kind === 'watch') === (c.kind === 'watch') && b.names.some(n => keys.includes(nameKey(n))))
  const main = (b: Block) => keys.includes(nameKey(b.names[0]!))
  return same.find(b => b.kind === c.kind && main(b)) ?? same.find(b => b.kind === c.kind) ?? same[0]
}

/** The other names of a change, without the ones that another entry already has. */
function freeNames(blocks: Block[], c: Change, self?: Block) {
  const taken = new Set(blocks.filter(b => b !== self && b.kind !== 'watch').flatMap(b => b.names.map(nameKey)))
  return c.alsoCalled.flatMap(splitNames).filter(n => !taken.has(nameKey(n)))
}

function termBlock(name: string, meaning: string, also: string[]) {
  return [`**${name}**:`, meaning, ...(also.length ? [`_Also called_: ${also.join(', ')}`] : [])]
}

function mergeNames(old: string[], extra: string[], own: string) {
  const out = [...old]
  for (const n of extra) if (![own, ...out].some(o => nameKey(o) === nameKey(n))) out.push(n)
  return out
}

/** The line index just after the last entry of a table, or -1 when there is no table. */
function tableEnd(lines: string[], from: number) {
  let i = from + 1
  while (i < lines.length && !/^\|[\s:|-]+\|$/.test(lines[i]!)) {
    if (lines[i]!.startsWith('#')) return -1
    i++
  }
  if (i >= lines.length) return -1
  while (isRow(lines[i])) i++
  return i
}

/** The new lines and the change as the file got it, or why there is none. */
function apply(lines: string[], c: Change): { lines: string[]; change: Change } | string {
  const { blocks, sections } = scan(lines)
  const found = find(blocks, c)
  const splice = (at: number, remove: number, add: string[], change = c) =>
    add.length === remove && add.every((l, i) => l === lines[at + i]) ? 'no change'
      : { lines: [...lines.slice(0, at), ...add, ...lines.slice(at + remove)], change }

  if (c.action === 'update') {
    if (!found || found.kind !== c.kind) return 'not in the glossary'
    if (c.kind === 'term') {
      const own = TERM.exec(lines[found.start]!)![1]!
      const also = mergeNames(found.names.slice(1), freeNames(blocks, c, found), own)
      return splice(found.start, found.end - found.start, termBlock(own, c.meaning, also), { ...c, name: own, alsoCalled: also })
    }
    const old = cells(lines[found.start]!)
    // The first cell of a player word holds all its names.
    const name = c.kind === 'player' ? [old[0], ...mergeNames(found.names, freeNames(blocks, c, found), old[0]!).slice(found.names.length)].join(', ') : old[0]!
    const last = c.kind === 'player' ? old[2] : c.otherMeaning
    return splice(found.start, 1, [`| ${name} | ${c.meaning} | ${last} |`], { ...c, name, alsoCalled: [] })
  }

  if (found) return 'already in the glossary'
  if (c.kind === 'term') {
    if (!sections.includes(c.section)) return 'section not found'
    const start = lines.findIndex(l => l.startsWith('## ') && l.slice(3).trim() === c.section)
    let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
    if (end === -1) end = lines.length
    while (lines[end - 1]!.trim() === '') end--
    const also = mergeNames([], freeNames(blocks, c), c.name)
    return splice(end, 0, ['', ...termBlock(c.name, c.meaning, also)], { ...c, alsoCalled: also })
  }
  const h2 = lines.findIndex(l => l.trim() === `## ${c.kind === 'player' ? PLAYERS : WATCH}`)
  const start = c.kind === 'watch' || h2 === -1 ? h2
    : lines.findIndex((l, i) => i > h2 && l.startsWith('### ') && l.slice(4).trim() === c.section)
  const at = start === -1 ? -1 : tableEnd(lines, start)
  if (at === -1) return 'section not found'
  const name = c.kind === 'player' ? mergeNames(splitNames(c.name), freeNames(blocks, c), c.name).join(', ') : c.name
  return splice(at, 0, [`| ${name} | ${c.meaning} | ${c.kind === 'player' ? 'Not checked' : c.otherMeaning} |`], { ...c, name, alsoCalled: [] })
}

export function applyChanges(text: string, changes: Change[]) {
  let lines = text.replaceAll('\r\n', '\n').split('\n')
  const applied: Change[] = []
  const skipped: Skipped[] = []
  for (const change of changes) {
    const result = apply(lines, change)
    if (typeof result === 'string') skipped.push({ change, reason: result })
    else {
      lines = result.lines
      applied.push(result.change)
    }
  }
  return { text: lines.join('\n'), applied, skipped }
}

/** The current meaning of an entry, or null when it is not in the glossary. */
export type Word = { name: string; meaning: string; also?: string; inRsSdk?: string; other?: string }

/** The glossary in the order that the site shows it: player words, then terms, then words to watch. */
export function listWords(text: string): { title: string; words: Word[] }[] {
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const groups = new Map<string, Word[]>()
  const { blocks } = scan(lines)
  for (const kind of ['player', 'term', 'watch'] as const)
    for (const b of blocks.filter(b => b.kind === kind)) {
      const [name = '', meaning = '', last = ''] = cells(lines[b.start]!)
      const word: Word = kind === 'term'
        ? { name: b.names[0]!, meaning: termMeaning(lines, b), ...(b.names.length > 1 && { also: b.names.slice(1).join(', ') }) }
        : { name, meaning, ...(last && last !== '-' && (kind === 'player' ? { inRsSdk: last } : { other: last })) }
      const title = kind === 'watch' ? WATCH : b.section
      groups.set(title, [...groups.get(title) ?? [], word])
    }
  return [...groups].map(([title, words]) => ({ title, words }))
}

export function meaningOf(text: string, c: Pick<Change, 'kind' | 'name'>): string | null {
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const b = find(scan(lines).blocks, c)
  if (!b) return null
  if (b.kind === 'term') return termMeaning(lines, b)
  const [, meaning = '', last = ''] = cells(lines[b.start]!)
  return b.kind === 'watch' ? `${meaning}. Can also mean: ${last}` : meaning
}
