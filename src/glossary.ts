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
const TERM = /^\*\*(.+)\*\*:$/
const ALSO = /^_Also called_: (.+)$/

export function nameKey(name: string): string {
  const key = name.trim().toLowerCase().replace(/\s+/g, ' ')
  return /[^s]s$/.test(key) ? key.slice(0, -1) : key
}

type Block = { kind: Kind; section: string; names: string[]; start: number; end: number }

const splitNames = (list: string) => list.split(',').map(n => n.trim()).filter(Boolean)
const cells = (row: string) => row.split('|').slice(1, -1).map(c => c.trim())
const isRow = (line: string | undefined) => line !== undefined && line.startsWith('|')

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
function find(blocks: Block[], c: Change) {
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

function apply(lines: string[], c: Change): string[] | string {
  const { blocks, sections } = scan(lines)
  const found = find(blocks, c)
  const splice = (at: number, remove: number, add: string[]) => [...lines.slice(0, at), ...add, ...lines.slice(at + remove)]

  if (c.action === 'update') {
    if (!found || found.kind !== c.kind) return 'not in the glossary'
    if (c.kind === 'term') {
      const own = TERM.exec(lines[found.start]!)![1]!
      return splice(found.start, found.end - found.start,
        termBlock(own, c.meaning, mergeNames(found.names.slice(1), freeNames(blocks, c, found), own)))
    }
    const old = cells(lines[found.start]!)
    const row = c.kind === 'player' ? [old[0], c.meaning, old[2]] : [old[0], c.meaning, c.otherMeaning]
    return splice(found.start, 1, [`| ${row.join(' | ')} |`])
  }

  if (found) return 'already in the glossary'
  if (c.kind === 'term') {
    if (!sections.includes(c.section)) return 'section not found'
    const start = lines.findIndex(l => l.startsWith('## ') && l.slice(3).trim() === c.section)
    let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
    if (end === -1) end = lines.length
    while (lines[end - 1]!.trim() === '') end--
    return splice(end, 0, ['', ...termBlock(c.name, c.meaning, mergeNames([], freeNames(blocks, c), c.name))])
  }
  const h2 = lines.findIndex(l => l.trim() === `## ${c.kind === 'player' ? PLAYERS : WATCH}`)
  const start = c.kind === 'watch' || h2 === -1 ? h2
    : lines.findIndex((l, i) => i > h2 && l.startsWith('### ') && l.slice(4).trim() === c.section)
  const at = start === -1 ? -1 : tableEnd(lines, start)
  if (at === -1) return 'section not found'
  return splice(at, 0, [`| ${c.name} | ${c.meaning} | ${c.kind === 'player' ? 'Not checked' : c.otherMeaning} |`])
}

export function applyChanges(text: string, changes: Change[]) {
  let lines = text.replaceAll('\r\n', '\n').split('\n')
  const applied: Change[] = []
  const skipped: Skipped[] = []
  for (const change of changes) {
    const result = apply(lines, change)
    if (typeof result === 'string') skipped.push({ change, reason: result })
    else {
      lines = result
      applied.push(change)
    }
  }
  return { text: lines.join('\n'), applied, skipped }
}

/** The current meaning of an entry, for the pull request text. */
export function meaningOf(text: string, c: Change): string | null {
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const b = find(scan(lines).blocks, c)
  if (!b) return null
  return b.kind === 'term'
    ? lines.slice(b.start + 1, b.end).filter(l => !ALSO.test(l)).join(' ')
    : cells(lines[b.start]!)[1] ?? null
}
