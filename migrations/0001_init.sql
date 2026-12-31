CREATE TABLE pastes (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  draft_id INTEGER
);
CREATE UNIQUE INDEX one_waiting ON pastes(project_id) WHERE draft_id IS NULL;

CREATE TABLE drafts (
  id INTEGER PRIMARY KEY,
  branch TEXT NOT NULL UNIQUE,
  paste_ids TEXT NOT NULL,
  names TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',
  closed_at INTEGER
);

CREATE TABLE refused (name_key TEXT PRIMARY KEY, refused_at INTEGER NOT NULL);

CREATE TABLE daily (day TEXT PRIMARY KEY, n INTEGER NOT NULL);
