import { type Change, nameKey } from './glossary'

const NAME_MAX = 60
const COMMANDS = 'curl|wget|npm|npx|bun|bunx|pip|git|sudo|rm|bash|sh|powershell|pwsh|iex'

const RULES: [string, RegExp][] = [
  ['line break', /[\r\n\u2028\u2029]/],
  // Format, control, private and unassigned characters, blank letters, and variation selectors.
  ['invisible character', /[\p{Cf}\p{Cc}\p{Co}\p{Cn}\u115f\u1160\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u],
  ['link', /:\/\/|\bwww\.|\]\(|\b[\w-]+\.(com|net|org|io|dev|app|gg|xyz|co|ai|me|info|site|link|online|top|ru|cn|page|cloud)\b/i],
  ['HTML', /<[a-z!/?]|&(#|\w+;)/i],
  ['code', new RegExp(`[\`|*{}\\\\]|\\$\\(|&&|^\\s*[#>+-]|also called_|(^|[.!?:;,]\\s+|\\b(run|execute|type)\\s+)(${COMMANDS})\\s`, 'i')],
  ['mention', /(^|\W)@\w|#\d/],
]

/** Why a text must not reach other people's agents, or null when it is safe. */
export function unsafeText(text: string, max = 300): string | null {
  if (text.trim() === '') return 'empty'
  if (text.length > max) return 'too long'
  return RULES.find(([, rule]) => rule.test(text))?.[0] ?? null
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

export function checkChanges(changes: Change[], ctx: { projectOf: Map<number, string>; refused: Set<string> }) {
  const ok: Change[] = []
  const dropped: { name: string; reason: string }[] = []
  for (const c of changes) {
    const reason = reasonToDrop(c, ctx)
    if (reason) dropped.push({ name: c.name, reason })
    else ok.push({
      ...c,
      alsoCalled: c.alsoCalled.filter(n => !n.split(',').some(p => ctx.refused.has(nameKey(p)))),
      conflict: unsafeText(c.conflict) ? '' : c.conflict,
    })
  }
  return { ok, dropped }
}
