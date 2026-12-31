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
