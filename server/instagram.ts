import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ResolvedMediaItem {
  id: string;
  type: 'video' | 'image';
  filename: string;
  downloadUrl: string;
  thumbUrl: string;
  width?: number;
  height?: number;
}

export interface ResolveResult {
  shortcode: string;
  kind: 'reel' | 'post' | 'carousel';
  author: string;
  caption: string;
  items: ResolvedMediaItem[];
}

interface StoredMediaEntry {
  mediaUrl: string;
  thumbUrl: string;
  filename: string;
  isVideo: boolean;
  expiresAt: number;
}

interface RawMediaCandidate {
  mediaUrl: string;
  thumbUrl: string;
  isVideo: boolean;
  width?: number;
  height?: number;
}

const ALLOWED_IG_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
]);

const MEDIA_TTL_MS = 20 * 60 * 1000;
const MAX_STORE_ENTRIES = 2000;
const mediaStore = new Map<string, StoredMediaEntry>();

// Derive a 32-byte AES-256-GCM key from TOKEN_SECRET if configured, or random per-boot fallback
const TOKEN_KEY: Buffer = process.env.TOKEN_SECRET?.trim()
  ? crypto.createHash('sha256').update(process.env.TOKEN_SECRET.trim()).digest()
  : crypto.randomBytes(32);

function sealMediaToken(entry: StoredMediaEntry): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', TOKEN_KEY, iv);
  const payload = JSON.stringify({
    u: entry.mediaUrl,
    t: entry.thumbUrl,
    f: entry.filename,
    v: entry.isVideo ? 1 : 0,
    e: entry.expiresAt,
  });
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function unsealMediaToken(token: string): StoredMediaEntry | null {
  if (!/^[A-Za-z0-9_-]{40,2400}$/.test(token)) return null;
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 12 + 16 + 2) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', TOKEN_KEY, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as {
      u?: unknown;
      t?: unknown;
      f?: unknown;
      v?: unknown;
      e?: unknown;
    };
    if (
      typeof parsed.u !== 'string' ||
      typeof parsed.t !== 'string' ||
      typeof parsed.f !== 'string' ||
      typeof parsed.e !== 'number'
    ) {
      return null;
    }
    if (parsed.e <= Date.now()) return null;
    return {
      mediaUrl: parsed.u,
      thumbUrl: parsed.t,
      filename: parsed.f,
      isVideo: parsed.v === 1,
      expiresAt: parsed.e,
    };
  } catch {
    return null;
  }
}

function pruneMediaStore(): void {
  const now = Date.now();
  for (const [key, entry] of mediaStore) {
    if (entry.expiresAt <= now) {
      mediaStore.delete(key);
    }
  }
  while (mediaStore.size > MAX_STORE_ENTRIES) {
    const oldestKey = mediaStore.keys().next().value;
    if (!oldestKey) break;
    mediaStore.delete(oldestKey);
  }
}

export function getStoredMedia(id: string): StoredMediaEntry | null {
  if (/^[a-f0-9]{32}$/.test(id)) {
    const entry = mediaStore.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      mediaStore.delete(id);
      return null;
    }
    return entry;
  }
  // Stateless AES-256-GCM sealed token (survives restarts / multi-instance deployments when TOKEN_SECRET is set)
  return unsealMediaToken(id);
}

function registerMedia(entry: Omit<StoredMediaEntry, 'expiresAt'>): string {
  const fullEntry: StoredMediaEntry = {
    ...entry,
    expiresAt: Date.now() + MEDIA_TTL_MS,
  };
  if (process.env.TOKEN_SECRET?.trim()) {
    return sealMediaToken(fullEntry);
  }
  pruneMediaStore();
  const id = crypto.randomBytes(16).toString('hex');
  mediaStore.set(id, fullEntry);
  return id;
}

export function isAllowedInstagramHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, '');
  return ALLOWED_IG_HOSTS.has(clean);
}

export function isAllowedCdnHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, '');
  if (!clean || net.isIP(clean) !== 0) return false;
  return (
    clean.endsWith('.cdninstagram.com') ||
    clean.endsWith('.fbcdn.net') ||
    clean.endsWith('.instagram.com') ||
    clean === 'cdninstagram.com'
  );
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIp(ip: string): boolean {
  const clean = ip.toLowerCase();
  if (net.isIPv4(clean)) {
    return isBlockedIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice(7);
      if (net.isIPv4(mapped)) return isBlockedIpv4(mapped);
    }
    if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(clean)) return true;
    return false;
  }
  return true;
}

async function assertPublicDns(hostname: string): Promise<void> {
  if (net.isIP(hostname) !== 0) {
    throw new Error('Direct IP addresses are not permitted.');
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error('Could not resolve upstream host.');
  }
  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new Error('Blocked upstream address.');
    }
  }
}

function parseValidatedUrl(
  rawUrl: string,
  hostCheck: (hostname: string) => boolean
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with credentials are not allowed.');
  }
  if (parsed.port && parsed.port !== '443' && parsed.port !== '80') {
    throw new Error('Non-standard ports are not allowed.');
  }
  if (!hostCheck(parsed.hostname)) {
    throw new Error('Upstream host is not in the allowlist.');
  }
  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:';
  }
  return parsed;
}

export async function safeFetch(
  rawUrl: string,
  hostCheck: (hostname: string) => boolean,
  options: {
    method?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxRedirects?: number;
  } = {}
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 4;
  const timeoutMs = options.timeoutMs ?? 15000;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = parseValidatedUrl(currentUrl, hostCheck);
    await assertPublicDns(parsed.hostname);

    const response = await fetch(parsed.toString(), {
      method: options.method ?? 'GET',
      headers: options.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) return response;
      const nextUrl = new URL(loc, parsed).toString();
      currentUrl = nextUrl;
      continue;
    }

    return response;
  }

  throw new Error('Too many redirects.');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    });
}

export function extractInstagramUrlFromText(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  let candidate = urlMatch ? urlMatch[0] : trimmed;

  candidate = candidate.replace(/[),.;!?]+$/, '');

  if (!/^https?:\/\//i.test(candidate)) {
    if (/^(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\//i.test(candidate)) {
      candidate = 'https://' + candidate;
    } else {
      return null;
    }
  }

  try {
    const parsed = parseValidatedUrl(candidate, isAllowedInstagramHost);
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractShortcodeFromPath(pathname: string): {
  shortcode: string;
  hintKind: 'reel' | 'post';
} | null {
  const match = pathname.match(
    /(?:^|\/)(?:(?:[A-Za-z0-9._]{1,30}\/)?(p|reel|reels|tv))\/([A-Za-z0-9_-]{5,32})(?:\/|$)/i
  );
  if (!match) return null;
  const segment = match[1].toLowerCase();
  const shortcode = match[2];
  return {
    shortcode,
    hintKind: segment === 'reel' || segment === 'reels' ? 'reel' : 'post',
  };
}

async function resolveShareRedirect(shareUrl: string): Promise<string> {
  let currentUrl = shareUrl;
  const maxHops = 5;

  for (let hop = 0; hop <= maxHops; hop++) {
    const parsed = parseValidatedUrl(currentUrl, isAllowedInstagramHost);
    if (extractShortcodeFromPath(parsed.pathname)) {
      return parsed.toString();
    }

    const nextParam = parsed.searchParams.get('next');
    if (nextParam && extractShortcodeFromPath(nextParam)) {
      const resolvedNext = new URL(nextParam, 'https://www.instagram.com');
      if (isAllowedInstagramHost(resolvedNext.hostname)) {
        return resolvedNext.toString();
      }
    }

    await assertPublicDns(parsed.hostname);
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'curl/8.5.0',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) break;
      currentUrl = new URL(loc, parsed).toString();
      continue;
    }

    const html = await response.text();
    const canonicalMatch =
      html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i) ||
      html.match(/property="og:url"[^>]+content="([^"]+)"/i) ||
      html.match(/https:\/\/www\.instagram\.com\/(?:p|reel|reels|tv)\/[A-Za-z0-9_-]{5,32}\/?/i);

    if (canonicalMatch) {
      const found = decodeHtmlEntities(canonicalMatch[1] || canonicalMatch[0]);
      const valid = parseValidatedUrl(found, isAllowedInstagramHost);
      if (extractShortcodeFromPath(valid.pathname)) {
        return valid.toString();
      }
    }
    break;
  }

  throw new Error('Could not resolve that Instagram share link. Try copying the direct reel or post link.');
}

interface ParsedEmbedData {
  author: string;
  caption: string;
  items: RawMediaCandidate[];
  unavailableReason?: string;
}

function pickBestResource(
  resources: Array<{ src?: string; config_width?: number; config_height?: number }> | undefined,
  fallbackUrl: string | undefined
): { url: string; width?: number; height?: number } | null {
  if (Array.isArray(resources) && resources.length > 0) {
    const valid = resources
      .filter((r): r is { src: string; config_width?: number; config_height?: number } => Boolean(r?.src))
      .sort((a, b) => (b.config_width ?? 0) - (a.config_width ?? 0));
    if (valid[0]) {
      return {
        url: valid[0].src,
        width: valid[0].config_width,
        height: valid[0].config_height,
      };
    }
  }
  if (fallbackUrl) {
    return { url: fallbackUrl };
  }
  return null;
}

function pickThumbResource(
  resources: Array<{ src?: string; config_width?: number }> | undefined,
  fallbackUrl: string
): string {
  if (Array.isArray(resources) && resources.length > 0) {
    const sorted = resources
      .filter((r): r is { src: string; config_width?: number } => Boolean(r?.src))
      .sort((a, b) => (a.config_width ?? 0) - (b.config_width ?? 0));
    const medium = sorted.find((r) => (r.config_width ?? 0) >= 480) ?? sorted[sorted.length - 1];
    if (medium?.src) return medium.src;
  }
  return fallbackUrl;
}

async function fetchChildVideoUrl(childShortcode: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{5,32}$/.test(childShortcode)) return null;
  try {
    const resp = await safeFetch(
      `https://www.instagram.com/p/${childShortcode}/embed/captioned/`,
      isAllowedInstagramHost,
      {
        headers: {
          'User-Agent': 'curl/8.5.0',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        timeoutMs: 10000,
      }
    );
    if (!resp.ok) return null;
    const html = await resp.text();
    const match = html.match(/"contextJSON":"((?:[^"\\]|\\.)*)"/);
    if (!match) return null;
    const inner = JSON.parse(JSON.parse(`"${match[1]}"`));
    const videoUrl = inner?.gql_data?.shortcode_media?.video_url;
    return typeof videoUrl === 'string' && videoUrl ? videoUrl : null;
  } catch {
    return null;
  }
}

async function parseEmbedHtml(html: string): Promise<ParsedEmbedData> {
  let author = '';
  let caption = '';
  const items: RawMediaCandidate[] = [];

  const ctxMatch = html.match(/"contextJSON":"((?:[^"\\]|\\.)*)"/);
  if (ctxMatch && ctxMatch[1]) {
    try {
      const innerStr = JSON.parse(`"${ctxMatch[1]}"`);
      const parsed = JSON.parse(innerStr);
      const sm = parsed?.gql_data?.shortcode_media;

      if (sm) {
        author = sm?.owner?.username || '';
        caption = sm?.edge_media_to_caption?.edges?.[0]?.node?.text || '';

        const sidecarEdges = sm?.edge_sidecar_to_children?.edges;
        if (Array.isArray(sidecarEdges) && sidecarEdges.length > 0) {
          for (const edge of sidecarEdges) {
            const node = edge?.node;
            if (!node) continue;
            const bestImg = pickBestResource(node.display_resources, node.display_url);
            const thumb = pickThumbResource(node.display_resources, bestImg?.url || node.display_url || '');

            if (node.is_video || node.__typename === 'GraphVideo') {
              let videoUrl: string | null = typeof node.video_url === 'string' ? node.video_url : null;
              if (!videoUrl && typeof node.shortcode === 'string') {
                videoUrl = await fetchChildVideoUrl(node.shortcode);
              }
              if (videoUrl) {
                items.push({
                  mediaUrl: videoUrl,
                  thumbUrl: thumb || bestImg?.url || videoUrl,
                  isVideo: true,
                  width: node.dimensions?.width ?? bestImg?.width,
                  height: node.dimensions?.height ?? bestImg?.height,
                });
                continue;
              }
            }

            if (bestImg?.url) {
              items.push({
                mediaUrl: bestImg.url,
                thumbUrl: thumb || bestImg.url,
                isVideo: false,
                width: node.dimensions?.width ?? bestImg.width,
                height: node.dimensions?.height ?? bestImg.height,
              });
            }
          }
        } else if ((sm.is_video || sm.__typename === 'GraphVideo') && typeof sm.video_url === 'string' && sm.video_url) {
          const bestImg = pickBestResource(sm.display_resources, sm.display_url);
          items.push({
            mediaUrl: sm.video_url,
            thumbUrl: pickThumbResource(sm.display_resources, bestImg?.url || ''),
            isVideo: true,
            width: sm.dimensions?.width ?? bestImg?.width,
            height: sm.dimensions?.height ?? bestImg?.height,
          });
        } else {
          const bestImg = pickBestResource(sm.display_resources, sm.display_url);
          if (bestImg?.url) {
            items.push({
              mediaUrl: bestImg.url,
              thumbUrl: pickThumbResource(sm.display_resources, bestImg.url),
              isVideo: false,
              width: sm.dimensions?.width ?? bestImg.width,
              height: sm.dimensions?.height ?? bestImg.height,
            });
          }
        }
      }
    } catch {
      // Fall through to HTML parsing
    }
  }

  if (items.length > 0) {
    return { author, caption, items };
  }

  const userMatch = html.match(/class="UsernameText"[^>]*>([^<]+)</);
  if (userMatch?.[1]) {
    author = decodeHtmlEntities(userMatch[1].trim());
  }

  const capMatch = html.match(/class="Caption"[^>]*>([\s\S]*?)<\/div>/);
  if (capMatch?.[1]) {
    const plain = decodeHtmlEntities(
      capMatch[1]
        .replace(/<a[^>]*class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/gi, '')
        .replace(/<div[^>]*class="CaptionComments"[^>]*>[\s\S]*$/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
    caption = plain;
  }

  const rawVideoMatch = html.match(/"video_url":"(https:[^"]+)"/);
  const imgTagRegex = /<img\b[^>]*class="[^"]*EmbeddedMediaImage[^"]*"[^>]*>/gi;
  const imgTags = html.match(imgTagRegex) || [];
  let fallbackThumb = '';

  for (const tag of imgTags) {
    const srcMatch = tag.match(/\bsrc="([^"]+)"/i);
    if (srcMatch?.[1]) {
      const decoded = decodeHtmlEntities(srcMatch[1]);
      if (!fallbackThumb) fallbackThumb = decoded;
      if (!rawVideoMatch) {
        items.push({
          mediaUrl: decoded,
          thumbUrl: decoded,
          isVideo: false,
        });
      }
    }
  }

  if (rawVideoMatch?.[1]) {
    const videoUrl = rawVideoMatch[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    items.unshift({
      mediaUrl: videoUrl,
      thumbUrl: fallbackThumb,
      isVideo: true,
    });
  }

  if (items.length > 0) {
    return { author, caption, items };
  }

  if (
    /link to this photo or video may be broken|may have been removed|page isn&#039;t available|page isn't available/i.test(
      html
    )
  ) {
    return {
      author: '',
      caption: '',
      items: [],
      unavailableReason: 'This post is private, removed, or the link is broken.',
    };
  }

  if (/Watch on Instagram|Log in to Instagram/i.test(html) && !html.includes('EmbeddedMediaImage')) {
    return {
      author,
      caption,
      items: [],
      unavailableReason: 'This post is restricted or private on Instagram.',
    };
  }

  return { author, caption, items: [] };
}

async function fetchOpenGraphFallback(shortcode: string): Promise<ParsedEmbedData> {
  const resp = await safeFetch(`https://www.instagram.com/p/${shortcode}/`, isAllowedInstagramHost, {
    headers: {
      'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    timeoutMs: 12000,
  });

  if (!resp.ok) {
    return { author: '', caption: '', items: [] };
  }

  const html = await resp.text();
  const getMeta = (prop: string): string => {
    const m =
      html.match(new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')) ||
      html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${prop}["']`, 'i'));
    return m?.[1] ? decodeHtmlEntities(m[1]) : '';
  };

  const ogVideo = getMeta('og:video:secure_url') || getMeta('og:video');
  const ogImage = getMeta('og:image');
  const ogTitle = getMeta('og:title');
  const ogDesc = getMeta('og:description');

  let author = '';
  const authorMatch = ogTitle.match(/^(.+?)\s+on Instagram/i) || ogDesc.match(/-\s*([A-Za-z0-9._]+)\s+on/i);
  if (authorMatch?.[1]) {
    author = authorMatch[1].trim();
  }

  const items: RawMediaCandidate[] = [];
  if (ogVideo) {
    items.push({
      mediaUrl: ogVideo,
      thumbUrl: ogImage || ogVideo,
      isVideo: true,
    });
  } else if (ogImage) {
    items.push({
      mediaUrl: ogImage,
      thumbUrl: ogImage,
      isVideo: false,
    });
  }

  return { author, caption: ogDesc, items };
}

interface YtDlpFormat {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
}

interface YtDlpEntry {
  url?: string;
  ext?: string;
  thumbnail?: string;
  uploader_id?: string;
  uploader?: string;
  description?: string;
  title?: string;
  width?: number;
  height?: number;
  formats?: YtDlpFormat[];
  entries?: YtDlpEntry[];
}

function pickYtDlpMedia(entry: YtDlpEntry): RawMediaCandidate | null {
  const thumb = typeof entry.thumbnail === 'string' ? entry.thumbnail : '';
  // Prefer progressive mp4 (video + audio together) when available
  if (Array.isArray(entry.formats) && entry.formats.length > 0) {
    const progressive = entry.formats
      .filter(
        (f) =>
          typeof f.url === 'string' &&
          f.ext === 'mp4' &&
          f.vcodec &&
          f.vcodec !== 'none' &&
          f.acodec &&
          f.acodec !== 'none'
      )
      .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
    if (progressive[0]?.url) {
      return {
        mediaUrl: progressive[0].url,
        thumbUrl: thumb || progressive[0].url,
        isVideo: true,
        width: progressive[0].width,
        height: progressive[0].height,
      };
    }
  }

  if (typeof entry.url === 'string' && entry.url) {
    const isVideo = entry.ext === 'mp4' || /\.mp4(\?|$)/i.test(entry.url);
    return {
      mediaUrl: entry.url,
      thumbUrl: thumb || entry.url,
      isVideo,
      width: entry.width,
      height: entry.height,
    };
  }

  if (thumb) {
    return {
      mediaUrl: thumb,
      thumbUrl: thumb,
      isVideo: false,
      width: entry.width,
      height: entry.height,
    };
  }

  return null;
}

/**
 * Optional server-side yt-dlp fallback when installed on the host machine.
 * Uses execFile (never a shell) with a strictly validated canonical shortcode URL.
 */
async function fetchYtDlpFallback(shortcode: string): Promise<ParsedEmbedData> {
  if (!/^[A-Za-z0-9_-]{5,32}$/.test(shortcode)) {
    return { author: '', caption: '', items: [] };
  }

  const canonicalUrl = `https://www.instagram.com/p/${shortcode}/`;
  try {
    const { stdout } = await execFileAsync(
      'yt-dlp',
      [
        '--dump-single-json',
        '--no-warnings',
        '--no-call-home',
        '--socket-timeout',
        '15',
        '--',
        canonicalUrl,
      ],
      {
        timeout: 22000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      }
    );

    const parsed = JSON.parse(stdout) as YtDlpEntry;
    const author = String(parsed.uploader_id || parsed.uploader || '').trim();
    const caption = String(parsed.description || parsed.title || '').trim();
    const items: RawMediaCandidate[] = [];

    if (Array.isArray(parsed.entries) && parsed.entries.length > 0) {
      for (const child of parsed.entries) {
        const picked = pickYtDlpMedia(child);
        if (picked) items.push(picked);
      }
    } else {
      const picked = pickYtDlpMedia(parsed);
      if (picked) items.push(picked);
    }

    return { author, caption, items };
  } catch {
    // Gracefully ignore if yt-dlp is not installed or fails
    return { author: '', caption: '', items: [] };
  }
}

function sanitizeFilenamePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40) || 'instagram';
}

export async function resolveInstagramMedia(rawInput: string): Promise<ResolveResult> {
  let igUrl = extractInstagramUrlFromText(rawInput);
  if (!igUrl) {
    throw new Error('Paste a valid public Instagram reel or post link.');
  }

  let parsed = new URL(igUrl);

  if (/^\/stories\//i.test(parsed.pathname)) {
    throw new Error('Instagram Stories require login. Paste a public reel or post link instead.');
  }

  if (/^\/share\//i.test(parsed.pathname)) {
    igUrl = await resolveShareRedirect(igUrl);
    parsed = new URL(igUrl);
  }

  const extracted = extractShortcodeFromPath(parsed.pathname);
  if (!extracted) {
    throw new Error('That doesn’t look like an Instagram reel or post link.');
  }

  const { shortcode, hintKind } = extracted;
  let data: ParsedEmbedData | null = null;
  let unavailableReason: string | undefined;

  // Strategy 1: Embed captioned (fast, works for reels, carousels, and photos)
  try {
    const resp = await safeFetch(
      `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
      isAllowedInstagramHost,
      {
        headers: {
          'User-Agent': 'curl/8.5.0',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        timeoutMs: 14000,
      }
    );
    if (resp.ok) {
      const html = await resp.text();
      const parsedEmbed = await parseEmbedHtml(html);
      if (parsedEmbed.items.length > 0) {
        data = parsedEmbed;
      } else if (parsedEmbed.unavailableReason) {
        unavailableReason = parsedEmbed.unavailableReason;
      }
    }
  } catch {
    // Try next strategy
  }

  // Strategy 2: Embed without captioned
  if (!data) {
    try {
      const resp = await safeFetch(
        `https://www.instagram.com/p/${shortcode}/embed/`,
        isAllowedInstagramHost,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          timeoutMs: 14000,
        }
      );
      if (resp.ok) {
        const html = await resp.text();
        const parsedEmbed = await parseEmbedHtml(html);
        if (parsedEmbed.items.length > 0) {
          data = parsedEmbed;
        } else if (parsedEmbed.unavailableReason && !unavailableReason) {
          unavailableReason = parsedEmbed.unavailableReason;
        }
      }
    } catch {
      // Try next strategy
    }
  }

  // Strategy 3: OpenGraph fallback
  if (!data) {
    try {
      const ogData = await fetchOpenGraphFallback(shortcode);
      if (ogData.items.length > 0) {
        data = ogData;
      }
    } catch {
      // Try next strategy
    }
  }

  // Strategy 4: Optional yt-dlp fallback (automatically used if yt-dlp is installed on the host)
  if (!data) {
    const ytData = await fetchYtDlpFallback(shortcode);
    if (ytData.items.length > 0) {
      data = ytData;
    }
  }

  if (!data || data.items.length === 0) {
    throw new Error(
      unavailableReason ||
        'Couldn’t fetch this post. Make sure the account is public and the link is still active.'
    );
  }

  const safeAuthor = sanitizeFilenamePart(data.author || 'nirnaydown');
  const safeCode = sanitizeFilenamePart(shortcode);
  const resolvedItems: ResolvedMediaItem[] = [];

  for (let i = 0; i < data.items.length; i++) {
    const candidate = data.items[i];
    let validatedMediaUrl: string;
    let validatedThumbUrl: string;

    try {
      validatedMediaUrl = parseValidatedUrl(candidate.mediaUrl, isAllowedCdnHost).toString();
    } catch {
      continue;
    }

    try {
      validatedThumbUrl = candidate.thumbUrl
        ? parseValidatedUrl(candidate.thumbUrl, isAllowedCdnHost).toString()
        : validatedMediaUrl;
    } catch {
      validatedThumbUrl = validatedMediaUrl;
    }

    const ext = candidate.isVideo ? 'mp4' : 'jpg';
    const suffix = data.items.length > 1 ? `_${i + 1}` : '';
    const filename = `NirnayDown_${safeAuthor}_${safeCode}${suffix}.${ext}`;

    const id = registerMedia({
      mediaUrl: validatedMediaUrl,
      thumbUrl: validatedThumbUrl,
      filename,
      isVideo: candidate.isVideo,
    });

    resolvedItems.push({
      id,
      type: candidate.isVideo ? 'video' : 'image',
      filename,
      downloadUrl: `/api/download/${id}`,
      thumbUrl: `/api/thumb/${id}`,
      width: candidate.width,
      height: candidate.height,
    });
  }

  if (resolvedItems.length === 0) {
    throw new Error('No downloadable media was found for this link.');
  }

  const kind: ResolveResult['kind'] =
    resolvedItems.length > 1
      ? 'carousel'
      : resolvedItems[0].type === 'video' || hintKind === 'reel'
        ? 'reel'
        : 'post';

  return {
    shortcode,
    kind,
    author: data.author,
    caption: data.caption.slice(0, 280),
    items: resolvedItems,
  };
}
