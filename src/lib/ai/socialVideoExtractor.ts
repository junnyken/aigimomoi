// Social Video (Facebook Watch/Reel & TikTok) + Uploaded Media Recipe Learner
// Invariants Gate P4 & D23:
// - Chỉ kết nối tới tên miền mạng xã hội được phép hoặc Resolver endpoint Admin cấu hình qua lớp SSRF validateOutboundUrl.
// - Tải luồng media tạm trong bộ nhớ có kiểm tra redirect + magic bytes + giới hạn 100 MB, không lưu trữ lại tệp vi phạm bản quyền.
// - Luôn biên soạn lại bằng văn phong gốc Bếp Việt Ăn Gì Mom và lưu trạng thái DRAFT + AI_ASSISTED.

import crypto from 'node:crypto';
import { getEffectiveAiConfig } from './configStore';
import {
  analyzeMediaBufferWithGemini,
  detectAndValidateMediaMime,
  MAX_VIDEO_UPLOAD_BYTES,
} from './geminiVideoAnalyzer';
import {
  generateRecipeDraft,
  normalizeAiRecipeRole,
  type AiRecipeDraftPayload,
  type AiRecipeRole,
} from './recipeDraftGenerator';
import { decodeHtmlEntities } from './youtubeExtractor';
import {
  safeFetchText,
  validateOutboundUrl,
  UnsafeOutboundUrlError,
} from '../security/safeUrl';
import { logger } from '../logger';

export type SocialVideoPlatform = 'FACEBOOK' | 'TIKTOK';
export type ExtendedVideoExtractMethod =
  | 'TRANSCRIPT'
  | 'GEMINI_VIDEO'
  | 'GEMINI_SOCIAL_VIDEO'
  | 'GEMINI_RESOLVER_VIDEO'
  | 'GEMINI_RESOLVER_AUDIO'
  | 'GEMINI_UPLOAD_VIDEO'
  | 'DESCRIPTION';

export interface ParsedSocialVideoInput {
  platform: SocialVideoPlatform;
  videoId: string;
  canonicalUrl: string;
}

export interface FacebookHtmlMetadata {
  title: string;
  description: string;
  creatorName: string;
  directMediaUrl: string | null;
}

export class NeedsVideoUploadError extends Error {
  readonly code = 'NEEDS_VIDEO_UPLOAD';
  readonly metadata: {
    platform: SocialVideoPlatform;
    videoId: string;
    canonicalUrl: string;
    title: string;
    creatorName: string;
    descriptionSnippet: string;
  };

  constructor(
    message: string,
    metadata: NeedsVideoUploadError['metadata']
  ) {
    super(message);
    this.name = 'NeedsVideoUploadError';
    this.metadata = metadata;
  }
}

const ALLOWED_FACEBOOK_HOSTS = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'fb.watch',
]);

const ALLOWED_TIKTOK_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
]);

const SOCIAL_BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
};

function isAllowedSocialCdnHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return (
    h.endsWith('.fbcdn.net') ||
    h.endsWith('.fbsbx.com') ||
    h.endsWith('.cdninstagram.com') ||
    h.endsWith('.tiktokcdn.com') ||
    h.endsWith('.tiktokcdn-us.com') ||
    h.endsWith('.byteoversea.com')
  );
}

/**
 * Kiểm tra URL đầu vào phải thuộc tên miền chính thức Facebook hoặc TikTok và an toàn SSRF.
 */
export async function assertAllowedSocialVideoUrl(rawUrl: string): Promise<URL> {
  const parsed = await validateOutboundUrl(rawUrl);
  const cleanHost = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!ALLOWED_FACEBOOK_HOSTS.has(cleanHost) && !ALLOWED_TIKTOK_HOSTS.has(cleanHost)) {
    throw new UnsafeOutboundUrlError(
      'Chỉ hỗ trợ liên kết thuộc YouTube, Facebook (Watch / Reel) hoặc TikTok.',
      'DISALLOWED_SOCIAL_VIDEO_HOST'
    );
  }
  return parsed;
}

/**
 * Phân tích đồng bộ đường link Video Facebook Watch / Reel / Video hoặc TikTok.
 */
export function parseSocialVideoInput(rawInput: string): ParsedSocialVideoInput {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Vui lòng dán đường dẫn video.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeOutboundUrlError('Liên kết video không đúng định dạng URL.', 'INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeOutboundUrlError('Chỉ hỗ trợ liên kết http:// hoặc https://.', 'INVALID_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new UnsafeOutboundUrlError('Không cho phép thông tin xác thực trong URL.', 'CREDENTIALS_IN_URL');
  }
  if (parsed.port !== '' && parsed.port !== '80' && parsed.port !== '443') {
    throw new UnsafeOutboundUrlError('Không cho phép cổng mạng phi tiêu chuẩn trong URL.', 'NON_STANDARD_PORT');
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  const pathParts = parsed.pathname.split('/').filter(Boolean);

  if (ALLOWED_FACEBOOK_HOSTS.has(host)) {
    if (host === 'fb.watch') {
      const shortCode = pathParts[0] || '';
      if (!/^[a-zA-Z0-9_-]{4,40}$/.test(shortCode)) {
        throw new Error('Liên kết fb.watch không hợp lệ.');
      }
      return {
        platform: 'FACEBOOK',
        videoId: shortCode,
        canonicalUrl: `https://fb.watch/${shortCode}/`,
      };
    }

    // /watch/?v=3349451008573061
    const vParam = parsed.searchParams.get('v')?.trim();
    if (vParam && /^\d{6,25}$/.test(vParam)) {
      return {
        platform: 'FACEBOOK',
        videoId: vParam,
        canonicalUrl: `https://www.facebook.com/watch/?v=${vParam}`,
      };
    }

    // /reel/1568448651757616
    if (pathParts[0] === 'reel' && pathParts[1] && /^\d{6,25}$/.test(pathParts[1])) {
      return {
        platform: 'FACEBOOK',
        videoId: pathParts[1],
        canonicalUrl: `https://www.facebook.com/reel/${pathParts[1]}`,
      };
    }

    // /<page>/videos/1568448651757616/ hoặc /videos/1568448651757616/
    const videosIdx = pathParts.indexOf('videos');
    if (videosIdx !== -1 && pathParts[videosIdx + 1] && /^\d{6,25}$/.test(pathParts[videosIdx + 1])) {
      const vid = pathParts[videosIdx + 1];
      return {
        platform: 'FACEBOOK',
        videoId: vid,
        canonicalUrl: `https://www.facebook.com${parsed.pathname.replace(/\/+$/, '')}`,
      };
    }

    // /share/v/<id> hoặc /share/r/<id>
    if (pathParts[0] === 'share' && (pathParts[1] === 'v' || pathParts[1] === 'r') && pathParts[2]) {
      const sid = pathParts[2].replace(/[^a-zA-Z0-9_-]/g, '');
      if (sid.length >= 4) {
        return {
          platform: 'FACEBOOK',
          videoId: sid,
          canonicalUrl: `https://www.facebook.com/share/${pathParts[1]}/${sid}/`,
        };
      }
    }

    throw new Error(
      'Không nhận diện được mã video trong link Facebook này (hỗ trợ /watch/?v=..., /reel/..., /videos/... hoặc fb.watch).'
    );
  }

  if (ALLOWED_TIKTOK_HOSTS.has(host)) {
    const videoIdx = pathParts.indexOf('video');
    if (videoIdx !== -1 && pathParts[videoIdx + 1] && /^\d{8,25}$/.test(pathParts[videoIdx + 1])) {
      const vid = pathParts[videoIdx + 1];
      return {
        platform: 'TIKTOK',
        videoId: vid,
        canonicalUrl: `${parsed.origin}${parsed.pathname}`,
      };
    }
    if ((host === 'vt.tiktok.com' || host === 'vm.tiktok.com') && pathParts[0]) {
      return {
        platform: 'TIKTOK',
        videoId: pathParts[0].replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'tiktok-short',
        canonicalUrl: `${parsed.origin}/${pathParts[0]}`,
      };
    }
    throw new Error('Không nhận diện được mã video trong liên kết TikTok này.');
  }

  throw new UnsafeOutboundUrlError(
    'Chỉ hỗ trợ liên kết thuộc YouTube, Facebook hoặc TikTok.',
    'DISALLOWED_SOCIAL_VIDEO_HOST'
  );
}

function unescapeJsonEmbeddedUrl(raw: string): string {
  return raw
    .replace(/\\\//g, '/')
    .replace(/\\u0025/gi, '%')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002F/gi, '/')
    .replace(/\\u003C/gi, '<')
    .replace(/\\u003E/gi, '>')
    .replace(/\\u003D/gi, '=')
    .replace(/&amp;/gi, '&')
    .trim();
}

function collectMetaTagMap(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const headEnd = html.indexOf('</head>');
  const zone = headEnd > 0 ? html.slice(0, Math.min(headEnd + 16, 200_000)) : html.slice(0, 120_000);
  const lowerZone = zone.toLowerCase();

  let pos = 0;
  while (pos < zone.length) {
    const start = lowerZone.indexOf('<meta', pos);
    if (start === -1) break;
    const end = zone.indexOf('>', start + 5);
    if (end === -1 || end - start > 2500) {
      pos = start + 5;
      continue;
    }

    const tag = zone.slice(start, end + 1);
    const keyMatch = tag.match(/\b(?:property|name)\s*=\s*(?:"([^"]{1,100})"|'([^']{1,100})')/i);
    const valMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]{0,3000})"|'([^']{0,3000})')/i);
    const key = (keyMatch?.[1] || keyMatch?.[2] || '').trim().toLowerCase();
    const rawVal = valMatch?.[1] ?? valMatch?.[2] ?? '';

    if (key && rawVal && !map.has(key)) {
      map.set(key, decodeHtmlEntities(rawVal).trim());
    }
    pos = end + 1;
  }

  return map;
}

/**
 * Tìm giá trị chuỗi của một key JSON trong HTML bằng quét con trỏ tuyến tính O(N) — tuyệt đối không dùng regex backtrack.
 */
function findEmbeddedJsonStringValues(html: string, fieldName: string, limit = 4): string[] {
  const results: string[] = [];
  const needle = `"${fieldName}"`;
  let pos = 0;

  while (pos < html.length && results.length < limit) {
    const idx = html.indexOf(needle, pos);
    if (idx === -1) break;

    let cur = idx + needle.length;
    while (cur < html.length && (html[cur] === ' ' || html[cur] === '\t' || html[cur] === '\n' || html[cur] === '\r')) {
      cur++;
    }
    if (html[cur] !== ':') {
      pos = cur + 1;
      continue;
    }
    cur++;
    while (cur < html.length && (html[cur] === ' ' || html[cur] === '\t' || html[cur] === '\n' || html[cur] === '\r')) {
      cur++;
    }
    if (html[cur] !== '"') {
      pos = cur + 1;
      continue;
    }

    cur++; // skip opening quote
    const startVal = cur;
    const maxEnd = Math.min(html.length, cur + 2000);
    let escaped = false;
    let foundEnd = -1;

    while (cur < maxEnd) {
      const ch = html[cur];
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        foundEnd = cur;
        break;
      }
      cur++;
    }

    if (foundEnd > startVal) {
      results.push(html.slice(startVal, foundEnd));
    }
    pos = (foundEnd > 0 ? foundEnd : cur) + 1;
  }

  return results;
}

/**
 * Trích xuất tiêu đề, mô tả, tên trang đăng bài và URL MP4 công khai (nếu có) từ HTML Facebook trong thời gian tuyến tính O(N).
 */
export function extractFacebookHtmlMetadata(html: string): FacebookHtmlMetadata {
  if (!html) {
    return { title: '', description: '', creatorName: '', directMediaUrl: null };
  }

  const metaMap = collectMetaTagMap(html);
  const ogTitle = metaMap.get('og:title') || metaMap.get('twitter:title') || '';
  const ogDesc =
    metaMap.get('og:description') ||
    metaMap.get('description') ||
    metaMap.get('twitter:description') ||
    '';

  let creatorName = '';
  const ownerIdx = html.indexOf('"owning_profile"');
  if (ownerIdx !== -1) {
    const ownerSlice = html.slice(ownerIdx, Math.min(html.length, ownerIdx + 450));
    const names = findEmbeddedJsonStringValues(ownerSlice, 'name', 1);
    if (names[0]) {
      try {
        creatorName = JSON.parse(`"${names[0]}"`);
      } catch {
        creatorName = names[0];
      }
    }
  }
  if (!creatorName) {
    const ownerNames = findEmbeddedJsonStringValues(html, 'ownerName', 1);
    if (ownerNames[0]) {
      try {
        creatorName = JSON.parse(`"${ownerNames[0]}"`);
      } catch {
        creatorName = ownerNames[0];
      }
    }
  }
  if (!creatorName && ogTitle.includes('|')) {
    const parts = ogTitle.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      creatorName = parts[parts.length - 1];
    }
  }

  const mediaCandidates: string[] = [];
  for (const field of [
    'browser_native_sd_url',
    'playable_url',
    'sd_src',
    'browser_native_hd_url',
    'playable_url_quality_hd',
  ]) {
    for (const raw of findEmbeddedJsonStringValues(html, field, 3)) {
      if (raw.startsWith('http')) {
        mediaCandidates.push(unescapeJsonEmbeddedUrl(raw));
      }
    }
  }

  const ogVideo =
    metaMap.get('og:video:secure_url') ||
    metaMap.get('og:video:url') ||
    metaMap.get('og:video') ||
    '';
  if (ogVideo) mediaCandidates.push(unescapeJsonEmbeddedUrl(ogVideo));

  let directMediaUrl: string | null = null;
  for (const cand of mediaCandidates) {
    try {
      const u = new URL(cand);
      if (u.protocol === 'https:' && isAllowedSocialCdnHost(u.hostname)) {
        directMediaUrl = u.toString();
        break;
      }
    } catch {
      // ignore invalid URL snippet
    }
  }

  const cleanTitle = ogTitle
    .replace(/\s*\|\s*Facebook\s*$/i, '')
    .trim();

  return {
    title: cleanTitle,
    description: ogDesc,
    creatorName: creatorName.trim(),
    directMediaUrl,
  };
}

/**
 * Bóc tách URL tải media phù hợp nhất từ JSON trả về của Resolver endpoint tùy chọn.
 * Ưu tiên video SD/<=720p hoặc M4A/MP3 để tải nhanh và nằm dưới ngưỡng 100 MB.
 */
export function extractMediaUrlFromResolverJson(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;

  const nestedData =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
  const nestedResult =
    obj.result && typeof obj.result === 'object' ? (obj.result as Record<string, unknown>) : null;

  const arraySources = [
    obj.formats,
    obj.medias,
    obj.streams,
    obj.picker,
    nestedData?.formats,
    nestedData?.medias,
    nestedData?.streams,
    nestedData?.picker,
    nestedResult?.picker,
  ];

  const scoredCandidates: Array<{ url: string; score: number }> = [];

  for (const arr of arraySources) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const rawUrl =
        (typeof rec.url === 'string' && rec.url) ||
        (typeof rec.downloadUrl === 'string' && rec.downloadUrl) ||
        (typeof rec.download_url === 'string' && rec.download_url) ||
        '';
      if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) continue;

      const qualityStr = String(rec.quality || rec.resolution || rec.label || '').toLowerCase();
      const extStr = String(rec.ext || rec.mimeType || rec.type || '').toLowerCase();
      const recType = String(rec.type || '').toLowerCase();
      const height = Number(rec.height || 0);
      const hasAudio = rec.hasAudio !== false;

      let score = 50;
      if (recType === 'video') score += 30;
      if (recType === 'photo' || recType === 'image') score -= 50;
      if (extStr.includes('mp4') || extStr.includes('video')) score += 20;
      if (!hasAudio) score -= 40;
      if (height > 0 && height <= 720) score += 25;
      if (qualityStr.includes('sd') || qualityStr.includes('480') || qualityStr.includes('360')) score += 25;
      if (qualityStr.includes('hd') || qualityStr.includes('720')) score += 15;
      if (height >= 1080) score -= 10;

      scoredCandidates.push({ url: rawUrl, score });
    }
  }

  if (scoredCandidates.length > 0) {
    scoredCandidates.sort((a, b) => b.score - a.score);
    return scoredCandidates[0].url;
  }

  const directKeys = [
    'downloadUrl',
    'download_url',
    'videoUrl',
    'video_url',
    'mediaUrl',
    'media_url',
    'audioUrl',
    'audio_url',
    'url',
  ];

  for (const source of [obj, nestedData, nestedResult]) {
    if (!source) continue;
    for (const k of directKeys) {
      const val = source[k];
      if (typeof val === 'string' && (val.startsWith('https://') || val.startsWith('http://'))) {
        return val;
      }
    }
  }

  return null;
}

function createMediaAbortError(): Error {
  const err = new Error('Tải luồng video nguồn vượt quá thời gian chờ.');
  err.name = 'AbortError';
  return err;
}

async function readMediaChunkWithSignal(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (signal.aborted) {
    await reader.cancel().catch(() => {});
    throw createMediaAbortError();
  }
  return await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
    const onAbort = () => {
      reader.cancel().catch(() => {});
      reject(createMediaAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    reader.read().then(
      (chunk) => {
        signal.removeEventListener('abort', onAbort);
        resolve(chunk);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Tải luồng video/âm thanh tạm thời trong bộ nhớ với đầy đủ lớp chống SSRF & giới hạn 100 MB.
 * Áp dụng timeout cho CẢ giai đoạn kết nối lẫn quá trình đọc stream body.
 */
export async function safeDownloadMediaBuffer(
  rawMediaUrl: string,
  options?: { maxBytes?: number; timeoutMs?: number }
): Promise<{ buffer: Buffer; mimeType: string }> {
  const maxBytes = Math.min(options?.maxBytes || MAX_VIDEO_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES);
  const maxMbLabel = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
  const timeoutMs = options?.timeoutMs || 45_000;
  let currentUrl = (await validateOutboundUrl(rawMediaUrl)).toString();

  for (let hop = 0; hop <= 4; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': SOCIAL_BROWSER_HEADERS['User-Agent'],
          Accept: 'video/mp4,video/*,audio/*;q=0.9,*/*;q=0.5',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!loc || hop === 4) {
          throw new UnsafeOutboundUrlError('Chuyển hướng tải video không hợp lệ.', 'INVALID_REDIRECT');
        }
        currentUrl = (await validateOutboundUrl(new URL(loc, currentUrl).toString())).toString();
        continue;
      }

      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`Không thể tải luồng video nguồn [HTTP ${res.status}].`);
      }

      const lenHeader = Number(res.headers.get('content-length') || 0);
      if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`Video vượt quá giới hạn dung lượng ${maxMbLabel} MB.`);
      }

      if (!res.body) {
        const arr = await res.arrayBuffer();
        const buf = Buffer.from(arr);
        const checked = detectAndValidateMediaMime(buf, res.headers.get('content-type') || undefined);
        return { buffer: buf, mimeType: checked.mimeType };
      }

      const reader = res.body.getReader();
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      try {
        while (true) {
          const { done, value } = await readMediaChunkWithSignal(reader, controller.signal);
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
              await reader.cancel().catch(() => {});
              throw new Error(`Video vượt quá giới hạn dung lượng ${maxMbLabel} MB.`);
            }
            chunks.push(Buffer.from(value));
          }
        }
      } finally {
        reader.releaseLock();
      }

      const combined = Buffer.concat(chunks, totalBytes);
      chunks.length = 0;
      const checked = detectAndValidateMediaMime(
        combined,
        res.headers.get('content-type') || undefined
      );
      return { buffer: combined, mimeType: checked.mimeType };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new UnsafeOutboundUrlError('Chuyển hướng tải video vượt quá giới hạn.', 'TOO_MANY_REDIRECTS');
}

export interface VideoResolverProbeResult {
  mediaUrl: string | null;
  protocol: 'cobalt' | 'generic';
  statusCode?: number;
  errorCode?: string;
  errorMessage?: string;
}

function formatResolverErrorMessage(
  statusCode: number | undefined,
  errorCode: string | undefined,
  responseOk: boolean
): string {
  if (errorCode === 'error.api.auth.key.missing' || errorCode === 'error.api.auth.key.invalid') {
    return 'Cổng Cobalt từ chối khóa xác thực (sai hoặc thiếu COBALT_API_KEY). Hãy kiểm tra lại giá trị COBALT_API_KEY.';
  }
  if (errorCode) {
    return `Cổng giải mã phản hồi mã lỗi: ${errorCode}`;
  }
  if (responseOk) {
    return 'Cổng giải mã không trả về đường dẫn MP4/Audio hợp lệ.';
  }
  if (statusCode) {
    return `Cổng giải mã trả về HTTP ${statusCode} và không có URL video.`;
  }
  return 'Không thể kết nối Cổng giải mã Video.';
}

export async function probeVideoResolverEndpoint(
  endpointUrl: string,
  targetMediaUrl: string,
  apiKey?: string,
  options?: {
    fetchImpl?: typeof fetch;
    resolveDns?: (hostname: string) => Promise<string[]>;
    downloadMode?: 'auto' | 'audio';
  }
): Promise<VideoResolverProbeResult> {
  const validatedEndpoint = await validateOutboundUrl(endpointUrl, {
    resolveDns: options?.resolveDns,
  });

  const isLikelyCobalt =
    validatedEndpoint.hostname.toLowerCase().includes('cobalt') ||
    validatedEndpoint.pathname === '/' ||
    validatedEndpoint.pathname === '';

  const rawKey = (apiKey || '').trim();
  const hasExplicitPrefix = /^(?:api-key|bearer)\s+/i.test(rawKey);
  const fetchFn = options?.fetchImpl || fetch;

  const executeAttempt = async (mode: 'cobalt' | 'generic'): Promise<VideoResolverProbeResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (rawKey) {
        if (hasExplicitPrefix) {
          headers.Authorization = rawKey;
        } else if (mode === 'cobalt') {
          headers.Authorization = `Api-Key ${rawKey}`;
        } else {
          headers.Authorization = `Bearer ${rawKey}`;
          headers['x-api-key'] = rawKey;
        }
      }

      const requestedMode = options?.downloadMode === 'audio' ? 'audio' : 'auto';
      const payload =
        mode === 'cobalt'
          ? requestedMode === 'audio'
            ? { url: targetMediaUrl, downloadMode: 'audio', audioFormat: 'mp3' }
            : { url: targetMediaUrl, downloadMode: 'auto', videoQuality: '480' }
          : requestedMode === 'audio'
          ? { url: targetMediaUrl, downloadMode: 'audio', audioFormat: 'mp3' }
          : { url: targetMediaUrl };

      const res = await fetchFn(validatedEndpoint.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal,
      });

      const rawText = await res.text().catch(() => '');
      if (Buffer.byteLength(rawText, 'utf8') > 512_000) {
        return {
          mediaUrl: null,
          protocol: mode,
          statusCode: res.status,
          errorMessage: 'Phản hồi từ Cổng giải mã vượt quá giới hạn 512 KB.',
        };
      }

      let parsedJson: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object') {
          parsedJson = parsed as Record<string, unknown>;
        }
      } catch {
        parsedJson = null;
      }

      const rawErrObj = parsedJson?.error;
      const errorCode =
        rawErrObj &&
        typeof rawErrObj === 'object' &&
        typeof (rawErrObj as Record<string, unknown>).code === 'string'
          ? String((rawErrObj as Record<string, unknown>).code)
          : undefined;

      if (res.ok && parsedJson) {
        const mediaUrl = extractMediaUrlFromResolverJson(parsedJson);
        if (mediaUrl) {
          return {
            mediaUrl,
            protocol: mode,
            statusCode: res.status,
          };
        }
      }

      return {
        mediaUrl: null,
        protocol: mode,
        statusCode: res.status,
        errorCode,
        errorMessage: formatResolverErrorMessage(res.status, errorCode, res.ok),
      };
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      return {
        mediaUrl: null,
        protocol: mode,
        errorMessage: isTimeout
          ? 'Cổng giải mã Video phản hồi quá thời gian chờ (20 giây).'
          : 'Không thể kết nối tới Cổng giải mã Video.',
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const primaryMode: 'cobalt' | 'generic' = isLikelyCobalt ? 'cobalt' : 'generic';
  const first = await executeAttempt(primaryMode);
  if (first.mediaUrl) {
    return first;
  }

  if (rawKey && !hasExplicitPrefix) {
    if (
      primaryMode === 'generic' &&
      (first.errorCode?.startsWith('error.api.auth') ||
        first.statusCode === 400 ||
        first.statusCode === 401)
    ) {
      const retry = await executeAttempt('cobalt');
      if (retry.mediaUrl) return retry;
      return retry.errorCode || retry.statusCode ? retry : first;
    }
    if (
      primaryMode === 'cobalt' &&
      (first.statusCode === 401 || first.statusCode === 403) &&
      !first.errorCode?.startsWith('error.api.auth')
    ) {
      const retry = await executeAttempt('generic');
      if (retry.mediaUrl) return retry;
    }
  }

  return first;
}

async function resolveMediaUrlViaConfiguredEndpoint(
  canonicalUrl: string,
  options?: { downloadMode?: 'auto' | 'audio' }
): Promise<VideoResolverProbeResult | null> {
  const aiConfig = await getEffectiveAiConfig();
  const endpointUrl = aiConfig.videoResolver.endpointUrl;
  if (!endpointUrl) return null;

  try {
    const result = await probeVideoResolverEndpoint(
      endpointUrl,
      canonicalUrl,
      aiConfig.videoResolver.apiKey,
      { downloadMode: options?.downloadMode }
    );
    if (!result.mediaUrl) {
      logger.warn('Configured video resolver returned no media URL', {
        protocol: result.protocol,
        statusCode: result.statusCode,
        errorCode: result.errorCode,
      });
    }
    return result;
  } catch (err) {
    logger.warn('Configured video resolver call failed', {
      error: err instanceof Error ? err.message : 'Request failed',
    });
    return null;
  }
}

const ANTI_PLAGIARISM_ROADMAP_GUIDANCE = [
  '1. Bám sát ĐÚNG TRÌNH TỰ LỘ TRÌNH CHẾ BIẾN từ đầu đến cuối video (Sơ chế -> Pha chế / Ướp -> Chế biến nhiệt / Xay / Hấp -> Canh dấu hiệu đạt chuẩn -> Thành phẩm & bảo quản).',
  '2. Bảo toàn CHÍNH XÁC mọi định lượng thực tế đọc được bằng chữ trên màn hình hoặc nghe được trong lời nói; nếu video không nêu rõ số gam/ml cho một thành phần phụ, hãy ước lượng sát thực tế bếp Việt.',
  '3. TỰ BIÊN SOẠN LẠI 100% bằng văn phong sư phạm ấm áp của Bếp Ăn Gì Mom — TUYỆT ĐỐI KHÔNG sao chép nguyên văn mô tả bài đăng, địa chỉ quán, số điện thoại quảng cáo hay hashtag (#...).',
  '4. Xác định đúng trường "role" trong 7 nhóm: MAIN (Món mặn), SOUP (Món canh), SIDE (Món rau/xào), DIPPING_SAUCE (Nước chấm/Muối chấm/Sốt), ONE_DISH_MEAL (Món nước/một đĩa), DESSERT (Tráng miệng/Bánh/Chè), BEVERAGE (Đồ uống).',
  '5. Khớp toàn bộ nguyên liệu sang tên nguyên liệu chuẩn Việt Nam để hệ thống tự tính Kcal FCT. Đặt "isCookingVideo": false nếu video hoàn toàn không phải hướng dẫn chế biến món ăn.',
].join('\n');

/**
 * Học công thức từ link video Facebook Watch/Reel hoặc TikTok.
 */
export async function learnRecipeFromSocialVideo(params: {
  videoUrl: string;
  role?: AiRecipeRole | 'AUTO';
  region?: string;
  styleNotes?: string;
  baseServings?: number;
  clientId?: string;
}): Promise<{
  draft: AiRecipeDraftPayload;
  extractMethod: ExtendedVideoExtractMethod;
  isCookingVideo: boolean;
  videoMeta: {
    trackingId: string;
    platform: SocialVideoPlatform;
    canonicalUrl: string;
    title: string;
    channelTitle: string;
  };
  provider: string;
  isFallback: boolean;
}> {
  await assertAllowedSocialVideoUrl(params.videoUrl);
  const parsed = parseSocialVideoInput(params.videoUrl);

  const aiConfig = await getEffectiveAiConfig();
  const hasGeminiKey = Boolean(aiConfig.gemini.apiKey);

  // Chạy song song: tải HTML công khai (timeout nhanh 8s) & hỏi cổng Resolver tùy chọn (nếu có)
  const [pageRes, resolverProbe] = await Promise.all([
    safeFetchText(parsed.canonicalUrl, {
      timeoutMs: 8_000,
      maxBytes: 2_500_000,
      headers: SOCIAL_BROWSER_HEADERS,
    }).catch(() => null),
    hasGeminiKey ? resolveMediaUrlViaConfiguredEndpoint(parsed.canonicalUrl) : Promise.resolve(null),
  ]);
  const resolverMediaUrl = resolverProbe?.mediaUrl || null;

  const meta = extractFacebookHtmlMetadata(pageRes?.ok ? pageRes.text : '');
  const creatorName =
    meta.creatorName || (parsed.platform === 'FACEBOOK' ? 'Trang Facebook Ẩm thực' : 'Kênh TikTok Ẩm thực');
  const titleHint = meta.title || meta.description.split('\n')[0]?.slice(0, 100) || `Món từ ${parsed.platform}`;

  let geminiAnalysisText = '';
  let geminiSuggestedRole: AiRecipeRole | undefined;
  let isCookingVideo = true;
  let extractMethod: ExtendedVideoExtractMethod = 'DESCRIPTION';
  let resolverAttemptError = '';

  if (hasGeminiKey) {
    // Tầng A1: Cổng giải mã video do Admin cấu hình (luồng MP4 <= 100 MB)
    if (resolverMediaUrl) {
      try {
        const downloaded = await safeDownloadMediaBuffer(resolverMediaUrl, { timeoutMs: 45_000 });
        const analysis = await analyzeMediaBufferWithGemini({
          buffer: downloaded.buffer,
          mimeType: downloaded.mimeType,
          titleHint: `${titleHint} ${meta.description.slice(0, 220)}`.trim(),
          platformHint: parsed.platform,
        });
        geminiAnalysisText = analysis.text;
        geminiSuggestedRole = analysis.suggestedRole;
        isCookingVideo = analysis.isCookingVideo;
        extractMethod = 'GEMINI_RESOLVER_VIDEO';
      } catch (err) {
        resolverAttemptError = err instanceof Error ? err.message : 'Download failed';
        logger.warn('Failed to analyze resolved social video stream', {
          platform: parsed.platform,
          error: resolverAttemptError,
        });
      }
    }

    // Tầng A2: Tự động fallback sang luồng Audio MP3 của Cobalt khi MP4 gốc vượt 100 MB, tải lỗi hoặc vượt ngưỡng xử lý
    const resolverAuthFailed = Boolean(
      resolverProbe?.errorCode?.startsWith('error.api.auth')
    );
    if (
      !geminiAnalysisText &&
      aiConfig.videoResolver.endpointUrl &&
      !resolverAuthFailed &&
      (resolverProbe?.protocol === 'cobalt' || !resolverProbe)
    ) {
      try {
        const audioProbe = await resolveMediaUrlViaConfiguredEndpoint(parsed.canonicalUrl, {
          downloadMode: 'audio',
        });
        if (audioProbe?.mediaUrl) {
          const downloadedAudio = await safeDownloadMediaBuffer(audioProbe.mediaUrl, {
            timeoutMs: 75_000,
          });
          const analysis = await analyzeMediaBufferWithGemini({
            buffer: downloadedAudio.buffer,
            mimeType: downloadedAudio.mimeType,
            titleHint: `${titleHint} ${meta.description.slice(0, 220)}`.trim(),
            platformHint: parsed.platform,
          });
          geminiAnalysisText = analysis.text;
          geminiSuggestedRole = analysis.suggestedRole;
          isCookingVideo = analysis.isCookingVideo;
          extractMethod = 'GEMINI_RESOLVER_AUDIO';
        } else if (audioProbe?.errorMessage && !resolverAttemptError) {
          resolverAttemptError = audioProbe.errorMessage;
        }
      } catch (err) {
        const audioErr = err instanceof Error ? err.message : 'Audio fallback failed';
        if (!resolverAttemptError) resolverAttemptError = audioErr;
        logger.warn('Failed to analyze resolved social audio fallback stream', {
          platform: parsed.platform,
          error: audioErr,
        });
      }
    }

    // Tầng B: Luồng MP4 công khai trực tiếp trong HTML (nếu Facebook/TikTok không chặn server IP)
    if (!geminiAnalysisText && meta.directMediaUrl) {
      try {
        const downloaded = await safeDownloadMediaBuffer(meta.directMediaUrl, { timeoutMs: 45_000 });
        const analysis = await analyzeMediaBufferWithGemini({
          buffer: downloaded.buffer,
          mimeType: downloaded.mimeType,
          titleHint: `${titleHint} ${meta.description.slice(0, 220)}`.trim(),
          platformHint: parsed.platform,
        });
        geminiAnalysisText = analysis.text;
        geminiSuggestedRole = analysis.suggestedRole;
        isCookingVideo = analysis.isCookingVideo;
        extractMethod = 'GEMINI_SOCIAL_VIDEO';
      } catch (err) {
        logger.warn('Failed to analyze direct social video stream', {
          platform: parsed.platform,
          error: err instanceof Error ? err.message : 'Stream blocked',
        });
      }
    }
  }

function hasSubstantialRecipeDescription(description: string): boolean {
  const cleanedLines = (description || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !/^[-—_]{3,}$/.test(l) &&
        !/^[\s📍☎📞✉🔗👉✨💕🔥✔✅#]/.test(l) &&
        !/(?:điện thoại|hotline|zalo|liên hệ|địa chỉ|chi nhánh|subscribe|đăng ký kênh|follow)/i.test(l)
    );
  const cleanText = cleanedLines.join('\n').trim();
  if (cleanText.length < 220) return false;
  const hasQuantifiedUnit = /\d+\s*(?:g|gr|gam|kg|ml|l|lít|muỗng|thìa|quả|trái|củ|chén|bát|tép|phút|tsp|tbsp|cup|oz)\b/i.test(
    cleanText
  );
  return hasQuantifiedUnit;
}

  // Nếu chưa xem được luồng video trực tiếp VÀ caption không chứa công thức định lượng thật -> báo user dùng nút Tải file MP4 dự phòng
  if (!geminiAnalysisText && !hasSubstantialRecipeDescription(meta.description)) {
    const resolverReason = (resolverProbe?.errorMessage || resolverAttemptError).slice(0, 220);
    const resolverHint =
      aiConfig.videoResolver.endpointUrl && resolverReason
        ? ` Cổng giải mã báo: ${resolverReason}.`
        : '';
    const reasonHint = !hasGeminiKey
      ? 'Chưa cấu hình Google Gemini API Key tại /editor/ai-settings và bài đăng Facebook chỉ có mô tả ngắn.'
      : `Facebook đang hạn chế máy chủ tải thẳng luồng video từ link này và bài đăng chỉ ghi mô tả ngắn.${resolverHint}`;
    throw new NeedsVideoUploadError(
      `${reasonHint} Bạn hãy tải file video (.mp4) về máy rồi dùng tab "Tải file Video / Âm thanh" ngay bên cạnh để Gemini AI xem hình, đọc chữ nổi trên video và nghe tiếng Việt trực tiếp.`,
      {
        platform: parsed.platform,
        videoId: parsed.videoId,
        canonicalUrl: parsed.canonicalUrl,
        title: titleHint,
        creatorName,
        descriptionSnippet: meta.description.slice(0, 300),
      }
    );
  }

  const chosenRole: AiRecipeRole =
    params.role && params.role !== 'AUTO'
      ? normalizeAiRecipeRole(params.role, 'MAIN')
      : geminiSuggestedRole || 'MAIN';

  const sourceParts = [
    `[NỀN TẢNG THAM KHẢO]: ${parsed.platform} (${creatorName})`,
    `[TIÊU ĐỀ / MÔ TẢ GỐC]: ${titleHint}`,
  ];
  if (geminiAnalysisText) {
    sourceParts.push(`\n[PHÂN TÍCH HÌNH ẢNH + CHỮ NỔI + LỜI NÓI BỞI GEMINI AI]:\n${geminiAnalysisText}`);
  }
  if (meta.description) {
    sourceParts.push(`\n[CHÚ THÍCH BÀI ĐĂNG (THAM KHẢO BỔ SUNG)]:\n${meta.description.slice(0, 2000)}`);
  }

  const trackingPrefix = parsed.platform === 'FACEBOOK' ? 'fb' : 'tt';
  const generated = await generateRecipeDraft({
    dishTitle: titleHint,
    sourceUrl: parsed.canonicalUrl,
    sourceText: sourceParts.join('\n'),
    skipUrlFetch: true,
    role: chosenRole,
    region: params.region || 'Toàn quốc',
    styleNotes: params.styleNotes,
    baseServings: params.baseServings || 4,
    clientId: params.clientId,
    roadmapGuidance: ANTI_PLAGIARISM_ROADMAP_GUIDANCE,
    reviewNotes: `[${parsed.platform} Học hỏi] Kênh/Trang: ${creatorName} | Video: ${parsed.canonicalUrl} | Trích xuất: ${extractMethod} | Cần Biên tập viên duyệt trước khi xuất bản.`,
    sourceAttribution: `Tham khảo kỹ thuật nấu ăn từ ${parsed.platform === 'FACEBOOK' ? 'trang Facebook' : 'kênh TikTok'} ${creatorName} (đã biên soạn lại theo chuẩn Bếp Mom)`,
  });

  return {
    draft: generated.draft,
    extractMethod,
    isCookingVideo: isCookingVideo && generated.draft.isCookingVideo !== false,
    videoMeta: {
      trackingId: `${trackingPrefix}:${parsed.videoId}`,
      platform: parsed.platform,
      canonicalUrl: parsed.canonicalUrl,
      title: titleHint,
      channelTitle: creatorName,
    },
    provider: generated.provider,
    isFallback: generated.isFallback,
  };
}

/**
 * Học công thức trực tiếp từ file Video (.mp4/.mov/.webm) hoặc Âm thanh (.mp3/.m4a/.wav/.ogg) tải lên.
 */
export async function learnRecipeFromUploadedMedia(params: {
  buffer: Buffer;
  declaredMime?: string;
  filename: string;
  dishHint?: string;
  sourceUrl?: string;
  role?: AiRecipeRole | 'AUTO';
  region?: string;
  styleNotes?: string;
  baseServings?: number;
  clientId?: string;
}): Promise<{
  draft: AiRecipeDraftPayload;
  extractMethod: 'GEMINI_UPLOAD_VIDEO';
  isCookingVideo: boolean;
  videoMeta: {
    trackingId: string;
    canonicalUrl: string;
    title: string;
    channelTitle: string;
  };
  provider: string;
  isFallback: boolean;
}> {
  const validated = detectAndValidateMediaMime(
    params.buffer,
    params.declaredMime,
    params.filename
  );

  let cleanSourceUrl = '';
  if (params.sourceUrl && params.sourceUrl.trim()) {
    await validateOutboundUrl(params.sourceUrl.trim());
    cleanSourceUrl = params.sourceUrl.trim();
  }

  const analysis = await analyzeMediaBufferWithGemini({
    buffer: params.buffer,
    mimeType: validated.mimeType,
    titleHint: params.dishHint,
    platformHint: validated.mediaKind === 'audio' ? 'Tệp Âm thanh' : 'Tệp Video',
  });

  const nameMatch = analysis.text.match(/TEN_MON\s*:\s*([^\n\r]+)/i);
  const resolvedTitle =
    (params.dishHint || '').trim() ||
    (nameMatch ? nameMatch[1].replace(/^\[|\]$/g, '').trim() : '') ||
    params.filename.replace(/\.[^.]+$/, '') ||
    'Món ngon từ Video';

  const chosenRole: AiRecipeRole =
    params.role && params.role !== 'AUTO'
      ? normalizeAiRecipeRole(params.role, 'MAIN')
      : analysis.suggestedRole || 'MAIN';

  const trackingHash = crypto.createHash('sha256').update(params.buffer).digest('hex').slice(0, 16);
  const trackingId = `upload:${trackingHash}`;
  const canonicalUrl = cleanSourceUrl || `upload://video/${trackingHash}`;

  const generated = await generateRecipeDraft({
    dishTitle: resolvedTitle,
    sourceUrl: cleanSourceUrl || undefined,
    sourceText: `[NGUỒN VIDEO / ÂM THANH TẢI LÊN: ${params.filename}]\n${analysis.text}`,
    skipUrlFetch: true,
    role: chosenRole,
    region: params.region || 'Toàn quốc',
    styleNotes: params.styleNotes,
    baseServings: params.baseServings || 4,
    clientId: params.clientId,
    roadmapGuidance: ANTI_PLAGIARISM_ROADMAP_GUIDANCE,
    reviewNotes: `[Video Upload Học hỏi] File: ${params.filename} | Gemini (${analysis.model}) | Nguồn tham khảo: ${cleanSourceUrl || 'Tải lên trực tiếp'} | Cần Biên tập viên duyệt trước khi xuất bản.`,
    sourceAttribution: cleanSourceUrl
      ? 'Tham khảo kỹ thuật nấu ăn từ video gốc (đã biên soạn lại theo chuẩn Bếp Mom)'
      : 'Công thức tổng hợp từ video hướng dẫn nấu ăn (đã biên soạn lại theo chuẩn Bếp Mom)',
  });

  return {
    draft: generated.draft,
    extractMethod: 'GEMINI_UPLOAD_VIDEO',
    isCookingVideo: analysis.isCookingVideo && generated.draft.isCookingVideo !== false,
    videoMeta: {
      trackingId,
      canonicalUrl,
      title: generated.draft.name || resolvedTitle,
      channelTitle: cleanSourceUrl ? 'Video Tham khảo (Upload MP4)' : `File: ${params.filename}`,
    },
    provider: generated.provider,
    isFallback: generated.isFallback,
  };
}
