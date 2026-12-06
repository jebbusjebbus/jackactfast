import express, { type Request, type Response } from 'express';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  db,
  DEFAULT_ALLOWED_DOMAINS,
  getDbPath,
  withImmediateTransaction,
} from './server/db.ts';
import {
  createSessionToken,
  hashPassword,
  isEnvPasscodeConfigured,
  verifyAdminPasscode,
  verifyPassword,
  verifySessionToken,
} from './server/auth.ts';
import {
  derivePlatformLabelFromDomain,
  FIELD_LIMITS,
  generateId,
  normalizeDomainEntry,
  sanitizeText,
  VALID_QUALITY_NOTES,
  validateAllowedLinkUrl,
  validateHandle,
  validateLiveStreamFormat,
  validateLiveStreamUrl,
  validateMediaKey,
  validateOptionalLogoUrl,
  validateOptionalPosterUrl,
  validateSafeHttpUrl,
} from './server/validation.ts';

dotenv.config();
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

type MemberRole = 'submitter' | 'approved_submitter' | 'moderator' | 'admin';
type LinkCategory = 'stream' | 'trailer' | 'official' | 'review' | 'archive';
type VerificationStatus = 'pending' | 'verified' | 'rejected';

interface AuthUser {
  uid: string;
  handle: string;
  role: MemberRole;
}

const VALID_ROLES = new Set<MemberRole>([
  'submitter',
  'approved_submitter',
  'moderator',
  'admin',
]);
const VALID_LINK_TYPES = new Set<LinkCategory>([
  'stream',
  'trailer',
  'official',
  'review',
  'archive',
]);
const VALID_STATUSES = new Set<VerificationStatus>([
  'pending',
  'verified',
  'rejected',
]);

const reportIpTimestamps = new Map<string, number[]>();
const guestLinkCooldown = new Map<string, number>();

interface CatalogItem {
  mediaKey: string;
  externalId: string;
  sourceApi: 'tvmaze' | 'tmdb';
  mediaType: 'movie' | 'tv';
  title: string;
  releaseYear: number;
  genre: string;
  genres: string[];
  rating: number | null;
  runtimeMinutes: number | null;
  creatorOrNetwork: string;
  description: string;
  posterUrl: string;
  externalUrl: string;
  previewUrl: string;
}

interface CacheEntry {
  items: CatalogItem[];
  fetchedAt: number;
  sources: string[];
}

const CATALOG_CACHE_TTL_MS = 15 * 60 * 1000;
let catalogCache: CacheEntry | null = null;
const searchCache = new Map<string, CacheEntry>();

interface TvEpisodeItem {
  id: number;
  season: number;
  number: number;
  name: string;
  airdate: string;
  runtime: number | null;
}

interface TvSeasonGroup {
  seasonNumber: number;
  episodes: TvEpisodeItem[];
}

const tvEpisodesCache = new Map<
  string,
  { seasons: TvSeasonGroup[]; fetchedAt: number }
>();

interface TvCountdownItem {
  episodeId: number;
  episodeName: string;
  season: number;
  number: number;
  airdate: string;
  airtime: string;
  airstamp: string;
  runtime: number | null;
  sourceType: 'tv' | 'web';
  channelName: string;
  countryCode: string;
  language: string;
  weight: number;
  episodeUrl: string;
  show: CatalogItem;
}

const COUNTDOWN_CACHE_TTL_MS = 10 * 60 * 1000;
let countdownCache: { items: TvCountdownItem[]; fetchedAt: number } | null = null;

const TMDB_GENRE_MAP: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Sci-Fi',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
  10759: 'Action & Adventure',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
};

function getTmdbCredential(): { type: 'bearer' | 'key'; value: string } | null {
  const token = (process.env.TMDB_ACCESS_TOKEN || '').trim();
  if (token) {
    return { type: 'bearer', value: token };
  }
  const key = (process.env.TMDB_API_KEY || '').trim();
  if (!key) return null;
  if (key.startsWith('eyJ') || key.length > 48) {
    return { type: 'bearer', value: key };
  }
  return { type: 'key', value: key };
}

function isTmdbConfigured(): boolean {
  return getTmdbCredential() !== null;
}

function tmdbSingleHttpsGet(
  targetUrl: string,
  headers: Record<string, string>,
  timeoutMs: number,
  family: 4 | undefined
): Promise<{ status: number; retryAfterSec: number; body: string }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      reject(new Error('Invalid TMDB URL.'));
      return;
    }

    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'api.themoviedb.org') {
      reject(new Error('Blocked non-TMDB upstream URL.'));
      return;
    }

    const req = https.get(
      parsed,
      {
        family,
        timeout: timeoutMs,
        headers: {
          ...headers,
          Accept: 'application/json',
          'User-Agent': 'CineArchive/1.0 (+https://github.com/jebbusjebbus/jackactfast)',
          Connection: 'close',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const rawRetry = Number(res.headers['retry-after'] ?? 0);
        const retryAfterSec =
          Number.isFinite(rawRetry) && rawRetry > 0 ? Math.min(30, rawRetry) : 0;

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxBytes = 8 * 1024 * 1024;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            req.destroy(new Error('TMDB response exceeded maximum size.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status,
            retryAfterSec,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => reject(err));
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`TMDB request timed out after ${Math.round(timeoutMs / 1000)}s`));
    });
    req.on('error', (err) => reject(err));
  });
}

async function tmdbFetchRaw<T>(
  pathWithQuery: string,
  timeoutMs = 15000
): Promise<{ status: number; retryAfterSec: number; data: T | null }> {
  const cred = getTmdbCredential();
  if (!cred) {
    throw new Error('TMDB API key is not configured.');
  }

  const url = new URL(`https://api.themoviedb.org/3${pathWithQuery}`);
  const headers: Record<string, string> = {};
  if (cred.type === 'bearer') {
    headers.Authorization = `Bearer ${cred.value}`;
  } else {
    url.searchParams.set('api_key', cred.value);
  }

  let result: { status: number; retryAfterSec: number; body: string };
  try {
    result = await tmdbSingleHttpsGet(url.toString(), headers, timeoutMs, 4);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENETUNREACH' || code === 'EADDRNOTAVAIL') {
      result = await tmdbSingleHttpsGet(url.toString(), headers, timeoutMs, undefined);
    } else {
      const detail = code ? `${code}: ${(err as Error).message}` : (err as Error)?.message || 'Network error';
      throw new Error(`TMDB connection failed (${detail})`);
    }
  }

  if (result.status === 404 || result.status === 429) {
    return { status: result.status, retryAfterSec: result.retryAfterSec, data: null };
  }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`TMDB API returned HTTP ${result.status}`);
  }
  return {
    status: result.status,
    retryAfterSec: 0,
    data: JSON.parse(result.body) as T,
  };
}

async function tmdbFetch<T>(pathWithQuery: string): Promise<T> {
  const res = await tmdbFetchRaw<T>(pathWithQuery, 10000);
  if (res.status < 200 || res.status >= 300 || res.data === null) {
    throw new Error(`TMDB API returned ${res.status}`);
  }
  return res.data;
}

function formatTmdbPoster(posterPath: unknown): string {
  if (typeof posterPath !== 'string' || !posterPath.startsWith('/')) return '';
  return `https://image.tmdb.org/t/p/w500${posterPath}`;
}

async function fetchTmdbSearch(
  term: string,
  mediaTypeFilter: 'all' | 'movie' | 'tv'
): Promise<CatalogItem[]> {
  const endpoint =
    mediaTypeFilter === 'movie'
      ? '/search/movie'
      : mediaTypeFilter === 'tv'
        ? '/search/tv'
        : '/search/multi';

  const data = await tmdbFetch<{ results?: Array<Record<string, unknown>> }>(
    `${endpoint}?query=${encodeURIComponent(term)}&include_adult=false&language=en-US&page=1`
  );
  const results = Array.isArray(data?.results) ? data.results : [];
  const items: CatalogItem[] = [];

  for (const r of results) {
    const inferredType =
      mediaTypeFilter === 'movie' || mediaTypeFilter === 'tv'
        ? mediaTypeFilter
        : r.media_type === 'movie' || r.media_type === 'tv'
          ? r.media_type
          : null;
    if (!inferredType) continue;

    const rawId = Number(r.id);
    if (!Number.isInteger(rawId) || rawId <= 0) continue;

    const title =
      typeof r.title === 'string'
        ? r.title.trim()
        : typeof r.name === 'string'
          ? r.name.trim()
          : '';
    if (!title) continue;

    const releaseDate =
      typeof r.release_date === 'string'
        ? r.release_date
        : typeof r.first_air_date === 'string'
          ? r.first_air_date
          : '';
    const releaseYear = parseYear(releaseDate);

    const genreIds = Array.isArray(r.genre_ids) ? r.genre_ids : [];
    const genres = genreIds
      .map((gid) => TMDB_GENRE_MAP[Number(gid)])
      .filter((g): g is string => Boolean(g));
    const finalGenres =
      genres.length > 0
        ? genres.slice(0, 3)
        : [inferredType === 'movie' ? 'Feature Film' : 'Television Series'];

    const overview = typeof r.overview === 'string' ? stripHtml(r.overview) : '';
    const posterUrl = formatTmdbPoster(r.poster_path);
    const voteAvg = typeof r.vote_average === 'number' && r.vote_average > 0
      ? Math.round(r.vote_average * 10) / 10
      : null;

    const externalId = `${inferredType}_${rawId}`;
    items.push({
      mediaKey: `tmdb_${externalId}`,
      externalId,
      sourceApi: 'tmdb',
      mediaType: inferredType,
      title,
      releaseYear,
      genre: finalGenres[0],
      genres: finalGenres,
      rating: voteAvg,
      runtimeMinutes: null,
      creatorOrNetwork: '',
      description: overview || `${title} (${releaseYear}).`,
      posterUrl,
      externalUrl: `https://www.themoviedb.org/${inferredType}/${rawId}`,
      previewUrl: '',
    });

    if (items.length >= 20) break;
  }

  return items;
}

async function fetchTmdbDetails(
  mediaType: 'movie' | 'tv',
  tmdbNumericId: string
): Promise<CatalogItem> {
  if (mediaType === 'movie') {
    const data = await tmdbFetch<Record<string, unknown>>(
      `/movie/${encodeURIComponent(tmdbNumericId)}?append_to_response=credits&language=en-US`
    );
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    const releaseYear = parseYear(
      typeof data.release_date === 'string' ? data.release_date : ''
    );
    const rawGenres = Array.isArray(data.genres)
      ? (data.genres as Array<{ name?: string }>)
          .map((g) => (typeof g?.name === 'string' ? g.name.trim() : ''))
          .filter(Boolean)
      : [];
    const genres = rawGenres.length > 0 ? rawGenres.slice(0, 3) : ['Feature Film'];

    const credits = data.credits as
      | { crew?: Array<{ job?: string; name?: string }> }
      | undefined;
    const directors = Array.isArray(credits?.crew)
      ? credits.crew
          .filter((c) => c?.job === 'Director' && typeof c?.name === 'string')
          .map((c) => c.name!.trim())
          .filter(Boolean)
      : [];
    const creatorOrNetwork = directors.slice(0, 2).join(', ') || 'Cinema Release';

    const runtimeMinutes =
      typeof data.runtime === 'number' && data.runtime > 0
        ? Math.round(data.runtime)
        : null;
    const voteAvg =
      typeof data.vote_average === 'number' && data.vote_average > 0
        ? Math.round(data.vote_average * 10) / 10
        : null;
    const description =
      typeof data.overview === 'string' && data.overview.trim()
        ? stripHtml(data.overview)
        : `${title} (${releaseYear}).`;

    const externalId = `movie_${tmdbNumericId}`;
    return {
      mediaKey: `tmdb_${externalId}`,
      externalId,
      sourceApi: 'tmdb',
      mediaType: 'movie',
      title,
      releaseYear,
      genre: genres[0],
      genres,
      rating: voteAvg,
      runtimeMinutes,
      creatorOrNetwork,
      description,
      posterUrl: formatTmdbPoster(data.poster_path),
      externalUrl: `https://www.themoviedb.org/movie/${tmdbNumericId}`,
      previewUrl: '',
    };
  }

  const data = await tmdbFetch<Record<string, unknown>>(
    `/tv/${encodeURIComponent(tmdbNumericId)}?language=en-US`
  );
  const title = typeof data.name === 'string' ? data.name.trim() : '';
  const releaseYear = parseYear(
    typeof data.first_air_date === 'string' ? data.first_air_date : ''
  );
  const rawGenres = Array.isArray(data.genres)
    ? (data.genres as Array<{ name?: string }>)
        .map((g) => (typeof g?.name === 'string' ? g.name.trim() : ''))
        .filter(Boolean)
    : [];
  const genres = rawGenres.length > 0 ? rawGenres.slice(0, 3) : ['Television Series'];

  const networks = Array.isArray(data.networks)
    ? (data.networks as Array<{ name?: string }>)
        .map((n) => (typeof n?.name === 'string' ? n.name.trim() : ''))
        .filter(Boolean)
    : [];
  const creators = Array.isArray(data.created_by)
    ? (data.created_by as Array<{ name?: string }>)
        .map((c) => (typeof c?.name === 'string' ? c.name.trim() : ''))
        .filter(Boolean)
    : [];
  const creatorOrNetwork =
    networks[0] || creators.slice(0, 2).join(', ') || 'Television Series';

  const runTimes = Array.isArray(data.episode_run_time)
    ? data.episode_run_time.filter((n): n is number => typeof n === 'number' && n > 0)
    : [];
  const runtimeMinutes = runTimes.length > 0 ? Math.round(runTimes[0]) : null;
  const voteAvg =
    typeof data.vote_average === 'number' && data.vote_average > 0
      ? Math.round(data.vote_average * 10) / 10
      : null;
  const description =
    typeof data.overview === 'string' && data.overview.trim()
      ? stripHtml(data.overview)
      : `${title} (${releaseYear}).`;

  const externalId = `tv_${tmdbNumericId}`;
  return {
    mediaKey: `tmdb_${externalId}`,
    externalId,
    sourceApi: 'tmdb',
    mediaType: 'tv',
    title,
    releaseYear,
    genre: genres[0],
    genres,
    rating: voteAvg,
    runtimeMinutes,
    creatorOrNetwork,
    description,
    posterUrl: formatTmdbPoster(data.poster_path),
    externalUrl: `https://www.themoviedb.org/tv/${tmdbNumericId}`,
    previewUrl: '',
  };
}

async function fetchTmdbTvEpisodes(tmdbNumericId: string): Promise<TvSeasonGroup[]> {
  const showData = await tmdbFetch<{
    seasons?: Array<{ season_number?: number }>;
  }>(`/tv/${encodeURIComponent(tmdbNumericId)}?language=en-US`);

  const seasonNumbers = (Array.isArray(showData.seasons) ? showData.seasons : [])
    .map((s) => Number(s?.season_number))
    .filter((n) => Number.isInteger(n) && n >= 1)
    .sort((a, b) => a - b)
    .slice(0, 30);

  const seasonResponses = await Promise.allSettled(
    seasonNumbers.map((sNum) =>
      tmdbFetch<{
        season_number?: number;
        episodes?: Array<{
          id?: number;
          episode_number?: number;
          name?: string;
          air_date?: string;
          runtime?: number | null;
        }>;
      }>(`/tv/${encodeURIComponent(tmdbNumericId)}/season/${sNum}?language=en-US`)
    )
  );

  const groups: TvSeasonGroup[] = [];
  for (let i = 0; i < seasonResponses.length; i++) {
    const res = seasonResponses[i];
    if (res.status !== 'fulfilled') continue;
    const sNum = Number(res.value?.season_number ?? seasonNumbers[i]);
    const rawEps = Array.isArray(res.value?.episodes) ? res.value.episodes : [];
    const episodes: TvEpisodeItem[] = rawEps
      .map((ep) => {
        const epNum = Number(ep?.episode_number);
        const epId = Number(ep?.id);
        if (!Number.isInteger(epNum) || epNum < 1) return null;
        return {
          id: Number.isFinite(epId) ? epId : sNum * 10000 + epNum,
          season: sNum,
          number: epNum,
          name:
            typeof ep?.name === 'string' && ep.name.trim()
              ? stripHtml(ep.name).slice(0, 120)
              : `Episode ${epNum}`,
          airdate: typeof ep?.air_date === 'string' ? ep.air_date : '',
          runtime: typeof ep?.runtime === 'number' ? ep.runtime : null,
        };
      })
      .filter((ep): ep is TvEpisodeItem => ep !== null)
      .sort((a, b) => a.number - b.number);

    groups.push({ seasonNumber: sNum, episodes });
  }

  return groups.sort((a, b) => a.seasonNumber - b.seasonNumber);
}

interface TmdbDiscoverMovie {
  id?: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  genre_ids?: number[];
  overview?: string;
  poster_path?: string | null;
  vote_average?: number;
  popularity?: number;
}

function formatTmdbMovieCatalogRow(row: Record<string, unknown>): CatalogItem {
  let genres: string[] = ['Feature Film'];
  if (typeof row.genres_json === 'string') {
    try {
      const parsed = JSON.parse(row.genres_json) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        genres = parsed.filter((g): g is string => typeof g === 'string' && g.length > 0);
      }
    } catch {
      // Fallback to single genre
    }
  }
  const genre = String(row.genre || genres[0] || 'Feature Film');
  return {
    mediaKey: String(row.media_key),
    externalId: String(row.external_id),
    sourceApi: 'tmdb',
    mediaType: 'movie',
    title: String(row.title),
    releaseYear: Number(row.release_year || 2024),
    genre,
    genres: genres.length > 0 ? genres : [genre],
    rating: typeof row.rating === 'number' ? row.rating : null,
    runtimeMinutes: typeof row.runtime_minutes === 'number' ? row.runtime_minutes : null,
    creatorOrNetwork: String(row.creator_or_network || 'Cinema Release'),
    description: String(row.description || ''),
    posterUrl: String(row.poster_url || ''),
    externalUrl: String(row.external_url || ''),
    previewUrl: '',
  };
}

function upsertTmdbCatalogItems(
  entries: Array<{ item: CatalogItem; tmdbId: number; popularity: number }>
): number {
  if (entries.length === 0) return 0;
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO tmdb_movie_catalog (
      media_key, external_id, tmdb_id, title, title_lower, release_year, genre, genres_json,
      rating, runtime_minutes, creator_or_network, description, poster_url, external_url,
      popularity, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(media_key) DO UPDATE SET
      title = excluded.title,
      title_lower = excluded.title_lower,
      release_year = excluded.release_year,
      genre = excluded.genre,
      genres_json = excluded.genres_json,
      rating = excluded.rating,
      runtime_minutes = COALESCE(excluded.runtime_minutes, tmdb_movie_catalog.runtime_minutes),
      creator_or_network = CASE
        WHEN excluded.creator_or_network != '' THEN excluded.creator_or_network
        ELSE tmdb_movie_catalog.creator_or_network
      END,
      description = excluded.description,
      poster_url = excluded.poster_url,
      external_url = excluded.external_url,
      popularity = CASE
        WHEN excluded.popularity > 0 THEN excluded.popularity
        ELSE tmdb_movie_catalog.popularity
      END,
      updated_at = excluded.updated_at
  `);

  let count = 0;
  withImmediateTransaction(() => {
    for (const { item, tmdbId, popularity } of entries) {
      stmt.run(
        item.mediaKey,
        item.externalId,
        tmdbId,
        item.title,
        item.title.toLowerCase(),
        item.releaseYear,
        item.genre,
        JSON.stringify(item.genres),
        item.rating,
        item.runtimeMinutes,
        item.creatorOrNetwork,
        item.description,
        item.posterUrl,
        item.externalUrl,
        popularity,
        now
      );
      count++;
    }
  });
  return count;
}

function normalizeTmdbDiscoverMovies(
  rawMovies: TmdbDiscoverMovie[]
): Array<{ item: CatalogItem; tmdbId: number; popularity: number }> {
  const out: Array<{ item: CatalogItem; tmdbId: number; popularity: number }> = [];
  for (const r of rawMovies) {
    const tmdbId = Number(r?.id);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) continue;
    const title =
      typeof r.title === 'string' && r.title.trim()
        ? r.title.trim()
        : typeof r.original_title === 'string'
          ? r.original_title.trim()
          : '';
    if (!title) continue;

    const releaseYear = parseYear(
      typeof r.release_date === 'string' ? r.release_date : ''
    );
    const genreIds = Array.isArray(r.genre_ids) ? r.genre_ids : [];
    const genres = genreIds
      .map((gid) => TMDB_GENRE_MAP[Number(gid)])
      .filter((g): g is string => Boolean(g));
    const finalGenres =
      genres.length > 0 ? genres.slice(0, 3) : ['Feature Film'];

    const overview = typeof r.overview === 'string' ? stripHtml(r.overview) : '';
    const posterUrl = formatTmdbPoster(r.poster_path);
    const rating =
      typeof r.vote_average === 'number' && r.vote_average > 0
        ? Math.round(r.vote_average * 10) / 10
        : null;
    const popularity =
      typeof r.popularity === 'number' && Number.isFinite(r.popularity)
        ? Math.round(r.popularity * 100) / 100
        : 0;
    const externalId = `movie_${tmdbId}`;

    out.push({
      tmdbId,
      popularity,
      item: {
        mediaKey: `tmdb_${externalId}`,
        externalId,
        sourceApi: 'tmdb',
        mediaType: 'movie',
        title,
        releaseYear,
        genre: finalGenres[0],
        genres: finalGenres,
        rating,
        runtimeMinutes: null,
        creatorOrNetwork: 'Cinema Release',
        description: overview || `${title} (${releaseYear}).`,
        posterUrl,
        externalUrl: `https://www.themoviedb.org/movie/${tmdbId}`,
        previewUrl: '',
      },
    });
  }
  return out;
}

function getStoredTmdbMovieCount(): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM tmdb_movie_catalog')
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

let cachedTmdbGenres: { genres: string[]; computedAt: number; count: number } | null =
  null;

function getStoredTmdbMovieGenres(): string[] {
  const currentCount = getStoredTmdbMovieCount();
  if (
    cachedTmdbGenres &&
    cachedTmdbGenres.count === currentCount &&
    Date.now() - cachedTmdbGenres.computedAt < 5 * 60 * 1000
  ) {
    return cachedTmdbGenres.genres;
  }
  const rows = db
    .prepare(
      `SELECT DISTINCT j.value AS genre
       FROM tmdb_movie_catalog, json_each(tmdb_movie_catalog.genres_json) AS j
       WHERE j.value != ''
       ORDER BY j.value ASC`
    )
    .all() as Array<{ genre: string }>;
  const genres = rows.map((r) => String(r.genre)).filter(Boolean);
  cachedTmdbGenres = { genres, computedAt: Date.now(), count: currentCount };
  return genres;
}

function queryStoredTmdbMovies(options: {
  offset: number;
  limit: number;
  genre: string;
  sort: 'featured' | 'year' | 'rating' | 'links';
}): { items: CatalogItem[]; totalCount: number } {
  const offset = Math.max(0, Math.floor(options.offset));
  const limit = Math.min(120, Math.max(1, Math.floor(options.limit)));
  const cleanGenre = options.genre.trim();
  const hasGenre = cleanGenre !== '' && cleanGenre !== 'all';

  const countRow = (
    hasGenre
      ? db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM tmdb_movie_catalog
             WHERE EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)`
          )
          .get(cleanGenre)
      : db.prepare('SELECT COUNT(*) AS cnt FROM tmdb_movie_catalog').get()
  ) as { cnt: number };
  const totalCount = Number(countRow?.cnt ?? 0);

  if (totalCount === 0 || offset >= totalCount) {
    return { items: [], totalCount };
  }

  if (options.sort === 'year' || options.sort === 'rating') {
    const orderClause =
      options.sort === 'year'
        ? 'ORDER BY release_year DESC, popularity DESC, COALESCE(rating, 0) DESC, media_key ASC'
        : 'ORDER BY COALESCE(rating, -1) DESC, popularity DESC, release_year DESC, media_key ASC';
    const rows = (
      hasGenre
        ? db
            .prepare(
              `SELECT * FROM tmdb_movie_catalog
               WHERE EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)
               ${orderClause}
               LIMIT ? OFFSET ?`
            )
            .all(cleanGenre, limit, offset)
        : db
            .prepare(
              `SELECT * FROM tmdb_movie_catalog
               ${orderClause}
               LIMIT ? OFFSET ?`
            )
            .all(limit, offset)
    ) as Array<Record<string, unknown>>;
    return { items: rows.map(formatTmdbMovieCatalogRow), totalCount };
  }

  const linkStatsRows = db
    .prepare(
      `SELECT media_key, COUNT(*) AS link_count, MAX(created_at) AS last_link_at
       FROM media_links
       WHERE media_type = 'movie' AND verification_status != 'rejected'
       GROUP BY media_key`
    )
    .all() as Array<{ media_key: string; link_count: number; last_link_at: number }>;

  const statsMap = new Map<string, { linkCount: number; lastLinkAt: number }>();
  for (const r of linkStatsRows) {
    statsMap.set(String(r.media_key), {
      linkCount: Number(r.link_count || 0),
      lastLinkAt: Number(r.last_link_at || 0),
    });
  }

  const linkedKeys = Array.from(statsMap.keys());
  let linkedMatched: CatalogItem[] = [];
  if (linkedKeys.length > 0) {
    const chunkSize = 400;
    for (let i = 0; i < linkedKeys.length; i += chunkSize) {
      const chunk = linkedKeys.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = (
        hasGenre
          ? db
              .prepare(
                `SELECT * FROM tmdb_movie_catalog
                 WHERE media_key IN (${placeholders})
                   AND EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)`
              )
              .all(...chunk, cleanGenre)
          : db
              .prepare(
                `SELECT * FROM tmdb_movie_catalog
                 WHERE media_key IN (${placeholders})`
              )
              .all(...chunk)
      ) as Array<Record<string, unknown>>;
      for (const row of rows) {
        linkedMatched.push(formatTmdbMovieCatalogRow(row));
      }
    }

    linkedMatched.sort((a, b) => {
      const sa = statsMap.get(a.mediaKey);
      const sb = statsMap.get(b.mediaKey);
      if (options.sort === 'links') {
        const diff = (sb?.linkCount ?? 0) - (sa?.linkCount ?? 0);
        if (diff !== 0) return diff;
      }
      return (sb?.lastLinkAt ?? 0) - (sa?.lastLinkAt ?? 0);
    });
  }

  const linkedSlice = linkedMatched.slice(offset, offset + limit);
  const remainingNeeded = limit - linkedSlice.length;
  if (remainingNeeded <= 0) {
    return { items: linkedSlice, totalCount };
  }

  const remainingOffset = Math.max(0, offset - linkedMatched.length);
  const linkedKeySet = new Set(linkedMatched.map((i) => i.mediaKey));

  let unlinkedRows: Array<Record<string, unknown>> = [];
  if (linkedMatched.length > 0 && linkedMatched.length <= 400) {
    const excludedKeys = Array.from(linkedKeySet);
    const placeholders = excludedKeys.map(() => '?').join(', ');
    unlinkedRows = (
      hasGenre
        ? db
            .prepare(
              `SELECT * FROM tmdb_movie_catalog
               WHERE media_key NOT IN (${placeholders})
                 AND EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)
               ORDER BY popularity DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(...excludedKeys, cleanGenre, remainingNeeded, remainingOffset)
        : db
            .prepare(
              `SELECT * FROM tmdb_movie_catalog
               WHERE media_key NOT IN (${placeholders})
               ORDER BY popularity DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(...excludedKeys, remainingNeeded, remainingOffset)
    ) as Array<Record<string, unknown>>;
  } else {
    unlinkedRows = (
      hasGenre
        ? db
            .prepare(
              `SELECT * FROM tmdb_movie_catalog
               WHERE EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)
               ORDER BY popularity DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(cleanGenre, remainingNeeded + linkedMatched.length, remainingOffset)
        : db
            .prepare(
              `SELECT * FROM tmdb_movie_catalog
               ORDER BY popularity DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(remainingNeeded + linkedMatched.length, remainingOffset)
    ) as Array<Record<string, unknown>>;
  }

  const unlinkedItems: CatalogItem[] = [];
  for (const row of unlinkedRows) {
    const formatted = formatTmdbMovieCatalogRow(row);
    if (!linkedKeySet.has(formatted.mediaKey)) {
      unlinkedItems.push(formatted);
      if (unlinkedItems.length >= remainingNeeded) break;
    }
  }

  return {
    items: [...linkedSlice, ...unlinkedItems],
    totalCount,
  };
}

function searchStoredTmdbMovies(term: string, limit = 40): CatalogItem[] {
  const clean = term.trim().toLowerCase();
  if (!clean) return [];
  const pattern = `%${clean}%`;
  const rows = db
    .prepare(
      `SELECT * FROM tmdb_movie_catalog
       WHERE title_lower LIKE ?
       ORDER BY
         CASE WHEN title_lower = ? THEN 0 WHEN title_lower LIKE ? THEN 1 ELSE 2 END,
         popularity DESC,
         COALESCE(rating, 0) DESC
       LIMIT ?`
    )
    .all(pattern, clean, `${clean}%`, limit) as Array<Record<string, unknown>>;
  return rows.map(formatTmdbMovieCatalogRow);
}

interface TmdbSyncRuntimeState {
  syncing: boolean;
  abortRequested: boolean;
  activeYear: number | null;
  activePage: number | null;
  pagesProcessedThisRun: number;
  moviesAddedThisRun: number;
  lastError: string | null;
}

const tmdbSyncRuntime: TmdbSyncRuntimeState = {
  syncing: false,
  abortRequested: false,
  activeYear: null,
  activePage: null,
  pagesProcessedThisRun: 0,
  moviesAddedThisRun: 0,
  lastError: null,
};

function getTmdbSyncStatus() {
  const stateRow = db
    .prepare(
      'SELECT mode, current_year, next_page, completed, last_synced_at FROM tmdb_sync_state WHERE id = ?'
    )
    .get('global') as
    | {
        mode: string;
        current_year: number;
        next_page: number;
        completed: number;
        last_synced_at: number;
      }
    | undefined;

  return {
    tmdbConfigured: isTmdbConfigured(),
    totalSyncedMovies: getStoredTmdbMovieCount(),
    mode: stateRow?.mode === 'year' ? ('year' as const) : ('popular' as const),
    currentYear: Number(stateRow?.current_year ?? new Date().getFullYear()),
    nextPage: Number(stateRow?.next_page ?? 1),
    completed: Boolean(stateRow?.completed),
    lastSyncedAt: Number(stateRow?.last_synced_at ?? 0),
    syncing: tmdbSyncRuntime.syncing,
    activeYear: tmdbSyncRuntime.activeYear,
    activePage: tmdbSyncRuntime.activePage,
    pagesProcessedThisRun: tmdbSyncRuntime.pagesProcessedThisRun,
    moviesAddedThisRun: tmdbSyncRuntime.moviesAddedThisRun,
    lastError: tmdbSyncRuntime.lastError,
  };
}

async function fetchTmdbDiscoverPageWithRetry(
  mode: 'popular' | 'year',
  year: number,
  page: number
): Promise<{ results: TmdbDiscoverMovie[]; totalPages: number }> {
  const yearQuery = mode === 'year' ? `&primary_release_year=${year}` : '';
  const pathWithQuery = `/discover/movie?include_adult=false&include_video=false&language=en-US&sort_by=popularity.desc${yearQuery}&page=${page}`;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await tmdbFetchRaw<{
        page?: number;
        total_pages?: number;
        results?: TmdbDiscoverMovie[];
      }>(pathWithQuery, 15000);

      if (res.status === 429) {
        const waitMs = Math.max(2500, (res.retryAfterSec || 3) * 1000);
        await sleep(waitMs);
        if (tmdbSyncRuntime.abortRequested) {
          return { results: [], totalPages: 0 };
        }
        continue;
      }

      const results = Array.isArray(res.data?.results) ? res.data.results : [];
      const rawTotal = Number(res.data?.total_pages ?? 1);
      const totalPages = Math.min(500, Math.max(1, Number.isFinite(rawTotal) ? rawTotal : 1));
      return { results, totalPages };
    } catch (err) {
      lastErr = err;
      if (tmdbSyncRuntime.abortRequested || attempt === 3) break;
      await sleep(1500 * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('TMDB discover fetch failed.');
}

function startBackgroundTmdbSync(options?: {
  mode?: 'popular' | 'year';
  maxPages?: number;
  reset?: boolean;
}) {
  if (!isTmdbConfigured() || tmdbSyncRuntime.syncing) return;

  const latestYear = new Date().getFullYear() + 1;
  const stateRow = db
    .prepare('SELECT mode, current_year, next_page, completed FROM tmdb_sync_state WHERE id = ?')
    .get('global') as
    | { mode: string; current_year: number; next_page: number; completed: number }
    | undefined;

  const requestedMode: 'popular' | 'year' =
    options?.mode === 'year' || options?.mode === 'popular'
      ? options.mode
      : stateRow?.mode === 'year'
        ? 'year'
        : 'popular';

  const modeChanged =
    options?.mode &&
    options.mode !== (stateRow?.mode === 'year' ? 'year' : 'popular');

  if (options?.reset || modeChanged || stateRow?.completed) {
    db.prepare(
      'UPDATE tmdb_sync_state SET mode = ?, current_year = ?, next_page = 1, completed = 0 WHERE id = ?'
    ).run(requestedMode, latestYear, 'global');
  }

  const maxPages =
    typeof options?.maxPages === 'number' && options.maxPages > 0
      ? Math.min(1000, Math.round(options.maxPages))
      : null;

  tmdbSyncRuntime.syncing = true;
  tmdbSyncRuntime.abortRequested = false;
  tmdbSyncRuntime.pagesProcessedThisRun = 0;
  tmdbSyncRuntime.moviesAddedThisRun = 0;
  tmdbSyncRuntime.lastError = null;

  (async () => {
    try {
      const currentState = db
        .prepare('SELECT mode, current_year, next_page FROM tmdb_sync_state WHERE id = ?')
        .get('global') as { mode: string; current_year: number; next_page: number } | undefined;

      const activeMode: 'popular' | 'year' =
        currentState?.mode === 'year' ? 'year' : 'popular';
      let year = Number(currentState?.current_year ?? latestYear);
      let page = Math.max(1, Number(currentState?.next_page ?? 1));

      while (!tmdbSyncRuntime.abortRequested) {
        if (maxPages !== null && tmdbSyncRuntime.pagesProcessedThisRun >= maxPages) {
          break;
        }
        if (activeMode === 'year' && year < 1900) {
          db.prepare(
            'UPDATE tmdb_sync_state SET completed = 1, last_synced_at = ? WHERE id = ?'
          ).run(Date.now(), 'global');
          catalogCache = null;
          break;
        }

        tmdbSyncRuntime.activeYear = activeMode === 'year' ? year : null;
        tmdbSyncRuntime.activePage = page;

        const { results, totalPages } = await fetchTmdbDiscoverPageWithRetry(
          activeMode,
          year,
          page
        );
        if (tmdbSyncRuntime.abortRequested) break;

        if (results.length > 0) {
          const normalized = normalizeTmdbDiscoverMovies(results);
          const saved = upsertTmdbCatalogItems(normalized);
          tmdbSyncRuntime.moviesAddedThisRun += saved;
        }
        tmdbSyncRuntime.pagesProcessedThisRun += 1;

        if (page >= totalPages || results.length === 0) {
          if (activeMode === 'popular') {
            db.prepare(
              'UPDATE tmdb_sync_state SET next_page = ?, completed = 1, last_synced_at = ? WHERE id = ?'
            ).run(page, Date.now(), 'global');
            catalogCache = null;
            break;
          }
          year -= 1;
          page = 1;
        } else {
          page += 1;
        }

        db.prepare(
          'UPDATE tmdb_sync_state SET current_year = ?, next_page = ?, completed = 0, last_synced_at = ? WHERE id = ?'
        ).run(year, page, Date.now(), 'global');

        if (tmdbSyncRuntime.pagesProcessedThisRun % 10 === 1) {
          catalogCache = null;
        }

        await sleep(260);
      }
    } catch (err) {
      tmdbSyncRuntime.lastError =
        err instanceof Error ? err.message : 'TMDB movie sync encountered an error.';
      console.error('Background TMDB sync error:', err);
    } finally {
      tmdbSyncRuntime.syncing = false;
      tmdbSyncRuntime.abortRequested = false;
      tmdbSyncRuntime.activeYear = null;
      tmdbSyncRuntime.activePage = null;
      catalogCache = null;
    }
  })();
}

function stripHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

function ensureHttps(url: string | null | undefined): string {
  if (!url) return '';
  return url.replace(/^http:\/\//i, 'https://');
}

function parseYear(dateStr: string | undefined | null): number {
  if (!dateStr) return 2024;
  const match = dateStr.match(/\b(18\d{2}|19\d{2}|20\d{2})\b/);
  if (match) return Number(match[1]);
  const parsed = new Date(dateStr).getFullYear();
  return Number.isFinite(parsed) && parsed >= 1888 ? parsed : 2024;
}

interface TvMazeShow {
  id?: number;
  name?: string;
  language?: string | null;
  weight?: number | null;
  premiered?: string | null;
  genres?: string[];
  rating?: { average?: number | null };
  averageRuntime?: number | null;
  runtime?: number | null;
  network?: { name?: string; country?: { code?: string } | null } | null;
  webChannel?: { name?: string; country?: { code?: string } | null } | null;
  summary?: string | null;
  image?: { medium?: string; original?: string } | null;
  officialSite?: string | null;
  url?: string | null;
}

function normalizeTvMazeShow(show: TvMazeShow): CatalogItem | null {
  if (!show?.id || !show?.name) return null;
  const extId = String(show.id);
  const genres = Array.isArray(show.genres) && show.genres.length > 0 ? show.genres : ['Drama'];
  const posterUrl = ensureHttps(show.image?.original || show.image?.medium || '');
  const creatorOrNetwork =
    show.network?.name || show.webChannel?.name || 'Television Series';
  const releaseYear = parseYear(show.premiered);
  const rating = typeof show.rating?.average === 'number' ? show.rating.average : null;
  const runtimeMinutes =
    typeof show.averageRuntime === 'number'
      ? show.averageRuntime
      : typeof show.runtime === 'number'
        ? show.runtime
        : null;
  const description =
    stripHtml(show.summary) || `${show.name} (${releaseYear}) on ${creatorOrNetwork}.`;
  const externalUrl = ensureHttps(show.officialSite || show.url || '');

  return {
    mediaKey: `tvmaze_${extId}`,
    externalId: extId,
    sourceApi: 'tvmaze',
    mediaType: 'tv',
    title: show.name.trim(),
    releaseYear,
    genre: genres[0],
    genres: genres.slice(0, 3),
    rating,
    runtimeMinutes,
    creatorOrNetwork,
    description,
    posterUrl,
    externalUrl,
    previewUrl: '',
  };
}

function formatTvMazeCatalogRow(row: Record<string, unknown>): CatalogItem {
  let genres: string[] = ['Drama'];
  if (typeof row.genres_json === 'string') {
    try {
      const parsed = JSON.parse(row.genres_json) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        genres = parsed.filter((g): g is string => typeof g === 'string' && g.length > 0);
      }
    } catch {
      // Fallback to single genre
    }
  }
  const genre = String(row.genre || genres[0] || 'Drama');
  return {
    mediaKey: String(row.media_key),
    externalId: String(row.external_id),
    sourceApi: 'tvmaze',
    mediaType: 'tv',
    title: String(row.title),
    releaseYear: Number(row.release_year || 2024),
    genre,
    genres: genres.length > 0 ? genres : [genre],
    rating: typeof row.rating === 'number' ? row.rating : null,
    runtimeMinutes: typeof row.runtime_minutes === 'number' ? row.runtime_minutes : null,
    creatorOrNetwork: String(row.creator_or_network || 'Television Series'),
    description: String(row.description || ''),
    posterUrl: String(row.poster_url || ''),
    externalUrl: String(row.external_url || ''),
    previewUrl: '',
  };
}

function upsertTvMazeShows(rawShows: TvMazeShow[]): number {
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO tvmaze_catalog (
      media_key, external_id, title, title_lower, release_year, genre, genres_json,
      rating, runtime_minutes, creator_or_network, description, poster_url,
      external_url, weight, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(media_key) DO UPDATE SET
      title = excluded.title,
      title_lower = excluded.title_lower,
      release_year = excluded.release_year,
      genre = excluded.genre,
      genres_json = excluded.genres_json,
      rating = excluded.rating,
      runtime_minutes = excluded.runtime_minutes,
      creator_or_network = excluded.creator_or_network,
      description = excluded.description,
      poster_url = excluded.poster_url,
      external_url = excluded.external_url,
      weight = excluded.weight,
      updated_at = excluded.updated_at
  `);

  let count = 0;
  withImmediateTransaction(() => {
    for (const raw of rawShows) {
      const item = normalizeTvMazeShow(raw);
      if (!item) continue;
      const weight =
        typeof raw.weight === 'number' && Number.isFinite(raw.weight)
          ? Math.round(raw.weight)
          : 0;
      stmt.run(
        item.mediaKey,
        item.externalId,
        item.title,
        item.title.toLowerCase(),
        item.releaseYear,
        item.genre,
        JSON.stringify(item.genres),
        item.rating,
        item.runtimeMinutes,
        item.creatorOrNetwork,
        item.description,
        item.posterUrl,
        item.externalUrl,
        weight,
        now
      );
      count++;
    }
  });
  return count;
}

function getStoredTvMazeCount(): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM tvmaze_catalog')
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

let cachedTvGenres: { genres: string[]; computedAt: number; count: number } | null =
  null;

function getStoredTvMazeGenres(): string[] {
  const currentCount = getStoredTvMazeCount();
  if (
    cachedTvGenres &&
    cachedTvGenres.count === currentCount &&
    Date.now() - cachedTvGenres.computedAt < 5 * 60 * 1000
  ) {
    return cachedTvGenres.genres;
  }
  const rows = db
    .prepare(
      `SELECT DISTINCT j.value AS genre
       FROM tvmaze_catalog, json_each(tvmaze_catalog.genres_json) AS j
       WHERE j.value != ''
       ORDER BY j.value ASC`
    )
    .all() as Array<{ genre: string }>;
  const genres = rows.map((r) => String(r.genre)).filter(Boolean);
  cachedTvGenres = { genres, computedAt: Date.now(), count: currentCount };
  return genres;
}

function queryStoredTvMazeShows(options: {
  offset: number;
  limit: number;
  genre: string;
  sort: 'featured' | 'year' | 'rating' | 'links';
}): { items: CatalogItem[]; totalCount: number } {
  const offset = Math.max(0, Math.floor(options.offset));
  const limit = Math.min(120, Math.max(1, Math.floor(options.limit)));
  const cleanGenre = options.genre.trim();
  const hasGenre = cleanGenre !== '' && cleanGenre !== 'all';

  const countRow = (
    hasGenre
      ? db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM tvmaze_catalog
             WHERE EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)`
          )
          .get(cleanGenre)
      : db.prepare('SELECT COUNT(*) AS cnt FROM tvmaze_catalog').get()
  ) as { cnt: number };
  const totalCount = Number(countRow?.cnt ?? 0);

  if (totalCount === 0 || offset >= totalCount) {
    return { items: [], totalCount };
  }

  if (options.sort === 'year' || options.sort === 'rating') {
    const orderClause =
      options.sort === 'year'
        ? 'ORDER BY release_year DESC, weight DESC, COALESCE(rating, 0) DESC, media_key ASC'
        : 'ORDER BY COALESCE(rating, -1) DESC, weight DESC, release_year DESC, media_key ASC';
    const rows = (
      hasGenre
        ? db
            .prepare(
              `SELECT * FROM tvmaze_catalog
               WHERE EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)
               ${orderClause}
               LIMIT ? OFFSET ?`
            )
            .all(cleanGenre, limit, offset)
        : db
            .prepare(
              `SELECT * FROM tvmaze_catalog
               ${orderClause}
               LIMIT ? OFFSET ?`
            )
            .all(limit, offset)
    ) as Array<Record<string, unknown>>;
    return { items: rows.map(formatTvMazeCatalogRow), totalCount };
  }

  // 'featured' or 'links': put TV shows with community links first, then rank by weight/rating
  const linkStatsRows = db
    .prepare(
      `SELECT media_key, COUNT(*) AS link_count, MAX(created_at) AS last_link_at
       FROM media_links
       WHERE media_type = 'tv' AND verification_status != 'rejected'
       GROUP BY media_key`
    )
    .all() as Array<{ media_key: string; link_count: number; last_link_at: number }>;

  const statsMap = new Map<string, { linkCount: number; lastLinkAt: number }>();
  for (const r of linkStatsRows) {
    statsMap.set(String(r.media_key), {
      linkCount: Number(r.link_count || 0),
      lastLinkAt: Number(r.last_link_at || 0),
    });
  }

  const linkedTvKeys = Array.from(statsMap.keys());
  let linkedMatched: CatalogItem[] = [];
  if (linkedTvKeys.length > 0) {
    const chunkSize = 400;
    for (let i = 0; i < linkedTvKeys.length; i += chunkSize) {
      const chunk = linkedTvKeys.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = (
        hasGenre
          ? db
              .prepare(
                `SELECT * FROM tvmaze_catalog
                 WHERE media_key IN (${placeholders})
                   AND EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)`
              )
              .all(...chunk, cleanGenre)
          : db
              .prepare(
                `SELECT * FROM tvmaze_catalog
                 WHERE media_key IN (${placeholders})`
              )
              .all(...chunk)
      ) as Array<Record<string, unknown>>;
      for (const row of rows) {
        linkedMatched.push(formatTvMazeCatalogRow(row));
      }
    }

    linkedMatched.sort((a, b) => {
      const sa = statsMap.get(a.mediaKey);
      const sb = statsMap.get(b.mediaKey);
      if (options.sort === 'links') {
        const diff = (sb?.linkCount ?? 0) - (sa?.linkCount ?? 0);
        if (diff !== 0) return diff;
      }
      return (sb?.lastLinkAt ?? 0) - (sa?.lastLinkAt ?? 0);
    });
  }

  const linkedSlice = linkedMatched.slice(offset, offset + limit);
  const remainingNeeded = limit - linkedSlice.length;
  if (remainingNeeded <= 0) {
    return { items: linkedSlice, totalCount };
  }

  const remainingOffset = Math.max(0, offset - linkedMatched.length);
  const linkedKeySet = new Set(linkedMatched.map((i) => i.mediaKey));

  let unlinkedRows: Array<Record<string, unknown>> = [];
  if (linkedMatched.length > 0 && linkedMatched.length <= 400) {
    const excludedKeys = Array.from(linkedKeySet);
    const placeholders = excludedKeys.map(() => '?').join(', ');
    unlinkedRows = (
      hasGenre
        ? db
            .prepare(
              `SELECT * FROM tvmaze_catalog
               WHERE media_key NOT IN (${placeholders})
                 AND EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)
               ORDER BY weight DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(...excludedKeys, cleanGenre, remainingNeeded, remainingOffset)
        : db
            .prepare(
              `SELECT * FROM tvmaze_catalog
               WHERE media_key NOT IN (${placeholders})
               ORDER BY weight DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(...excludedKeys, remainingNeeded, remainingOffset)
    ) as Array<Record<string, unknown>>;
  } else {
    unlinkedRows = (
      hasGenre
        ? db
            .prepare(
              `SELECT * FROM tvmaze_catalog
               WHERE EXISTS (SELECT 1 FROM json_each(genres_json) WHERE value = ?)
               ORDER BY weight DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(cleanGenre, remainingNeeded + linkedMatched.length, remainingOffset)
        : db
            .prepare(
              `SELECT * FROM tvmaze_catalog
               ORDER BY weight DESC, COALESCE(rating, 0) DESC, release_year DESC, media_key ASC
               LIMIT ? OFFSET ?`
            )
            .all(remainingNeeded + linkedMatched.length, remainingOffset)
    ) as Array<Record<string, unknown>>;
  }

  const unlinkedItems: CatalogItem[] = [];
  for (const row of unlinkedRows) {
    const formatted = formatTvMazeCatalogRow(row);
    if (!linkedKeySet.has(formatted.mediaKey)) {
      unlinkedItems.push(formatted);
      if (unlinkedItems.length >= remainingNeeded) break;
    }
  }

  return {
    items: [...linkedSlice, ...unlinkedItems],
    totalCount,
  };
}

function getStoredTvMazeShows(limit = 72): CatalogItem[] {
  const rows = db
    .prepare(
      `SELECT * FROM tvmaze_catalog
       WHERE poster_url != ''
       ORDER BY weight DESC, COALESCE(rating, 0) DESC, release_year DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  if (rows.length > 0) {
    return rows.map(formatTvMazeCatalogRow);
  }
  const fallbackRows = db
    .prepare(
      `SELECT * FROM tvmaze_catalog
       ORDER BY weight DESC, COALESCE(rating, 0) DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return fallbackRows.map(formatTvMazeCatalogRow);
}

function searchStoredTvMazeShows(term: string, limit = 40): CatalogItem[] {
  const clean = term.trim().toLowerCase();
  if (!clean) return [];
  const pattern = `%${clean}%`;
  const rows = db
    .prepare(
      `SELECT * FROM tvmaze_catalog
       WHERE title_lower LIKE ?
       ORDER BY
         CASE WHEN title_lower = ? THEN 0 WHEN title_lower LIKE ? THEN 1 ELSE 2 END,
         weight DESC,
         COALESCE(rating, 0) DESC
       LIMIT ?`
    )
    .all(pattern, clean, `${clean}%`, limit) as Array<Record<string, unknown>>;
  return rows.map(formatTvMazeCatalogRow);
}

interface TvMazeSyncRuntimeState {
  syncing: boolean;
  abortRequested: boolean;
  currentPage: number | null;
  pagesProcessedThisRun: number;
  showsAddedThisRun: number;
  lastError: string | null;
}

const tvMazeSyncRuntime: TvMazeSyncRuntimeState = {
  syncing: false,
  abortRequested: false,
  currentPage: null,
  pagesProcessedThisRun: 0,
  showsAddedThisRun: 0,
  lastError: null,
};

function getTvMazeSyncStatus() {
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM tvmaze_catalog')
    .get() as { cnt: number };
  const stateRow = db
    .prepare('SELECT next_page, completed, last_synced_at FROM tvmaze_sync_state WHERE id = ?')
    .get('global') as
    | { next_page: number; completed: number; last_synced_at: number }
    | undefined;

  return {
    totalSyncedShows: Number(countRow?.cnt ?? 0),
    nextPage: Number(stateRow?.next_page ?? 0),
    completed: Boolean(stateRow?.completed),
    lastSyncedAt: Number(stateRow?.last_synced_at ?? 0),
    syncing: tvMazeSyncRuntime.syncing,
    currentPage: tvMazeSyncRuntime.currentPage,
    pagesProcessedThisRun: tvMazeSyncRuntime.pagesProcessedThisRun,
    showsAddedThisRun: tvMazeSyncRuntime.showsAddedThisRun,
    lastError: tvMazeSyncRuntime.lastError,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAllowedTvMazeHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'api.tvmaze.com' || h === 'www.tvmaze.com' || h === 'tvmaze.com';
}

function tvMazeSingleHttpsGet(
  targetUrl: string,
  timeoutMs: number,
  family: 4 | undefined,
  redirectsLeft: number
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      reject(new Error('Invalid TVMaze URL.'));
      return;
    }

    if (parsed.protocol !== 'https:' || !isAllowedTvMazeHost(parsed.hostname)) {
      reject(new Error('Blocked non-TVMaze upstream URL.'));
      return;
    }

    const req = https.get(
      parsed,
      {
        family,
        timeout: timeoutMs,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'CineArchive/1.0 (+https://github.com/jebbusjebbus/jackactfast)',
          Connection: 'close',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (
          (status === 301 || status === 302 || status === 307 || status === 308) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          try {
            const nextUrl = new URL(res.headers.location, parsed);
            if (nextUrl.protocol !== 'https:' || !isAllowedTvMazeHost(nextUrl.hostname)) {
              reject(new Error('TVMaze redirected to an untrusted host.'));
              return;
            }
            tvMazeSingleHttpsGet(nextUrl.toString(), timeoutMs, family, redirectsLeft - 1)
              .then(resolve)
              .catch(reject);
          } catch (err) {
            reject(err);
          }
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxBytes = 12 * 1024 * 1024;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            req.destroy(new Error('TVMaze response exceeded maximum size.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => reject(err));
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`TVMaze request timed out after ${Math.round(timeoutMs / 1000)}s`));
    });
    req.on('error', (err) => reject(err));
  });
}

async function tvMazeHttpGetJson<T>(
  url: string,
  timeoutMs = 15000
): Promise<{ status: number; data: T | null }> {
  let result: { status: number; body: string };
  try {
    result = await tvMazeSingleHttpsGet(url, timeoutMs, 4, 2);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENETUNREACH' || code === 'EADDRNOTAVAIL') {
      result = await tvMazeSingleHttpsGet(url, timeoutMs, undefined, 2);
    } else {
      const detail = code ? `${code}: ${(err as Error).message}` : (err as Error)?.message || 'Network error';
      throw new Error(`TVMaze connection failed (${detail})`);
    }
  }

  if (result.status === 404 || result.status === 429) {
    return { status: result.status, data: null };
  }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`TVMaze returned HTTP ${result.status}`);
  }
  const parsed = JSON.parse(result.body) as T;
  return { status: result.status, data: parsed };
}

async function fetchTvMazePage(page: number): Promise<{ status: number; shows: TvMazeShow[] }> {
  const url = `https://api.tvmaze.com/shows?page=${page}`;
  const res = await tvMazeHttpGetJson<TvMazeShow[]>(url, 15000);
  if (res.status === 404 || res.status === 429) {
    return { status: res.status, shows: [] };
  }
  return { status: 200, shows: Array.isArray(res.data) ? res.data : [] };
}

async function fetchTvMazePageWithRetry(page: number): Promise<{ status: number; shows: TvMazeShow[] }> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const pageResult = await fetchTvMazePage(page);
      if (pageResult.status === 429) {
        await sleep(4000 * attempt);
        if (tvMazeSyncRuntime.abortRequested) {
          return pageResult;
        }
        continue;
      }
      return pageResult;
    } catch (err) {
      lastErr = err;
      if (tvMazeSyncRuntime.abortRequested || attempt === 3) break;
      await sleep(1500 * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('TVMaze page fetch failed.');
}

function startBackgroundTvMazeSync(options?: { maxPages?: number; reset?: boolean }) {
  if (tvMazeSyncRuntime.syncing) return;

  if (options?.reset) {
    db.prepare(
      'UPDATE tvmaze_sync_state SET next_page = 0, completed = 0 WHERE id = ?'
    ).run('global');
  }

  const maxPages =
    typeof options?.maxPages === 'number' && options.maxPages > 0
      ? Math.min(500, Math.round(options.maxPages))
      : null;

  tvMazeSyncRuntime.syncing = true;
  tvMazeSyncRuntime.abortRequested = false;
  tvMazeSyncRuntime.pagesProcessedThisRun = 0;
  tvMazeSyncRuntime.showsAddedThisRun = 0;
  tvMazeSyncRuntime.lastError = null;

  (async () => {
    try {
      const stateRow = db
        .prepare('SELECT next_page, completed FROM tvmaze_sync_state WHERE id = ?')
        .get('global') as { next_page: number; completed: number } | undefined;

      let page = Number(stateRow?.next_page ?? 0);
      if (stateRow?.completed && !options?.reset) {
        page = 0;
        db.prepare(
          'UPDATE tvmaze_sync_state SET next_page = 0, completed = 0 WHERE id = ?'
        ).run('global');
      }

      while (!tvMazeSyncRuntime.abortRequested) {
        if (maxPages !== null && tvMazeSyncRuntime.pagesProcessedThisRun >= maxPages) {
          break;
        }
        tvMazeSyncRuntime.currentPage = page;

        const pageResult = await fetchTvMazePageWithRetry(page);
        if (tvMazeSyncRuntime.abortRequested) break;

        if (pageResult.status === 404 || pageResult.shows.length === 0) {
          db.prepare(
            'UPDATE tvmaze_sync_state SET next_page = ?, completed = 1, last_synced_at = ? WHERE id = ?'
          ).run(page, Date.now(), 'global');
          catalogCache = null;
          break;
        }

        const saved = upsertTvMazeShows(pageResult.shows);
        tvMazeSyncRuntime.showsAddedThisRun += saved;
        tvMazeSyncRuntime.pagesProcessedThisRun += 1;
        page += 1;

        db.prepare(
          'UPDATE tvmaze_sync_state SET next_page = ?, completed = 0, last_synced_at = ? WHERE id = ?'
        ).run(page, Date.now(), 'global');

        // Refresh catalog cache periodically so newly synced shows appear immediately
        if (tvMazeSyncRuntime.pagesProcessedThisRun % 5 === 1) {
          catalogCache = null;
        }

        await sleep(600);
      }
    } catch (err) {
      tvMazeSyncRuntime.lastError =
        err instanceof Error ? err.message : 'TVMaze sync encountered an error.';
      console.error('Background TVMaze sync error:', err);
    } finally {
      tvMazeSyncRuntime.syncing = false;
      tvMazeSyncRuntime.abortRequested = false;
      tvMazeSyncRuntime.currentPage = null;
      catalogCache = null;
    }
  })();
}

async function fetchTvMazeCatalog(): Promise<CatalogItem[]> {
  const existing = getStoredTvMazeShows(72);
  if (existing.length >= 24) {
    return existing;
  }

  // Seed initial TVMaze pages into SQLite for fast local browsing & search
  const pages = await Promise.allSettled([fetchTvMazePage(0), fetchTvMazePage(1)]);
  let seeded = 0;
  for (const res of pages) {
    if (res.status === 'fulfilled' && res.value.shows.length > 0) {
      seeded += upsertTvMazeShows(res.value.shows);
    }
  }

  if (seeded > 0) {
    db.prepare(
      'UPDATE tvmaze_sync_state SET next_page = MAX(next_page, 2), last_synced_at = ? WHERE id = ?'
    ).run(Date.now(), 'global');
    return getStoredTvMazeShows(72);
  }

  if (existing.length > 0) {
    return existing;
  }
  throw new Error('TVMaze shows API returned no data.');
}

async function fetchTvMazeSearch(term: string): Promise<CatalogItem[]> {
  const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(term)}`;
  const res = await tvMazeHttpGetJson<Array<{ score?: number; show?: TvMazeShow }>>(url, 10000);
  const results = res.data;
  if (!Array.isArray(results)) return [];

  return results
    .slice(0, 20)
    .map((r) => (r.show ? normalizeTvMazeShow(r.show) : null))
    .filter((item): item is CatalogItem => item !== null);
}

async function fetchTvMazeEpisodes(showId: string): Promise<TvSeasonGroup[]> {
  const url = `https://api.tvmaze.com/shows/${encodeURIComponent(showId)}/episodes`;
  const res = await tvMazeHttpGetJson<Array<Record<string, unknown>>>(url, 10000);
  const raw = res.data;
  if (!Array.isArray(raw)) return [];

  const seasonMap = new Map<number, TvEpisodeItem[]>();
  for (const ep of raw) {
    const id = Number(ep['id']);
    const season = Number(ep['season']);
    const number = Number(ep['number']);
    const name =
      typeof ep['name'] === 'string' ? stripHtml(ep['name']).slice(0, 120) : '';
    if (
      !Number.isFinite(id) ||
      !Number.isFinite(season) ||
      season < 1 ||
      !Number.isFinite(number) ||
      number < 1
    ) {
      continue;
    }

    const item: TvEpisodeItem = {
      id,
      season,
      number,
      name: name || `Episode ${number}`,
      airdate: typeof ep['airdate'] === 'string' ? ep['airdate'] : '',
      runtime: typeof ep['runtime'] === 'number' ? ep['runtime'] : null,
    };

    const list = seasonMap.get(season) ?? [];
    list.push(item);
    seasonMap.set(season, list);
  }

  return Array.from(seasonMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNumber, episodes]) => ({
      seasonNumber,
      episodes: episodes.sort((a, b) => a.number - b.number),
    }));
}

interface TvMazeScheduleEpisode {
  id?: number;
  url?: string | null;
  name?: string | null;
  season?: number | null;
  number?: number | null;
  airdate?: string | null;
  airtime?: string | null;
  airstamp?: string | null;
  runtime?: number | null;
  show?: TvMazeShow | null;
  _embedded?: { show?: TvMazeShow | null } | null;
}

async function fetchTvMazeScheduleDay(
  kind: 'tv' | 'web',
  dateStr: string
): Promise<Array<{ kind: 'tv' | 'web'; ep: TvMazeScheduleEpisode }>> {
  const endpoint =
    kind === 'web'
      ? `https://api.tvmaze.com/schedule/web?date=${encodeURIComponent(dateStr)}`
      : `https://api.tvmaze.com/schedule?date=${encodeURIComponent(dateStr)}`;
  const res = await tvMazeHttpGetJson<TvMazeScheduleEpisode[]>(endpoint, 10000);
  const rows = res.data;
  if (!Array.isArray(rows)) return [];
  return rows.map((ep) => ({ kind, ep }));
}

async function fetchTvMazeCountdown(): Promise<TvCountdownItem[]> {
  const nowMs = Date.now();
  const dates: string[] = [];
  for (let offset = 0; offset <= 3; offset++) {
    dates.push(new Date(nowMs + offset * 86400000).toISOString().slice(0, 10));
  }

  const requests: Array<
    Promise<Array<{ kind: 'tv' | 'web'; ep: TvMazeScheduleEpisode }>>
  > = [];
  for (const dateStr of dates) {
    requests.push(fetchTvMazeScheduleDay('tv', dateStr));
    requests.push(fetchTvMazeScheduleDay('web', dateStr));
  }

  const settled = await Promise.allSettled(requests);
  const cutoffMs = nowMs - 30 * 60 * 1000;
  const seenEpisodeIds = new Set<number>();
  const items: Array<TvCountdownItem & { airstampMs: number }> = [];

  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const { kind, ep } of result.value) {
      const episodeId = Number(ep?.id);
      if (!Number.isInteger(episodeId) || episodeId <= 0) continue;
      if (seenEpisodeIds.has(episodeId)) continue;

      const rawShow = ep.show ?? ep._embedded?.show;
      if (!rawShow) continue;
      const normalizedShow = normalizeTvMazeShow(rawShow);
      if (!normalizedShow) continue;

      const airstamp = typeof ep.airstamp === 'string' ? ep.airstamp.trim() : '';
      const airstampMs = airstamp ? Date.parse(airstamp) : Number.NaN;
      if (!Number.isFinite(airstampMs) || airstampMs < cutoffMs) continue;

      const season =
        typeof ep.season === 'number' && Number.isFinite(ep.season) && ep.season > 0
          ? ep.season
          : 1;
      const number =
        typeof ep.number === 'number' && Number.isFinite(ep.number) && ep.number > 0
          ? ep.number
          : 1;
      const episodeName =
        stripHtml(ep.name).slice(0, 140) || `Episode ${number}`;

      const channelName =
        kind === 'web'
          ? rawShow.webChannel?.name || rawShow.network?.name || 'Web / Streaming'
          : rawShow.network?.name || rawShow.webChannel?.name || 'TV Network';
      const countryCode =
        (kind === 'web'
          ? rawShow.webChannel?.country?.code
          : rawShow.network?.country?.code) ||
        rawShow.network?.country?.code ||
        rawShow.webChannel?.country?.code ||
        '';
      const language =
        typeof rawShow.language === 'string' ? rawShow.language.trim() : '';
      const weight =
        typeof rawShow.weight === 'number' && Number.isFinite(rawShow.weight)
          ? rawShow.weight
          : 0;

      seenEpisodeIds.add(episodeId);
      items.push({
        episodeId,
        episodeName,
        season,
        number,
        airdate: typeof ep.airdate === 'string' ? ep.airdate : '',
        airtime: typeof ep.airtime === 'string' ? ep.airtime : '',
        airstamp,
        runtime:
          typeof ep.runtime === 'number' && Number.isFinite(ep.runtime)
            ? ep.runtime
            : normalizedShow.runtimeMinutes,
        sourceType: kind,
        channelName,
        countryCode,
        language,
        weight,
        episodeUrl: ensureHttps(ep.url || ''),
        show: normalizedShow,
        airstampMs,
      });
    }
  }

  if (items.length === 0) {
    throw new Error('TVMaze countdown schedule returned no upcoming episodes.');
  }

  items.sort((a, b) => a.airstampMs - b.airstampMs);
  return items.slice(0, 300).map(({ airstampMs: _ms, ...rest }) => rest);
}

async function buildInitialCatalog(): Promise<CacheEntry> {
  const storedMoviesResult = queryStoredTmdbMovies({
    offset: 0,
    limit: 48,
    genre: 'all',
    sort: 'featured',
  });

  const [tmdbLive, tvShows] = await Promise.allSettled([
    storedMoviesResult.items.length === 0 && isTmdbConfigured()
      ? fetchTmdbDiscoverPageWithRetry('popular', new Date().getFullYear(), 1)
      : Promise.resolve(null),
    fetchTvMazeCatalog(),
  ]);

  const seen = new Set<string>();
  const movies: CatalogItem[] = [];
  const shows: CatalogItem[] = [];
  const sources: string[] = [];

  if (storedMoviesResult.items.length > 0) {
    sources.push('TMDB Movies');
    for (const item of storedMoviesResult.items) {
      if (!seen.has(item.mediaKey)) {
        seen.add(item.mediaKey);
        movies.push(item);
      }
    }
  } else if (tmdbLive.status === 'fulfilled' && tmdbLive.value) {
    sources.push('TMDB Movies');
    const normalized = normalizeTmdbDiscoverMovies(tmdbLive.value.results);
    for (const entry of normalized) {
      if (!seen.has(entry.item.mediaKey)) {
        seen.add(entry.item.mediaKey);
        movies.push(entry.item);
      }
    }
  } else if (tmdbLive.status === 'rejected') {
    console.warn('TMDB live popular fallback failed:', tmdbLive.reason);
  }

  if (tvShows.status === 'fulfilled') {
    sources.push('TVMaze Shows API');
    for (const item of tvShows.value) {
      if (!seen.has(item.mediaKey)) {
        seen.add(item.mediaKey);
        shows.push(item);
      }
    }
  } else {
    console.warn('TVMaze catalog fetch failed:', tvShows.reason);
    const storedFallback = getStoredTvMazeShows(72);
    if (storedFallback.length > 0) {
      sources.push('TVMaze Shows API (Cached)');
      for (const item of storedFallback) {
        if (!seen.has(item.mediaKey)) {
          seen.add(item.mediaKey);
          shows.push(item);
        }
      }
    }
  }

  if (movies.length === 0 && shows.length === 0) {
    throw new Error('All upstream movie and television APIs failed to respond.');
  }

  // Interleave movies and TV shows cleanly so "All Titles" displays a balanced editorial mix
  const interleaved: CatalogItem[] = [];
  const maxLen = Math.max(movies.length, shows.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < movies.length) interleaved.push(movies[i]);
    if (i < shows.length) interleaved.push(shows[i]);
  }

  return {
    items: interleaved,
    fetchedAt: Date.now(),
    sources,
  };
}

function getAuthUser(req: Request): AuthUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  const uid = verifySessionToken(token);
  if (!uid) return null;

  const row = db
    .prepare('SELECT id, handle, role FROM users WHERE id = ?')
    .get(uid) as { id: string; handle: string; role: MemberRole } | undefined;
  if (!row) return null;
  return { uid: row.id, handle: row.handle, role: row.role };
}

function requireAuth(req: Request, res: Response): AuthUser | null {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return null;
  }
  return user;
}

function requireModerator(req: Request, res: Response): AuthUser | null {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'moderator' && user.role !== 'admin') {
    res.status(403).json({ error: 'Moderator or Admin permissions required.' });
    return null;
  }
  return user;
}

function requireTrustedTeamMember(req: Request, res: Response): AuthUser | null {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (
    user.role !== 'approved_submitter' &&
    user.role !== 'moderator' &&
    user.role !== 'admin'
  ) {
    res.status(403).json({
      error: 'Admin, Moderator, or Approved Submitter permissions required.',
    });
    return null;
  }
  return user;
}

function requireAdmin(req: Request, res: Response): AuthUser | null {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    res.status(403).json({ error: 'Admin permissions required.' });
    return null;
  }
  return user;
}

function getGlobalSettings() {
  const row = db
    .prepare('SELECT * FROM link_settings WHERE id = ?')
    .get('global') as
    | {
        allowed_domains: string;
        max_links_per_title: number;
        max_links_per_user: number;
        updated_by: string;
        updated_at: number;
      }
    | undefined;

  let allowedDomains: string[] = [];
  if (row?.allowed_domains) {
    try {
      const parsed = JSON.parse(row.allowed_domains) as unknown;
      if (Array.isArray(parsed)) {
        allowedDomains = parsed.filter(
          (d): d is string => typeof d === 'string' && d.length >= 3
        );
      }
    } catch {
      allowedDomains = [];
    }
  }
  if (allowedDomains.length === 0) {
    allowedDomains = [...DEFAULT_ALLOWED_DOMAINS];
  }

  return {
    allowedDomains,
    maxLinksPerTitle:
      typeof row?.max_links_per_title === 'number' ? row.max_links_per_title : 5,
    maxLinksPerUser:
      typeof row?.max_links_per_user === 'number' ? row.max_links_per_user : 15,
    updatedBy: row?.updated_by || 'system',
    updatedAt: row?.updated_at || 0,
  };
}

type AdSlotId = 'hero_top_right' | 'modal_320x100' | 'livetv_728x90';
const VALID_AD_SLOT_IDS = new Set<AdSlotId>([
  'hero_top_right',
  'modal_320x100',
  'livetv_728x90',
]);

function getAdSlot(slotId: AdSlotId) {
  const row = db
    .prepare('SELECT * FROM ad_slots WHERE id = ?')
    .get(slotId) as
    | {
        image_url: string;
        target_url: string;
        title: string;
        subtitle: string;
        cta_label: string;
        updated_by: string;
        updated_at: number;
      }
    | undefined;

  return {
    imageUrl: String(row?.image_url || ''),
    targetUrl: String(row?.target_url || ''),
    title: String(row?.title || ''),
    subtitle: String(row?.subtitle || ''),
    ctaLabel: String(row?.cta_label || ''),
    updatedBy: String(row?.updated_by || 'system'),
    updatedAt: Number(row?.updated_at || 0),
  };
}

const DEFAULT_SITE_BRANDING = {
  siteTitle: 'CineArchive',
  siteLogoUrl: '/src/assets/images/site_logo.jpg',
  heroEyebrow: 'Film & Television Screening Index',
  heroHeadline: 'Cinema and television, linked by viewers.',
  heroDescription:
    'Browse feature films and television series, track live TV episode countdowns, and submit verified links from approved platforms.',
  footerText: 'Catalog powered by TMDB & TVMaze APIs',
};

function getSiteBranding() {
  const row = db
    .prepare('SELECT * FROM site_branding WHERE id = ?')
    .get('global') as
    | {
        site_title: string;
        site_logo_url?: string;
        hero_eyebrow: string;
        hero_headline: string;
        hero_description: string;
        footer_text: string;
        updated_by: string;
        updated_at: number;
      }
    | undefined;

  if (!row) {
    return {
      ...DEFAULT_SITE_BRANDING,
      updatedBy: 'system',
      updatedAt: 0,
    };
  }

  return {
    siteTitle: String(row.site_title || DEFAULT_SITE_BRANDING.siteTitle),
    siteLogoUrl: String(
      row.site_logo_url ?? DEFAULT_SITE_BRANDING.siteLogoUrl
    ),
    heroEyebrow: String(row.hero_eyebrow ?? DEFAULT_SITE_BRANDING.heroEyebrow),
    heroHeadline: String(row.hero_headline || DEFAULT_SITE_BRANDING.heroHeadline),
    heroDescription: String(
      row.hero_description ?? DEFAULT_SITE_BRANDING.heroDescription
    ),
    footerText: String(row.footer_text ?? DEFAULT_SITE_BRANDING.footerText),
    updatedBy: String(row.updated_by || 'system'),
    updatedAt: Number(row.updated_at || 0),
  };
}

function formatLiveTvChannelRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name || 'Untitled Channel'),
    streamUrl: String(row.stream_url || ''),
    streamFormat: validateLiveStreamFormat(row.stream_format),
    category: String(row.category || 'General'),
    logoUrl: String(row.logo_url || ''),
    sortOrder: Number(row.sort_order || 0),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function listLiveTvChannels() {
  const rows = db
    .prepare(
      'SELECT * FROM live_tv_channels WHERE is_active = 1 ORDER BY sort_order ASC, created_at DESC'
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(formatLiveTvChannelRow);
}

type ForumCategoryValue = 'General' | 'TV' | 'Movies' | 'Live TV';
const VALID_FORUM_CATEGORIES = new Set<ForumCategoryValue>([
  'General',
  'TV',
  'Movies',
  'Live TV',
]);

function validateForumCategory(raw: unknown): ForumCategoryValue | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (VALID_FORUM_CATEGORIES.has(trimmed as ForumCategoryValue)) {
    return trimmed as ForumCategoryValue;
  }
  return null;
}

function formatForumThreadRow(row: Record<string, unknown>) {
  const cat = validateForumCategory(row.category) ?? 'General';
  return {
    id: String(row.id),
    category: cat,
    title: String(row.title || 'Untitled Thread'),
    body: String(row.body || ''),
    authorId: String(row.author_id || ''),
    authorHandle: String(row.author_handle || 'Member'),
    authorRole: String(row.author_role || 'submitter') as MemberRole,
    isPinned: Boolean(Number(row.is_pinned || 0)),
    isLocked: Boolean(Number(row.is_locked || 0)),
    replyCount: Number(row.reply_count || 0),
    lastActivityAt: Number(row.last_activity_at || row.created_at || 0),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function formatForumReplyRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    threadId: String(row.thread_id || ''),
    body: String(row.body || ''),
    authorId: String(row.author_id || ''),
    authorHandle: String(row.author_handle || 'Member'),
    authorRole: String(row.author_role || 'submitter') as MemberRole,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function listForumThreads(category?: ForumCategoryValue | null) {
  const rows = category
    ? (db
        .prepare(
          'SELECT * FROM forum_threads WHERE category = ? ORDER BY is_pinned DESC, last_activity_at DESC LIMIT 200'
        )
        .all(category) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          'SELECT * FROM forum_threads ORDER BY is_pinned DESC, last_activity_at DESC LIMIT 200'
        )
        .all() as Array<Record<string, unknown>>);
  return rows.map(formatForumThreadRow);
}

function formatTeamMessageRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    body: String(row.body || ''),
    authorId: String(row.author_id || ''),
    authorHandle: String(row.author_handle || 'Member'),
    authorRole: String(
      row.current_role || row.author_role || 'approved_submitter'
    ) as MemberRole,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function listTeamMessages(limit = 200) {
  const rows = db
    .prepare(
      `SELECT tm.*, u.role AS current_role
       FROM team_messages tm
       LEFT JOIN users u ON u.id = tm.author_id
       ORDER BY tm.created_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.reverse().map(formatTeamMessageRow);
}

function listTeamMembers() {
  const rows = db
    .prepare(
      `SELECT id, handle, role, created_at
       FROM users
       WHERE role IN ('admin', 'moderator', 'approved_submitter')
       ORDER BY CASE role
         WHEN 'admin' THEN 1
         WHEN 'moderator' THEN 2
         ELSE 3
       END, handle_lower ASC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    uid: String(row.id),
    handle: String(row.handle || 'Member'),
    role: String(row.role || 'approved_submitter') as MemberRole,
    createdAt: Number(row.created_at || 0),
  }));
}

function getTeamMessageCount(): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM team_messages')
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

function formatMemberChatRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    body: String(row.body || ''),
    authorId: String(row.author_id || ''),
    authorHandle: String(row.author_handle || 'Member'),
    authorRole: String(
      row.current_role || row.author_role || 'submitter'
    ) as MemberRole,
    createdAt: Number(row.created_at || 0),
  };
}

function listMemberChatMessages(limit = 100) {
  const rows = db
    .prepare(
      `SELECT mc.*, u.role AS current_role
       FROM member_chat_messages mc
       LEFT JOIN users u ON u.id = mc.author_id
       ORDER BY mc.created_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.reverse().map(formatMemberChatRow);
}

function getTableCount(tableName: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM ${tableName}`)
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

function getBackupSummary() {
  return {
    users: getTableCount('users'),
    linkSettings: getTableCount('link_settings'),
    siteBranding: getTableCount('site_branding'),
    adSlots: getTableCount('ad_slots'),
    submittedTitles: getTableCount('submitted_titles'),
    mediaLinks: getTableCount('media_links'),
    linkVotes: getTableCount('link_votes'),
    linkReports: getTableCount('link_reports'),
    liveTvChannels: getTableCount('live_tv_channels'),
    forumThreads: getTableCount('forum_threads'),
    forumReplies: getTableCount('forum_replies'),
    teamMessages: getTableCount('team_messages'),
    tvMazeCatalog: getTableCount('tvmaze_catalog'),
    tmdbMovieCatalog: getTableCount('tmdb_movie_catalog'),
  };
}

function buildSiteBackupPayload(includeCatalog: boolean) {
  const counts = getBackupSummary();
  const branding = getSiteBranding();
  const tables: Record<string, unknown> = {
    users: db.prepare('SELECT * FROM users').all(),
    link_settings: db.prepare('SELECT * FROM link_settings').all(),
    site_branding: db.prepare('SELECT * FROM site_branding').all(),
    ad_slots: db.prepare('SELECT * FROM ad_slots').all(),
    submitted_titles: db.prepare('SELECT * FROM submitted_titles').all(),
    media_links: db.prepare('SELECT * FROM media_links').all(),
    link_votes: db.prepare('SELECT * FROM link_votes').all(),
    link_reports: db.prepare('SELECT * FROM link_reports').all(),
    live_tv_channels: db.prepare('SELECT * FROM live_tv_channels').all(),
    forum_threads: db.prepare('SELECT * FROM forum_threads').all(),
    forum_replies: db.prepare('SELECT * FROM forum_replies').all(),
    team_messages: db.prepare('SELECT * FROM team_messages').all(),
    member_chat_messages: db.prepare('SELECT * FROM member_chat_messages').all(),
  };

  if (includeCatalog) {
    tables.tvmaze_catalog = db.prepare('SELECT * FROM tvmaze_catalog').all();
    tables.tvmaze_sync_state = db.prepare('SELECT * FROM tvmaze_sync_state').all();
    tables.tmdb_movie_catalog = db
      .prepare('SELECT * FROM tmdb_movie_catalog')
      .all();
    tables.tmdb_sync_state = db.prepare('SELECT * FROM tmdb_sync_state').all();
  }

  return {
    format: 'cinearchive-backup' as const,
    version: 1 as const,
    createdAt: Date.now(),
    siteTitle: branding.siteTitle || 'CineArchive',
    includeCatalog,
    counts,
    tables,
  };
}

function asBackupStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

function asBackupInt(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function asBackupNullableInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isInteger(num) ? num : null;
}

function asBackupNullableFloat(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function restoreSiteBackupPayload(payload: unknown): {
  counts: ReturnType<typeof getBackupSummary>;
  catalogRestored: boolean;
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('VALIDATION:Backup file must be a JSON object.');
  }
  const obj = payload as Record<string, unknown>;
  if (obj.format !== 'cinearchive-backup' || obj.version !== 1) {
    throw new Error(
      'VALIDATION:Unrecognized backup format. Expected a CineArchive v1 backup file.'
    );
  }
  if (!obj.tables || typeof obj.tables !== 'object' || Array.isArray(obj.tables)) {
    throw new Error('VALIDATION:Backup file is missing the tables payload.');
  }

  const tables = obj.tables as Record<string, unknown>;
  const rawUsers = Array.isArray(tables.users) ? tables.users : [];
  if (rawUsers.length === 0) {
    throw new Error(
      'VALIDATION:Backup must contain at least one user account.'
    );
  }

  const validatedUsers: Array<{
    id: string;
    handle: string;
    handle_lower: string;
    password_hash: string;
    role: MemberRole;
    created_at: number;
    updated_at: number;
  }> = [];
  const seenUserIds = new Set<string>();
  const seenHandlesLower = new Set<string>();
  let hasAdmin = false;

  for (const item of rawUsers) {
    if (!item || typeof item !== 'object') {
      throw new Error('VALIDATION:Invalid user entry in backup.');
    }
    const r = item as Record<string, unknown>;
    const id = asBackupStr(r.id, 128).trim();
    const handle = asBackupStr(r.handle, 64).trim();
    const handleLower = (
      asBackupStr(r.handle_lower, 64).trim() || handle
    ).toLowerCase();
    const passwordHash = asBackupStr(r.password_hash, 512).trim();
    const role = String(r.role || 'submitter') as MemberRole;

    if (!id || !handle || !handleLower || !passwordHash || !VALID_ROLES.has(role)) {
      throw new Error('VALIDATION:Backup contains an invalid user account record.');
    }
    if (seenUserIds.has(id) || seenHandlesLower.has(handleLower)) {
      throw new Error('VALIDATION:Backup contains duplicate user IDs or handles.');
    }
    seenUserIds.add(id);
    seenHandlesLower.add(handleLower);
    if (role === 'admin') hasAdmin = true;

    validatedUsers.push({
      id,
      handle,
      handle_lower: handleLower,
      password_hash: passwordHash,
      role,
      created_at: asBackupInt(r.created_at, Date.now()),
      updated_at: asBackupInt(r.updated_at, Date.now()),
    });
  }

  if (!hasAdmin) {
    throw new Error(
      'VALIDATION:Backup must include at least one Admin account so you are not locked out.'
    );
  }

  const hasCatalogTables =
    Array.isArray(tables.tvmaze_catalog) ||
    Array.isArray(tables.tmdb_movie_catalog);

  withImmediateTransaction(() => {
    // 1. Users
    db.prepare('DELETE FROM users').run();
    const insertUser = db.prepare(
      `INSERT INTO users (id, handle, handle_lower, password_hash, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const u of validatedUsers) {
      insertUser.run(
        u.id,
        u.handle,
        u.handle_lower,
        u.password_hash,
        u.role,
        u.created_at,
        u.updated_at
      );
    }

    // 2. Link Settings
    if (Array.isArray(tables.link_settings) && tables.link_settings.length > 0) {
      db.prepare('DELETE FROM link_settings').run();
      const insertSettings = db.prepare(
        `INSERT INTO link_settings (id, allowed_domains, max_links_per_title, max_links_per_user, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.link_settings) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 64).trim() || 'global';
        const allowedDomains = Array.isArray(r.allowed_domains)
          ? JSON.stringify(r.allowed_domains)
          : asBackupStr(
              r.allowed_domains,
              20000,
              JSON.stringify(DEFAULT_ALLOWED_DOMAINS)
            );
        insertSettings.run(
          id,
          allowedDomains,
          Math.max(1, Math.min(50, asBackupInt(r.max_links_per_title, 5))),
          Math.max(1, Math.min(500, asBackupInt(r.max_links_per_user, 15))),
          asBackupStr(r.updated_by, 128, 'system'),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 3. Site Branding
    if (Array.isArray(tables.site_branding) && tables.site_branding.length > 0) {
      db.prepare('DELETE FROM site_branding').run();
      const insertBranding = db.prepare(
        `INSERT INTO site_branding (
           id, site_title, site_logo_url, hero_eyebrow, hero_headline,
           hero_description, footer_text, updated_by, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.site_branding) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        insertBranding.run(
          asBackupStr(r.id, 64).trim() || 'global',
          asBackupStr(r.site_title, 80, 'CineArchive'),
          asBackupStr(r.site_logo_url, 600, '/src/assets/images/site_logo.jpg'),
          asBackupStr(r.hero_eyebrow, 100),
          asBackupStr(r.hero_headline, 160, 'Cinema and television, linked by viewers.'),
          asBackupStr(r.hero_description, 400),
          asBackupStr(r.footer_text, 200),
          asBackupStr(r.updated_by, 128, 'system'),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 4. Ad Slots
    if (Array.isArray(tables.ad_slots)) {
      db.prepare('DELETE FROM ad_slots').run();
      const insertAd = db.prepare(
        `INSERT INTO ad_slots (id, image_url, target_url, title, subtitle, cta_label, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.ad_slots) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 64).trim();
        if (!id) continue;
        insertAd.run(
          id,
          asBackupStr(r.image_url, 1000),
          asBackupStr(r.target_url, 1000),
          asBackupStr(r.title, 140),
          asBackupStr(r.subtitle, 240),
          asBackupStr(r.cta_label, 60),
          asBackupStr(r.updated_by, 128, 'system'),
          asBackupInt(r.updated_at, 0)
        );
      }
      const ensureSlot = db.prepare(
        `INSERT OR IGNORE INTO ad_slots (
           id, image_url, target_url, title, subtitle, cta_label, updated_by, updated_at
         ) VALUES (?, '', '', '', '', '', 'system', 0)`
      );
      ensureSlot.run('hero_top_right');
      ensureSlot.run('modal_320x100');
      ensureSlot.run('livetv_728x90');
    }

    // 5. Submitted Titles
    db.prepare('DELETE FROM submitted_titles').run();
    if (Array.isArray(tables.submitted_titles)) {
      const insertTitle = db.prepare(
        `INSERT INTO submitted_titles (
           id, title, media_type, release_year, genre, description, poster_url,
           creator_or_network, source_api, external_id, author_id, author_name,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.submitted_titles) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const title = asBackupStr(r.title, 200).trim();
        const mediaType = r.media_type === 'tv' ? 'tv' : 'movie';
        if (!id || !title) continue;
        insertTitle.run(
          id,
          title,
          mediaType,
          asBackupInt(r.release_year, 2024),
          asBackupStr(r.genre, 80, 'Drama'),
          asBackupStr(r.description, 2000),
          asBackupStr(r.poster_url, 1000),
          asBackupStr(r.creator_or_network, 160),
          asBackupStr(r.source_api, 32, 'community'),
          asBackupStr(r.external_id, 128),
          asBackupStr(r.author_id, 128),
          asBackupStr(r.author_name, 64, 'Member'),
          asBackupInt(r.created_at, Date.now()),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 6. Media Links
    db.prepare('DELETE FROM media_links').run();
    if (Array.isArray(tables.media_links)) {
      const insertLink = db.prepare(
        `INSERT INTO media_links (
           id, media_key, media_title, media_type, media_poster_url, media_year,
           season_number, episode_number, episode_title, url, domain, link_type,
           label, notes, verification_status, verified_by, verified_by_name,
           moderation_note, author_id, author_name, click_count, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.media_links) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const mediaKey = asBackupStr(r.media_key, 128).trim();
        const url = asBackupStr(r.url, 2000).trim();
        if (!id || !mediaKey || !url) continue;
        const mediaType = r.media_type === 'tv' ? 'tv' : 'movie';
        const rawLinkType = String(r.link_type || 'stream') as LinkCategory;
        const linkType: LinkCategory = VALID_LINK_TYPES.has(rawLinkType)
          ? rawLinkType
          : 'stream';
        const rawStatus = String(r.verification_status || 'pending') as VerificationStatus;
        const status: VerificationStatus = VALID_STATUSES.has(rawStatus)
          ? rawStatus
          : 'pending';
        insertLink.run(
          id,
          mediaKey,
          asBackupStr(r.media_title, 200, 'Untitled'),
          mediaType,
          asBackupStr(r.media_poster_url, 1000),
          asBackupInt(r.media_year, 2024),
          asBackupNullableInt(r.season_number),
          asBackupNullableInt(r.episode_number),
          asBackupStr(r.episode_title, 160),
          url,
          asBackupStr(r.domain, 128),
          linkType,
          asBackupStr(r.label, 120, 'Watch Link'),
          asBackupStr(r.notes, 500),
          status,
          asBackupStr(r.verified_by, 128),
          asBackupStr(r.verified_by_name, 64),
          asBackupStr(r.moderation_note, 300),
          asBackupStr(r.author_id, 128),
          asBackupStr(r.author_name, 64, 'Member'),
          Math.max(0, asBackupInt(r.click_count, 0)),
          asBackupInt(r.created_at, Date.now()),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 7. Link Votes
    db.prepare('DELETE FROM link_votes').run();
    if (Array.isArray(tables.link_votes)) {
      const insertVote = db.prepare(
        `INSERT OR IGNORE INTO link_votes (id, link_id, author_id, created_at)
         VALUES (?, ?, ?, ?)`
      );
      for (const item of tables.link_votes) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const linkId = asBackupStr(r.link_id, 128).trim();
        const authorId = asBackupStr(r.author_id, 128).trim();
        if (!id || !linkId || !authorId) continue;
        insertVote.run(id, linkId, authorId, asBackupInt(r.created_at, Date.now()));
      }
    }

    // 8. Link Reports
    db.prepare('DELETE FROM link_reports').run();
    if (Array.isArray(tables.link_reports)) {
      const insertReport = db.prepare(
        `INSERT INTO link_reports (id, link_id, reason, details, reporter_id, reporter_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.link_reports) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const linkId = asBackupStr(r.link_id, 128).trim();
        const reason = asBackupStr(r.reason, 120).trim();
        if (!id || !linkId || !reason) continue;
        insertReport.run(
          id,
          linkId,
          reason,
          asBackupStr(r.details, 1000),
          asBackupStr(r.reporter_id, 128),
          asBackupStr(r.reporter_name, 64, 'Guest'),
          asBackupInt(r.created_at, Date.now())
        );
      }
    }

    // 9. Live TV Channels
    db.prepare('DELETE FROM live_tv_channels').run();
    if (Array.isArray(tables.live_tv_channels)) {
      const insertChannel = db.prepare(
        `INSERT INTO live_tv_channels (
           id, name, stream_url, stream_format, category, logo_url, sort_order,
           is_active, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.live_tv_channels) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const name = asBackupStr(r.name, 120).trim();
        const streamUrl = asBackupStr(r.stream_url, 1500).trim();
        if (!id || !name || !streamUrl) continue;
        const fmt =
          r.stream_format === 'hls' || r.stream_format === 'mpegts'
            ? r.stream_format
            : 'auto';
        insertChannel.run(
          id,
          name,
          streamUrl,
          fmt,
          asBackupStr(r.category, 60, 'General'),
          asBackupStr(r.logo_url, 1000),
          asBackupInt(r.sort_order, 0),
          asBackupInt(r.is_active, 1) ? 1 : 0,
          asBackupStr(r.created_by, 128, 'system'),
          asBackupInt(r.created_at, Date.now()),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 10. Forum Threads
    db.prepare('DELETE FROM forum_threads').run();
    if (Array.isArray(tables.forum_threads)) {
      const insertThread = db.prepare(
        `INSERT INTO forum_threads (
           id, category, title, body, author_id, author_handle, author_role,
           is_pinned, is_locked, reply_count, last_activity_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.forum_threads) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const title = asBackupStr(r.title, 200).trim();
        const body = asBackupStr(r.body, 10000);
        if (!id || !title) continue;
        const cat = validateForumCategory(r.category) ?? 'General';
        insertThread.run(
          id,
          cat,
          title,
          body,
          asBackupStr(r.author_id, 128),
          asBackupStr(r.author_handle, 64, 'Member'),
          asBackupStr(r.author_role, 32, 'submitter'),
          asBackupInt(r.is_pinned, 0) ? 1 : 0,
          asBackupInt(r.is_locked, 0) ? 1 : 0,
          Math.max(0, asBackupInt(r.reply_count, 0)),
          asBackupInt(r.last_activity_at, asBackupInt(r.created_at, Date.now())),
          asBackupInt(r.created_at, Date.now()),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 11. Forum Replies
    db.prepare('DELETE FROM forum_replies').run();
    if (Array.isArray(tables.forum_replies)) {
      const insertReply = db.prepare(
        `INSERT INTO forum_replies (
           id, thread_id, body, author_id, author_handle, author_role, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.forum_replies) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const threadId = asBackupStr(r.thread_id, 128).trim();
        const body = asBackupStr(r.body, 10000);
        if (!id || !threadId || !body) continue;
        insertReply.run(
          id,
          threadId,
          body,
          asBackupStr(r.author_id, 128),
          asBackupStr(r.author_handle, 64, 'Member'),
          asBackupStr(r.author_role, 32, 'submitter'),
          asBackupInt(r.created_at, Date.now()),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 12. Team Messages
    db.prepare('DELETE FROM team_messages').run();
    if (Array.isArray(tables.team_messages)) {
      const insertMsg = db.prepare(
        `INSERT INTO team_messages (
           id, body, author_id, author_handle, author_role, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.team_messages) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const body = asBackupStr(r.body, 4000);
        if (!id || !body) continue;
        const roleRaw = String(r.author_role || 'approved_submitter');
        const safeTeamRole =
          roleRaw === 'admin' ||
          roleRaw === 'moderator' ||
          roleRaw === 'approved_submitter'
            ? roleRaw
            : 'approved_submitter';
        insertMsg.run(
          id,
          body,
          asBackupStr(r.author_id, 128),
          asBackupStr(r.author_handle, 64, 'Member'),
          safeTeamRole,
          asBackupInt(r.created_at, Date.now()),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    // 12b. Member Chat Messages
    if (Array.isArray(tables.member_chat_messages)) {
      db.prepare('DELETE FROM member_chat_messages').run();
      const insertMemberChat = db.prepare(
        `INSERT INTO member_chat_messages (
           id, body, author_id, author_handle, author_role, created_at
         ) VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.member_chat_messages) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = asBackupStr(r.id, 128).trim();
        const body = asBackupStr(r.body, 1000);
        if (!id || !body) continue;
        const roleRaw = String(r.author_role || 'submitter') as MemberRole;
        const safeRole = VALID_ROLES.has(roleRaw) ? roleRaw : 'submitter';
        insertMemberChat.run(
          id,
          body,
          asBackupStr(r.author_id, 128),
          asBackupStr(r.author_handle, 64, 'Member'),
          safeRole,
          asBackupInt(r.created_at, Date.now())
        );
      }
    }

    // 13. Optional Synced TVMaze Catalog
    if (Array.isArray(tables.tvmaze_catalog)) {
      db.prepare('DELETE FROM tvmaze_catalog').run();
      const insertTvMaze = db.prepare(
        `INSERT INTO tvmaze_catalog (
           media_key, external_id, title, title_lower, release_year, genre, genres_json,
           rating, runtime_minutes, creator_or_network, description, poster_url,
           external_url, weight, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.tvmaze_catalog) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const mediaKey = asBackupStr(r.media_key, 128).trim();
        const title = asBackupStr(r.title, 300).trim();
        if (!mediaKey || !title) continue;
        insertTvMaze.run(
          mediaKey,
          asBackupStr(r.external_id, 128),
          title,
          asBackupStr(r.title_lower, 300) || title.toLowerCase(),
          asBackupInt(r.release_year, 2024),
          asBackupStr(r.genre, 100, 'Drama'),
          asBackupStr(r.genres_json, 2000, '["Drama"]'),
          asBackupNullableFloat(r.rating),
          asBackupNullableInt(r.runtime_minutes),
          asBackupStr(r.creator_or_network, 200),
          asBackupStr(r.description, 4000),
          asBackupStr(r.poster_url, 1000),
          asBackupStr(r.external_url, 1000),
          asBackupInt(r.weight, 0),
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    if (Array.isArray(tables.tvmaze_sync_state) && tables.tvmaze_sync_state.length > 0) {
      db.prepare('DELETE FROM tvmaze_sync_state').run();
      const insertTvSync = db.prepare(
        `INSERT INTO tvmaze_sync_state (id, next_page, completed, last_synced_at)
         VALUES (?, ?, ?, ?)`
      );
      for (const item of tables.tvmaze_sync_state) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        insertTvSync.run(
          asBackupStr(r.id, 64, 'global'),
          Math.max(0, asBackupInt(r.next_page, 0)),
          asBackupInt(r.completed, 0) ? 1 : 0,
          asBackupInt(r.last_synced_at, 0)
        );
      }
    }

    // 14. Optional Synced TMDB Movie Catalog
    if (Array.isArray(tables.tmdb_movie_catalog)) {
      db.prepare('DELETE FROM tmdb_movie_catalog').run();
      const insertTmdb = db.prepare(
        `INSERT INTO tmdb_movie_catalog (
           media_key, external_id, tmdb_id, title, title_lower, release_year, genre,
           genres_json, rating, runtime_minutes, creator_or_network, description,
           poster_url, external_url, popularity, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.tmdb_movie_catalog) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const mediaKey = asBackupStr(r.media_key, 128).trim();
        const title = asBackupStr(r.title, 300).trim();
        if (!mediaKey || !title) continue;
        insertTmdb.run(
          mediaKey,
          asBackupStr(r.external_id, 128),
          asBackupInt(r.tmdb_id, 0),
          title,
          asBackupStr(r.title_lower, 300) || title.toLowerCase(),
          asBackupInt(r.release_year, 2024),
          asBackupStr(r.genre, 100, 'Movie'),
          asBackupStr(r.genres_json, 2000, '["Movie"]'),
          asBackupNullableFloat(r.rating),
          asBackupNullableInt(r.runtime_minutes),
          asBackupStr(r.creator_or_network, 200),
          asBackupStr(r.description, 4000),
          asBackupStr(r.poster_url, 1000),
          asBackupStr(r.external_url, 1000),
          Number.isFinite(Number(r.popularity)) ? Number(r.popularity) : 0,
          asBackupInt(r.updated_at, Date.now())
        );
      }
    }

    if (Array.isArray(tables.tmdb_sync_state) && tables.tmdb_sync_state.length > 0) {
      db.prepare('DELETE FROM tmdb_sync_state').run();
      const insertTmdbSync = db.prepare(
        `INSERT INTO tmdb_sync_state (id, mode, current_year, next_page, completed, last_synced_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const item of tables.tmdb_sync_state) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        insertTmdbSync.run(
          asBackupStr(r.id, 64, 'global'),
          r.mode === 'year' ? 'year' : 'popular',
          asBackupInt(r.current_year, 2026),
          Math.max(1, asBackupInt(r.next_page, 1)),
          asBackupInt(r.completed, 0) ? 1 : 0,
          asBackupInt(r.last_synced_at, 0)
        );
      }
    }
  });

  catalogCache = null;
  searchCache.clear();
  tvEpisodesCache.clear();

  return {
    counts: getBackupSummary(),
    catalogRestored: hasCatalogTables,
  };
}

function getUserLinkCount(uid: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM media_links WHERE author_id = ?')
    .get(uid) as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

function getAdminCount(): number {
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'")
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

function parseSeasonEpisodeInput(
  mediaType: 'movie' | 'tv',
  rawSeason: unknown,
  rawEpisode: unknown,
  rawEpisodeTitle: unknown
): {
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string;
} {
  if (mediaType !== 'tv') {
    return { seasonNumber: null, episodeNumber: null, episodeTitle: '' };
  }

  const parseOptionalInt = (
    val: unknown,
    min: number,
    max: number,
    fieldName: string
  ): number | null => {
    if (val === undefined || val === null || val === '') return null;
    const n = Number(val);
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new Error(
        `VALIDATION:${fieldName} must be a whole number between ${min} and ${max}.`
      );
    }
    return n;
  };

  const seasonNumber = parseOptionalInt(rawSeason, 1, 100, 'Season number');
  const episodeNumber = parseOptionalInt(rawEpisode, 1, 2000, 'Episode number');

  if (episodeNumber !== null && seasonNumber === null) {
    throw new Error(
      'VALIDATION:Please choose or enter a Season number before selecting an Episode.'
    );
  }

  const episodeTitle =
    seasonNumber !== null ? sanitizeText(rawEpisodeTitle, 120) : '';

  return { seasonNumber, episodeNumber, episodeTitle };
}

function formatLinkRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    mediaKey: String(row.media_key),
    mediaTitle: String(row.media_title),
    mediaType: row.media_type === 'tv' ? 'tv' : 'movie',
    mediaPosterUrl: String(row.media_poster_url || ''),
    mediaYear: Number(row.media_year || 2024),
    seasonNumber:
      row.season_number !== null && row.season_number !== undefined
        ? Number(row.season_number)
        : null,
    episodeNumber:
      row.episode_number !== null && row.episode_number !== undefined
        ? Number(row.episode_number)
        : null,
    episodeTitle: String(row.episode_title || ''),
    url: String(row.url),
    domain: String(row.domain),
    linkType: String(row.link_type),
    label: String(row.label),
    notes: String(row.notes || ''),
    verificationStatus: String(row.verification_status),
    verifiedBy: String(row.verified_by || ''),
    verifiedByName: String(row.verified_by_name || ''),
    moderationNote: String(row.moderation_note || ''),
    visibility: 'public' as const,
    authorId: String(row.author_id),
    authorName: String(row.author_name),
    clickCount: Number(row.click_count || 0),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function formatTitleRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    title: String(row.title),
    mediaType: row.media_type === 'tv' ? 'tv' : 'movie',
    releaseYear: Number(row.release_year || 2024),
    genre: String(row.genre),
    description: String(row.description || ''),
    posterUrl: String(row.poster_url || ''),
    creatorOrNetwork: String(row.creator_or_network || ''),
    sourceApi: String(row.source_api || 'community'),
    externalId: String(row.external_id || ''),
    visibility: 'public' as const,
    authorId: String(row.author_id),
    authorName: String(row.author_name),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

const SESSION_COOKIE_NAME = 'ca_session';
const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.get('x-forwarded-proto');
  if (!proto) return false;
  return proto.split(',')[0].trim().toLowerCase() === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
    'HttpOnly',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function isSameOriginRequest(req: Request): boolean {
  const origin = req.get('origin');
  const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (origin) {
    try {
      const parsed = new URL(origin);
      return Boolean(expectedHost && parsed.host.toLowerCase() === expectedHost);
    } catch {
      return false;
    }
  }
  return Boolean(req.get('x-requested-with'));
}

const PRESENCE_TTL_MS = 60_000;
const MAX_PRESENCE_ENTRIES = 20_000;
const PRESENCE_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;
const activePresenceTabs = new Map<
  string,
  { visitorKey: string; lastSeen: number }
>();

function pruneExpiredPresence(now = Date.now()): void {
  for (const [tabId, entry] of activePresenceTabs.entries()) {
    if (now - entry.lastSeen > PRESENCE_TTL_MS) {
      activePresenceTabs.delete(tabId);
    }
  }
}

function getOnlineUserCount(now = Date.now()): number {
  pruneExpiredPresence(now);
  const distinctVisitors = new Set<string>();
  for (const entry of activePresenceTabs.values()) {
    distinctVisitors.add(entry.visitorKey);
  }
  return distinctVisitors.size;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const defaultJsonParser = express.json({ limit: '64kb' });
  const restoreBackupJsonParser = express.json({ limit: '100mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/admin/backup/restore') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'sqlite' });
  });

  app.post('/api/presence/ping', (req, res) => {
    const tabId = typeof req.body?.tabId === 'string' ? req.body.tabId.trim() : '';
    if (!PRESENCE_ID_PATTERN.test(tabId)) {
      res.status(400).json({ error: 'Invalid presence tabId.' });
      return;
    }

    const rawVisitorId =
      typeof req.body?.visitorId === 'string' ? req.body.visitorId.trim() : '';
    if (rawVisitorId && !PRESENCE_ID_PATTERN.test(rawVisitorId)) {
      res.status(400).json({ error: 'Invalid presence visitorId.' });
      return;
    }

    const now = Date.now();
    pruneExpiredPresence(now);

    if (!activePresenceTabs.has(tabId) && activePresenceTabs.size >= MAX_PRESENCE_ENTRIES) {
      const oldestKey = activePresenceTabs.keys().next().value;
      if (oldestKey) activePresenceTabs.delete(oldestKey);
    }

    const viewer = getAuthUser(req);
    const visitorKey = viewer
      ? `u:${viewer.uid}`
      : rawVisitorId
        ? `v:${rawVisitorId}`
        : `t:${tabId}`;

    activePresenceTabs.set(tabId, { visitorKey, lastSeen: now });
    res.json({ onlineCount: getOnlineUserCount(now) });
  });

  app.post('/api/presence/leave', (req, res) => {
    const tabId = typeof req.body?.tabId === 'string' ? req.body.tabId.trim() : '';
    if (!PRESENCE_ID_PATTERN.test(tabId)) {
      res.status(400).json({ error: 'Invalid presence tabId.' });
      return;
    }
    activePresenceTabs.delete(tabId);
    res.json({ onlineCount: getOnlineUserCount() });
  });

  // --- Self-Hosted Anonymous Handle Auth Routes ---

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      hasAdmin: getAdminCount() > 0,
      envPasscodeConfigured: isEnvPasscodeConfigured(),
    });
  });

  app.get('/api/auth/session', (req, res) => {
    const cookies = parseCookies(req);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    const header = req.headers.authorization;
    const bearerToken =
      header && header.startsWith('Bearer ')
        ? header.slice('Bearer '.length).trim()
        : '';
    const candidateToken = bearerToken || cookieToken || '';
    if (!candidateToken) {
      res.json({ authenticated: false, user: null, token: null, userLinkCount: 0 });
      return;
    }

    const uid = verifySessionToken(candidateToken);
    if (!uid) {
      if (cookieToken) clearSessionCookie(req, res);
      res.json({ authenticated: false, user: null, token: null, userLinkCount: 0 });
      return;
    }

    const row = db
      .prepare('SELECT id, handle, role FROM users WHERE id = ?')
      .get(uid) as { id: string; handle: string; role: MemberRole } | undefined;
    if (!row) {
      if (cookieToken) clearSessionCookie(req, res);
      res.json({ authenticated: false, user: null, token: null, userLinkCount: 0 });
      return;
    }

    // Issue a fresh rolling token & cookie so active sessions remain signed in
    const freshToken = createSessionToken(row.id);
    setSessionCookie(req, res, freshToken);
    res.json({
      authenticated: true,
      token: freshToken,
      user: { uid: row.id, handle: row.handle, role: row.role },
      userLinkCount: getUserLinkCount(row.id),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Cross-origin logout rejected.' });
      return;
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/signup', async (req, res) => {
    try {
      const handleCheck = validateHandle(req.body?.handle);
      if (!handleCheck.valid) {
        res.status(400).json({ error: handleCheck.error });
        return;
      }

      const password =
        typeof req.body?.password === 'string' ? req.body.password : '';
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({
          error: 'Password must be between 8 and 128 characters.',
        });
        return;
      }

      const wantsAdmin = req.body?.claimAdmin === true;
      const adminPasscode =
        typeof req.body?.adminPasscode === 'string'
          ? req.body.adminPasscode
          : '';
      const envConfigured = isEnvPasscodeConfigured();

      if (wantsAdmin && envConfigured && !verifyAdminPasscode(adminPasscode)) {
        res.status(403).json({ error: 'Invalid admin passcode.' });
        return;
      }

      const passwordHash = await hashPassword(password);
      const uid = generateId('usr');
      const now = Date.now();
      const handleLower = handleCheck.normalized.toLowerCase();

      const createdRole = withImmediateTransaction<MemberRole>(() => {
        const existing = db
          .prepare('SELECT id FROM users WHERE handle_lower = ?')
          .get(handleLower);
        if (existing) {
          throw new Error('HANDLE_TAKEN');
        }

        let role: MemberRole = 'submitter';
        if (wantsAdmin) {
          if (envConfigured) {
            role = 'admin';
          } else {
            if (getAdminCount() > 0) {
              throw new Error('ADMIN_ALREADY_CLAIMED');
            }
            role = 'admin';
          }
        }

        db.prepare(
          `INSERT INTO users (id, handle, handle_lower, password_hash, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(uid, handleCheck.normalized, handleLower, passwordHash, role, now, now);

        return role;
      });

      const token = createSessionToken(uid);
      setSessionCookie(req, res, token);
      res.status(201).json({
        token,
        user: { uid, handle: handleCheck.normalized, role: createdRole },
        userLinkCount: 0,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'HANDLE_TAKEN') {
        res.status(409).json({
          error: 'That handle is already taken. Please pick another handle.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ADMIN_ALREADY_CLAIMED') {
        res.status(409).json({
          error:
            'An admin account has already been claimed. Sign up as a member or ask an existing admin to promote you.',
        });
        return;
      }
      console.error('Signup error:', err);
      res.status(500).json({ error: 'Unable to create account.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const handleCheck = validateHandle(req.body?.handle);
      if (!handleCheck.valid) {
        res.status(400).json({ error: 'Invalid handle or password.' });
        return;
      }
      const password =
        typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password) {
        res.status(400).json({ error: 'Password is required.' });
        return;
      }

      const row = db
        .prepare(
          'SELECT id, handle, password_hash, role FROM users WHERE handle_lower = ?'
        )
        .get(handleCheck.normalized.toLowerCase()) as
        | {
            id: string;
            handle: string;
            password_hash: string;
            role: MemberRole;
          }
        | undefined;

      if (!row) {
        res.status(401).json({ error: 'Incorrect handle or password.' });
        return;
      }

      const ok = await verifyPassword(password, row.password_hash);
      if (!ok) {
        res.status(401).json({ error: 'Incorrect handle or password.' });
        return;
      }

      const token = createSessionToken(row.id);
      setSessionCookie(req, res, token);
      res.json({
        token,
        user: { uid: row.id, handle: row.handle, role: row.role },
        userLinkCount: getUserLinkCount(row.id),
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Unable to log in.' });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      user,
      userLinkCount: getUserLinkCount(user.uid),
    });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const envConfigured = isEnvPasscodeConfigured();
    const adminPasscode =
      typeof req.body?.adminPasscode === 'string' ? req.body.adminPasscode : '';

    if (envConfigured && !verifyAdminPasscode(adminPasscode)) {
      res.status(403).json({ error: 'Invalid admin passcode.' });
      return;
    }

    try {
      withImmediateTransaction(() => {
        if (!envConfigured && getAdminCount() > 0) {
          throw new Error('ADMIN_ALREADY_CLAIMED');
        }
        db.prepare(
          "UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?"
        ).run(Date.now(), user.uid);
      });

      res.json({
        user: { uid: user.uid, handle: user.handle, role: 'admin' as MemberRole },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ADMIN_ALREADY_CLAIMED') {
        res.status(409).json({
          error: 'An admin account has already been claimed on this server.',
        });
        return;
      }
      console.error('Claim admin error:', err);
      res.status(500).json({ error: 'Unable to claim admin role.' });
    }
  });

  // --- Community Snapshot, Submissions, Votes, Moderation & Admin Policy ---

  app.get('/api/community', (req, res) => {
    try {
      const viewer = getAuthUser(req);
      const isMod = viewer?.role === 'moderator' || viewer?.role === 'admin';
      const isTrustedTeam =
        viewer?.role === 'approved_submitter' || isMod;
      const settings = getGlobalSettings();

      const titleRows = db
        .prepare('SELECT * FROM submitted_titles ORDER BY created_at DESC')
        .all() as Array<Record<string, unknown>>;

      const linkRows = (
        isMod
          ? db
              .prepare('SELECT * FROM media_links ORDER BY created_at DESC')
              .all()
          : db
              .prepare(
                "SELECT * FROM media_links WHERE verification_status != 'rejected' ORDER BY created_at DESC"
              )
              .all()
      ) as Array<Record<string, unknown>>;

      const countRows = db
        .prepare(
          'SELECT media_key, COUNT(*) AS cnt FROM media_links GROUP BY media_key'
        )
        .all() as Array<{ media_key: string; cnt: number }>;

      const titleCounts: Record<string, number> = {};
      for (const r of countRows) {
        titleCounts[r.media_key] = Number(r.cnt);
      }

      const voteRows = db
        .prepare('SELECT id, link_id, author_id, created_at FROM link_votes')
        .all() as Array<Record<string, unknown>>;

      const reportRows = isMod
        ? (db
            .prepare(
              'SELECT id, link_id, reason, details, reporter_id, reporter_name, created_at FROM link_reports ORDER BY created_at DESC'
            )
            .all() as Array<Record<string, unknown>>)
        : [];

      res.json({
        settings,
        branding: getSiteBranding(),
        heroAd: getAdSlot('hero_top_right'),
        modalAd: getAdSlot('modal_320x100'),
        liveTvAd: getAdSlot('livetv_728x90'),
        titles: titleRows.map(formatTitleRow),
        links: linkRows.map(formatLinkRow),
        votes: voteRows.map((v) => ({
          id: String(v.id),
          linkId: String(v.link_id),
          authorId: String(v.author_id),
          visibility: 'public' as const,
          createdAt: Number(v.created_at || 0),
        })),
        reports: reportRows.map((r) => ({
          id: String(r.id),
          linkId: String(r.link_id),
          reason: String(r.reason),
          details: String(r.details || ''),
          reporterId: String(r.reporter_id || ''),
          reporterName: String(r.reporter_name || 'Guest'),
          createdAt: Number(r.created_at || 0),
        })),
        titleCounts,
        userLinkCount: viewer ? getUserLinkCount(viewer.uid) : 0,
        onlineCount: getOnlineUserCount(),
        liveTvChannels: listLiveTvChannels(),
        forumThreads: listForumThreads(),
        teamMessageCount: isTrustedTeam ? getTeamMessageCount() : 0,
      });
    } catch (err) {
      console.error('Community snapshot error:', err);
      res.status(500).json({ error: 'Unable to load community archive.' });
    }
  });

  app.post('/api/links', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    try {
      const target = req.body?.target as Record<string, unknown> | undefined;
      const mediaKey = validateMediaKey(target?.mediaKey);
      if (!mediaKey) {
        res.status(400).json({ error: 'Valid target mediaKey is required.' });
        return;
      }

      const mediaTitle =
        sanitizeText(target?.title, FIELD_LIMITS.titleMax) || 'Untitled';
      const mediaType: 'movie' | 'tv' =
        target?.mediaType === 'tv' ? 'tv' : 'movie';
      const posterCheck = validateOptionalPosterUrl(target?.posterUrl);
      const safePoster = posterCheck.valid ? posterCheck.normalized : '';
      const rawYear = Math.round(Number(target?.releaseYear || 2025));
      const safeYear = Math.min(
        FIELD_LIMITS.yearMax,
        Math.max(
          FIELD_LIMITS.yearMin,
          Number.isFinite(rawYear) ? rawYear : 2025
        )
      );

      const linkType = req.body?.linkType as LinkCategory;
      if (!VALID_LINK_TYPES.has(linkType)) {
        res.status(400).json({ error: 'Invalid link category.' });
        return;
      }

      const rawLabel = sanitizeText(req.body?.label, FIELD_LIMITS.labelMax);
      const notes = sanitizeText(req.body?.notes, FIELD_LIMITS.notesMax);
      if (!VALID_QUALITY_NOTES.has(notes)) {
        res.status(400).json({
          error: 'Quality selection (SD, 720p, or 1080p) is required.',
        });
        return;
      }

      const rawUrl = req.body?.url;
      const { seasonNumber, episodeNumber, episodeTitle } =
        parseSeasonEpisodeInput(
          mediaType,
          req.body?.seasonNumber,
          req.body?.episodeNumber,
          req.body?.episodeTitle
        );

      const created = withImmediateTransaction(() => {
        const settings = getGlobalSettings();
        const urlCheck = validateAllowedLinkUrl(rawUrl, settings.allowedDomains);
        if (!urlCheck.valid) {
          throw new Error(`VALIDATION:${urlCheck.error}`);
        }

        const label =
          rawLabel.length >= FIELD_LIMITS.labelMin
            ? rawLabel
            : derivePlatformLabelFromDomain(urlCheck.domain);

        const domainCountRow = (
          mediaType === 'tv'
            ? db
                .prepare(
                  'SELECT COUNT(*) AS cnt FROM media_links WHERE media_key = ? AND COALESCE(season_number, 0) = ? AND COALESCE(episode_number, 0) = ? AND LOWER(domain) = ?'
                )
                .get(
                  mediaKey,
                  seasonNumber ?? 0,
                  episodeNumber ?? 0,
                  urlCheck.domain.toLowerCase()
                )
            : db
                .prepare(
                  'SELECT COUNT(*) AS cnt FROM media_links WHERE media_key = ? AND LOWER(domain) = ?'
                )
                .get(mediaKey, urlCheck.domain.toLowerCase())
        ) as { cnt: number };

        if (Number(domainCountRow.cnt) >= settings.maxLinksPerTitle) {
          const scopeLabel =
            mediaType === 'tv'
              ? seasonNumber && episodeNumber
                ? ` for S${seasonNumber} · E${episodeNumber}`
                : seasonNumber
                  ? ` for Season ${seasonNumber}`
                  : ' (Series-Wide)'
              : '';
          throw new Error(
            `CAP:Maximum of ${settings.maxLinksPerTitle} links from "${urlCheck.domain}" reached for "${mediaTitle}"${scopeLabel}.`
          );
        }

        if (user.role !== 'admin') {
          const userCountRow = db
            .prepare(
              'SELECT COUNT(*) AS cnt FROM media_links WHERE author_id = ?'
            )
            .get(user.uid) as { cnt: number };
          if (Number(userCountRow.cnt) >= settings.maxLinksPerUser) {
            throw new Error(
              `CAP:You have reached your submission limit of ${settings.maxLinksPerUser} links.`
            );
          }
        }

        const linkId = generateId('lnk');
        const autoVerify =
          user.role === 'approved_submitter' ||
          user.role === 'moderator' ||
          user.role === 'admin';
        const verificationStatus: VerificationStatus = autoVerify
          ? 'verified'
          : 'pending';
        const now = Date.now();

        db.prepare(
          `INSERT INTO media_links (
            id, media_key, media_title, media_type, media_poster_url, media_year,
            season_number, episode_number, episode_title,
            url, domain, link_type, label, notes,
            verification_status, verified_by, verified_by_name, moderation_note,
            author_id, author_name, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          linkId,
          mediaKey,
          mediaTitle,
          mediaType,
          safePoster,
          safeYear,
          seasonNumber,
          episodeNumber,
          episodeTitle,
          urlCheck.normalized,
          urlCheck.domain,
          linkType,
          label,
          notes,
          verificationStatus,
          autoVerify ? user.uid : '',
          autoVerify ? user.handle : '',
          '',
          user.uid,
          user.handle,
          now,
          now
        );

        const row = db
          .prepare('SELECT * FROM media_links WHERE id = ?')
          .get(linkId) as Record<string, unknown>;
        return formatLinkRow(row);
      });

      res.status(201).json({ link: created });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: err.message.slice('VALIDATION:'.length) });
        return;
      }
      if (err instanceof Error && err.message.startsWith('CAP:')) {
        res.status(409).json({ error: err.message.slice('CAP:'.length) });
        return;
      }
      console.error('Submit link error:', err);
      res.status(500).json({ error: 'Unable to submit link.' });
    }
  });

  app.post('/api/titles', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    try {
      const title = sanitizeText(req.body?.title, FIELD_LIMITS.titleMax);
      if (!title) {
        res.status(400).json({ error: 'Title is required.' });
        return;
      }
      const mediaType: 'movie' | 'tv' =
        req.body?.mediaType === 'tv' ? 'tv' : 'movie';
      const releaseYear = Math.round(Number(req.body?.releaseYear));
      if (
        !Number.isFinite(releaseYear) ||
        releaseYear < FIELD_LIMITS.yearMin ||
        releaseYear > FIELD_LIMITS.yearMax
      ) {
        res.status(400).json({
          error: `Release year must be between ${FIELD_LIMITS.yearMin} and ${FIELD_LIMITS.yearMax}.`,
        });
        return;
      }

      const genre = sanitizeText(req.body?.genre, FIELD_LIMITS.genreMax);
      if (!genre) {
        res.status(400).json({ error: 'Genre is required.' });
        return;
      }

      const posterCheck = validateOptionalPosterUrl(req.body?.posterUrl);
      if (!posterCheck.valid) {
        res.status(400).json({ error: posterCheck.error || 'Invalid poster URL.' });
        return;
      }

      const creatorOrNetwork = sanitizeText(
        req.body?.creatorOrNetwork,
        FIELD_LIMITS.creatorMax
      );
      const description = sanitizeText(
        req.body?.description,
        FIELD_LIMITS.descriptionMax
      );

      const rawSourceApi = req.body?.sourceApi;
      const sourceApi =
        rawSourceApi === 'tvmaze' ||
        rawSourceApi === 'itunes' ||
        rawSourceApi === 'tmdb'
          ? rawSourceApi
          : 'community';
      const rawExtId =
        sourceApi !== 'community'
          ? sanitizeText(req.body?.externalId, 64)
          : '';
      const externalId = /^[a-z0-9_-]{1,64}$/i.test(rawExtId) ? rawExtId : '';

      const rawUrl =
        typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const hasUrl = rawUrl.length > 0;

      const linkType: LinkCategory = VALID_LINK_TYPES.has(
        req.body?.linkType as LinkCategory
      )
        ? (req.body.linkType as LinkCategory)
        : 'stream';

      const rawLabel = sanitizeText(req.body?.label, FIELD_LIMITS.labelMax);
      const notes = sanitizeText(req.body?.notes, FIELD_LIMITS.notesMax);
      if (hasUrl && !VALID_QUALITY_NOTES.has(notes)) {
        res.status(400).json({
          error: 'Quality selection (SD, 720p, or 1080p) is required when adding a link.',
        });
        return;
      }

      const { seasonNumber, episodeNumber, episodeTitle } = hasUrl
        ? parseSeasonEpisodeInput(
            mediaType,
            req.body?.seasonNumber,
            req.body?.episodeNumber,
            req.body?.episodeTitle
          )
        : { seasonNumber: null, episodeNumber: null, episodeTitle: '' };

      const created = withImmediateTransaction(() => {
        const settings = getGlobalSettings();
        let urlCheck: {
          valid: boolean;
          normalized: string;
          domain: string;
          error?: string;
        } | null = null;
        let label = '';

        if (hasUrl) {
          urlCheck = validateAllowedLinkUrl(rawUrl, settings.allowedDomains);
          if (!urlCheck.valid) {
            throw new Error(`VALIDATION:${urlCheck.error}`);
          }

          label =
            rawLabel.length >= FIELD_LIMITS.labelMin
              ? rawLabel
              : derivePlatformLabelFromDomain(urlCheck.domain);

          if (user.role !== 'admin') {
            const userCountRow = db
              .prepare(
                'SELECT COUNT(*) AS cnt FROM media_links WHERE author_id = ?'
              )
              .get(user.uid) as { cnt: number };
            if (Number(userCountRow.cnt) >= settings.maxLinksPerUser) {
              throw new Error(
                `CAP:You have reached your submission limit of ${settings.maxLinksPerUser} links.`
              );
            }
          }
        }

        const now = Date.now();
        let existingTitleRow: Record<string, unknown> | undefined;
        if (sourceApi !== 'community' && externalId) {
          existingTitleRow = db
            .prepare(
              'SELECT * FROM submitted_titles WHERE source_api = ? AND external_id = ? LIMIT 1'
            )
            .get(sourceApi, externalId) as Record<string, unknown> | undefined;
        }

        const titleId =
          existingTitleRow && typeof existingTitleRow.id === 'string'
            ? existingTitleRow.id
            : generateId('ttl');
        const mediaKey =
          sourceApi !== 'community' && externalId
            ? `${sourceApi}_${externalId}`
            : `community_${titleId}`;

        if (!existingTitleRow) {
          db.prepare(
            `INSERT INTO submitted_titles (
              id, title, media_type, release_year, genre, description, poster_url,
              creator_or_network, source_api, external_id, author_id, author_name,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            titleId,
            title,
            mediaType,
            releaseYear,
            genre,
            description,
            posterCheck.normalized,
            creatorOrNetwork,
            sourceApi,
            externalId,
            user.uid,
            user.handle,
            now,
            now
          );
        }

        if (hasUrl && urlCheck) {
          const domainCountRow =
            mediaType === 'tv'
              ? (db
                  .prepare(
                    `SELECT COUNT(*) AS cnt
                     FROM media_links
                     WHERE media_key = ?
                       AND LOWER(domain) = LOWER(?)
                       AND COALESCE(season_number, 0) = COALESCE(?, 0)
                       AND COALESCE(episode_number, 0) = COALESCE(?, 0)`
                  )
                  .get(
                    mediaKey,
                    urlCheck.domain,
                    seasonNumber,
                    episodeNumber
                  ) as { cnt: number })
              : (db
                  .prepare(
                    `SELECT COUNT(*) AS cnt
                     FROM media_links
                     WHERE media_key = ?
                       AND LOWER(domain) = LOWER(?)`
                  )
                  .get(mediaKey, urlCheck.domain) as { cnt: number });

          if (Number(domainCountRow.cnt) >= settings.maxLinksPerTitle) {
            throw new Error(
              `CAP:Maximum of ${settings.maxLinksPerTitle} links from "${urlCheck.domain}" reached for "${title}".`
            );
          }
        }

        let formattedLink: ReturnType<typeof formatLinkRow> | null = null;
        if (hasUrl && urlCheck) {
          const linkId = generateId('lnk');
          const autoVerify =
            user.role === 'approved_submitter' ||
            user.role === 'moderator' ||
            user.role === 'admin';
          const verificationStatus: VerificationStatus = autoVerify
            ? 'verified'
            : 'pending';

          db.prepare(
            `INSERT INTO media_links (
              id, media_key, media_title, media_type, media_poster_url, media_year,
              season_number, episode_number, episode_title,
              url, domain, link_type, label, notes,
              verification_status, verified_by, verified_by_name, moderation_note,
              author_id, author_name, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            linkId,
            mediaKey,
            title,
            mediaType,
            posterCheck.normalized,
            releaseYear,
            seasonNumber,
            episodeNumber,
            episodeTitle,
            urlCheck.normalized,
            urlCheck.domain,
            linkType,
            label,
            notes,
            verificationStatus,
            autoVerify ? user.uid : '',
            autoVerify ? user.handle : '',
            '',
            user.uid,
            user.handle,
            now,
            now
          );

          const linkRow = db
            .prepare('SELECT * FROM media_links WHERE id = ?')
            .get(linkId) as Record<string, unknown>;
          formattedLink = formatLinkRow(linkRow);
        }

        const titleRow = db
          .prepare('SELECT * FROM submitted_titles WHERE id = ?')
          .get(titleId) as Record<string, unknown>;

        return {
          title: formatTitleRow(titleRow),
          link: formattedLink,
        };
      });

      res.status(201).json(created);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: err.message.slice('VALIDATION:'.length) });
        return;
      }
      if (err instanceof Error && err.message.startsWith('CAP:')) {
        res.status(409).json({ error: err.message.slice('CAP:'.length) });
        return;
      }
      console.error('Submit title error:', err);
      res.status(500).json({ error: 'Unable to publish new title.' });
    }
  });

  app.patch('/api/links/:id/moderate', (req, res) => {
    const mod = requireModerator(req, res);
    if (!mod) return;

    const linkId = sanitizeText(req.params.id, 128);
    const verificationStatus = req.body?.verificationStatus as VerificationStatus;
    if (!VALID_STATUSES.has(verificationStatus)) {
      res.status(400).json({ error: 'Invalid verification status.' });
      return;
    }

    const moderationNote = sanitizeText(req.body?.moderationNote, 300);
    const result = db
      .prepare(
        `UPDATE media_links
         SET verification_status = ?, verified_by = ?, verified_by_name = ?, moderation_note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        verificationStatus,
        mod.uid,
        mod.handle,
        moderationNote,
        Date.now(),
        linkId
      );

    if (result.changes === 0) {
      res.status(404).json({ error: 'Link not found.' });
      return;
    }

    res.json({ ok: true });
  });

  app.delete('/api/links/:id', (req, res) => {
    const viewer = requireAuth(req, res);
    if (!viewer) return;

    const linkId = sanitizeText(req.params.id, 128);
    const existing = db
      .prepare('SELECT id, author_id FROM media_links WHERE id = ?')
      .get(linkId) as { id: string; author_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Link not found.' });
      return;
    }

    const isModOrAdmin = viewer.role === 'moderator' || viewer.role === 'admin';
    if (existing.author_id !== viewer.uid && !isModOrAdmin) {
      res.status(403).json({ error: 'Only the link submitter or a moderator can delete this link.' });
      return;
    }

    const deleted = withImmediateTransaction(() => {
      db.prepare('DELETE FROM link_votes WHERE link_id = ?').run(linkId);
      db.prepare('DELETE FROM link_reports WHERE link_id = ?').run(linkId);
      const resDel = db.prepare('DELETE FROM media_links WHERE id = ?').run(linkId);
      return resDel.changes;
    });

    if (deleted === 0) {
      res.status(404).json({ error: 'Link not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/links/:id/report', (req, res) => {
    const viewer = getAuthUser(req);
    const linkId = sanitizeText(req.params.id, 128);
    if (!linkId) {
      res.status(400).json({ error: 'Valid link ID is required.' });
      return;
    }

    const reason = sanitizeText(req.body?.reason, 300);
    if (reason.length < 2) {
      res.status(400).json({
        error: 'Please enter a reason for reporting this link (e.g., Video deleted).',
      });
      return;
    }
    const details = sanitizeText(req.body?.details, 300);

    const clientIp = req.ip || 'unknown';
    const now = Date.now();
    const recentWindow = (reportIpTimestamps.get(clientIp) || []).filter(
      (ts) => now - ts < 15 * 60 * 1000
    );
    if (recentWindow.length >= 25) {
      res.status(429).json({
        error: 'Too many reports submitted recently. Please wait a few minutes.',
      });
      return;
    }

    const cooldownKey = `${clientIp}:${linkId}`;
    if (!viewer) {
      const lastGuestReport = guestLinkCooldown.get(cooldownKey) || 0;
      if (now - lastGuestReport < 5 * 60 * 1000) {
        res.status(429).json({
          error: 'This link was already reported from your connection recently.',
        });
        return;
      }
    }

    try {
      const reportId = withImmediateTransaction(() => {
        const link = db
          .prepare('SELECT id FROM media_links WHERE id = ?')
          .get(linkId);
        if (!link) {
          throw new Error('NOT_FOUND');
        }

        if (viewer) {
          const existing = db
            .prepare(
              'SELECT id FROM link_reports WHERE link_id = ? AND reporter_id = ?'
            )
            .get(linkId, viewer.uid);
          if (existing) {
            throw new Error('ALREADY_REPORTED');
          }
        }

        const countRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM link_reports WHERE link_id = ?')
          .get(linkId) as { cnt: number };
        if (Number(countRow.cnt) >= 25) {
          throw new Error('ALREADY_QUEUED');
        }

        const id = generateId('rpt');
        db.prepare(
          `INSERT INTO link_reports (
            id, link_id, reason, details, reporter_id, reporter_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          linkId,
          reason,
          details,
          viewer?.uid ?? '',
          viewer?.handle ?? 'Guest',
          now
        );
        return id;
      });

      recentWindow.push(now);
      if (reportIpTimestamps.size > 500) {
        reportIpTimestamps.clear();
      }
      reportIpTimestamps.set(clientIp, recentWindow);

      if (!viewer) {
        if (guestLinkCooldown.size > 1000) {
          guestLinkCooldown.clear();
        }
        guestLinkCooldown.set(cooldownKey, now);
      }

      res.status(201).json({ ok: true, reportId });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Link not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'ALREADY_REPORTED') {
        res.status(409).json({ error: 'You have already reported this link.' });
        return;
      }
      if (err instanceof Error && err.message === 'ALREADY_QUEUED') {
        res.status(409).json({
          error: 'This link has already been flagged for moderator review.',
        });
        return;
      }
      console.error('Report link error:', err);
      res.status(500).json({ error: 'Unable to submit report.' });
    }
  });

  app.delete('/api/links/:id/reports', (req, res) => {
    const mod = requireModerator(req, res);
    if (!mod) return;

    const linkId = sanitizeText(req.params.id, 128);
    db.prepare('DELETE FROM link_reports WHERE link_id = ?').run(linkId);
    res.json({ ok: true });
  });

  app.delete('/api/titles/:id', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const titleId = sanitizeText(req.params.id, 128);
    const mediaKey = `community_${titleId}`;
    const deleted = withImmediateTransaction(() => {
      const links = db
        .prepare('SELECT id FROM media_links WHERE media_key = ?')
        .all(mediaKey) as Array<{ id: string }>;
      for (const l of links) {
        db.prepare('DELETE FROM link_votes WHERE link_id = ?').run(l.id);
        db.prepare('DELETE FROM link_reports WHERE link_id = ?').run(l.id);
      }
      db.prepare('DELETE FROM media_links WHERE media_key = ?').run(mediaKey);
      const resDel = db
        .prepare('DELETE FROM submitted_titles WHERE id = ?')
        .run(titleId);
      return resDel.changes;
    });

    if (deleted === 0) {
      res.status(404).json({ error: 'Submitted title not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/links/:id/vote', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const linkId = sanitizeText(req.params.id, 128);
    try {
      const voted = withImmediateTransaction(() => {
        const link = db
          .prepare('SELECT id FROM media_links WHERE id = ?')
          .get(linkId);
        if (!link) {
          throw new Error('NOT_FOUND');
        }

        const existing = db
          .prepare(
            'SELECT id FROM link_votes WHERE link_id = ? AND author_id = ?'
          )
          .get(linkId, user.uid);
        if (existing) {
          db.prepare(
            'DELETE FROM link_votes WHERE link_id = ? AND author_id = ?'
          ).run(linkId, user.uid);
          return false;
        } else {
          db.prepare(
            'INSERT INTO link_votes (id, link_id, author_id, created_at) VALUES (?, ?, ?, ?)'
          ).run(`${linkId}_${user.uid}`, linkId, user.uid, Date.now());
          return true;
        }
      });

      res.json({ voted });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Link not found.' });
        return;
      }
      console.error('Vote toggle error:', err);
      res.status(500).json({ error: 'Unable to update vote.' });
    }
  });

  app.post('/api/links/:id/click', (req, res) => {
    const linkId = sanitizeText(req.params.id, 128);
    if (!linkId) {
      res.status(400).json({ error: 'Invalid link identifier.' });
      return;
    }

    try {
      const clickCount = withImmediateTransaction(() => {
        const info = db
          .prepare(
            'UPDATE media_links SET click_count = COALESCE(click_count, 0) + 1 WHERE id = ?'
          )
          .run(linkId);
        if (info.changes === 0) {
          throw new Error('NOT_FOUND');
        }
        const row = db
          .prepare('SELECT click_count FROM media_links WHERE id = ?')
          .get(linkId) as { click_count: number } | undefined;
        return Number(row?.click_count ?? 0);
      });

      res.json({ clickCount });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Link not found.' });
        return;
      }
      console.error('Link click count error:', err);
      res.status(500).json({ error: 'Unable to record click.' });
    }
  });

  app.get('/api/users/:handle/profile', (req, res) => {
    const rawHandle = sanitizeText(req.params.handle, 64);
    if (!rawHandle) {
      res.status(400).json({ error: 'Handle is required.' });
      return;
    }

    const userRow = db
      .prepare(
        'SELECT id, handle, role, created_at FROM users WHERE handle_lower = ?'
      )
      .get(rawHandle.toLowerCase()) as
      | { id: string; handle: string; role: MemberRole; created_at: number }
      | undefined;

    if (!userRow) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }

    const viewer = getAuthUser(req);
    const canViewRejected =
      Boolean(viewer) &&
      (viewer!.uid === userRow.id ||
        viewer!.role === 'moderator' ||
        viewer!.role === 'admin');

    const linkRows = (
      canViewRejected
        ? db
            .prepare(
              'SELECT * FROM media_links WHERE author_id = ? ORDER BY created_at DESC'
            )
            .all(userRow.id)
        : db
            .prepare(
              "SELECT * FROM media_links WHERE author_id = ? AND verification_status != 'rejected' ORDER BY created_at DESC"
            )
            .all(userRow.id)
    ) as Array<Record<string, unknown>>;

    const formattedLinks = linkRows.map(formatLinkRow);
    const voteCounts: Record<string, number> = {};
    let totalUpvotes = 0;

    if (formattedLinks.length > 0) {
      const voteRows = db
        .prepare(
          `SELECT link_id, COUNT(*) AS cnt
           FROM link_votes
           WHERE link_id IN (${formattedLinks.map(() => '?').join(',')})
           GROUP BY link_id`
        )
        .all(...formattedLinks.map((l) => l.id)) as Array<{
        link_id: string;
        cnt: number;
      }>;

      for (const vr of voteRows) {
        const count = Number(vr.cnt || 0);
        voteCounts[String(vr.link_id)] = count;
        totalUpvotes += count;
      }
    }

    const forumThreadRow = db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM forum_threads WHERE author_id = ?'
      )
      .get(userRow.id) as { cnt: number } | undefined;

    let verifiedLinks = 0;
    let pendingLinks = 0;
    let rejectedLinks = 0;
    let totalClicks = 0;
    for (const lnk of formattedLinks) {
      if (lnk.verificationStatus === 'verified') verifiedLinks += 1;
      else if (lnk.verificationStatus === 'pending') pendingLinks += 1;
      else if (lnk.verificationStatus === 'rejected') rejectedLinks += 1;
      totalClicks += Number(lnk.clickCount || 0);
    }

    res.json({
      profile: {
        uid: userRow.id,
        handle: userRow.handle,
        role: userRow.role,
        createdAt: Number(userRow.created_at || 0),
      },
      links: formattedLinks,
      voteCounts,
      stats: {
        totalLinks: formattedLinks.length,
        verifiedLinks,
        pendingLinks,
        rejectedLinks,
        totalClicks,
        totalUpvotes,
        forumThreadsCount: Number(forumThreadRow?.cnt ?? 0),
      },
    });
  });

  app.get('/api/admin/members', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const rows = db
      .prepare(
        'SELECT id, handle, role, created_at, updated_at FROM users ORDER BY created_at DESC'
      )
      .all() as Array<{
      id: string;
      handle: string;
      role: MemberRole;
      created_at: number;
      updated_at: number;
    }>;

    res.json({
      members: rows.map((r) => ({
        uid: r.id,
        handle: r.handle,
        displayName: r.handle,
        role: r.role,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  });

  app.patch('/api/admin/members/:uid/role', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const targetUid = sanitizeText(req.params.uid, 128);
    const newRole = req.body?.role as MemberRole;
    if (!VALID_ROLES.has(newRole)) {
      res.status(400).json({ error: 'Invalid member tier.' });
      return;
    }

    if (targetUid === admin.uid && newRole !== 'admin') {
      res.status(400).json({ error: 'You cannot demote your own admin role.' });
      return;
    }

    const result = db
      .prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
      .run(newRole, Date.now(), targetUid);

    if (result.changes === 0) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.put('/api/admin/settings', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const rawDomains = Array.isArray(req.body?.allowedDomains)
      ? (req.body.allowedDomains as unknown[])
      : [];
    const cleanedDomains = Array.from(
      new Set(
        rawDomains
          .map(normalizeDomainEntry)
          .filter((d): d is string => d !== null)
      )
    ).slice(0, FIELD_LIMITS.maxDomainsCount);

    if (cleanedDomains.length === 0) {
      res.status(400).json({ error: 'At least one valid domain is required.' });
      return;
    }

    const rawMaxTitle = Number(req.body?.maxLinksPerTitle);
    const rawMaxUser = Number(req.body?.maxLinksPerUser);
    if (!Number.isFinite(rawMaxTitle) || !Number.isFinite(rawMaxUser)) {
      res.status(400).json({ error: 'Invalid link cap values.' });
      return;
    }

    const maxLinksPerTitle = Math.min(
      FIELD_LIMITS.maxTitleCap,
      Math.max(1, Math.round(rawMaxTitle))
    );
    const maxLinksPerUser = Math.min(
      FIELD_LIMITS.maxUserCap,
      Math.max(1, Math.round(rawMaxUser))
    );

    db.prepare(
      `UPDATE link_settings
       SET allowed_domains = ?, max_links_per_title = ?, max_links_per_user = ?, updated_by = ?, updated_at = ?
       WHERE id = 'global'`
    ).run(
      JSON.stringify(cleanedDomains),
      maxLinksPerTitle,
      maxLinksPerUser,
      admin.uid,
      Date.now()
    );

    res.json({
      settings: getGlobalSettings(),
    });
  });

  app.put('/api/admin/ad', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const rawSlotId =
      typeof req.body?.slotId === 'string' && req.body.slotId.trim()
        ? req.body.slotId.trim()
        : 'hero_top_right';
    if (!VALID_AD_SLOT_IDS.has(rawSlotId as AdSlotId)) {
      res.status(400).json({ error: 'Invalid ad slot identifier.' });
      return;
    }
    const slotId = rawSlotId as AdSlotId;

    const imageCheck = validateOptionalPosterUrl(req.body?.imageUrl);
    if (!imageCheck.valid) {
      res.status(400).json({ error: `Banner Image URL: ${imageCheck.error}` });
      return;
    }

    const rawTargetUrl =
      typeof req.body?.targetUrl === 'string' ? req.body.targetUrl.trim() : '';
    let safeTargetUrl = '';
    if (rawTargetUrl) {
      const targetCheck = validateSafeHttpUrl(rawTargetUrl);
      if (!targetCheck.valid) {
        res
          .status(400)
          .json({ error: `Destination URL: ${targetCheck.error}` });
        return;
      }
      safeTargetUrl = targetCheck.normalized;
    }

    const title = sanitizeText(req.body?.title, 120);
    const subtitle = sanitizeText(req.body?.subtitle, 240);
    const ctaLabel = sanitizeText(req.body?.ctaLabel, 40);

    db.prepare(
      `UPDATE ad_slots
       SET image_url = ?, target_url = ?, title = ?, subtitle = ?, cta_label = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      imageCheck.normalized,
      safeTargetUrl,
      title,
      subtitle,
      ctaLabel,
      admin.uid,
      Date.now(),
      slotId
    );

    res.json({
      slotId,
      ad: getAdSlot(slotId),
    });
  });

  app.put('/api/admin/branding', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const siteTitle = sanitizeText(req.body?.siteTitle, 60);
    const logoCheck = validateOptionalLogoUrl(req.body?.siteLogoUrl);
    if (!logoCheck.valid) {
      res.status(400).json({ error: `Site Logo URL: ${logoCheck.error}` });
      return;
    }
    const heroEyebrow = sanitizeText(req.body?.heroEyebrow, 100);
    const heroHeadline = sanitizeText(req.body?.heroHeadline, 160);
    const heroDescription = sanitizeText(req.body?.heroDescription, 500);
    const footerText = sanitizeText(req.body?.footerText, 200);

    if (!siteTitle) {
      res.status(400).json({ error: 'Site Title is required (1–60 characters).' });
      return;
    }
    if (!heroHeadline) {
      res
        .status(400)
        .json({ error: 'Main Index Headline is required (1–160 characters).' });
      return;
    }

    const now = Date.now();
    db.prepare(
      `INSERT INTO site_branding (
         id, site_title, site_logo_url, hero_eyebrow, hero_headline, hero_description, footer_text, updated_by, updated_at
       ) VALUES ('global', ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         site_title = excluded.site_title,
         site_logo_url = excluded.site_logo_url,
         hero_eyebrow = excluded.hero_eyebrow,
         hero_headline = excluded.hero_headline,
         hero_description = excluded.hero_description,
         footer_text = excluded.footer_text,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      siteTitle,
      logoCheck.normalized,
      heroEyebrow,
      heroHeadline,
      heroDescription,
      footerText,
      admin.uid,
      now
    );

    res.json({
      branding: getSiteBranding(),
    });
  });

  // Live TV Streams (Public read + Admin management)
  app.get('/api/live-tv', (_req, res) => {
    res.json({
      channels: listLiveTvChannels(),
    });
  });

  app.post('/api/admin/live-tv', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const name = sanitizeText(req.body?.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Channel Name is required (1–80 characters).' });
      return;
    }

    const urlCheck = validateLiveStreamUrl(req.body?.streamUrl);
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const logoCheck = validateOptionalLogoUrl(req.body?.logoUrl);
    if (!logoCheck.valid) {
      res.status(400).json({ error: `Channel Logo URL: ${logoCheck.error}` });
      return;
    }

    const streamFormat = validateLiveStreamFormat(req.body?.streamFormat);
    const category = sanitizeText(req.body?.category, 40) || 'General';
    const rawOrder = Number(req.body?.sortOrder ?? 0);
    const sortOrder = Number.isFinite(rawOrder)
      ? Math.max(-9999, Math.min(99999, Math.round(rawOrder)))
      : 0;

    const id = generateId('ltv');
    const now = Date.now();
    db.prepare(
      `INSERT INTO live_tv_channels (
         id, name, stream_url, stream_format, category, logo_url, sort_order, is_active, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      name,
      urlCheck.normalized,
      streamFormat,
      category,
      logoCheck.normalized,
      sortOrder,
      admin.uid,
      now,
      now
    );

    const created = db
      .prepare('SELECT * FROM live_tv_channels WHERE id = ?')
      .get(id) as Record<string, unknown>;

    res.status(201).json({
      channel: formatLiveTvChannelRow(created),
    });
  });

  app.post('/api/admin/live-tv/bulk', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const rawText: string =
      typeof req.body?.text === 'string' ? req.body.text : '';
    const defaultCategory = sanitizeText(req.body?.category, 40) || 'General';
    const lines = rawText
      .split(/\r?\n/)
      .map((l: string) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      res.status(400).json({ error: 'Paste at least one stream URL or M3U entry.' });
      return;
    }

    const parsedEntries: Array<{
      name: string;
      streamUrl: string;
      category: string;
      logoUrl: string;
    }> = [];
    let pendingName = '';
    let pendingCategory = defaultCategory;
    let pendingLogo = '';
    let invalidCount = 0;

    for (const line of lines) {
      if (line.startsWith('#EXTM3U')) continue;
      if (line.startsWith('#EXTINF:')) {
        const commaIdx = line.indexOf(',');
        pendingName =
          commaIdx >= 0 ? sanitizeText(line.slice(commaIdx + 1), 80) : '';
        const groupMatch = line.match(/group-title="([^"]{1,40})"/i);
        pendingCategory = groupMatch?.[1]
          ? sanitizeText(groupMatch[1], 40) || defaultCategory
          : defaultCategory;
        const logoMatch = line.match(/tvg-logo="([^"]{1,600})"/i);
        if (logoMatch?.[1]) {
          const lc = validateOptionalLogoUrl(logoMatch[1]);
          pendingLogo = lc.valid ? lc.normalized : '';
        } else {
          pendingLogo = '';
        }
        continue;
      }
      if (line.startsWith('#')) continue;

      let candidateName = pendingName;
      let candidateUrl = line;
      const pipeIdx = line.indexOf('|');
      if (pipeIdx > 0 && !line.startsWith('http')) {
        candidateName = sanitizeText(line.slice(0, pipeIdx), 80);
        candidateUrl = line.slice(pipeIdx + 1).trim();
      }

      const urlCheck = validateLiveStreamUrl(candidateUrl);
      if (!urlCheck.valid) {
        invalidCount += 1;
        pendingName = '';
        pendingCategory = defaultCategory;
        pendingLogo = '';
        continue;
      }

      if (!candidateName) {
        try {
          const parsed = new URL(urlCheck.normalized);
          const seg =
            parsed.pathname
              .split('/')
              .filter(Boolean)
              .pop()
              ?.replace(/\.(m3u8|ts|m2ts)$/i, '') || parsed.hostname;
          candidateName = sanitizeText(seg.replace(/[_-]+/g, ' '), 80) || parsed.hostname;
        } catch {
          candidateName = 'Live Channel';
        }
      }

      parsedEntries.push({
        name: candidateName,
        streamUrl: urlCheck.normalized,
        category: pendingCategory,
        logoUrl: pendingLogo,
      });

      pendingName = '';
      pendingCategory = defaultCategory;
      pendingLogo = '';

      if (parsedEntries.length >= 100) break;
    }

    if (parsedEntries.length === 0) {
      res.status(400).json({
        error:
          'No valid http:// or https:// .m3u8 / .ts stream URLs found in the input.',
      });
      return;
    }

    const baseTime = Date.now();
    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM live_tv_channels')
      .get() as { m: number } | undefined;
    let nextOrder = Number(maxOrderRow?.m ?? 0) + 1;

    const insertStmt = db.prepare(
      `INSERT INTO live_tv_channels (
         id, name, stream_url, stream_format, category, logo_url, sort_order, is_active, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, 'auto', ?, ?, ?, 1, ?, ?, ?)`
    );

    withImmediateTransaction(() => {
      for (const entry of parsedEntries) {
        insertStmt.run(
          generateId('ltv'),
          entry.name,
          entry.streamUrl,
          entry.category,
          entry.logoUrl,
          nextOrder++,
          admin.uid,
          baseTime,
          baseTime
        );
      }
    });

    res.status(201).json({
      imported: parsedEntries.length,
      failed: invalidCount,
      channels: listLiveTvChannels(),
    });
  });

  app.put('/api/admin/live-tv/:id', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const channelId = sanitizeText(req.params.id, 64);
    const existing = db
      .prepare('SELECT * FROM live_tv_channels WHERE id = ?')
      .get(channelId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Live TV channel not found.' });
      return;
    }

    const name = sanitizeText(req.body?.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Channel Name is required (1–80 characters).' });
      return;
    }

    const urlCheck = validateLiveStreamUrl(req.body?.streamUrl);
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const logoCheck = validateOptionalLogoUrl(req.body?.logoUrl);
    if (!logoCheck.valid) {
      res.status(400).json({ error: `Channel Logo URL: ${logoCheck.error}` });
      return;
    }

    const streamFormat = validateLiveStreamFormat(req.body?.streamFormat);
    const category = sanitizeText(req.body?.category, 40) || 'General';
    const rawOrder = Number(req.body?.sortOrder ?? existing.sort_order ?? 0);
    const sortOrder = Number.isFinite(rawOrder)
      ? Math.max(-9999, Math.min(99999, Math.round(rawOrder)))
      : 0;

    db.prepare(
      `UPDATE live_tv_channels
       SET name = ?, stream_url = ?, stream_format = ?, category = ?, logo_url = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      urlCheck.normalized,
      streamFormat,
      category,
      logoCheck.normalized,
      sortOrder,
      Date.now(),
      channelId
    );

    const updated = db
      .prepare('SELECT * FROM live_tv_channels WHERE id = ?')
      .get(channelId) as Record<string, unknown>;

    res.json({
      channel: formatLiveTvChannelRow(updated),
    });
  });

  app.delete('/api/admin/live-tv/:id', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const channelId = sanitizeText(req.params.id, 64);
    const info = db
      .prepare('DELETE FROM live_tv_channels WHERE id = ?')
      .run(channelId);

    if (info.changes === 0) {
      res.status(404).json({ error: 'Live TV channel not found.' });
      return;
    }

    res.json({ ok: true });
  });

  // Community Forum (Guests can read; only logged-in users can post)
  app.get('/api/forum/threads', (req, res) => {
    const category = validateForumCategory(req.query?.category);
    res.json({
      threads: listForumThreads(category),
    });
  });

  app.get('/api/forum/threads/:id', (req, res) => {
    const threadId = sanitizeText(req.params.id, 64);
    const threadRow = db
      .prepare('SELECT * FROM forum_threads WHERE id = ?')
      .get(threadId) as Record<string, unknown> | undefined;

    if (!threadRow) {
      res.status(404).json({ error: 'Forum thread not found.' });
      return;
    }

    const replyRows = db
      .prepare(
        'SELECT * FROM forum_replies WHERE thread_id = ? ORDER BY created_at ASC'
      )
      .all(threadId) as Array<Record<string, unknown>>;

    res.json({
      thread: formatForumThreadRow(threadRow),
      replies: replyRows.map(formatForumReplyRow),
    });
  });

  app.post('/api/forum/threads', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const category = validateForumCategory(req.body?.category);
    if (!category) {
      res.status(400).json({
        error: 'Category must be one of: General, TV, Movies, Live TV.',
      });
      return;
    }

    const title = sanitizeText(req.body?.title, 140);
    if (title.length < 3) {
      res
        .status(400)
        .json({ error: 'Thread title must be 3–140 characters.' });
      return;
    }

    const body = sanitizeText(req.body?.body, 4000);
    if (body.length < 3) {
      res
        .status(400)
        .json({ error: 'Thread message must be 3–4,000 characters.' });
      return;
    }

    const id = generateId('frm');
    const now = Date.now();
    db.prepare(
      `INSERT INTO forum_threads (
         id, category, title, body, author_id, author_handle, author_role,
         is_pinned, is_locked, reply_count, last_activity_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?)`
    ).run(
      id,
      category,
      title,
      body,
      user.uid,
      user.handle,
      user.role,
      now,
      now,
      now
    );

    const created = db
      .prepare('SELECT * FROM forum_threads WHERE id = ?')
      .get(id) as Record<string, unknown>;

    res.status(201).json({
      thread: formatForumThreadRow(created),
    });
  });

  app.post('/api/forum/threads/:id/replies', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const threadId = sanitizeText(req.params.id, 64);
    const body = sanitizeText(req.body?.body, 3000);
    if (!body) {
      res.status(400).json({ error: 'Reply message cannot be empty.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM forum_threads WHERE id = ?')
      .get(threadId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Forum thread not found.' });
      return;
    }

    const isMod = user.role === 'moderator' || user.role === 'admin';
    if (Boolean(Number(existing.is_locked || 0)) && !isMod) {
      res.status(403).json({ error: 'This thread is locked to new replies.' });
      return;
    }

    const replyId = generateId('frp');
    const now = Date.now();

    const updatedThread = withImmediateTransaction(() => {
      db.prepare(
        `INSERT INTO forum_replies (
           id, thread_id, body, author_id, author_handle, author_role, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(replyId, threadId, body, user.uid, user.handle, user.role, now, now);

      db.prepare(
        `UPDATE forum_threads
         SET reply_count = (SELECT COUNT(*) FROM forum_replies WHERE thread_id = ?),
             last_activity_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(threadId, now, now, threadId);

      return db
        .prepare('SELECT * FROM forum_threads WHERE id = ?')
        .get(threadId) as Record<string, unknown>;
    });

    const createdReply = db
      .prepare('SELECT * FROM forum_replies WHERE id = ?')
      .get(replyId) as Record<string, unknown>;

    res.status(201).json({
      reply: formatForumReplyRow(createdReply),
      thread: formatForumThreadRow(updatedThread),
    });
  });

  app.patch('/api/forum/threads/:id', (req, res) => {
    const mod = requireModerator(req, res);
    if (!mod) return;

    const threadId = sanitizeText(req.params.id, 64);
    const existing = db
      .prepare('SELECT * FROM forum_threads WHERE id = ?')
      .get(threadId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Forum thread not found.' });
      return;
    }

    const isPinned =
      typeof req.body?.isPinned === 'boolean'
        ? req.body.isPinned
          ? 1
          : 0
        : Number(existing.is_pinned || 0);
    const isLocked =
      typeof req.body?.isLocked === 'boolean'
        ? req.body.isLocked
          ? 1
          : 0
        : Number(existing.is_locked || 0);

    db.prepare(
      'UPDATE forum_threads SET is_pinned = ?, is_locked = ?, updated_at = ? WHERE id = ?'
    ).run(isPinned, isLocked, Date.now(), threadId);

    const updated = db
      .prepare('SELECT * FROM forum_threads WHERE id = ?')
      .get(threadId) as Record<string, unknown>;

    res.json({
      thread: formatForumThreadRow(updated),
    });
  });

  app.delete('/api/forum/threads/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const threadId = sanitizeText(req.params.id, 64);
    const existing = db
      .prepare('SELECT * FROM forum_threads WHERE id = ?')
      .get(threadId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Forum thread not found.' });
      return;
    }

    const isMod = user.role === 'moderator' || user.role === 'admin';
    if (String(existing.author_id) !== user.uid && !isMod) {
      res.status(403).json({ error: 'You can only delete your own threads.' });
      return;
    }

    withImmediateTransaction(() => {
      db.prepare('DELETE FROM forum_replies WHERE thread_id = ?').run(threadId);
      db.prepare('DELETE FROM forum_threads WHERE id = ?').run(threadId);
    });

    res.json({ ok: true });
  });

  app.delete('/api/forum/replies/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const replyId = sanitizeText(req.params.id, 64);
    const existing = db
      .prepare('SELECT * FROM forum_replies WHERE id = ?')
      .get(replyId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Forum reply not found.' });
      return;
    }

    const isMod = user.role === 'moderator' || user.role === 'admin';
    if (String(existing.author_id) !== user.uid && !isMod) {
      res.status(403).json({ error: 'You can only delete your own replies.' });
      return;
    }

    const threadId = String(existing.thread_id || '');
    const updatedThread = withImmediateTransaction(() => {
      db.prepare('DELETE FROM forum_replies WHERE id = ?').run(replyId);
      db.prepare(
        `UPDATE forum_threads
         SET reply_count = (SELECT COUNT(*) FROM forum_replies WHERE thread_id = ?),
             updated_at = ?
         WHERE id = ?`
      ).run(threadId, Date.now(), threadId);
      return db
        .prepare('SELECT * FROM forum_threads WHERE id = ?')
        .get(threadId) as Record<string, unknown> | undefined;
    });

    res.json({
      ok: true,
      thread: updatedThread ? formatForumThreadRow(updatedThread) : null,
    });
  });

  // Private Team Chat (Admin, Moderator & Approved Submitter only)
  app.get('/api/team-messages', (req, res) => {
    const user = requireTrustedTeamMember(req, res);
    if (!user) return;

    res.json({
      messages: listTeamMessages(),
      members: listTeamMembers(),
    });
  });

  app.post('/api/team-messages', (req, res) => {
    const user = requireTrustedTeamMember(req, res);
    if (!user) return;

    const body = sanitizeText(req.body?.body, 2000);
    if (!body) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }

    const id = generateId('tmsg');
    const now = Date.now();

    db.prepare(
      `INSERT INTO team_messages (
         id, body, author_id, author_handle, author_role, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, body, user.uid, user.handle, user.role, now, now);

    const created = db
      .prepare(
        `SELECT tm.*, u.role AS current_role
         FROM team_messages tm
         LEFT JOIN users u ON u.id = tm.author_id
         WHERE tm.id = ?`
      )
      .get(id) as Record<string, unknown>;

    res.status(201).json({
      message: formatTeamMessageRow(created),
    });
  });

  app.delete('/api/team-messages/:id', (req, res) => {
    const user = requireTrustedTeamMember(req, res);
    if (!user) return;

    const messageId = sanitizeText(req.params.id, 64);
    const existing = db
      .prepare('SELECT id, author_id FROM team_messages WHERE id = ?')
      .get(messageId) as { id: string; author_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Team message not found.' });
      return;
    }

    const isMod = user.role === 'moderator' || user.role === 'admin';
    if (String(existing.author_id) !== user.uid && !isMod) {
      res.status(403).json({ error: 'You can only delete your own messages.' });
      return;
    }

    db.prepare('DELETE FROM team_messages WHERE id = ?').run(messageId);
    res.json({ ok: true });
  });

  // Signed-in Member Lobby Chatbox (Signed-in users only; Admin can clear all)
  app.get('/api/member-chat', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    res.json({
      messages: listMemberChatMessages(),
    });
  });

  app.post('/api/member-chat', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const body = sanitizeText(req.body?.body, 500);
    if (!body) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }

    const id = generateId('mcht');
    const now = Date.now();

    db.prepare(
      `INSERT INTO member_chat_messages (
         id, body, author_id, author_handle, author_role, created_at
       ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, body, user.uid, user.handle, user.role, now);

    const created = db
      .prepare(
        `SELECT mc.*, u.role AS current_role
         FROM member_chat_messages mc
         LEFT JOIN users u ON u.id = mc.author_id
         WHERE mc.id = ?`
      )
      .get(id) as Record<string, unknown>;

    res.status(201).json({
      message: formatMemberChatRow(created),
    });
  });

  app.delete('/api/member-chat', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    db.prepare('DELETE FROM member_chat_messages').run();
    res.json({ ok: true });
  });

  app.delete('/api/member-chat/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const messageId = sanitizeText(req.params.id, 64);
    const existing = db
      .prepare('SELECT id, author_id FROM member_chat_messages WHERE id = ?')
      .get(messageId) as { id: string; author_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Chat message not found.' });
      return;
    }

    const isMod = user.role === 'moderator' || user.role === 'admin';
    if (String(existing.author_id) !== user.uid && !isMod) {
      res.status(403).json({ error: 'You can only delete your own messages.' });
      return;
    }

    db.prepare('DELETE FROM member_chat_messages WHERE id = ?').run(messageId);
    res.json({ ok: true });
  });

  // Admin TVMaze Full Index Sync & URL Batch Import
  app.get('/api/admin/tvmaze/status', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    res.json({ status: getTvMazeSyncStatus() });
  });

  app.post('/api/admin/tvmaze/sync', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const rawMaxPages = req.body?.maxPages;
    const maxPages =
      typeof rawMaxPages === 'number' && Number.isFinite(rawMaxPages) && rawMaxPages > 0
        ? Math.min(500, Math.round(rawMaxPages))
        : undefined;
    const reset = req.body?.reset === true;

    startBackgroundTvMazeSync({ maxPages, reset });
    res.json({ status: getTvMazeSyncStatus() });
  });

  app.post('/api/admin/tvmaze/stop', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    tvMazeSyncRuntime.abortRequested = true;
    res.json({ status: getTvMazeSyncStatus() });
  });

  app.post('/api/admin/tvmaze/import-urls', async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    try {
      const rawInput = typeof req.body?.input === 'string' ? req.body.input : '';
      const tokens = rawInput
        .split(/[\s,]+/)
        .map((t: string) => t.trim())
        .filter(Boolean)
        .slice(0, 100);

      if (tokens.length === 0) {
        res.status(400).json({
          error:
            'Paste at least one TVMaze show URL (e.g. https://www.tvmaze.com/shows/82/game-of-thrones) or page URL.',
        });
        return;
      }

      const showIds = new Set<string>();
      const pageNums = new Set<number>();
      let invalidCount = 0;

      for (const token of tokens) {
        if (/^\d{1,8}$/.test(token)) {
          showIds.add(token);
          continue;
        }
        try {
          const parsed = new URL(token);
          const host = parsed.hostname.toLowerCase();
          if (
            host !== 'tvmaze.com' &&
            host !== 'www.tvmaze.com' &&
            host !== 'api.tvmaze.com'
          ) {
            invalidCount++;
            continue;
          }
          const showMatch = parsed.pathname.match(/^\/shows\/(\d{1,8})(?:\/|$)/);
          if (showMatch) {
            showIds.add(showMatch[1]);
            continue;
          }
          if (
            parsed.pathname === '/shows' &&
            parsed.searchParams.has('page') &&
            /^\d{1,4}$/.test(parsed.searchParams.get('page') || '')
          ) {
            pageNums.add(Number(parsed.searchParams.get('page')));
            continue;
          }
          invalidCount++;
        } catch {
          invalidCount++;
        }
      }

      if (showIds.size === 0 && pageNums.size === 0) {
        res.status(400).json({
          error:
            'No valid TVMaze URLs or IDs found. Expected URLs like https://www.tvmaze.com/shows/82/game-of-thrones or https://api.tvmaze.com/shows?page=0.',
        });
        return;
      }

      let imported = 0;
      let failed = invalidCount;

      for (const page of pageNums) {
        try {
          const pageRes = await fetchTvMazePage(page);
          if (pageRes.status === 200 && pageRes.shows.length > 0) {
            imported += upsertTvMazeShows(pageRes.shows);
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
        await sleep(300);
      }

      for (const showId of showIds) {
        try {
          const r = await tvMazeHttpGetJson<TvMazeShow>(
            `https://api.tvmaze.com/shows/${encodeURIComponent(showId)}`,
            12000
          );
          if (r.status !== 200 || !r.data) {
            failed++;
            continue;
          }
          imported += upsertTvMazeShows([r.data]);
        } catch {
          failed++;
        }
        if (showIds.size > 5) {
          await sleep(200);
        }
      }

      catalogCache = null;
      searchCache.clear();

      res.json({
        imported,
        failed,
        status: getTvMazeSyncStatus(),
      });
    } catch (err) {
      console.error('TVMaze URL import error:', err);
      res.status(500).json({ error: 'Unable to import TVMaze URLs.' });
    }
  });

  // Admin TMDB Movie Index Sync & URL Batch Import
  app.get('/api/admin/tmdb/status', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    res.json({ status: getTmdbSyncStatus() });
  });

  app.post('/api/admin/tmdb/sync', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    if (!isTmdbConfigured()) {
      res.status(400).json({
        error:
          'TMDB_API_KEY is not configured on the server yet. Add TMDB_API_KEY=... to your .env file and restart the server.',
      });
      return;
    }

    const mode: 'popular' | 'year' =
      req.body?.mode === 'year' ? 'year' : 'popular';
    const rawMaxPages = req.body?.maxPages;
    const maxPages =
      typeof rawMaxPages === 'number' && Number.isFinite(rawMaxPages) && rawMaxPages > 0
        ? Math.min(1000, Math.round(rawMaxPages))
        : undefined;
    const reset = req.body?.reset === true;

    startBackgroundTmdbSync({ mode, maxPages, reset });
    res.json({ status: getTmdbSyncStatus() });
  });

  app.post('/api/admin/tmdb/stop', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    tmdbSyncRuntime.abortRequested = true;
    res.json({ status: getTmdbSyncStatus() });
  });

  app.post('/api/admin/tmdb/import-urls', async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    if (!isTmdbConfigured()) {
      res.status(400).json({
        error:
          'TMDB_API_KEY is not configured on the server yet. Add TMDB_API_KEY=... to your .env file and restart the server.',
      });
      return;
    }

    try {
      const rawInput = typeof req.body?.input === 'string' ? req.body.input : '';
      const tokens = rawInput
        .split(/[\s,]+/)
        .map((t: string) => t.trim())
        .filter(Boolean)
        .slice(0, 100);

      if (tokens.length === 0) {
        res.status(400).json({
          error:
            'Paste at least one TMDB movie URL (e.g. https://www.themoviedb.org/movie/550-fight-club) or numeric ID.',
        });
        return;
      }

      const movieIds = new Set<string>();
      let invalidCount = 0;

      for (const token of tokens) {
        if (/^\d{1,10}$/.test(token)) {
          movieIds.add(token);
          continue;
        }
        try {
          const parsed = new URL(token);
          const host = parsed.hostname.toLowerCase();
          if (host !== 'themoviedb.org' && host !== 'www.themoviedb.org') {
            invalidCount++;
            continue;
          }
          const movieMatch = parsed.pathname.match(/^\/movie\/(\d{1,10})(?:-|\/|$)/);
          if (movieMatch) {
            movieIds.add(movieMatch[1]);
            continue;
          }
          invalidCount++;
        } catch {
          invalidCount++;
        }
      }

      if (movieIds.size === 0) {
        res.status(400).json({
          error:
            'No valid TMDB movie URLs or IDs found. Expected URLs like https://www.themoviedb.org/movie/550-fight-club or numeric IDs.',
        });
        return;
      }

      let imported = 0;
      let failed = invalidCount;

      for (const movieId of movieIds) {
        try {
          const item = await fetchTmdbDetails('movie', movieId);
          if (!item.title) {
            failed++;
            continue;
          }
          imported += upsertTmdbCatalogItems([
            {
              item,
              tmdbId: Number(movieId),
              popularity: 10,
            },
          ]);
        } catch {
          failed++;
        }
        if (movieIds.size > 5) {
          await sleep(200);
        }
      }

      catalogCache = null;
      searchCache.clear();

      res.json({
        imported,
        failed,
        status: getTmdbSyncStatus(),
      });
    } catch (err) {
      console.error('TMDB URL import error:', err);
      res.status(500).json({ error: 'Unable to import TMDB URLs.' });
    }
  });

  // Admin Site Backup & Restore
  app.get('/api/admin/backup/summary', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    res.json({ counts: getBackupSummary() });
  });

  app.get('/api/admin/backup', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    try {
      const includeCatalog = req.query.includeCatalog !== '0';
      const payload = buildSiteBackupPayload(includeCatalog);
      const d = new Date(payload.createdAt);
      const stamp = [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0'),
        '-',
        String(d.getHours()).padStart(2, '0'),
        String(d.getMinutes()).padStart(2, '0'),
      ].join('');
      const filename = `cinearchive-backup-${stamp}.json`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(JSON.stringify(payload));
    } catch (err) {
      console.error('Site backup export error:', err);
      res.status(500).json({ error: 'Unable to generate site backup.' });
    }
  });

  app.post('/api/admin/backup/restore', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    if (tvMazeSyncRuntime.syncing || tmdbSyncRuntime.syncing) {
      res.status(409).json({
        error:
          'Stop active TMDB or TVMaze background syncs before restoring a backup.',
      });
      return;
    }

    restoreBackupJsonParser(req, res, (parseErr) => {
      if (parseErr) {
        res.status(400).json({
          error: 'Invalid or oversized backup JSON file (100 MB maximum).',
        });
        return;
      }

      try {
        const result = restoreSiteBackupPayload(req.body);
        const restoredAdminRow = db
          .prepare('SELECT id, role FROM users WHERE id = ?')
          .get(admin.uid) as { id: string; role: MemberRole } | undefined;
        const sessionValid = Boolean(
          restoredAdminRow && restoredAdminRow.role === 'admin'
        );

        res.json({
          ok: true,
          counts: result.counts,
          catalogRestored: result.catalogRestored,
          sessionValid,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.startsWith('VALIDATION:')) {
          res.status(400).json({ error: msg.slice('VALIDATION:'.length) });
          return;
        }
        console.error('Site backup restore error:', err);
        res.status(500).json({ error: 'Unable to restore backup file.' });
      }
    });
  });

  // Live Movie & TV API Routes
  app.get('/api/catalog', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      if (
        !refresh &&
        catalogCache &&
        Date.now() - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS &&
        catalogCache.items.some((i) => i.mediaType === 'tv')
      ) {
        res.json({
          items: catalogCache.items,
          sources: catalogCache.sources,
          totalTvCount: getStoredTvMazeCount(),
          totalMovieCount: getStoredTmdbMovieCount(),
          cached: true,
        });
        return;
      }

      const fresh = await buildInitialCatalog();
      catalogCache = fresh;
      res.json({
        items: fresh.items,
        sources: fresh.sources,
        totalTvCount: getStoredTvMazeCount(),
        totalMovieCount: getStoredTmdbMovieCount(),
        cached: false,
      });
    } catch (err) {
      console.error('Catalog API error:', err);
      res.status(502).json({
        error: 'Unable to fetch catalog from upstream movie and TV APIs. Please try again.',
      });
    }
  });

  app.get('/api/movie/catalog', (req, res) => {
    try {
      const rawOffset = Number(req.query.offset ?? 0);
      const rawLimit = Number(req.query.limit ?? 48);
      const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
      const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(120, Math.floor(rawLimit)) : 48;
      const genre =
        typeof req.query.genre === 'string'
          ? sanitizeText(req.query.genre, 50) || 'all'
          : 'all';
      const rawSort = typeof req.query.sort === 'string' ? req.query.sort : 'featured';
      const sort: 'featured' | 'year' | 'rating' | 'links' =
        rawSort === 'year' || rawSort === 'rating' || rawSort === 'links'
          ? rawSort
          : 'featured';

      const { items, totalCount } = queryStoredTmdbMovies({
        offset,
        limit,
        genre,
        sort,
      });
      const genres = getStoredTmdbMovieGenres();

      res.json({
        items,
        totalCount,
        genres,
        hasMore: offset + items.length < totalCount,
      });
    } catch (err) {
      console.error('Movie catalog pagination error:', err);
      res.status(500).json({ error: 'Unable to load movies from database.' });
    }
  });

  app.get('/api/tv/catalog', (req, res) => {
    try {
      const rawOffset = Number(req.query.offset ?? 0);
      const rawLimit = Number(req.query.limit ?? 48);
      const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
      const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(120, Math.floor(rawLimit)) : 48;
      const genre =
        typeof req.query.genre === 'string'
          ? sanitizeText(req.query.genre, 50) || 'all'
          : 'all';
      const rawSort = typeof req.query.sort === 'string' ? req.query.sort : 'featured';
      const sort: 'featured' | 'year' | 'rating' | 'links' =
        rawSort === 'year' || rawSort === 'rating' || rawSort === 'links'
          ? rawSort
          : 'featured';

      const { items, totalCount } = queryStoredTvMazeShows({
        offset,
        limit,
        genre,
        sort,
      });
      const genres = getStoredTvMazeGenres();

      res.json({
        items,
        totalCount,
        genres,
        hasMore: offset + items.length < totalCount,
      });
    } catch (err) {
      console.error('TV catalog pagination error:', err);
      res.status(500).json({ error: 'Unable to load TV shows from database.' });
    }
  });

  app.get('/api/search', async (req, res) => {
    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const rawType = typeof req.query.type === 'string' ? req.query.type : 'all';
      const mediaTypeFilter: 'all' | 'movie' | 'tv' =
        rawType === 'movie' || rawType === 'tv' ? rawType : 'all';

      if (!rawQuery || rawQuery.length > 100) {
        res.status(400).json({ error: 'Search query must be between 1 and 100 characters.' });
        return;
      }

      const cacheKey = `${mediaTypeFilter}:${rawQuery.toLowerCase()}`;
      const existingCache = searchCache.get(cacheKey);
      if (existingCache && Date.now() - existingCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
        res.json({
          items: existingCache.items,
          sources: existingCache.sources,
          cached: true,
        });
        return;
      }

      const tasks: Array<Promise<CatalogItem[]>> = [];
      const sources: string[] = [];

      if (mediaTypeFilter === 'all' || mediaTypeFilter === 'movie') {
        if (isTmdbConfigured()) {
          tasks.push(fetchTmdbSearch(rawQuery, 'movie'));
          sources.push('TMDB Movies');
        }
      }
      if (mediaTypeFilter === 'all' || mediaTypeFilter === 'tv') {
        tasks.push(fetchTvMazeSearch(rawQuery));
        sources.push('TVMaze Search');
      }

      const settled = await Promise.allSettled(tasks);
      const seen = new Set<string>();
      const combined: CatalogItem[] = [];

      if (mediaTypeFilter === 'all' || mediaTypeFilter === 'movie') {
        const localMovies = searchStoredTmdbMovies(rawQuery, 40);
        if (localMovies.length > 0 && !sources.includes('TMDB Movies')) {
          sources.unshift('TMDB Movies');
        }
        for (const item of localMovies) {
          if (!seen.has(item.mediaKey)) {
            seen.add(item.mediaKey);
            combined.push(item);
          }
        }
      }

      if (mediaTypeFilter === 'all' || mediaTypeFilter === 'tv') {
        const localShows = searchStoredTvMazeShows(rawQuery, 40);
        for (const item of localShows) {
          if (!seen.has(item.mediaKey)) {
            seen.add(item.mediaKey);
            combined.push(item);
          }
        }
      }

      for (const result of settled) {
        if (result.status === 'fulfilled') {
          for (const item of result.value) {
            if (!seen.has(item.mediaKey)) {
              seen.add(item.mediaKey);
              combined.push(item);
            }
          }
        }
      }

      const entry: CacheEntry = {
        items: combined,
        fetchedAt: Date.now(),
        sources,
      };
      if (searchCache.size > 100) {
        const firstKey = searchCache.keys().next().value;
        if (firstKey) searchCache.delete(firstKey);
      }
      searchCache.set(cacheKey, entry);

      res.json({
        items: combined,
        sources,
        cached: false,
      });
    } catch (err) {
      console.error('Search API error:', err);
      res.status(502).json({
        error: 'Unable to search upstream movie and TV APIs.',
      });
    }
  });

  app.get('/api/tmdb/search', async (req, res) => {
    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const rawType = typeof req.query.type === 'string' ? req.query.type : 'all';
      const mediaTypeFilter: 'all' | 'movie' | 'tv' =
        rawType === 'movie' || rawType === 'tv' ? rawType : 'all';

      if (!rawQuery || rawQuery.length > 100) {
        res.status(400).json({ error: 'Search query must be between 1 and 100 characters.' });
        return;
      }

      const tmdbReady = isTmdbConfigured();
      if (tmdbReady) {
        const cacheKey = `tmdb:${mediaTypeFilter}:${rawQuery.toLowerCase()}`;
        const existingCache = searchCache.get(cacheKey);
        if (
          existingCache &&
          Date.now() - existingCache.fetchedAt < CATALOG_CACHE_TTL_MS
        ) {
          res.json({
            items: existingCache.items,
            source: 'tmdb',
            tmdbConfigured: true,
            cached: true,
          });
          return;
        }

        const liveItems = await fetchTmdbSearch(rawQuery, mediaTypeFilter);
        const seen = new Set<string>();
        const items: CatalogItem[] = [];
        if (mediaTypeFilter === 'all' || mediaTypeFilter === 'movie') {
          for (const item of searchStoredTmdbMovies(rawQuery, 20)) {
            if (!seen.has(item.mediaKey)) {
              seen.add(item.mediaKey);
              items.push(item);
            }
          }
        }
        for (const item of liveItems) {
          if (!seen.has(item.mediaKey)) {
            seen.add(item.mediaKey);
            items.push(item);
          }
        }

        if (searchCache.size > 100) {
          const firstKey = searchCache.keys().next().value;
          if (firstKey) searchCache.delete(firstKey);
        }
        searchCache.set(cacheKey, {
          items,
          fetchedAt: Date.now(),
          sources: ['TMDB'],
        });

        res.json({
          items,
          source: 'tmdb',
          tmdbConfigured: true,
          cached: false,
        });
        return;
      }

      // Local TMDB SQLite + TVMaze search when TMDB_API_KEY is not configured yet
      const tvLive =
        mediaTypeFilter === 'all' || mediaTypeFilter === 'tv'
          ? await fetchTvMazeSearch(rawQuery).catch(() => [] as CatalogItem[])
          : [];

      const seen = new Set<string>();
      const combined: CatalogItem[] = [];
      if (mediaTypeFilter === 'all' || mediaTypeFilter === 'movie') {
        for (const item of searchStoredTmdbMovies(rawQuery, 20)) {
          if (!seen.has(item.mediaKey)) {
            seen.add(item.mediaKey);
            combined.push(item);
          }
        }
      }
      if (mediaTypeFilter === 'all' || mediaTypeFilter === 'tv') {
        for (const item of searchStoredTvMazeShows(rawQuery, 20)) {
          if (!seen.has(item.mediaKey)) {
            seen.add(item.mediaKey);
            combined.push(item);
          }
        }
        for (const item of tvLive) {
          if (!seen.has(item.mediaKey)) {
            seen.add(item.mediaKey);
            combined.push(item);
          }
        }
      }

      res.json({
        items: combined.slice(0, 25),
        source: 'local',
        tmdbConfigured: false,
        cached: false,
      });
    } catch (err) {
      console.error('TMDB search error:', err);
      res.status(502).json({
        error: 'Unable to search title database right now.',
      });
    }
  });

  app.get('/api/tmdb/details/:mediaType/:id', async (req, res) => {
    try {
      const mediaType = req.params.mediaType === 'tv' ? 'tv' : req.params.mediaType === 'movie' ? 'movie' : null;
      const numericId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!mediaType || !/^\d{1,10}$/.test(numericId)) {
        res.status(400).json({ error: 'Valid media type and numeric TMDB ID are required.' });
        return;
      }

      if (!isTmdbConfigured()) {
        res.status(503).json({ error: 'TMDB API key is not configured.' });
        return;
      }

      const item = await fetchTmdbDetails(mediaType, numericId);
      res.json({ item });
    } catch (err) {
      console.error('TMDB details error:', err);
      res.status(502).json({ error: 'Unable to fetch full title metadata from TMDB.' });
    }
  });

  app.get('/api/tv/:externalId/episodes', async (req, res) => {
    try {
      const externalId =
        typeof req.params.externalId === 'string'
          ? req.params.externalId.trim()
          : '';
      const tmdbMatch = externalId.match(/^tmdb_(?:tv_)?(\d{1,10})$/);
      const isNumericTvMaze = /^\d{1,10}$/.test(externalId);

      if (!tmdbMatch && !isNumericTvMaze) {
        res.status(400).json({ error: 'Valid TV show ID is required.' });
        return;
      }

      const refresh = req.query.refresh === '1';
      const cached = tvEpisodesCache.get(externalId);
      if (!refresh && cached && Date.now() - cached.fetchedAt < CATALOG_CACHE_TTL_MS) {
        res.json({ seasons: cached.seasons, cached: true });
        return;
      }

      const seasons = tmdbMatch
        ? isTmdbConfigured()
          ? await fetchTmdbTvEpisodes(tmdbMatch[1])
          : []
        : await fetchTvMazeEpisodes(externalId);

      if (tvEpisodesCache.size > 150) {
        const oldestKey = tvEpisodesCache.keys().next().value;
        if (oldestKey) tvEpisodesCache.delete(oldestKey);
      }
      tvEpisodesCache.set(externalId, { seasons, fetchedAt: Date.now() });

      res.json({ seasons, cached: false });
    } catch (err) {
      console.error('TV episodes API error:', err);
      res.status(502).json({ error: 'Unable to fetch seasons and episodes.' });
    }
  });

  app.get('/api/tv/countdown', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const rawSource = typeof req.query.source === 'string' ? req.query.source : 'all';
      const source: 'all' | 'tv' | 'web' =
        rawSource === 'tv' || rawSource === 'web' ? rawSource : 'all';
      const rawFilter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
      const filter: 'all' | 'popular' =
        rawFilter === 'popular' ? 'popular' : 'all';

      let baseItems: TvCountdownItem[];
      let fetchedAt: number;
      let cached = false;

      if (
        !refresh &&
        countdownCache &&
        Date.now() - countdownCache.fetchedAt < COUNTDOWN_CACHE_TTL_MS
      ) {
        baseItems = countdownCache.items;
        fetchedAt = countdownCache.fetchedAt;
        cached = true;
      } else {
        baseItems = await fetchTvMazeCountdown();
        fetchedAt = Date.now();
        countdownCache = { items: baseItems, fetchedAt };
      }

      const nowCutoff = Date.now() - 30 * 60 * 1000;
      let filtered = baseItems.filter((item) => {
        const ms = Date.parse(item.airstamp);
        return Number.isFinite(ms) && ms >= nowCutoff;
      });

      if (source !== 'all') {
        filtered = filtered.filter((item) => item.sourceType === source);
      }

      if (filter === 'popular') {
        filtered = filtered.filter(
          (item) => item.weight >= 70 || (item.show.rating ?? 0) >= 7.0
        );
      }

      res.json({
        items: filtered,
        totalCount: filtered.length,
        fetchedAt,
        cached,
      });
    } catch (err) {
      console.error('TV countdown API error:', err);
      res.status(502).json({
        error: 'Unable to fetch upcoming TV schedule from TVMaze right now.',
      });
    }
  });

  // Ensure unknown /api/* paths always return JSON 404 rather than SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const disableHmr =
      process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `CineArchive server listening on http://0.0.0.0:${PORT} (SQLite DB: ${getDbPath()})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
