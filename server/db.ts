import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_ALLOWED_DOMAINS = [
  'asiastreampro.com',
  'voe.sx',
  'youtube.com',
  'streamcash.to',
  'mixdrop.ag',
  'byseraguci.com',
];

const resolvedDbPath = process.env.DB_PATH?.trim()
  ? path.resolve(process.env.DB_PATH.trim())
  : path.resolve(__dirname, '..', 'data', 'cinearchive.db');

fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });

export const db = new DatabaseSync(resolvedDbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    handle TEXT NOT NULL,
    handle_lower TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('submitter', 'approved_submitter', 'moderator', 'admin')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS link_settings (
    id TEXT PRIMARY KEY,
    allowed_domains TEXT NOT NULL,
    max_links_per_title INTEGER NOT NULL,
    max_links_per_user INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS submitted_titles (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK(media_type IN ('movie', 'tv')),
    release_year INTEGER NOT NULL,
    genre TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    poster_url TEXT NOT NULL DEFAULT '',
    creator_or_network TEXT NOT NULL DEFAULT '',
    source_api TEXT NOT NULL DEFAULT 'community',
    external_id TEXT NOT NULL DEFAULT '',
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS media_links (
    id TEXT PRIMARY KEY,
    media_key TEXT NOT NULL,
    media_title TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK(media_type IN ('movie', 'tv')),
    media_poster_url TEXT NOT NULL DEFAULT '',
    media_year INTEGER NOT NULL,
    season_number INTEGER DEFAULT NULL,
    episode_number INTEGER DEFAULT NULL,
    episode_title TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    domain TEXT NOT NULL,
    link_type TEXT NOT NULL CHECK(link_type IN ('stream', 'trailer', 'official', 'review', 'archive')),
    label TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    verification_status TEXT NOT NULL CHECK(verification_status IN ('pending', 'verified', 'rejected')),
    verified_by TEXT NOT NULL DEFAULT '',
    verified_by_name TEXT NOT NULL DEFAULT '',
    moderation_note TEXT NOT NULL DEFAULT '',
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    click_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_media_links_media_key ON media_links(media_key);
  CREATE INDEX IF NOT EXISTS idx_media_links_author_id ON media_links(author_id);

  CREATE TABLE IF NOT EXISTS link_votes (
    id TEXT PRIMARY KEY,
    link_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(link_id, author_id)
  );

  CREATE INDEX IF NOT EXISTS idx_link_votes_link_id ON link_votes(link_id);

  CREATE TABLE IF NOT EXISTS ad_slots (
    id TEXT PRIMARY KEY,
    image_url TEXT NOT NULL DEFAULT '',
    target_url TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    subtitle TEXT NOT NULL DEFAULT '',
    cta_label TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  INSERT OR IGNORE INTO ad_slots (
    id, image_url, target_url, title, subtitle, cta_label, updated_by, updated_at
  ) VALUES ('hero_top_right', '', '', '', '', '', 'system', 0);

  INSERT OR IGNORE INTO ad_slots (
    id, image_url, target_url, title, subtitle, cta_label, updated_by, updated_at
  ) VALUES ('modal_320x100', '', '', '', '', '', 'system', 0);

  INSERT OR IGNORE INTO ad_slots (
    id, image_url, target_url, title, subtitle, cta_label, updated_by, updated_at
  ) VALUES ('livetv_728x90', '', '', '', '', '', 'system', 0);

  CREATE TABLE IF NOT EXISTS link_reports (
    id TEXT PRIMARY KEY,
    link_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    reporter_id TEXT NOT NULL DEFAULT '',
    reporter_name TEXT NOT NULL DEFAULT 'Guest',
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_link_reports_link_id ON link_reports(link_id);

  CREATE TABLE IF NOT EXISTS tvmaze_catalog (
    media_key TEXT PRIMARY KEY,
    external_id TEXT NOT NULL,
    title TEXT NOT NULL,
    title_lower TEXT NOT NULL,
    release_year INTEGER NOT NULL,
    genre TEXT NOT NULL,
    genres_json TEXT NOT NULL,
    rating REAL DEFAULT NULL,
    runtime_minutes INTEGER DEFAULT NULL,
    creator_or_network TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    poster_url TEXT NOT NULL DEFAULT '',
    external_url TEXT NOT NULL DEFAULT '',
    weight INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tvmaze_catalog_title_lower ON tvmaze_catalog(title_lower);
  CREATE INDEX IF NOT EXISTS idx_tvmaze_catalog_rank ON tvmaze_catalog(weight DESC, rating DESC);
  CREATE INDEX IF NOT EXISTS idx_tvmaze_catalog_year ON tvmaze_catalog(release_year DESC, weight DESC);
  CREATE INDEX IF NOT EXISTS idx_tvmaze_catalog_genre ON tvmaze_catalog(genre);

  CREATE TABLE IF NOT EXISTS tvmaze_sync_state (
    id TEXT PRIMARY KEY,
    next_page INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER NOT NULL DEFAULT 0
  );

  INSERT OR IGNORE INTO tvmaze_sync_state (id, next_page, completed, last_synced_at)
  VALUES ('global', 0, 0, 0);

  CREATE TABLE IF NOT EXISTS tmdb_movie_catalog (
    media_key TEXT PRIMARY KEY,
    external_id TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    title_lower TEXT NOT NULL,
    release_year INTEGER NOT NULL,
    genre TEXT NOT NULL,
    genres_json TEXT NOT NULL,
    rating REAL DEFAULT NULL,
    runtime_minutes INTEGER DEFAULT NULL,
    creator_or_network TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    poster_url TEXT NOT NULL DEFAULT '',
    external_url TEXT NOT NULL DEFAULT '',
    popularity REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tmdb_movie_title_lower ON tmdb_movie_catalog(title_lower);
  CREATE INDEX IF NOT EXISTS idx_tmdb_movie_rank ON tmdb_movie_catalog(popularity DESC, rating DESC);
  CREATE INDEX IF NOT EXISTS idx_tmdb_movie_year ON tmdb_movie_catalog(release_year DESC, popularity DESC);
  CREATE INDEX IF NOT EXISTS idx_tmdb_movie_genre ON tmdb_movie_catalog(genre);

  CREATE TABLE IF NOT EXISTS tmdb_sync_state (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL DEFAULT 'popular',
    current_year INTEGER NOT NULL DEFAULT 2026,
    next_page INTEGER NOT NULL DEFAULT 1,
    completed INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER NOT NULL DEFAULT 0
  );

  INSERT OR IGNORE INTO tmdb_sync_state (id, mode, current_year, next_page, completed, last_synced_at)
  VALUES ('global', 'popular', 2026, 1, 0, 0);

  CREATE TABLE IF NOT EXISTS site_branding (
    id TEXT PRIMARY KEY,
    site_title TEXT NOT NULL,
    site_logo_url TEXT NOT NULL DEFAULT '/src/assets/images/site_logo.jpg',
    hero_eyebrow TEXT NOT NULL,
    hero_headline TEXT NOT NULL,
    hero_description TEXT NOT NULL,
    footer_text TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT 'system',
    updated_at INTEGER NOT NULL DEFAULT 0
  );
`);

const siteBrandingCols = db
  .prepare("PRAGMA table_info('site_branding')")
  .all() as Array<{ name?: string }>;
if (!siteBrandingCols.some((c) => c.name === 'site_logo_url')) {
  db.exec(
    "ALTER TABLE site_branding ADD COLUMN site_logo_url TEXT NOT NULL DEFAULT '/src/assets/images/site_logo.jpg'"
  );
}

db.exec(`
  INSERT OR IGNORE INTO site_branding (
    id, site_title, site_logo_url, hero_eyebrow, hero_headline, hero_description, footer_text, updated_by, updated_at
  ) VALUES (
    'global',
    'CineArchive',
    '/src/assets/images/site_logo.jpg',
    'Film & Television Screening Index',
    'Cinema and television, linked by viewers.',
    'Browse feature films and television series, track live TV episode countdowns, and submit verified links from approved platforms.',
    'Catalog powered by TMDB & TVMaze APIs',
    'system',
    0
  );

  CREATE TABLE IF NOT EXISTS live_tv_channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    stream_url TEXT NOT NULL,
    stream_format TEXT NOT NULL DEFAULT 'auto' CHECK(stream_format IN ('auto', 'hls', 'mpegts')),
    category TEXT NOT NULL DEFAULT 'General',
    logo_url TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_live_tv_channels_order ON live_tv_channels(sort_order ASC, created_at DESC);

  CREATE TABLE IF NOT EXISTS forum_threads (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL CHECK(category IN ('General', 'TV', 'Movies', 'Live TV')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_handle TEXT NOT NULL,
    author_role TEXT NOT NULL DEFAULT 'submitter',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_locked INTEGER NOT NULL DEFAULT 0,
    reply_count INTEGER NOT NULL DEFAULT 0,
    last_activity_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_forum_threads_order ON forum_threads(is_pinned DESC, last_activity_at DESC);
  CREATE INDEX IF NOT EXISTS idx_forum_threads_category ON forum_threads(category, is_pinned DESC, last_activity_at DESC);

  CREATE TABLE IF NOT EXISTS forum_replies (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    body TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_handle TEXT NOT NULL,
    author_role TEXT NOT NULL DEFAULT 'submitter',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_forum_replies_thread ON forum_replies(thread_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS team_messages (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_handle TEXT NOT NULL,
    author_role TEXT NOT NULL CHECK(author_role IN ('approved_submitter', 'moderator', 'admin')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_team_messages_created_at ON team_messages(created_at DESC);

  CREATE TABLE IF NOT EXISTS member_chat_messages (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_handle TEXT NOT NULL,
    author_role TEXT NOT NULL DEFAULT 'submitter',
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_member_chat_created_at ON member_chat_messages(created_at DESC);
`);

// Safe schema migration for pre-existing SQLite databases
const usersTableMeta = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
  .get() as { sql?: string } | undefined;
if (usersTableMeta?.sql && !usersTableMeta.sql.includes('approved_submitter')) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        handle TEXT NOT NULL,
        handle_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('submitter', 'approved_submitter', 'moderator', 'admin')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO users_new (id, handle, handle_lower, password_hash, role, created_at, updated_at)
      SELECT id, handle, handle_lower, password_hash, role, created_at, updated_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
    `);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

const linkReportsTableMeta = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'link_reports'")
  .get() as { sql?: string } | undefined;
if (
  linkReportsTableMeta?.sql &&
  (linkReportsTableMeta.sql.includes('CHECK(') ||
    linkReportsTableMeta.sql.includes('UNIQUE('))
) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE link_reports_new (
        id TEXT PRIMARY KEY,
        link_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        reporter_id TEXT NOT NULL DEFAULT '',
        reporter_name TEXT NOT NULL DEFAULT 'Guest',
        created_at INTEGER NOT NULL
      );
      INSERT INTO link_reports_new (id, link_id, reason, details, reporter_id, reporter_name, created_at)
      SELECT id, link_id, reason, details, reporter_id, reporter_name, created_at FROM link_reports;
      DROP TABLE link_reports;
      ALTER TABLE link_reports_new RENAME TO link_reports;
      CREATE INDEX IF NOT EXISTS idx_link_reports_link_id ON link_reports(link_id);
    `);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

const mediaLinksCols = new Set(
  (
    db.prepare('PRAGMA table_info(media_links)').all() as Array<{ name: string }>
  ).map((c) => c.name)
);
if (!mediaLinksCols.has('season_number')) {
  db.exec('ALTER TABLE media_links ADD COLUMN season_number INTEGER DEFAULT NULL');
}
if (!mediaLinksCols.has('episode_number')) {
  db.exec('ALTER TABLE media_links ADD COLUMN episode_number INTEGER DEFAULT NULL');
}
if (!mediaLinksCols.has('episode_title')) {
  db.exec("ALTER TABLE media_links ADD COLUMN episode_title TEXT NOT NULL DEFAULT ''");
}
if (!mediaLinksCols.has('click_count')) {
  db.exec('ALTER TABLE media_links ADD COLUMN click_count INTEGER NOT NULL DEFAULT 0');
}
db.exec(
  'CREATE INDEX IF NOT EXISTS idx_media_links_season_ep ON media_links(media_key, season_number, episode_number)'
);

const now = Date.now();
db.prepare(
  `INSERT OR IGNORE INTO link_settings (id, allowed_domains, max_links_per_title, max_links_per_user, updated_by, updated_at)
   VALUES (?, ?, ?, ?, ?, ?)`
).run(
  'global',
  JSON.stringify(DEFAULT_ALLOWED_DOMAINS),
  5,
  15,
  'system',
  now
);

db.prepare(
  `UPDATE link_settings
   SET allowed_domains = ?, updated_at = ?
   WHERE id = 'global' AND updated_by = 'system'`
).run(JSON.stringify(DEFAULT_ALLOWED_DOMAINS), now);

export function withImmediateTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already aborted
    }
    throw err;
  }
}

export function getDbPath(): string {
  return resolvedDbPath;
}
