import type { Change } from './glossary'

export type Paste = {
  id: number
  projectId: string
  body: string
  createdAt: number
  sentCount: number
  /** How often Claude gave no usable answer to a request with this paste. */
  failures: number
}

const PER_DAY = 200
const ID_LINE = /^<!-- glossary-project: ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) -->$/gm

type Clean = { ok: true; projectId: string; body: string } | { ok: false; error: string }

/** The lines inside the fence around the ID line. People often copy the chat around the block too. */
function inFence(lines: string[]): string[] {
  let open = '', start = 0, found = false
  for (const [i, line] of lines.entries()) {
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(line)
    if (!open) {
      if (fence) [open, start, found] = [fence[1]!, i + 1, false]
    } else if (fence && !fence[2] && fence[1]!.startsWith(open)) {
      if (found) return lines.slice(start, i)
      open = ''
    } else if (line.startsWith('<!-- glossary-project: ')) found = true
  }
  return open && found ? lines.slice(start) : lines
}

export function cleanPaste(raw: string): Clean {
  // An indent means nothing in a glossary, but an agent adds one when the block is part of a list.
  const lines = raw.split(/\r?\n/).map(l => l.trim())
  const text = lines.join('\n')
  const ids = new Set([...text.matchAll(ID_LINE)].map(m => m[1]!))
  const [projectId] = ids
  if (!projectId) return { ok: false, error: 'Paste the whole answer, with its ID line.' }
  if (ids.size > 1) return { ok: false, error: 'Send one project at a time.' }
  const body = inFence(lines).join('\n').replace(ID_LINE, '').trim()
  if (!/^\*\*.+\*\*:/m.test(body)) return { ok: false, error: 'No words found. Paste the whole answer.' }
  return { ok: true, projectId, body }
}

export async function savePaste(db: D1Database, p: { projectId: string; body: string }, now: number): Promise<'saved' | 'full'> {
  // One statement, so that two requests cannot both take the last place.
  const day = await db.prepare(
    'INSERT INTO daily (day, n) VALUES (?1, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1 WHERE n < ?2',
  ).bind(new Date(now).toISOString().slice(0, 10), PER_DAY).run()
  if (day.meta.changes === 0) return 'full'
  await db.prepare(
    `INSERT INTO pastes (project_id, body, created_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (project_id) WHERE draft_id IS NULL
     DO UPDATE SET body = excluded.body, created_at = excluded.created_at, sent_count = 0, failures = 0`,
  ).bind(p.projectId, p.body, now).run()
  return 'saved'
}

const DAY = 86_400_000
/** More than Claude can read in one run, and small enough for the memory of a Worker. */
const MAX_READ = 100

/** Marks a paste that failed alone. The job leaves it out until its project sends a new one. */
export const MAX_FAILURES = 1000
/** Marks a paste that failed with only proven pastes beside it. The job now tries it alone. */
export const TRY_ALONE = 500

/** Every kept paste that Claude can read, the least often sent first, then the oldest. */
export async function readPastes(db: D1Database): Promise<Paste[]> {
  const { results } = await db.prepare(
    `SELECT id, project_id AS projectId, body, created_at AS createdAt, sent_count AS sentCount, failures
     FROM pastes WHERE failures < ?2 ORDER BY sent_count, created_at, id LIMIT ?1`,
  ).bind(MAX_READ, MAX_FAILURES).all<Paste>()
  return results
}

export async function deleteOld(db: D1Database, now: number): Promise<void> {
  await db.prepare(
    `DELETE FROM pastes WHERE (draft_id IS NULL AND created_at < ?1)
     OR draft_id IN (SELECT id FROM drafts WHERE closed_at < ?2)`,
  ).bind(now - 90 * DAY, now - 30 * DAY).run()
}

export async function openDrafts(db: D1Database) {
  return (await db.prepare("SELECT id, branch, names FROM drafts WHERE state = 'open'")
    .all<{ id: number; branch: string; names: string }>()).results
}

export async function closeDraft(db: D1Database, id: number, state: 'merged' | 'closed', closedAt: number, refused: string[]) {
  const done = db.prepare('UPDATE drafts SET state = ?2, closed_at = ?3 WHERE id = ?1').bind(id, state, closedAt)
  const refuse = db.prepare('INSERT OR IGNORE INTO refused (name_key, refused_at) SELECT value, ?2 FROM json_each(?1)').bind(JSON.stringify(refused), closedAt)
  await db.batch([done, refuse])
}

/** The pull request never opened, so its pastes wait again. A newer paste of the same project wins. */
export async function failDraft(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM pastes WHERE draft_id = ?1
      AND project_id IN (SELECT project_id FROM pastes WHERE draft_id IS NULL)`).bind(id),
    db.prepare('UPDATE pastes SET draft_id = NULL, sent_count = 0 WHERE draft_id = ?1').bind(id),
    db.prepare("UPDATE drafts SET state = 'failed' WHERE id = ?1").bind(id),
  ])
}

export async function refusedNames(db: D1Database): Promise<string[]> {
  return (await db.prepare('SELECT name_key FROM refused').all<{ name_key: string }>()).results.map(r => r.name_key)
}

const same = (list: Paste[]) => JSON.stringify(list.map(p => [p.id, p.createdAt]))
const MATCH = `EXISTS (SELECT 1 FROM json_each(?1) j
  WHERE json_extract(j.value, '$[0]') = pastes.id AND json_extract(j.value, '$[1]') = pastes.created_at)`

/** Claude gave no usable answer to these pastes. */
export async function saveFailure(db: D1Database, pastes: Paste[], failures = 1): Promise<void> {
  await db.prepare(`UPDATE pastes SET sent_count = sent_count + 1, failures = failures + ?2 WHERE ${MATCH}`).bind(same(pastes), failures).run()
}

/** What a draft did, to learn later what the owner said no to. */
export type Drafted = Pick<Change, 'kind' | 'action' | 'name'>

/**
 * Counts the sent pastes, and saves the draft if there is one.
 * A visitor can replace a paste while Claude reads the old one. The time shows that, and the new text stays new.
 */
export async function saveRun(db: D1Database, sent: Paste[], now: number, draft?: { branch: string; used: Paste[]; names: Drafted[] }) {
  const steps = [db.prepare(`UPDATE pastes SET sent_count = sent_count + 1, failures = 0 WHERE ${MATCH}`).bind(same(sent))]
  if (draft) steps.push(
    db.prepare('INSERT INTO drafts (branch, paste_ids, names, created_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(draft.branch, JSON.stringify(draft.used.map(p => p.id)), JSON.stringify(draft.names), now),
    db.prepare(`UPDATE pastes SET draft_id = (SELECT id FROM drafts WHERE branch = ?2) WHERE draft_id IS NULL AND ${MATCH}`)
      .bind(same(draft.used), draft.branch),
  )
  await db.batch(steps)
}
