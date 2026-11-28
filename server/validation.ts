import { randomUUID } from 'node:crypto';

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

const HANDLE_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;
const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[a-zA-Z0-9.-]+(\/.*|\?.*|#.*)?$/;
const VALID_DOMAIN_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const MEDIA_KEY_PATTERN = /^[a-zA-Z0-9_:-]{2,128}$/;

export function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function validateHandle(raw: unknown): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  if (typeof raw !== 'string') {
    return { valid: false, normalized: '', error: 'Handle is required.' };
  }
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

export function validateMediaKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!MEDIA_KEY_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function normalizeDomainEntry(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//i, '');
  cleaned = cleaned.split('/')[0] || '';
  cleaned = cleaned.split('?')[0] || '';
  cleaned = cleaned.replace(/^www\./i, '');
  if (!cleaned || cleaned.length < 3 || cleaned.length > 120) return null;
  if (!VALID_DOMAIN_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function validateSafeHttpUrl(rawUrl: unknown): {
  valid: boolean;
  normalized: string;
  domain: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string') {
    return { valid: false, normalized: '', domain: '', error: 'URL is required.' };
  }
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
        error: 'Please enter a valid web domain.',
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
  rawUrl: unknown,
  allowedDomains: string[]
): {
  valid: boolean;
  normalized: string;
  domain: string;
  error?: string;
} {
  const base = validateSafeHttpUrl(rawUrl);
  if (!base.valid) return base;

  const allowedSet = new Set(allowedDomains.map((d) => d.toLowerCase()));
  if (!allowedSet.has(base.domain)) {
    return {
      valid: false,
      normalized: '',
      domain: base.domain,
      error: `Domain "${base.domain}" is not in the approved list.`,
    };
  }
  return base;
}

export function validateOptionalPosterUrl(rawUrl: unknown): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string') return { valid: true, normalized: '' };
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

export function validateOptionalLogoUrl(rawUrl: unknown): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string') return { valid: true, normalized: '' };
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true, normalized: '' };
  if (trimmed.length > FIELD_LIMITS.posterUrlMax) {
    return {
      valid: false,
      normalized: '',
      error: `Logo URL cannot exceed ${FIELD_LIMITS.posterUrlMax} characters.`,
    };
  }
  if (
    /^\/src\/assets\/[a-zA-Z0-9_./-]{1,200}$/.test(trimmed) &&
    !trimmed.includes('..')
  ) {
    return { valid: true, normalized: trimmed };
  }
  const check = validateSafeHttpUrl(trimmed);
  if (!check.valid) {
    return { valid: false, normalized: '', error: check.error };
  }
  return { valid: true, normalized: check.normalized };
}

export function validateLiveStreamUrl(rawUrl: unknown): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string') {
    return { valid: false, normalized: '', error: 'Stream URL is required.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Stream URL is required.' };
  }
  if (trimmed.length < 10 || trimmed.length > 1200) {
    return {
      valid: false,
      normalized: '',
      error: 'Stream URL must be between 10 and 1200 characters.',
    };
  }
  if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Stream URL must not contain spaces or control characters.',
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        normalized: '',
        error: 'Stream URL must begin with https:// or http://.',
      };
    }
    if (parsed.username || parsed.password) {
      return {
        valid: false,
        normalized: '',
        error: 'Embedded credentials are not allowed in stream URLs.',
      };
    }
    if (!parsed.hostname) {
      return {
        valid: false,
        normalized: '',
        error: 'Stream URL must include a valid host.',
      };
    }
    return {
      valid: true,
      normalized: parsed.toString().slice(0, 1200),
    };
  } catch {
    return {
      valid: false,
      normalized: '',
      error: 'Please enter a valid http:// or https:// stream URL.',
    };
  }
}

export function validateLiveStreamFormat(
  raw: unknown
): 'auto' | 'hls' | 'mpegts' {
  if (raw === 'hls' || raw === 'mpegts' || raw === 'auto') return raw;
  return 'auto';
}

export function generateId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export const LINK_QUALITY_OPTIONS = ['SD', '720p', '1080p'] as const;
export const VALID_QUALITY_NOTES = new Set<string>(LINK_QUALITY_OPTIONS);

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

export function derivePlatformLabelFromDomain(domain: string): string {
  const clean = domain.trim().toLowerCase().replace(/^www\./i, '');
  if (!clean) return 'Stream Link';
  if (KNOWN_PLATFORM_NAMES[clean]) {
    return KNOWN_PLATFORM_NAMES[clean];
  }
  const base = clean.split('.')[0] || clean;
  if (base.length <= 1) return clean;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

