import { checkChanges, countProjects } from './check'
import type { DraftResult } from './draft'
import type { GitHub } from './github'
import { applyChanges, type Change, meaningOf, nameKey } from './glossary'
import { closeDraft, deleteOld, failDraft, openDrafts, type Paste, readPastes, refusedNames, saveRun } from './pastes'

export type JobResult = 'draft open' | 'no new paste' | 'nothing qualifies' | 'opened'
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
      'Merge to say yes. Edit the file first if you want other words. Close to say no: the job then never drafts these names again.\n',
      ...applied.map(entry),
      ...(left.length ? ['## Not in this draft\n', ...left] : []),
    ].join('\n'),
  }
}

export async function runJob({ db, gh, ask, now }: {
  db: D1Database
  gh: GitHub
  ask: (glossary: string, pastes: Paste[], refused: string[]) => Promise<DraftResult>
  now: number
}): Promise<JobResult> {
  for (const draft of await openDrafts(db)) {
    const pull = await gh.findPull(draft.branch)
    if (!pull) await failDraft(db, draft.id)
    else if (pull.state !== 'open') await closeDraft(db, draft, pull.state, pull.closedAt ?? now)
  }
  await deleteOld(db, now)
  if (await gh.anyOpenDraft()) return 'draft open'

  const pastes = await readPastes(db)
  if (!pastes.some(p => p.sentCount === 0)) return 'no new paste'

  const main = await gh.readGlossary()
  const refused = await refusedNames(db)
  const { changes, sent } = await ask(main.text, pastes, refused)

  const projectOf = new Map(sent.map((p, i) => [i + 1, p.projectId]))
  const { ok, dropped } = checkChanges(changes, { projectOf, refused: new Set(refused) })
  const { text, applied, skipped } = applyChanges(main.text, ok)
  if (applied.length === 0) {
    await saveRun(db, sent, now)
    return 'nothing qualifies'
  }

  const branch = `draft/${new Date(now).toISOString().slice(0, 10)}`
  const numbers = new Set(applied.flatMap(c => c.pastes))
  const names = [...new Set(applied.flatMap(c => c.name.split(',').map(nameKey)))]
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
