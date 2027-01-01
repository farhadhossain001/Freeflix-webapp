import type { CatalogItem } from '../src/types.ts';

export const VIRALTRY_BASE = 'https://movies.viraltry.com';

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&#x2F;': '/',
  '&nbsp;': ' ',
  '&rsquo;': '\u2019',
  '&lsquo;': '\u2018',
  '&rdquo;': '\u201D',
  '&ldquo;': '\u201C',
  '&ndash;': '\u2013',
  '&mdash;': '\u2014',
};

export function decodeHtmlEntities(input: string | null | undefined): string {
  if (!input) return '';
  return String(input)
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&[a-zA-Z0-9#]+;/g, (entity) => HTML_ENTITIES[entity] ?? entity)
    .trim();
}

export function normalizeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url = raw.trim();
  if (!url) return null;
  const lower = url.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'none') return null;

  if (url.startsWith('//')) {
    url = `https:${url}`;
  } else if (url.startsWith('/')) {
    url = `${VIRALTRY_BASE}${url}`;
  } else if (lower.startsWith('http://')) {
    url = `https://${url.slice(7)}`;
  }

  if (!url.startsWith('https://')) return null;
  if (!url.includes('.')) return null;
  // Extra guard against MovieBox BlurHash strings masquerading as URLs
  try {
    const parsed = new URL(url);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function stripUrlQuery(rawUrl: string): string {
  const idx = rawUrl.indexOf('?');
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

export function extractYear(raw: unknown): number | null {
  if (typeof raw === 'number' && raw >= 1900 && raw <= 2100) return Math.floor(raw);
  if (typeof raw === 'string') {
    const match = raw.match(/\b(19|20)\d{2}\b/);
    if (match) return parseInt(match[0], 10);
  }
  return null;
}

export function parseRating(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw * 10) / 10;
  }
  if (typeof raw === 'string') {
    const num = parseFloat(raw);
    if (Number.isFinite(num) && num > 0) return Math.round(num * 10) / 10;
  }
  return null;
}

const KNOWN_LANGUAGES: Array<{ pattern: RegExp; canonical: string; code: string }> = [
  { pattern: /\bhindi\b/i, canonical: 'Hindi', code: 'hi' },
  { pattern: /\benglish\b/i, canonical: 'English', code: 'en' },
  { pattern: /\b(?:bengali|bangla)\b/i, canonical: 'Bengali', code: 'bn' },
  { pattern: /\btamil\b/i, canonical: 'Tamil', code: 'ta' },
  { pattern: /\btelugu\b/i, canonical: 'Telugu', code: 'te' },
  { pattern: /\bmalayalam\b/i, canonical: 'Malayalam', code: 'ml' },
  { pattern: /\bkannada\b/i, canonical: 'Kannada', code: 'kn' },
  { pattern: /\bpunjabi\b/i, canonical: 'Punjabi', code: 'pa' },
  { pattern: /\bmarathi\b/i, canonical: 'Marathi', code: 'mr' },
  { pattern: /\bgujarati\b/i, canonical: 'Gujarati', code: 'gu' },
  { pattern: /\burdu\b/i, canonical: 'Urdu', code: 'ur' },
  { pattern: /\bbhojpuri\b/i, canonical: 'Bhojpuri', code: 'bho' },
  { pattern: /\bodia\b|\boriya\b/i, canonical: 'Odia', code: 'or' },
  { pattern: /\bassamese\b/i, canonical: 'Assamese', code: 'as' },
  { pattern: /\bkorean\b/i, canonical: 'Korean', code: 'ko' },
  { pattern: /\bjapanese\b/i, canonical: 'Japanese', code: 'ja' },
  { pattern: /\bchinese\b|\bmandarin\b|\bcantonese\b/i, canonical: 'Chinese', code: 'zh' },
  { pattern: /\bspanish\b/i, canonical: 'Spanish', code: 'es' },
  { pattern: /\bfrench\b/i, canonical: 'French', code: 'fr' },
  { pattern: /\bgerman\b/i, canonical: 'German', code: 'de' },
  { pattern: /\bturkish\b/i, canonical: 'Turkish', code: 'tr' },
  { pattern: /\barabic\b/i, canonical: 'Arabic', code: 'ar' },
  { pattern: /\bindonesian\b/i, canonical: 'Indonesian', code: 'id' },
  { pattern: /\bthai\b/i, canonical: 'Thai', code: 'th' },
  { pattern: /\brussian\b/i, canonical: 'Russian', code: 'ru' },
  { pattern: /\bitalian\b/i, canonical: 'Italian', code: 'it' },
  { pattern: /\bportuguese\b/i, canonical: 'Portuguese', code: 'pt' },
];

const MULTI_AUDIO_HINT_RE = /\b(multi[\s-]*audio|dual[\s-]*audio|multi[\s-]*lang(?:uage)?|all[\s-]*audio)\b/i;

export function languageCodeFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  for (const lang of KNOWN_LANGUAGES) {
    if (lang.pattern.test(text)) return lang.code;
  }
  return null;
}

export function detectLanguages(item: CatalogItem): { languages: string[]; hasMultiHint: boolean } {
  const langs = new Set<string>();
  const combined = `${item.title || ''} ${item.language || ''}`;
  const hasMultiHint = MULTI_AUDIO_HINT_RE.test(combined);

  // Check explicit language field
  if (item.language) {
    for (const lang of KNOWN_LANGUAGES) {
      if (lang.pattern.test(item.language)) langs.add(lang.canonical);
    }
  }

  // Check bracketed/parenthesized tags in title
  const bracketMatches = (item.title || '').match(/[\[\(]([^\]\)]+)[\]\)]/g) || [];
  for (const tag of bracketMatches) {
    for (const lang of KNOWN_LANGUAGES) {
      if (lang.pattern.test(tag)) langs.add(lang.canonical);
    }
  }

  if (langs.size === 0 && item.language && item.language.trim()) {
    const cleaned = item.language.trim();
    if (!MULTI_AUDIO_HINT_RE.test(cleaned) && cleaned.length <= 24) {
      langs.add(cleaned);
    }
  }

  return { languages: Array.from(langs), hasMultiHint };
}

export function cleanDisplayTitle(title: string): string {
  let out = decodeHtmlEntities(title);
  // Remove trailing/inline language or quality brackets
  out = out.replace(/\[(?:[^\]]*(?:hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|punjabi|marathi|urdu|korean|japanese|chinese|spanish|french|dubbed|multi|dual|audio|cam|hdrip|web-dl|bluray|480p|720p|1080p|4k|hevc|x264|x265|subs?|hin|eng|tam|tel)[^\]]*)\]/gi, '');
  out = out.replace(/\((?:[^)]*(?:hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|punjabi|marathi|urdu|korean|japanese|chinese|spanish|french|dubbed|multi|dual|audio|cam|hdrip|web-dl|bluray|480p|720p|1080p|4k|hevc|x264|x265)[^)]*)\)/gi, '');
  out = out.replace(/\s+/g, ' ').trim();
  return out || decodeHtmlEntities(title).trim();
}

export function normalizeBaseTitle(title: string): string {
  let out = decodeHtmlEntities(title).toLowerCase();
  out = out.replace(/\[[^\]]*\]/g, ' ');
  out = out.replace(/\([^)]*\)/g, ' ');
  out = out.replace(/\b(?:s\d+\s*[-–to]*\s*s?\d*|season\s*\d+|part\s*\d+)\b/gi, ' ');
  out = out.replace(/\b(?:cam|hdrip|web-?dl|bluray|brrip|480p|720p|1080p|2160p|4k|hevc|x264|x265|dubbed|multi[\s-]*audio|dual[\s-]*audio|extended|uncut|unrated|hd)\b/gi, ' ');
  out = out.replace(/[^a-z0-9\s]/g, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

export function dedupeAndMergeMultiAudio(items: CatalogItem[]): CatalogItem[] {
  const groups = new Map<string, CatalogItem[]>();

  for (const item of items) {
    const base = normalizeBaseTitle(item.title);
    const key = `${item.type}|${base || item.id}`;
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }

  const result: CatalogItem[] = [];

  for (const group of groups.values()) {
    const allLangs = new Set<string>();
    const allIds = new Set<string>();
    let hasMultiHint = false;
    let firstValidPoster: string | null = null;
    let firstValidBackdrop: string | null = null;

    let bestItem = group[0];
    let bestScore = -Infinity;

    for (const candidate of group) {
      allIds.add(candidate.id);
      const { languages, hasMultiHint: hint } = detectLanguages(candidate);
      languages.forEach((l) => allLangs.add(l));
      if (hint) hasMultiHint = true;
      if (candidate.isMultiAudio) hasMultiHint = true;

      const poster = normalizeImageUrl(candidate.posterUrl);
      const backdrop = normalizeImageUrl(candidate.backdropUrl);
      if (!firstValidPoster && poster) firstValidPoster = poster;
      if (!firstValidBackdrop && backdrop) firstValidBackdrop = backdrop;

      let score = 0;
      if (poster) score += 10;
      if (backdrop) score += 4;
      score += (candidate.rating ?? 0) * 0.5;
      if (/\bcam\b/i.test(candidate.title)) score -= 5;
      if (candidate.source === 'viraltry') score += 1;

      if (score > bestScore) {
        bestScore = score;
        bestItem = candidate;
      }
    }

    const isMultiAudio = hasMultiHint || allLangs.size > 1 || allIds.size > 1;
    const langArray = Array.from(allLangs);
    const mergedTitle = isMultiAudio
      ? cleanDisplayTitle(bestItem.title)
      : decodeHtmlEntities(bestItem.title);

    result.push({
      ...bestItem,
      title: mergedTitle || decodeHtmlEntities(bestItem.title),
      posterUrl: firstValidPoster ?? normalizeImageUrl(bestItem.posterUrl),
      backdropUrl: firstValidBackdrop ?? normalizeImageUrl(bestItem.backdropUrl),
      languages: langArray.length > 0 ? langArray : bestItem.languages,
      language: langArray.length > 0 ? langArray[0] : bestItem.language,
      isMultiAudio,
    });
  }

  return result;
}

export function fallbackKeywordsFor(query: string, industry: string): string[] {
  const q = query.trim();
  if (q) return [q];

  const ind = industry.trim().toLowerCase();
  if (ind === 'bollywood') return ['Hindi', 'Bollywood'];
  if (ind === 'hollywood') return ['Hollywood', 'English'];
  if (ind === 'south indian') return ['Telugu', 'Tamil', 'South Indian'];
  if (ind === 'tollywood') return ['Telugu', 'Tollywood'];
  if (ind === 'kollywood') return ['Tamil', 'Kollywood'];
  if (ind === 'malayalam') return ['Malayalam'];
  if (ind === 'sandalwood') return ['Kannada'];
  if (ind === 'anime') return ['Anime', 'Animation', 'One Piece'];
  if (ind === 'korean') return ['Korean', 'Drama'];
  if (ind === 'bangla' || ind === 'bengali') return ['Bangla', 'Bengali'];
  if (ind === 'punjabi') return ['Punjabi'];
  if (ind === 'lollywood') return ['Urdu', 'Pakistani'];
  if (ind === 'chinese cinema' || ind === 'chinese') return ['Chinese', 'Martial Arts'];
  if (ind === 'kids') return ['Animation', 'Kids', 'Cartoon'];
  if (ind === 'music') return ['Music', 'Concert'];
  if (ind === 'short tv') return ['Short', 'Mini'];

  const currentYear = new Date().getFullYear();
  const prevYear = String(currentYear - 1);
  const prevPrevYear = String(currentYear - 2);
  return [prevYear, prevPrevYear, 'action', 'thriller', 'drama'];
}

/**
 * O(N) balanced-bracket JSON scanner starting at the opening '{' or '[' character.
 */
export function extractBalancedJson(source: string, openIndex: number): string | null {
  if (openIndex < 0 || openIndex >= source.length) return null;
  const openChar = source[openIndex];
  const closeChar = openChar === '{' ? '}' : openChar === '[' ? ']' : null;
  if (!closeChar) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return source.slice(openIndex, i + 1);
      }
    }
  }

  return null;
}

/**
 * Extract Next.js App Router flight string chunks pushed via self.__next_f.push([1,"..."])
 */
export function extractNextFlightPayload(html: string): string {
  const marker = 'self.__next_f.push([1,';
  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const idx = html.indexOf(marker, cursor);
    if (idx === -1) break;
    const strStart = idx + marker.length;
    if (html[strStart] !== '"') {
      cursor = strStart + 1;
      continue;
    }
    let i = strStart + 1;
    let escaped = false;
    while (i < html.length) {
      const ch = html[i];
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        break;
      }
      i++;
    }
    const rawLiteral = html.slice(strStart, i + 1);
    try {
      const parsed = JSON.parse(rawLiteral);
      if (typeof parsed === 'string') chunks.push(parsed);
    } catch {
      // Ignore malformed chunk
    }
    cursor = i + 1;
  }

  return chunks.join('');
}

export function srtToVtt(srtContent: string): string {
  const normalized = srtContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (normalized.trimStart().startsWith('WEBVTT')) {
    return normalized;
  }

  const converted = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})(\s*-->\s*\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2$3.$4'
  );

  return `WEBVTT\n\n${converted}`;
}

/**
 * SSRF validation for media/caption proxy routes.
 * Blocks private, loopback, link-local, and non-HTTP(S) destinations.
 */
export function validateProxyUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;

    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;

    // Block loopback and metadata hostnames
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return null;
    }

    // Block raw private/loopback IPv4 ranges
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const [, a, b] = ipv4.map(Number);
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        a >= 224
      ) {
        return null;
      }
    }

    // Block IPv6 literals for safety
    if (host.startsWith('[') || host.includes(':')) return null;

    return parsed;
  } catch {
    return null;
  }
}

export function inferIndustryFromCountry(country: string | null | undefined, genre?: string | null): string | null {
  const c = (country || '').toLowerCase();
  const g = (genre || '').toLowerCase();
  if (g.includes('animation') || g.includes('anime')) {
    if (c.includes('japan')) return 'Anime';
  }
  if (c.includes('india')) return 'Bollywood';
  if (c.includes('united states') || c.includes('usa') || c.includes('uk') || c.includes('united kingdom') || c.includes('canada')) {
    return 'Hollywood';
  }
  if (c.includes('japan')) return 'Anime';
  if (c.includes('china') || c.includes('hong kong') || c.includes('taiwan')) return 'Chinese Cinema';
  if (c.includes('pakistan')) return 'Lollywood';
  if (c.includes('bangladesh')) return 'Bangla';
  if (c.includes('korea')) return 'International';
  return country || null;
}
