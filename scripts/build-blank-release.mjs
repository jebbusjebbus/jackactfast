import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DEFAULT_ALLOWED_DOMAINS = [
  'asiastreampro.com',
  'voe.sx',
  'youtube.com',
  'streamcash.to',
  'mixdrop.ag',
  'byseraguci.com',
];

const sourceDbPath = process.env.DB_PATH?.trim()
  ? path.resolve(process.env.DB_PATH.trim())
  : path.resolve(ROOT_DIR, 'data', 'cinearchive.db');

const releaseRoot = path.resolve(ROOT_DIR, 'release');
const targetDir = path.resolve(releaseRoot, 'cinearchive-template');
const targetDataDir = path.resolve(targetDir, 'data');
const targetDbPath = path.resolve(targetDataDir, 'cinearchive.db');
const archivePath = path.resolve(releaseRoot, 'cinearchive-template.tar.gz');

const FILES_TO_COPY = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'eslint.config.js',
  'index.html',
  'install-guide.html',
  'metadata.json',
  'server.ts',
  '.env.example',
  '.gitignore',
];

const DIRS_TO_COPY = ['src', 'server'];

function quoteSqlitePath(filePath) {
  return `'${filePath.replace(/'/g, "''")}'`;
}

if (!fs.existsSync(sourceDbPath)) {
  console.error(`Source SQLite database not found at: ${sourceDbPath}`);
  process.exit(1);
}

fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDataDir, { recursive: true });

for (const relFile of FILES_TO_COPY) {
  const src = path.resolve(ROOT_DIR, relFile);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.resolve(targetDir, relFile));
  }
}

for (const relDir of DIRS_TO_COPY) {
  const src = path.resolve(ROOT_DIR, relDir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.resolve(targetDir, relDir), { recursive: true });
  }
}

// Safely snapshot the live SQLite database (including WAL changes) without altering it
const sourceDb = new DatabaseSync(sourceDbPath);
try {
  sourceDb.exec('PRAGMA busy_timeout = 5000;');
  sourceDb.exec(`VACUUM INTO ${quoteSqlitePath(targetDbPath)};`);
} finally {
  sourceDb.close();
}

// Scrub all user, content, secret, and configuration tables on the template copy ONLY,
// preserving ONLY tmdb_movie_catalog, tmdb_sync_state, tvmaze_catalog, and tvmaze_sync_state.
const templateDb = new DatabaseSync(targetDbPath);
let summary;
try {
  templateDb.exec('PRAGMA busy_timeout = 5000;');
  templateDb.exec('BEGIN IMMEDIATE;');
  try {
    const tablesToClear = [
      'users',
      'submitted_titles',
      'media_links',
      'link_votes',
      'link_reports',
      'live_tv_channels',
      'forum_threads',
      'forum_replies',
      'team_messages',
      'member_chat_messages',
    ];

    for (const table of tablesToClear) {
      const exists = templateDb
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
        .get(table);
      if (exists) {
        templateDb.exec(`DELETE FROM "${table}";`);
      }
    }

    templateDb.exec(`
      UPDATE ad_slots
      SET image_url = '',
          target_url = '',
          title = '',
          subtitle = '',
          cta_label = '',
          updated_by = 'system',
          updated_at = 0;

      UPDATE site_branding
      SET site_title = 'CineArchive',
          site_logo_url = '/src/assets/images/site_logo.jpg',
          hero_eyebrow = 'Film & Television Screening Index',
          hero_headline = 'Cinema and television, linked by viewers.',
          hero_description = 'Browse feature films and television series, track live TV episode countdowns, and submit verified links from approved platforms.',
          footer_text = 'Catalog powered by TMDB & TVMaze APIs',
          updated_by = 'system',
          updated_at = 0
      WHERE id = 'global';
    `);

    templateDb
      .prepare(
        `UPDATE link_settings
         SET allowed_domains = ?,
             max_links_per_title = 5,
             max_links_per_user = 15,
             updated_by = 'system',
             updated_at = 0
         WHERE id = 'global'`
      )
      .run(JSON.stringify(DEFAULT_ALLOWED_DOMAINS));

    templateDb.exec('COMMIT;');
  } catch (err) {
    try {
      templateDb.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }

  // Compact into a single standalone SQLite file with no WAL/SHM sidecar files or deleted pages
  templateDb.exec('PRAGMA journal_mode = DELETE;');
  templateDb.exec('VACUUM;');

  const count = (table) => {
    const row = templateDb.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get();
    return Number(row?.c ?? 0);
  };

  summary = {
    movies: count('tmdb_movie_catalog'),
    tvShows: count('tvmaze_catalog'),
    users: count('users'),
    links: count('media_links'),
    forumThreads: count('forum_threads'),
    teamMessages: count('team_messages'),
    memberChat: count('member_chat_messages'),
    liveTvChannels: count('live_tv_channels'),
  };
} finally {
  templateDb.close();
}

// Ensure no .env secrets or WAL/SHM sidecar files slipped into the template directory
for (const sidecar of [
  path.resolve(targetDir, '.env'),
  `${targetDbPath}-wal`,
  `${targetDbPath}-shm`,
]) {
  if (fs.existsSync(sidecar)) {
    fs.rmSync(sidecar, { force: true });
  }
}

let archiveCreated = false;
try {
  if (fs.existsSync(archivePath)) {
    fs.rmSync(archivePath, { force: true });
  }
  execFileSync('tar', ['-czf', archivePath, '-C', releaseRoot, 'cinearchive-template']);
  archiveCreated = true;
} catch {
  archiveCreated = false;
}

console.log('\nBlank template install package created successfully!');
console.log(`- Folder: ${targetDir}`);
if (archiveCreated) {
  console.log(`- Archive: ${archivePath}`);
}
console.log('- Catalog preserved:', `${summary.movies} movies, ${summary.tvShows} TV shows`);
console.log(
  '- Cleared tables:',
  `users=${summary.users}, links=${summary.links}, forumThreads=${summary.forumThreads}, teamMessages=${summary.teamMessages}, memberChat=${summary.memberChat}, liveTv=${summary.liveTvChannels}`
);
console.log('- Secrets removed: .env excluded (only .env.example included)\n');
