export type Paste = { id: number; projectId: string; body: string; createdAt: number; sentCount: number }

const PER_DAY = 200
const ID_LINE = /^[ \t]*<!-- glossary-project: ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) -->[ \t]*$/gm

type Clean = { ok: true; projectId: string; body: string } | { ok: false; error: string }

export function cleanPaste(raw: string): Clean {
  const text = raw.replaceAll('\r\n', '\n')
  const ids = new Set([...text.matchAll(ID_LINE)].map(m => m[1]!))
  const [projectId] = ids
  if (!projectId) return { ok: false, error: 'Add the project ID line from the prompt.' }
  if (ids.size > 1) return { ok: false, error: 'Send one project at a time.' }
  // People often copy the chat around the block too. Keep only the block.
  const block = [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)].map(m => m[1]!).find(b => b.includes(projectId))
  const body = (block ?? text).replace(ID_LINE, '').trim()
  if (!/^\*\*.+\*\*:/m.test(body)) return { ok: false, error: 'No terms found.' }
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
     DO UPDATE SET body = excluded.body, created_at = excluded.created_at, sent_count = 0`,
  ).bind(p.projectId, p.body, now).run()
  return 'saved'
}

const DAY = 86_400_000
/** More than Claude can read in one run, and small enough for the memory of a Worker. */
const MAX_READ = 100

/** Every kept paste, the least often sent first, then the oldest. */
export async function readPastes(db: D1Database): Promise<Paste[]> {
  const { results } = await db.prepare(
    `SELECT id, project_id AS projectId, body, created_at AS createdAt, sent_count AS sentCount
     FROM pastes ORDER BY sent_count, created_at, id LIMIT ?1`,
  ).bind(MAX_READ).all<Paste>()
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

/** Closed without a merge means no, so its names are refused from now on. */
export async function closeDraft(db: D1Database, d: { id: number; names: string }, state: 'merged' | 'closed', closedAt: number) {
  const done = db.prepare('UPDATE drafts SET state = ?2, closed_at = ?3 WHERE id = ?1').bind(d.id, state, closedAt)
  const refuse = db.prepare('INSERT OR IGNORE INTO refused (name_key, refused_at) SELECT value, ?2 FROM json_each(?1)').bind(d.names, closedAt)
  await db.batch(state === 'closed' ? [done, refuse] : [done])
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

/**
 * Counts the sent pastes, and saves the draft if there is one.
 * A visitor can replace a paste while Claude reads the old one. The time shows that, and the new text stays new.
 */
export async function saveRun(db: D1Database, sent: Paste[], now: number, draft?: { branch: string; used: Paste[]; names: string[] }) {
  const same = (list: Paste[]) => JSON.stringify(list.map(p => [p.id, p.createdAt]))
  const match = `EXISTS (SELECT 1 FROM json_each(?1) j
    WHERE json_extract(j.value, '$[0]') = pastes.id AND json_extract(j.value, '$[1]') = pastes.created_at)`
  const steps = [db.prepare(`UPDATE pastes SET sent_count = sent_count + 1 WHERE ${match}`).bind(same(sent))]
  if (draft) steps.push(
    db.prepare('INSERT INTO drafts (branch, paste_ids, names, created_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(draft.branch, JSON.stringify(draft.used.map(p => p.id)), JSON.stringify(draft.names), now),
    db.prepare(`UPDATE pastes SET draft_id = (SELECT id FROM drafts WHERE branch = ?2) WHERE draft_id IS NULL AND ${match}`)
      .bind(same(draft.used), draft.branch),
  )
  await db.batch(steps)
}
