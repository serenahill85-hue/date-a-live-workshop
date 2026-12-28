import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveWorkSections } from '../shared/parts.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  provider_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  banned_at INTEGER,
  ban_reason TEXT,
  max_upload_mb INTEGER,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS user_passcodes (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hint TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  digest TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_handoffs (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  pair_hash TEXT,
  oauth_state TEXT UNIQUE,
  binding TEXT,
  code_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS originals (
  id INTEGER PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id),
  label TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  ota_json TEXT,
  is_current INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS original_parts (
  id INTEGER PRIMARY KEY,
  original_id INTEGER NOT NULL REFERENCES originals(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  alt_key TEXT,
  name TEXT NOT NULL,
  category TEXT,
  ord INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL,
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  code_flag TEXT NOT NULL DEFAULT 'none',
  UNIQUE (original_id, kind, key)
);

CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id),
  author_id TEXT NOT NULL REFERENCES users(id),
  section TEXT NOT NULL,
  sections TEXT NOT NULL DEFAULT '',
  category TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  intro TEXT NOT NULL DEFAULT '',
  cover TEXT,
  wb_mode TEXT NOT NULL DEFAULT 'merge',
  book_name TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  removed_reason TEXT,
  current_version_id INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  like_count INTEGER NOT NULL DEFAULT 0,
  download_count INTEGER NOT NULL DEFAULT 0,
  code_flag TEXT NOT NULL DEFAULT 'none',
  ops TEXT NOT NULL DEFAULT '',
  kinds TEXT NOT NULL DEFAULT '',
  part_count INTEGER NOT NULL DEFAULT 0,
  preview TEXT NOT NULL DEFAULT '[]',
  version_no INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS works_list ON works(card_id, status, section, category);
CREATE INDEX IF NOT EXISTS works_author ON works(author_id);

CREATE TABLE IF NOT EXISTS work_versions (
  id INTEGER PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  original_id INTEGER REFERENCES originals(id),
  created_at INTEGER NOT NULL,
  UNIQUE (work_id, version_no)
);

CREATE TABLE IF NOT EXISTS parts (
  id INTEGER PRIMARY KEY,
  version_id INTEGER NOT NULL REFERENCES work_versions(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  kind TEXT NOT NULL,
  op TEXT NOT NULL,
  target_key TEXT,
  target_alt TEXT,
  target_name TEXT,
  target_hash TEXT,
  name TEXT NOT NULL,
  data TEXT,
  hash TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  code_flag TEXT NOT NULL DEFAULT 'none',
  remote_urls TEXT NOT NULL DEFAULT '[]',
  brief TEXT
);
CREATE INDEX IF NOT EXISTS parts_version ON parts(version_id);

CREATE TABLE IF NOT EXISTS likes (
  user_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, work_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS likes_work ON likes(work_id);

CREATE TABLE IF NOT EXISTS download_dedup (
  actor_key TEXT NOT NULL,
  work_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (actor_key, work_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  work_id TEXT,
  reporter_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  note TEXT NOT NULL DEFAULT '',
  handled_by TEXT,
  handled_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS works_fts USING fts5(
  work_id UNINDEXED, title, summary, intro, author, parts,
  tokenize = 'trigram'
);
`;

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // 新库与升级库走同一路径，只给老账号和作品补充缺失字段，不重建用户或会话。
  const addColumn = (table, field, type) => {
    if (db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === field)) return false;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${field} ${type}`);
    return true;
  };
  tx(db, () => {
    addColumn('originals', 'ota_json', 'TEXT');
    addColumn('users', 'custom_name', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('login_handoffs', 'bind_provider_hash', 'TEXT');
    addColumn('works', 'tags', "TEXT NOT NULL DEFAULT '[]'");
    addColumn('works', 'featured_at', 'INTEGER');
    if (addColumn('works', 'rating', "TEXT NOT NULL DEFAULT 'safe'")) {
      // 旧作品的预览只有前六件，分级必须看整个当前版本。
      const update = db.prepare('UPDATE works SET section = ?, sections = ?, rating = ? WHERE id = ?');
      const read = db.prepare(`SELECT kind, json_extract(data, '$.rating') AS rating
        FROM parts WHERE version_id = ? AND kind = 'cg'`);
      for (const row of db.prepare('SELECT id, kinds, current_version_id FROM works').all()) {
        const { section, sections } = resolveWorkSections(row.kinds.split(',').map(kind => ({ kind })));
        const ratings = read.all(row.current_version_id).map(p => p.rating);
        update.run(section, sections.join(','), highestRating(ratings), row.id);
      }
    }
  });
  return db;
}

export const highestRating = ratings => ratings.includes('nsfw') ? 'nsfw' : ratings.includes('ecchi') ? 'ecchi' : 'safe';

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function audit(db, actorId, action, target = null, detail = '') {
  db.prepare('INSERT INTO audit (actor_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)').run(
    actorId,
    action,
    target,
    String(detail).slice(0, 500),
    Date.now(),
  );
}

export const DEFAULT_UPLOAD_META = 'default_max_upload_mb';

export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

export function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

export function defaultUploadMb(db, config) {
  const ceiling = config?.maxUploadCeilingMb ?? 200;
  const fallback = config?.defaultMaxUploadMb ?? 20;
  const raw = getMeta(db, DEFAULT_UPLOAD_META);
  const n = raw == null ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= ceiling ? n : fallback;
}

export function effectiveUploadMb(db, config, user, defMb = defaultUploadMb(db, config)) {
  const ceiling = config?.maxUploadCeilingMb ?? 200;
  const custom = user?.max_upload_mb;
  if (Number.isInteger(custom) && custom >= 1) return Math.min(ceiling, custom);
  return defMb;
}
