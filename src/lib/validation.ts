import type {
  LinkCategory,
  LinkSettingsRecord,
  MediaType,
  ReportReason,
  SiteBrandingRecord,
} from '../types/media';

// Synchronized with server/validation.ts bounds
export const FIELD_LIMITS = {
  titleMax: 160,
  genreMax: 60,
  descriptionMax: 1000,
  posterUrlMax: 600,
  creatorMax: 120,
  urlMin: 10,
  urlMax: 800,
  labelMin: 2,
  labelMax: 80,
  notesMax: 400,
  yearMin: 1888,
  yearMax: 2035,
  maxDomainsCount: 40,
  maxTitleCap: 50,
  maxUserCap: 100,
} as const;

export const DEFAULT_ALLOWED_DOMAINS: string[] = [
  'asiastreampro.com',
  'voe.sx',
  'youtube.com',
  'streamcash.to',
  'mixdrop.ag',
  'byseraguci.com',
];

export const DEFAULT_LINK_SETTINGS: LinkSettingsRecord = {
  allowedDomains: DEFAULT_ALLOWED_DOMAINS,
  maxLinksPerTitle: 5,
  maxLinksPerUser: 15,
};

export const DEFAULT_SITE_BRANDING: SiteBrandingRecord = {
  siteTitle: 'CineArchive',
  siteLogoUrl: '/src/assets/images/site_logo.jpg',
  heroEyebrow: 'Film & Television Screening Index',
  heroHeadline: 'Cinema and television, linked by viewers.',
  heroDescription:
    'Browse feature films and television series, track live TV episode countdowns, and submit verified links from approved platforms.',
  footerText: 'Catalog powered by TMDB & TVMaze APIs',
};

const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[a-zA-Z0-9.-]+(\/.*|\?.*|#.*)?$/;
const VALID_DOMAIN_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export function sanitizeText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function normalizeDomainEntry(raw: string): string | null {
  let cleaned = raw.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//i, '');
  cleaned = cleaned.split('/')[0] || '';
  cleaned = cleaned.split('?')[0] || '';
  cleaned = cleaned.replace(/^www\./i, '');
  if (!cleaned || cleaned.length < 3 || cleaned.length > 120) return null;
  if (!VALID_DOMAIN_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function validateSafeHttpUrl(rawUrl: string): {
  valid: boolean;
  normalized: string;
  domain: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', domain: '', error: 'URL is required.' };
  }
  if (trimmed.length < FIELD_LIMITS.urlMin || trimmed.length > FIELD_LIMITS.urlMax) {
    return {
      valid: false,
      normalized: '',
      domain: '',
      error: `URL must be between ${FIELD_LIMITS.urlMin} and ${FIELD_LIMITS.urlMax} characters.`,
    };
  }
  if (!SAFE_HTTP_URL_PATTERN.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      domain: '',
      error:
        'URL must begin with https:// or http:// and contain a standard hostname (no ports or @ credentials).',
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        normalized: '',
        domain: '',
        error: 'Only http:// and https:// links are allowed.',
      };
    }
    if (parsed.port || parsed.username || parsed.password) {
      return {
        valid: false,
        normalized: '',
        domain: '',
        error: 'Custom ports and embedded credentials are not allowed in link URLs.',
      };
    }
    const hostname = parsed.hostname.replace(/^www\./i, '').toLowerCase().slice(0, 120);
    if (!hostname || !VALID_DOMAIN_PATTERN.test(hostname)) {
      return {
        valid: false,
        normalized: '',
        domain: '',
        error: 'Please enter a valid web domain (e.g., https://youtube.com/...).',
      };
    }
    return {
      valid: true,
      normalized: parsed.toString().slice(0, FIELD_LIMITS.urlMax),
      domain: hostname,
    };
  } catch {
    return {
      valid: false,
      normalized: '',
      domain: '',
      error: 'Please enter a properly formatted web address.',
    };
  }
}

export function validateAllowedLinkUrl(
  rawUrl: string,
  allowedDomains: string[]
): {
  valid: boolean;
  normalized: string;
  domain: string;
  error?: string;
} {
  const base = validateSafeHttpUrl(rawUrl);
  if (!base.valid) return base;

  const normalizedAllowed = new Set(allowedDomains.map((d) => d.toLowerCase()));
  if (!normalizedAllowed.has(base.domain)) {
    return {
      valid: false,
      normalized: '',
      domain: base.domain,
      error: `Domain "${base.domain}" is not in the approved list. Allowed domains: ${allowedDomains.slice(0, 6).join(', ')}${allowedDomains.length > 6 ? ', ...' : ''}.`,
    };
  }

  return base;
}

export function validateOptionalPosterUrl(rawUrl: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true, normalized: '' };
  if (trimmed.length > FIELD_LIMITS.posterUrlMax) {
    return {
      valid: false,
      normalized: '',
      error: `Poster URL cannot exceed ${FIELD_LIMITS.posterUrlMax} characters.`,
    };
  }
  const check = validateSafeHttpUrl(trimmed);
  if (!check.valid) {
    return { valid: false, normalized: '', error: check.error };
  }
  return { valid: true, normalized: check.normalized };
}

export function isRenderableHref(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!/^https?:\/\/[a-zA-Z0-9.-]+.*$/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isRenderableLogoSrc(
  url: string | undefined | null
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (
    /^\/src\/assets\/[a-zA-Z0-9_./-]{1,200}$/.test(trimmed) &&
    !trimmed.includes('..')
  ) {
    return trimmed;
  }
  return isRenderableHref(trimmed);
}

export function isRenderableLiveStreamUrl(
  url: string | undefined | null
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1200 || /[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !parsed.username &&
      !parsed.password &&
      Boolean(parsed.hostname)
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function detectLiveStreamKind(
  streamUrl: string,
  explicitFormat: 'auto' | 'hls' | 'mpegts' = 'auto'
): 'hls' | 'mpegts' {
  if (explicitFormat === 'hls' || explicitFormat === 'mpegts') {
    return explicitFormat;
  }
  try {
    const parsed = new URL(streamUrl);
    const pathname = parsed.pathname.toLowerCase();
    const full = streamUrl.toLowerCase();
    if (
      pathname.endsWith('.ts') ||
      pathname.endsWith('.m2ts') ||
      pathname.endsWith('.mts') ||
      /[?&](output|type|format)=m?ts\b/.test(full)
    ) {
      return 'mpegts';
    }
    if (pathname.endsWith('.m3u8') || full.includes('.m3u8')) {
      return 'hls';
    }
  } catch {
    // Fallback below
  }
  return 'hls';
}

export function generateSafeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export const LINK_CATEGORY_LABELS: Record<LinkCategory, string> = {
  stream: 'Watch / Stream',
  trailer: 'Trailer',
  official: 'Official Site',
  review: 'Review / Essay',
  archive: 'Reference / Archive',
};

export const MEDIA_TYPE_LABELS: Record<MediaType, string> = {
  movie: 'Movie',
  tv: 'TV Show',
};

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  broken: 'Broken / Dead Link',
  wrong_media: 'Wrong Movie or Episode',
  spam: 'Spam / Malware / Redirects',
  duplicate: 'Duplicate Link',
  other: 'Other Issue',
};

export const LINK_QUALITY_OPTIONS = ['SD', '720p', '1080p'] as const;

const KNOWN_PLATFORM_NAMES: Record<string, string> = {
  'asiastreampro.com': 'AsiaStreamPro',
  'voe.sx': 'VOE',
  'youtube.com': 'YouTube',
  'youtu.be': 'YouTube',
  'streamcash.to': 'StreamCash',
  'mixdrop.ag': 'MixDrop',
  'byseraguci.com': 'Byseraguci',
  'vimeo.com': 'Vimeo',
  'imdb.com': 'IMDb',
  'archive.org': 'Internet Archive',
};

export function extractDomainFromUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withProto);
    return parsed.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function derivePlatformLabelFromUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withProto);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (!host) return '';
    if (KNOWN_PLATFORM_NAMES[host]) {
      return KNOWN_PLATFORM_NAMES[host];
    }
    const base = host.split('.')[0] || host;
    if (base.length <= 1) return host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return '';
  }
}

const HANDLE_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;

export function validateHandle(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!HANDLE_PATTERN.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error:
        'Handle must be 3–32 characters using only letters, numbers, hyphens (-), or underscores (_).',
    };
  }
  return { valid: true, normalized: trimmed };
}
