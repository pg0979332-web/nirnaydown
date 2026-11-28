import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

export interface NativeMediaItem {
  id: string;
  type: 'video' | 'image';
  filename: string;
  downloadUrl: string;
  thumbUrl: string;
  width?: number;
  height?: number;
}

export interface NativeResolveResult {
  shortcode: string;
  kind: 'reel' | 'post' | 'carousel';
  author: string;
  caption: string;
  items: NativeMediaItem[];
}

export interface TrialStatus {
  isActivated: boolean;
  isExpired: boolean;
  remainingSeconds: number;
  libLoaded?: boolean;
}

export interface ByteDownNativePluginInterface {
  getPendingShare: () => Promise<{ text: string }>;
  saveToDownloads: (options: {
    url: string;
    filename: string;
    mimeType: string;
  }) => Promise<{ path: string; uri?: string }>;
  addListener: (
    eventName: 'shareReceived' | 'downloadProgress',
    listenerFunc: (data: { text?: string; progress?: number; filename?: string }) => void
  ) => Promise<{ remove: () => Promise<void> }>;
  getTrialStatus?: () => Promise<TrialStatus>;
  activateKey?: (options: { key: string }) => Promise<{ success: boolean; remainingSeconds?: number; message?: string }>;
  exitApp?: () => Promise<void>;
}

export const ByteDownNative = registerPlugin<ByteDownNativePluginInterface>('ByteDownNative');

export async function getAppTrialStatus(): Promise<TrialStatus> {
  if (isNativeApp() && Capacitor.isPluginAvailable('ByteDownNative')) {
    try {
      if (ByteDownNative.getTrialStatus) {
        return await ByteDownNative.getTrialStatus();
      }
    } catch (e) {
      console.warn('Native getTrialStatus error:', e);
    }
  }

  try {
    const expired = localStorage.getItem('taizen_expired') === 'true';
    const activated = localStorage.getItem('taizen_activated') === 'true';
    const expireTime = parseInt(localStorage.getItem('taizen_expire_time') || '0', 10);
    const now = Date.now();
    let remaining = 0;
    let isExp = expired;
    if (activated && !isExp) {
      if (now >= expireTime) {
        isExp = true;
        localStorage.setItem('taizen_expired', 'true');
      } else {
        remaining = Math.max(0, Math.floor((expireTime - now) / 1000));
      }
    }
    return {
      isActivated: activated,
      isExpired: isExp,
      remainingSeconds: remaining,
      libLoaded: false,
    };
  } catch {
    return { isActivated: false, isExpired: false, remainingSeconds: 0 };
  }
}

export async function activateAppKey(key: string): Promise<{ success: boolean; remainingSeconds?: number; message?: string }> {
  if (isNativeApp() && Capacitor.isPluginAvailable('ByteDownNative')) {
    try {
      if (ByteDownNative.activateKey) {
        return await ByteDownNative.activateKey({ key });
      }
    } catch (e) {
      console.warn('Native activateKey error:', e);
    }
  }

  const trimmed = (key || '').trim();
  if (trimmed === '@TgKnownTaizen') {
    try {
      const now = Date.now();
      const expireTime = now + 15 * 60 * 1000;
      localStorage.setItem('taizen_activated', 'true');
      localStorage.setItem('taizen_expired', 'false');
      localStorage.setItem('taizen_expire_time', expireTime.toString());
      return { success: true, remainingSeconds: 900 };
    } catch {}
  }
  return { success: false, message: 'Invalid key! Please enter @TgKnownTaizen' };
}

export async function exitAppNative(): Promise<void> {
  if (isNativeApp() && Capacitor.isPluginAvailable('ByteDownNative')) {
    try {
      if (ByteDownNative.exitApp) {
        await ByteDownNative.exitApp();
        return;
      }
    } catch {}
  }
  try {
    localStorage.setItem('taizen_expired', 'true');
  } catch {}
  window.close();
}

const ALLOWED_IG_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
]);

const APP_FOLDER = 'ByteDown';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function isAllowedInstagramHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, '');
  return ALLOWED_IG_HOSTS.has(clean);
}

function isAllowedCdnHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, '');
  if (!clean) return false;
  return (
    clean.endsWith('.cdninstagram.com') ||
    clean.endsWith('.fbcdn.net') ||
    clean.endsWith('.instagram.com') ||
    clean === 'cdninstagram.com'
  );
}

function validateUrl(rawUrl: string, hostCheck: (host: string) => boolean): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with credentials are not allowed.');
  }
  if (!hostCheck(parsed.hostname)) {
    throw new Error('Host is not allowed.');
  }
  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:';
  }
  return parsed.toString();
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

function sanitizePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40) || 'instagram';
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned.slice(0, 120) || 'ByteDown_media';
}

function extractInstagramUrl(rawInput: string): string | null {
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
    return validateUrl(candidate, isAllowedInstagramHost);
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
  const seg = match[1].toLowerCase();
  return {
    shortcode: match[2],
    hintKind: seg === 'reel' || seg === 'reels' ? 'reel' : 'post',
  };
}

async function nativeGetText(url: string, userAgent: string): Promise<{ status: number; url: string; text: string }> {
  const safeUrl = validateUrl(url, isAllowedInstagramHost);
  const res = await CapacitorHttp.get({
    url: safeUrl,
    headers: {
      'User-Agent': userAgent,
      'Accept-Language': 'en-US,en;q=0.9',
    },
    connectTimeout: 14000,
    readTimeout: 14000,
    responseType: 'text',
  });
  return {
    status: res.status,
    url: res.url || safeUrl,
    text: typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? ''),
  };
}

interface RawCandidate {
  mediaUrl: string;
  thumbUrl: string;
  isVideo: boolean;
  width?: number;
  height?: number;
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
      return { url: valid[0].src, width: valid[0].config_width, height: valid[0].config_height };
    }
  }
  return fallbackUrl ? { url: fallbackUrl } : null;
}

function pickThumbResource(
  resources: Array<{ src?: string; config_width?: number }> | undefined,
  fallbackUrl: string
): string {
  if (Array.isArray(resources) && resources.length > 0) {
    const sorted = resources
      .filter((r): r is { src: string; config_width?: number } => Boolean(r?.src))
      .sort((a, b) => (a.config_width ?? 0) - (b.config_width ?? 0));
    const med = sorted.find((r) => (r.config_width ?? 0) >= 480) ?? sorted[sorted.length - 1];
    if (med?.src) return med.src;
  }
  return fallbackUrl;
}

async function fetchChildVideoUrlNative(childShortcode: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{5,32}$/.test(childShortcode)) return null;
  try {
    const resp = await nativeGetText(
      `https://www.instagram.com/p/${childShortcode}/embed/captioned/`,
      'curl/8.5.0'
    );
    if (resp.status < 200 || resp.status >= 300) return null;
    const match = resp.text.match(/"contextJSON":"((?:[^"\\]|\\.)*)"/);
    if (!match) return null;
    const inner = JSON.parse(JSON.parse(`"${match[1]}"`));
    const videoUrl = inner?.gql_data?.shortcode_media?.video_url;
    return typeof videoUrl === 'string' && videoUrl ? videoUrl : null;
  } catch {
    return null;
  }
}

async function parseEmbedHtmlNative(html: string): Promise<{
  author: string;
  caption: string;
  items: RawCandidate[];
  unavailableReason?: string;
}> {
  let author = '';
  let caption = '';
  const items: RawCandidate[] = [];

  const ctxMatch = html.match(/"contextJSON":"((?:[^"\\]|\\.)*)"/);
  if (ctxMatch?.[1]) {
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
                videoUrl = await fetchChildVideoUrlNative(node.shortcode);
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
      // Fallback to HTML parsing
    }
  }

  if (items.length > 0) return { author, caption, items };

  const userMatch = html.match(/class="UsernameText"[^>]*>([^<]+)</);
  if (userMatch?.[1]) author = decodeHtmlEntities(userMatch[1].trim());

  const capMatch = html.match(/class="Caption"[^>]*>([\s\S]*?)<\/div>/);
  if (capMatch?.[1]) {
    caption = decodeHtmlEntities(
      capMatch[1]
        .replace(/<a[^>]*class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/gi, '')
        .replace(/<div[^>]*class="CaptionComments"[^>]*>[\s\S]*$/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
  }

  const rawVideoMatch = html.match(/"video_url":"(https:[^"]+)"/);
  const imgTags = html.match(/<img\b[^>]*class="[^"]*EmbeddedMediaImage[^"]*"[^>]*>/gi) || [];
  let fallbackThumb = '';

  for (const tag of imgTags) {
    const srcMatch = tag.match(/\bsrc="([^"]+)"/i);
    if (srcMatch?.[1]) {
      const decoded = decodeHtmlEntities(srcMatch[1]);
      if (!fallbackThumb) fallbackThumb = decoded;
      if (!rawVideoMatch) {
        items.push({ mediaUrl: decoded, thumbUrl: decoded, isVideo: false });
      }
    }
  }

  if (rawVideoMatch?.[1]) {
    const videoUrl = rawVideoMatch[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    items.unshift({ mediaUrl: videoUrl, thumbUrl: fallbackThumb, isVideo: true });
  }

  if (items.length > 0) return { author, caption, items };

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

  return { author, caption, items: [] };
}

async function resolveShareRedirectNative(shareUrl: string): Promise<string> {
  const resp = await nativeGetText(shareUrl, 'curl/8.5.0');

  if (resp.url) {
    try {
      const finalUrl = new URL(resp.url);
      if (isAllowedInstagramHost(finalUrl.hostname)) {
        if (extractShortcodeFromPath(finalUrl.pathname)) {
          return finalUrl.toString();
        }
        const nextParam = finalUrl.searchParams.get('next');
        if (nextParam && extractShortcodeFromPath(nextParam)) {
          return new URL(nextParam, 'https://www.instagram.com').toString();
        }
      }
    } catch {
      // Fall through to HTML check
    }
  }

  const canonicalMatch =
    resp.text.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i) ||
    resp.text.match(/property="og:url"[^>]+content="([^"]+)"/i) ||
    resp.text.match(/https:\/\/www\.instagram\.com\/(?:p|reel|reels|tv)\/[A-Za-z0-9_-]{5,32}\/?/i);

  if (canonicalMatch) {
    const found = decodeHtmlEntities(canonicalMatch[1] || canonicalMatch[0]);
    const valid = validateUrl(found, isAllowedInstagramHost);
    if (extractShortcodeFromPath(new URL(valid).pathname)) {
      return valid;
    }
  }

  throw new Error('Could not resolve that Instagram share link. Try copying the direct reel or post link.');
}

/**
 * Resolves public Instagram reels, photos, and carousels DIRECTLY on the user's phone
 * using native CapacitorHttp — zero external backend server required!
 */
export async function resolveInstagramNative(rawInput: string): Promise<NativeResolveResult> {
  let igUrl = extractInstagramUrl(rawInput);
  if (!igUrl) {
    throw new Error('Paste a valid public Instagram reel or post link.');
  }

  let parsed = new URL(igUrl);
  if (/^\/stories\//i.test(parsed.pathname)) {
    throw new Error('Instagram Stories require login. Paste a public reel or post link instead.');
  }

  if (/^\/share\//i.test(parsed.pathname)) {
    igUrl = await resolveShareRedirectNative(igUrl);
    parsed = new URL(igUrl);
  }

  const extracted = extractShortcodeFromPath(parsed.pathname);
  if (!extracted) {
    throw new Error('That doesn’t look like an Instagram reel or post link.');
  }

  const { shortcode, hintKind } = extracted;
  let data: { author: string; caption: string; items: RawCandidate[]; unavailableReason?: string } | null = null;
  let unavailableReason: string | undefined;

  // Strategy 1: Embed captioned via curl UA
  try {
    const resp = await nativeGetText(
      `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
      'curl/8.5.0'
    );
    if (resp.status >= 200 && resp.status < 300) {
      const parsedEmbed = await parseEmbedHtmlNative(resp.text);
      if (parsedEmbed.items.length > 0) data = parsedEmbed;
      else if (parsedEmbed.unavailableReason) unavailableReason = parsedEmbed.unavailableReason;
    }
  } catch {
    // Try next strategy
  }

  // Strategy 2: Embed via Googlebot UA
  if (!data) {
    try {
      const resp = await nativeGetText(
        `https://www.instagram.com/p/${shortcode}/embed/`,
        'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
      );
      if (resp.status >= 200 && resp.status < 300) {
        const parsedEmbed = await parseEmbedHtmlNative(resp.text);
        if (parsedEmbed.items.length > 0) data = parsedEmbed;
        else if (parsedEmbed.unavailableReason && !unavailableReason) {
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
      const resp = await nativeGetText(
        `https://www.instagram.com/p/${shortcode}/`,
        'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'
      );
      if (resp.status >= 200 && resp.status < 300) {
        const html = resp.text;
        const getMeta = (prop: string): string => {
          const m =
            html.match(new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')) ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${prop}["']`, 'i'));
          return m?.[1] ? decodeHtmlEntities(m[1]) : '';
        };
        const ogVideo = getMeta('og:video:secure_url') || getMeta('og:video');
        const ogImage = getMeta('og:image');
        const ogDesc = getMeta('og:description');
        const ogTitle = getMeta('og:title');
        const authorMatch = ogTitle.match(/^(.+?)\s+on Instagram/i);
        const items: RawCandidate[] = [];
        if (ogVideo) items.push({ mediaUrl: ogVideo, thumbUrl: ogImage || ogVideo, isVideo: true });
        else if (ogImage) items.push({ mediaUrl: ogImage, thumbUrl: ogImage, isVideo: false });
        if (items.length > 0) {
          data = { author: authorMatch?.[1]?.trim() || '', caption: ogDesc, items };
        }
      }
    } catch {
      // Ignore
    }
  }

  if (!data || data.items.length === 0) {
    throw new Error(
      unavailableReason ||
        'Couldn’t fetch this post. Make sure the account is public and the link is still active.'
    );
  }

  const safeAuthor = sanitizePart(data.author || 'bytedown');
  const safeCode = sanitizePart(shortcode);
  const items: NativeMediaItem[] = [];

  for (let i = 0; i < data.items.length; i++) {
    const c = data.items[i];
    let safeMediaUrl: string;
    let safeThumbUrl: string;
    try {
      safeMediaUrl = validateUrl(c.mediaUrl, isAllowedCdnHost);
    } catch {
      continue;
    }
    try {
      safeThumbUrl = c.thumbUrl ? validateUrl(c.thumbUrl, isAllowedCdnHost) : safeMediaUrl;
    } catch {
      safeThumbUrl = safeMediaUrl;
    }

    const ext = c.isVideo ? 'mp4' : 'jpg';
    const suffix = data.items.length > 1 ? `_${i + 1}` : '';
    const filename = `ByteDown_${safeAuthor}_${safeCode}${suffix}.${ext}`;

    items.push({
      id: `${safeCode}_${i}`,
      type: c.isVideo ? 'video' : 'image',
      filename,
      downloadUrl: safeMediaUrl,
      thumbUrl: safeThumbUrl,
      width: c.width,
      height: c.height,
    });
  }

  if (items.length === 0) {
    throw new Error('No downloadable media was found for this link.');
  }

  const kind: NativeResolveResult['kind'] =
    items.length > 1
      ? 'carousel'
      : items[0].type === 'video' || hintKind === 'reel'
        ? 'reel'
        : 'post';

  return {
    shortcode,
    kind,
    author: data.author,
    caption: data.caption.slice(0, 280),
    items,
  };
}

/**
 * Downloads media directly from Instagram CDN straight into the phone's
 * `Downloads/ByteDown/` folder with live progress and zero external server.
 */
export async function downloadMediaNative(
  item: NativeMediaItem,
  onProgress: (ratio: number) => void
): Promise<{ savedPathLabel: string }> {
  const safeUrl = validateUrl(item.downloadUrl, isAllowedCdnHost);
  const safeName = sanitizeFileName(item.filename);
  const mimeType = item.type === 'video' ? 'video/mp4' : 'image/jpeg';

  // 1. Primary on Android: ByteDownNative plugin using MediaStore.Downloads (`Downloads/ByteDown/`)
  //    Works on Android 10-15+ with ZERO storage permission prompts and shows files in Gallery!
  if (Capacitor.isPluginAvailable('ByteDownNative')) {
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    try {
      listenerHandle = await ByteDownNative.addListener('downloadProgress', (ev) => {
        if (typeof ev.progress === 'number' && (!ev.filename || ev.filename === safeName)) {
          onProgress(Math.max(0.05, Math.min(0.98, ev.progress)));
        }
      });

      const res = await ByteDownNative.saveToDownloads({
        url: safeUrl,
        filename: safeName,
        mimeType,
      });
      onProgress(1);
      return { savedPathLabel: res.path || `Downloads/${APP_FOLDER}/${safeName}` };
    } finally {
      await listenerHandle?.remove().catch(() => {});
    }
  }

  // 2. Fallback: @capacitor/filesystem direct download into Download/ByteDown or Documents/ByteDown
  let progressHandle: { remove: () => Promise<void> } | null = null;
  try {
    progressHandle = await Filesystem.addListener('progress', (status) => {
      if (status.contentLength > 0) {
        onProgress(Math.max(0.05, Math.min(0.98, status.bytes / status.contentLength)));
      }
    });

    const targets = [
      { directory: Directory.ExternalStorage, folder: `Download/${APP_FOLDER}`, label: `Downloads/${APP_FOLDER}` },
      { directory: Directory.Documents, folder: APP_FOLDER, label: `Documents/${APP_FOLDER}` },
    ];

    for (const target of targets) {
      try {
        await Filesystem.mkdir({
          path: target.folder,
          directory: target.directory,
          recursive: true,
        }).catch(() => {});

        await Filesystem.downloadFile({
          url: safeUrl,
          path: `${target.folder}/${safeName}`,
          directory: target.directory,
          recursive: true,
          progress: true,
        });
        onProgress(1);
        return { savedPathLabel: `${target.label}/${safeName}` };
      } catch {
        // Try next directory target
      }
    }

    throw new Error('Could not save file to phone storage.');
  } finally {
    await progressHandle?.remove().catch(() => {});
  }
}
