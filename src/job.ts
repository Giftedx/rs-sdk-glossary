import { checkChanges, countProjects } from './check'
import { type DraftResult, UnreadableError } from './draft'
import type { GitHub } from './github'
import { applyChanges, type Change, meaningOf, nameKey } from './glossary'
import {
  closeDraft, deleteOld, type Drafted, failDraft, MAX_FAILURES, openDrafts, type Paste, readPastes, refusedNames, saveFailure, saveRun, TRY_ALONE,
} from './pastes'

export type JobResult = 'draft open' | 'no new paste' | `nothing qualifies${string}` | 'opened'
/** A change that is not in the draft. Without a name, the text only shows a count, because the name can be unsafe. */
export type Note = { name: string; reason: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const WHAT = { term: 'Term', player: 'Player word', watch: 'Word to watch' }

export function pullText(applied: Change[], notes: Note[], projects: (c: Change) => number, oldMeaning: (c: Change) => string | null) {
  const entry = (c: Change) => [
    `### ${c.name}`,
    '',
    `- ${WHAT[c.kind]}, ${c.action === 'add' ? 'new' : 'changed'}${c.section && c.action === 'add' ? `, in "${c.section}"` : ''}`,
    ...(c.action === 'update' ? [`- Old: ${oldMeaning(c) ?? 'none'}`] : []),
    `- New: ${c.meaning}`,
    ...(c.kind === 'watch' ? [`- Can also mean: ${c.otherMeaning}`] : []),
    ...(c.kind === 'term' && c.alsoCalled.length ? [`- Also called: ${c.alsoCalled.join(', ')}`] : []),
    `- Asked for by ${plural(projects(c), 'project')}`,
    ...(c.conflict ? [`- Conflict: ${c.conflict}`] : []),
    ...(c.isRsSdkPart && c.kind === 'term' ? ['- **Not checked against the rs-sdk code**'] : []),
    '',
  ].join('\n')

  const counts = new Map<string, number>()
  for (const n of notes) if (!n.name) counts.set(n.reason, (counts.get(n.reason) ?? 0) + 1)
  const left = [
    ...notes.filter(n => n.name).map(n => `- ${n.name}: ${n.reason}`),
    ...[...counts].map(([reason, n]) => `- ${plural(n, 'change')} left out: ${reason}`),
  ]
  return {
    title: `Glossary: ${plural(applied.length, 'change')}`,
    body: [
      'Merge to say yes. Edit the file first if you want other words. Close to say no: the job then never drafts these names again. The project counts are not proven, because one person can send for many projects.\n',
      ...applied.map(entry),
      ...(left.length ? ['## Not in this draft\n', ...left] : []),
    ].join('\n'),
  }
}

/** The names that the owner said no to: all of a closed draft, and what the owner took out before a merge. */
const saidNo = (drafted: Drafted[], glossary: string | null) => [...new Set(drafted
  .filter(d => glossary === null || (d.action === 'add' && meaningOf(glossary, d) === null))
  .flatMap(d => d.name.split(',').map(nameKey)))]

/** It was in a good answer before, so it is probably not the cause of a failure. */
const isProven = (p: Paste) => p.sentCount > 0 && p.failures === 0

/**
 * After a failure, one or more of the sent pastes can be the cause. A good answer clears a paste. Each round of
 * failures halves the size of the group, so in the end each suspect goes alone. The group with the most failures
 * goes first, so that new suspects cannot make it grow again. New pastes never go in the
 * same request, because a new bad one would make the good suspects fail again. They take turns, day by day.
 */
function pickPastes(pastes: Paste[], now: number): Paste[] {
  const most = Math.max(0, ...pastes.map(p => p.failures))
  const suspects = pastes.filter(p => p.failures > 0 && p.failures === most)
  const others = pastes.filter(p => p.failures === 0)
  const othersTurn = Math.floor(now / 86_400_000) % 2 === 0 && others.some(p => p.sentCount === 0)
  if (!suspects.length || othersTurn) return others
  if (most >= TRY_ALONE) return suspects.slice(0, 1)
  // Pastes from a good answer go along, because a term can need them as its second project.
  return [...suspects.slice(0, Math.ceil(suspects.length / 2 ** most)), ...others.filter(isProven)]
}

export async function runJob({ db, gh, ask, now }: {
  db: D1Database
  gh: GitHub
  ask: (glossary: string, pastes: Paste[], refused: string[]) => Promise<DraftResult>
  now: number
}): Promise<JobResult> {
  let retry = false
  for (const draft of await openDrafts(db)) {
    const pull = await gh.findPull(draft.branch)
    if (!pull) {
      await failDraft(db, draft.id)
      retry = true
    } else if (pull.state !== 'open') {
      const glossary = pull.state === 'merged' ? (await gh.readGlossary()).text : null
      await closeDraft(db, draft.id, pull.state, pull.closedAt ?? now, saidNo(JSON.parse(draft.names), glossary))
    }
  }
  await deleteOld(db, now)
  if (await gh.anyOpenDraft()) return 'draft open'

  const pastes = await readPastes(db)
  if (!retry && !pastes.some(p => p.sentCount === 0 || p.failures > 0)) return 'no new paste'

  const main = await gh.readGlossary()
  const refused = await refusedNames(db)
  const { changes, sent, skipped: tooLong } = await ask(main.text, pickPastes(pastes, now), refused).catch(async e => {
    if (e instanceof UnreadableError) {
      const unproven = e.sent.filter(p => !isProven(p))
      if (e.sent.length === 1) await saveFailure(db, e.sent, MAX_FAILURES)
      else await saveFailure(db, unproven.length ? unproven : e.sent, unproven.length === 1 ? TRY_ALONE : 1)
    }
    throw e
  })
  if (tooLong.length) await saveFailure(db, tooLong, MAX_FAILURES)
  // It works alone, so one of the proven pastes beside it was the cause. Now those are the suspects.
  if (sent.length === 1 && sent[0]!.failures >= TRY_ALONE) await saveFailure(db, pastes.filter(isProven))

  const projectOf = new Map(sent.map((p, i) => [i + 1, p.projectId]))
  const { ok, dropped } = checkChanges(changes, { projectOf, refused: new Set(refused) })
  const { text, applied, skipped } = applyChanges(main.text, ok)
  if (applied.length === 0) {
    await saveRun(db, sent, now)
    const reasons = Map.groupBy([...skipped, ...dropped], n => n.reason)
    const why = [...reasons].map(([reason, list]) => `${list.length} ${reason}`).join(', ')
    return why ? `nothing qualifies: ${why}` : 'nothing qualifies'
  }

  const branch = `draft/${new Date(now).toISOString().slice(0, 10)}`
  const numbers = new Set(applied.flatMap(c => c.pastes))
  const names = applied.map(({ kind, action, name }) => ({ kind, action, name }))
  // Save first. If GitHub then fails, the next run finds no pull request and releases the pastes.
  await saveRun(db, sent, now, { branch, used: sent.filter((_, i) => numbers.has(i + 1)), names })
  const notes = [
    ...skipped.map(({ change: c, reason }) => ({ name: c.name, reason: reason === 'section not found' ? `${reason} (${c.section})` : reason })),
    ...dropped.map(({ reason }) => ({ name: '', reason })),
  ]
  await gh.openPull({
    branch, fromCommit: main.commit, fileSha: main.sha, text,
    ...pullText(applied, notes, c => countProjects(c, projectOf), c => meaningOf(main.text, c)),
  })
  return 'opened'
}
