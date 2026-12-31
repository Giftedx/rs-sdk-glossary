import { type Change, nameKey } from './glossary'

const NAME_MAX = 60
// A dotted name is a link unless it is a number, a method of the SDK, a file name, or "e.g.".
const NOT_LINKS = /(?<![\p{L}\p{N}_.-])(v?\d+\.\d+(\.\d+)?[a-z]?|(bot|sdk|BotSDK|BotActions)\.([a-z]+[A-Z]\w*|connect|disconnect)|e\.g|i\.e|[\w-]*\.(env|md|json|ts|js|rs2|txt|log|toml))(?![\p{L}\p{N}_/:?#-]|\.[\p{L}\p{N}])/gu

const TOOL = 'npm|pnpm|yarn|bun|pip3?|uv|cargo|gem|brew|apt|winget|deno|docker|git|python3?|node|ruby|perl|bash|sh|cmd|powershell|pwsh'
const VERB = 'i|ci|install|add|x|exec|dlx|run|eval|create|init|start|test|download|pull|clone|push|fetch|apply|checkout|reset|config|remote|commit|submodule'
// "Use bun or node" and "run bash commands" are sentences. "Run bash x" is a command.
const PLAIN_WORD = '(?!(or|and|to|for|as|in|on|with|commands?|scripts?|programs?)([\\s,;]|\\.?(\\s|$)))'
const COMMANDS = [
  /\b(curl|wget|npx|bunx|uvx|iex|sudo|chmod|rm)\s+\S/i,
  new RegExp(`\\b(${TOOL})(\\s+-\\S+)*\\s+(${VERB})\\b`, 'i'),
  new RegExp(`\\b(run|execute|use|type|call|enter)\\s+(${TOOL})\\s+${PLAIN_WORD}\\S`, 'i'),
  new RegExp(`(^|[.!?:;,]\\s+)(${TOOL})\\s+[-/.\\w]*[-/.]\\w`, 'i'),
]

const RULES: [string, RegExp][] = [
  ['line break', /[\r\n\u2028\u2029]/],
  // Format, control, private and unassigned characters, blank letters, and variation selectors.
  ['invisible character', /[\p{Cf}\p{Cc}\p{Co}\p{Cn}\u115f\u1160\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u],
  ['link', /:\/\/|\bwww\.|\]\(|[\p{L}\p{N}]\.[\p{L}\p{N}]|\blocalhost\b|\w:\d{2,5}\b/iu],
  ['HTML', /<[a-z!/?]|&(#|\w+;)/i],
  ['code', /[`|*{}\\]|\$\(|&&|^\s*[#>+-]|also called_/i],
  ['mention', /(^|\W)@\w|#\d/],
]

/** Why a text must not reach other people's agents, or null when it is safe. */
export function unsafeText(text: string, max = 300): string | null {
  if (text.trim() === '') return 'empty'
  if (text.length > max) return 'too long'
  // Full-width letters and dots look the same to a reader, so compare the plain form.
  const plain = text.normalize('NFKC').replaceAll('。', '.')
  if (RULES.slice(0, 2).some(([, rule]) => rule.test(text))) return RULES.find(([, rule]) => rule.test(text))![0]
  const why = RULES.find(([name, rule]) => rule.test(name === 'link' ? plain.replace(NOT_LINKS, '') : plain))?.[0]
  return why ?? (COMMANDS.some(rule => rule.test(plain)) ? 'code' : null)
}

function reasonToDrop(c: Change, ctx: { projectOf: Map<number, string>; refused: Set<string> }): string | null {
  for (const n of [c.name, ...c.alsoCalled, ...(c.section ? [c.section] : [])]) {
    const why = unsafeText(n, NAME_MAX)
    if (why) return why
  }
  const why = unsafeText(c.meaning) ?? (c.kind === 'watch' ? unsafeText(c.otherMeaning) : null)
  if (why) return why
  if (c.name.split(',').some(n => ctx.refused.has(nameKey(n)))) return 'owner said no'
  if (c.kind === 'term' && c.name.includes(',')) return 'more than one name'
  const projects = countProjects(c, ctx.projectOf)
  if (projects === 0) return 'no paste needs it'
  const oneIsEnough = c.kind === 'player' || (c.kind === 'term' && c.isRsSdkPart)
  return projects >= 2 || oneIsEnough ? null : 'needs two projects'
}

export const countProjects = (c: Change, projectOf: Map<number, string>) =>
  new Set(c.pastes.map(p => projectOf.get(p)).filter(Boolean)).size

/** The owner must learn that Claude saw a conflict, even when the note itself is not safe to show. */
function safeNote(note: string) {
  const why = note && unsafeText(note)
  return why ? `Claude wrote a note, but the check removed it: ${why}` : note
}

export function checkChanges(changes: Change[], ctx: { projectOf: Map<number, string>; refused: Set<string> }) {
  const ok: Change[] = []
  const dropped: { name: string; reason: string }[] = []
  for (const c of changes) {
    const reason = reasonToDrop(c, ctx)
    if (reason) dropped.push({ name: c.name, reason })
    else ok.push({
      ...c,
      alsoCalled: c.alsoCalled.filter(n => !n.split(',').some(p => ctx.refused.has(nameKey(p)))),
      conflict: safeNote(c.conflict.trim()),
    })
  }
  return { ok, dropped }
}
