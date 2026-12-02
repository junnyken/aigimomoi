// YouTube Culinary Knowledge Extractor & Chronological Recipe Roadmap Learner
// Invariants Gate P4 & D23:
// - Chỉ kết nối tới các tên miền chính thức của YouTube (youtube.com, youtu.be) thông qua lớp bảo vệ SSRF.
// - Luôn chuẩn hóa công thức theo văn phong gốc Bếp Việt Ăn Gì Mom (cấm sao chép nguyên văn mô tả/lời thoại).
// - Bản thảo sinh ra luôn ở trạng thái DRAFT, provenance = 'AI_ASSISTED', không bao giờ tự động xuất bản.

import {
  generateRecipeDraft,
  type AiRecipeDraftPayload,
  type AiRecipeRole,
} from './recipeDraftGenerator';
import { getEffectiveAiConfig } from './configStore';
import {
  getGeminiCandidateModels,
  getGeminiGenerateTargets,
  sanitizeGeminiErrorText,
  isFatalGeminiAuthError,
} from './geminiEndpoints';
import {
  safeFetchText,
  validateOutboundUrl,
  UnsafeOutboundUrlError,
} from '../security/safeUrl';
import { logger } from '../logger';

export type YoutubeRole = AiRecipeRole;
export type YoutubeExtractMethod = 'TRANSCRIPT' | 'GEMINI_VIDEO' | 'DESCRIPTION';

export type ParsedYoutubeInput =
  | {
      kind: 'VIDEO';
      videoId: string;
      canonicalUrl: string;
      playlistId?: string;
    }
  | {
      kind: 'PLAYLIST';
      playlistId: string;
      canonicalUrl: string;
    }
  | {
      kind: 'CHANNEL_ID';
      channelId: string;
      canonicalUrl: string;
    }
  | {
      kind: 'CHANNEL_HANDLE';
      handleOrPath: string;
      canonicalUrl: string;
    };

export interface YoutubeChapter {
  timestamp: string;
  seconds: number;
  label: string;
}

export interface YoutubeFeedItem {
  videoId: string;
  title: string;
  url: string;
  publishedAt: string;
  channelTitle: string;
  channelId: string;
  thumbnailUrl: string;
}

export interface YoutubeVideoContext {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelTitle: string;
  channelId: string;
  durationSeconds: number;
  thumbnailUrl: string;
  description: string;
  chapters: YoutubeChapter[];
  transcript: string;
  transcriptLanguage: string | null;
  transcriptSource: 'MANUAL' | 'ASR' | 'NONE';
  hasUsableTranscript: boolean;
}

export interface ResolvedYoutubeChannel {
  channelId: string;
  channelName: string;
  channelUrl: string;
}

export interface LearnedYoutubeRecipeResult {
  draft: AiRecipeDraftPayload;
  videoContext: YoutubeVideoContext;
  extractMethod: YoutubeExtractMethod;
  isCookingVideo: boolean;
  provider: string;
  isFallback: boolean;
}

const ALLOWED_YOUTUBE_PAGE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
]);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const PLAYLIST_ID_REGEX = /^[a-zA-Z0-9_-]{10,64}$/;
const CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;

const YOUTUBE_FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
  Cookie: 'CONSENT=YES+cb; SOCS=CAI',
};

function isAllowedYoutubeMediaHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return (
    h === 'youtube.com' ||
    h.endsWith('.youtube.com') ||
    h === 'video.google.com' ||
    h === 'youtu.be'
  );
}

/**
 * Kiểm tra chặt chẽ URL đầu vào phải thuộc tên miền chính thức của YouTube và an toàn SSRF.
 */
export async function assertAllowedYoutubeUrl(rawUrl: string): Promise<URL> {
  const parsed = await validateOutboundUrl(rawUrl);
  const cleanHost = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!ALLOWED_YOUTUBE_PAGE_HOSTS.has(cleanHost)) {
    throw new UnsafeOutboundUrlError(
      'Chỉ hỗ trợ liên kết thuộc tên miền chính thức YouTube (youtube.com hoặc youtu.be).',
      'DISALLOWED_YOUTUBE_HOST'
    );
  }
  return parsed;
}

/**
 * Phân tích đồng bộ liên kết YouTube thành Video / Playlist / Channel ID / Handle.
 */
export function parseYoutubeInput(rawInput: string): ParsedYoutubeInput {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập đường dẫn YouTube.');
  }

  let normalizedUrl = trimmed;
  if (
    !trimmed.startsWith('http://') &&
    !trimmed.startsWith('https://') &&
    trimmed.startsWith('@')
  ) {
    normalizedUrl = `https://www.youtube.com/${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    throw new UnsafeOutboundUrlError('Liên kết YouTube không đúng định dạng URL.', 'INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeOutboundUrlError(
      'Chỉ hỗ trợ liên kết http:// hoặc https:// của YouTube.',
      'INVALID_PROTOCOL'
    );
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeOutboundUrlError(
      'Không cho phép thông tin đăng nhập trong liên kết YouTube.',
      'CREDENTIALS_IN_URL'
    );
  }

  if (parsed.port !== '' && parsed.port !== '80' && parsed.port !== '443') {
    throw new UnsafeOutboundUrlError(
      'Không cho phép cổng mạng phi tiêu chuẩn trong liên kết YouTube.',
      'NON_STANDARD_PORT'
    );
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!ALLOWED_YOUTUBE_PAGE_HOSTS.has(host)) {
    throw new UnsafeOutboundUrlError(
      'Chỉ hỗ trợ liên kết thuộc tên miền chính thức YouTube (youtube.com hoặc youtu.be).',
      'DISALLOWED_YOUTUBE_HOST'
    );
  }

  const pathParts = parsed.pathname.split('/').filter(Boolean);
  const listParam = parsed.searchParams.get('list')?.trim();
  const validList = listParam && PLAYLIST_ID_REGEX.test(listParam) ? listParam : undefined;

  if (host === 'youtu.be') {
    const vid = pathParts[0] || '';
    if (!VIDEO_ID_REGEX.test(vid)) {
      throw new Error('Mã video youtu.be không hợp lệ.');
    }
    return {
      kind: 'VIDEO',
      videoId: vid,
      canonicalUrl: `https://www.youtube.com/watch?v=${vid}`,
      playlistId: validList,
    };
  }

  // /watch?v=...
  const vParam = parsed.searchParams.get('v')?.trim();
  if (vParam && VIDEO_ID_REGEX.test(vParam)) {
    return {
      kind: 'VIDEO',
      videoId: vParam,
      canonicalUrl: `https://www.youtube.com/watch?v=${vParam}`,
      playlistId: validList,
    };
  }

  // /shorts/<id>, /live/<id>, /embed/<id>
  if (
    pathParts.length >= 2 &&
    (pathParts[0] === 'shorts' || pathParts[0] === 'live' || pathParts[0] === 'embed')
  ) {
    const vid = pathParts[1];
    if (VIDEO_ID_REGEX.test(vid)) {
      return {
        kind: 'VIDEO',
        videoId: vid,
        canonicalUrl: `https://www.youtube.com/watch?v=${vid}`,
        playlistId: validList,
      };
    }
  }

  // /playlist?list=...
  if (pathParts[0] === 'playlist' && validList) {
    return {
      kind: 'PLAYLIST',
      playlistId: validList,
      canonicalUrl: `https://www.youtube.com/playlist?list=${validList}`,
    };
  }

  // /channel/UC...
  if (pathParts[0] === 'channel' && pathParts[1] && CHANNEL_ID_REGEX.test(pathParts[1])) {
    const channelId = pathParts[1];
    return {
      kind: 'CHANNEL_ID',
      channelId,
      canonicalUrl: `https://www.youtube.com/channel/${channelId}`,
    };
  }

  // /@handle or /c/name or /user/name
  if (pathParts.length >= 1 && pathParts[0].startsWith('@')) {
    const handle = decodeURIComponent(pathParts[0]);
    if (handle.length >= 2 && handle.length <= 80 && !/[\s<>"'`\\]/.test(handle)) {
      return {
        kind: 'CHANNEL_HANDLE',
        handleOrPath: `/${handle}`,
        canonicalUrl: `https://www.youtube.com/${handle}`,
      };
    }
  }

  if (
    pathParts.length >= 2 &&
    (pathParts[0] === 'c' || pathParts[0] === 'user') &&
    /^[a-zA-Z0-9._-]{2,80}$/.test(pathParts[1])
  ) {
    return {
      kind: 'CHANNEL_HANDLE',
      handleOrPath: `/${pathParts[0]}/${pathParts[1]}`,
      canonicalUrl: `https://www.youtube.com/${pathParts[0]}/${pathParts[1]}`,
    };
  }

  if (validList) {
    return {
      kind: 'PLAYLIST',
      playlistId: validList,
      canonicalUrl: `https://www.youtube.com/playlist?list=${validList}`,
    };
  }

  throw new Error(
    'Không nhận diện được liên kết YouTube hợp lệ (hỗ trợ Link Video, Shorts, Playlist, /channel/UC... hoặc @tenkenh).'
  );
}

/**
 * Giải mã các HTML entities thường gặp trong phụ đề & Atom XML của YouTube.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return ' ';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return ' ';
    });
}

function formatTimestamp(secondsTotal: number): string {
  const safe = Math.max(0, Math.floor(secondsTotal));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function timestampToSeconds(ts: string): number {
  const parts = ts.split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
}

/**
 * Bóc tách danh sách mốc thời gian (Chapters) từ phần mô tả video YouTube.
 */
export function parseChaptersFromDescription(description: string): YoutubeChapter[] {
  if (!description) return [];
  const lines = description.split(/\r?\n/);
  const chapters: YoutubeChapter[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 160) continue;
    const match = line.match(
      /^(?:[-•*\[\(]\s*)?((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\s*[\]\)\-–—:]+\s*|\s+)(.+)$/
    );
    if (!match) continue;
    const timestamp = match[1].trim();
    const label = match[2].replace(/^[\s\-–—:]+/, '').trim();
    if (label.length < 2) continue;
    const seconds = timestampToSeconds(timestamp);
    const key = `${seconds}:${label.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chapters.push({ timestamp, seconds, label });
  }

  chapters.sort((a, b) => a.seconds - b.seconds);
  return chapters.slice(0, 30);
}

/**
 * Trích xuất JSON object cân bằng dấu ngoặc nhọn sau một marker (an toàn, không dùng regex đệ quy).
 */
export function extractBalancedJsonObject(html: string, marker: string): string | null {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;

  const braceStart = html.indexOf('{', idx + marker.length);
  if (braceStart === -1) return null;

  const limit = Math.min(html.length, braceStart + 1_500_000);
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = braceStart; i < limit; i++) {
    const ch = html[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return html.slice(braceStart, i + 1);
      }
    }
  }

  return null;
}

function compressTranscriptForPrompt(text: string, maxChars = 9500): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;

  const introLen = Math.floor(maxChars * 0.4);
  const midLen = Math.floor(maxChars * 0.3);
  const tailLen = maxChars - introLen - midLen - 60;
  const midStart = Math.max(introLen, Math.floor((trimmed.length - midLen) / 2));

  return [
    trimmed.slice(0, introLen).trim(),
    '...\n[Giữa video]\n...',
    trimmed.slice(midStart, midStart + midLen).trim(),
    '...\n[Giai đoạn hoàn thành cuối video]\n...',
    trimmed.slice(-Math.max(500, tailLen)).trim(),
  ].join('\n');
}

/**
 * Chuyển đổi phụ đề YouTube (định dạng json3 hoặc TimedText XML) thành văn bản gắn mốc thời gian [mm:ss].
 */
export function parseYoutubeCaptionPayload(raw: string): string {
  const input = (raw || '').trim();
  if (!input) return '';

  const segments: Array<{ startSec: number; text: string }> = [];

  if (input.startsWith('{')) {
    try {
      const json = JSON.parse(input) as {
        events?: Array<{
          tStartMs?: number;
          segs?: Array<{ utf8?: string }>;
        }>;
      };
      if (Array.isArray(json.events)) {
        for (const ev of json.events) {
          if (!Array.isArray(ev.segs)) continue;
          const line = ev.segs
            .map((s) => (typeof s.utf8 === 'string' ? s.utf8 : ''))
            .join('')
            .replace(/\s+/g, ' ')
            .trim();
          if (!line || line === '\n') continue;
          const startSec = Math.max(0, Number(ev.tStartMs || 0) / 1000);
          segments.push({ startSec, text: line });
        }
      }
    } catch {
      // Fallback sang XML parser bên dưới nếu JSON không hợp lệ
    }
  }

  if (segments.length === 0) {
    // Format XML cổ điển: <text start="12.34" dur="3.1">...</text>
    const textMatches = input.matchAll(/<text\b[^>]*start=["']([\d.]+)["'][^>]*>([\s\S]*?)<\/text>/gi);
    for (const m of textMatches) {
      const startSec = Math.max(0, Number(m[1]) || 0);
      const clean = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (clean) segments.push({ startSec, text: clean });
    }
  }

  if (segments.length === 0) {
    // Format TimedText srv3: <p t="12340" d="2100"><s>...</s></p>
    const pMatches = input.matchAll(/<p\b[^>]*\bt=["'](\d+)["'][^>]*>([\s\S]*?)<\/p>/gi);
    for (const m of pMatches) {
      const startSec = Math.max(0, (Number(m[1]) || 0) / 1000);
      const clean = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (clean) segments.push({ startSec, text: clean });
    }
  }

  if (segments.length === 0) return '';

  const blocks: string[] = [];
  let bucketStart = -1;
  let bucketText: string[] = [];

  for (const seg of segments) {
    const cleanedText = seg.text
      .replace(/\[(?:âm nhạc|music|tiếng vỗ tay|applause)\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanedText) continue;

    if (
      bucketStart >= 0 &&
      bucketText.length > 0 &&
      (seg.startSec - bucketStart >= 25 || bucketText.join(' ').length >= 260)
    ) {
      blocks.push(`[${formatTimestamp(bucketStart)}] ${bucketText.join(' ')}`);
      bucketStart = -1;
      bucketText = [];
    }

    if (bucketStart < 0) {
      bucketStart = seg.startSec;
    }

    bucketText.push(cleanedText);
  }

  if (bucketText.length > 0 && bucketStart >= 0) {
    blocks.push(`[${formatTimestamp(bucketStart)}] ${bucketText.join(' ')}`);
  }

  return compressTranscriptForPrompt(blocks.join('\n'), 9500);
}

/**
 * Phân tích Atom XML Feed chính thức của YouTube (channel_id hoặc playlist_id).
 */
export function parseYoutubeAtomFeed(xml: string, limit = 15): YoutubeFeedItem[] {
  if (!xml) return [];

  const feedAuthorMatch = xml.match(/<feed[\s\S]*?<author>\s*<name>([\s\S]*?)<\/name>/i);
  const defaultAuthor = feedAuthorMatch
    ? decodeHtmlEntities(feedAuthorMatch[1]).trim()
    : '';
  const feedChannelIdMatch = xml.match(/<yt:channelId>([\s\S]*?)<\/yt:channelId>/i);
  const defaultChannelId = feedChannelIdMatch ? feedChannelIdMatch[1].trim() : '';

  const entries = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi);
  const results: YoutubeFeedItem[] = [];
  const seenIds = new Set<string>();

  for (const match of entries) {
    if (results.length >= limit) break;
    const block = match[1];
    const vidMatch = block.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/i);
    if (!vidMatch) continue;
    const videoId = vidMatch[1];
    if (seenIds.has(videoId)) continue;
    seenIds.add(videoId);

    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const publishedMatch = block.match(/<published>([\s\S]*?)<\/published>/i);
    const authorMatch = block.match(/<author>\s*<name>([\s\S]*?)<\/name>/i);
    const cidMatch = block.match(/<yt:channelId>(UC[a-zA-Z0-9_-]{22})<\/yt:channelId>/i);
    const thumbMatch = block.match(/<media:thumbnail\b[^>]*url=["']([^"']+)["']/i);

    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : `Video ${videoId}`;
    const publishedAt = publishedMatch ? publishedMatch[1].trim() : '';
    const channelTitle = authorMatch
      ? decodeHtmlEntities(authorMatch[1]).trim()
      : defaultAuthor;
    const channelId = cidMatch ? cidMatch[1] : defaultChannelId;
    const thumbnailUrl = thumbMatch
      ? decodeHtmlEntities(thumbMatch[1]).trim()
      : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    results.push({
      videoId,
      title,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      publishedAt,
      channelTitle,
      channelId,
      thumbnailUrl,
    });
  }

  return results;
}

interface CaptionTrackCandidate {
  baseUrl?: string;
  languageCode?: string;
  vssId?: string;
  kind?: string;
}

interface PlayerResponseData {
  videoDetails?: {
    videoId?: string;
    title?: string;
    author?: string;
    channelId?: string;
    lengthSeconds?: string;
    shortDescription?: string;
  };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: CaptionTrackCandidate[];
    };
  };
}

function selectBestCaptionTrack(tracks: CaptionTrackCandidate[]): CaptionTrackCandidate | null {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;

  const valid = tracks.filter(
    (t) => typeof t.baseUrl === 'string' && t.baseUrl.startsWith('https://')
  );
  if (valid.length === 0) return null;

  // 1. Phụ đề tiếng Việt thủ công (người tạo tự biên soạn — chính xác nhất)
  const viManual = valid.find(
    (t) =>
      (t.languageCode === 'vi' || t.vssId === '.vi') &&
      t.kind !== 'asr'
  );
  if (viManual) return viManual;

  // 2. Phụ đề tiếng Việt tự động (ASR) hoặc biến thể vi-*
  const viAny = valid.find(
    (t) => t.languageCode === 'vi' || (t.languageCode || '').startsWith('vi-')
  );
  if (viAny) return viAny;

  // 3. Tiếng Anh thủ công -> tiếng Anh tự động -> bất kỳ track nào
  const enManual = valid.find((t) => t.languageCode === 'en' && t.kind !== 'asr');
  if (enManual) return enManual;

  const enAny = valid.find((t) => (t.languageCode || '').startsWith('en'));
  if (enAny) return enAny;

  return valid[0];
}

async function assertAllowedCaptionUrl(rawUrl: string): Promise<string> {
  const parsed = await validateOutboundUrl(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new UnsafeOutboundUrlError('Chỉ cho phép tải phụ đề qua kết nối HTTPS.', 'INVALID_PROTOCOL');
  }
  if (!isAllowedYoutubeMediaHost(parsed.hostname)) {
    throw new UnsafeOutboundUrlError('Tên miền tệp phụ đề không thuộc YouTube.', 'DISALLOWED_YOUTUBE_HOST');
  }
  return parsed.toString();
}

async function fetchTranscriptFromTrack(track: CaptionTrackCandidate): Promise<string> {
  if (!track.baseUrl) return '';
  const safeBaseUrl = await assertAllowedCaptionUrl(track.baseUrl);

  // Thử tải json3 (có chính xác tStartMs từng từ/câu)
  const urlObj = new URL(safeBaseUrl);
  urlObj.searchParams.set('fmt', 'json3');

  const jsonRes = await safeFetchText(urlObj.toString(), {
    timeoutMs: 10_000,
    maxBytes: 1_500_000,
    headers: YOUTUBE_FETCH_HEADERS,
  }).catch(() => null);

  if (jsonRes?.ok && jsonRes.text) {
    const parsedJson = parseYoutubeCaptionPayload(jsonRes.text);
    if (parsedJson.length >= 40) {
      return parsedJson;
    }
  }

  // Fallback tải XML gốc
  const xmlRes = await safeFetchText(safeBaseUrl, {
    timeoutMs: 10_000,
    maxBytes: 1_500_000,
    headers: YOUTUBE_FETCH_HEADERS,
  }).catch(() => null);

  if (xmlRes?.ok && xmlRes.text) {
    return parseYoutubeCaptionPayload(xmlRes.text);
  }

  return '';
}

async function fetchInnertubePlayerData(videoId: string): Promise<PlayerResponseData | null> {
  const endpoint = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
  const validated = await validateOutboundUrl(endpoint);
  if (validated.hostname.toLowerCase() !== 'www.youtube.com') {
    throw new UnsafeOutboundUrlError('Endpoint Innertube không hợp lệ.', 'DISALLOWED_YOUTUBE_HOST');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(validated.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      },
      body: JSON.stringify({
        videoId,
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            androidSdkVersion: 34,
            hl: 'vi',
            gl: 'VN',
          },
        },
      }),
      redirect: 'error',
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > 1_500_000) return null;
    return JSON.parse(text) as PlayerResponseData;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tầng 1 (Nhanh & Miễn phí): Lấy metadata, mô tả, mốc thời gian (chapters) và phụ đề tiếng Việt/Anh của video YouTube.
 */
export async function fetchYoutubeVideoContext(rawVideoUrl: string): Promise<YoutubeVideoContext> {
  await assertAllowedYoutubeUrl(rawVideoUrl);
  const parsed = parseYoutubeInput(rawVideoUrl);
  if (parsed.kind !== 'VIDEO') {
    throw new Error('Liên kết này không trỏ tới một video YouTube đơn lẻ.');
  }

  const { videoId, canonicalUrl } = parsed;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;

  const [oembedRes, watchRes] = await Promise.all([
    safeFetchText(oembedUrl, {
      timeoutMs: 8_000,
      maxBytes: 100_000,
      headers: YOUTUBE_FETCH_HEADERS,
    }).catch(() => null),
    safeFetchText(`${canonicalUrl}&hl=vi`, {
      timeoutMs: 12_000,
      maxBytes: 3_500_000,
      headers: YOUTUBE_FETCH_HEADERS,
    }).catch(() => null),
  ]);

  let oembedTitle = '';
  let oembedAuthor = '';
  if (oembedRes?.ok && oembedRes.text) {
    try {
      const oe = JSON.parse(oembedRes.text) as { title?: string; author_name?: string };
      oembedTitle = (oe.title || '').trim();
      oembedAuthor = (oe.author_name || '').trim();
    } catch {
      // ignore malformed oEmbed
    }
  }

  let playerData: PlayerResponseData | null = null;
  const html = watchRes?.ok ? watchRes.text : '';

  if (html) {
    const jsonBlob = extractBalancedJsonObject(html, 'ytInitialPlayerResponse');
    if (jsonBlob) {
      try {
        playerData = JSON.parse(jsonBlob) as PlayerResponseData;
      } catch {
        playerData = null;
      }
    }
  }

  let captionTracks =
    playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

  // Nếu trang watch HTML chưa trả captionTracks (hoặc bị chặn bớt), gọi Innertube Android API dự phòng
  if (captionTracks.length === 0) {
    const androidData = await fetchInnertubePlayerData(videoId);
    if (androidData) {
      captionTracks =
        androidData.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
      if (!playerData?.videoDetails?.title && androidData.videoDetails) {
        playerData = androidData;
      }
    }
  }

  const details = playerData?.videoDetails;
  const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const channelIdHtmlMatch =
    html.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/) ||
    html.match(/<meta[^>]+itemprop=["']channelId["'][^>]+content=["'](UC[a-zA-Z0-9_-]{22})["']/i);

  const title =
    (details?.title || oembedTitle || (ogTitleMatch ? decodeHtmlEntities(ogTitleMatch[1]) : '')).trim() ||
    `Video YouTube ${videoId}`;
  const channelTitle = (details?.author || oembedAuthor || 'Kênh YouTube Ẩm thực').trim();
  const channelId = (details?.channelId || (channelIdHtmlMatch ? channelIdHtmlMatch[1] : '')).trim();
  const durationSeconds = Math.max(0, Number(details?.lengthSeconds || 0) || 0);
  const description = (details?.shortDescription || '').trim();
  const chapters = parseChaptersFromDescription(description);

  let transcript = '';
  let transcriptLanguage: string | null = null;
  let transcriptSource: 'MANUAL' | 'ASR' | 'NONE' = 'NONE';

  const bestTrack = selectBestCaptionTrack(captionTracks);
  if (bestTrack) {
    transcript = await fetchTranscriptFromTrack(bestTrack);
    if (transcript) {
      transcriptLanguage = bestTrack.languageCode || null;
      transcriptSource = bestTrack.kind === 'asr' ? 'ASR' : 'MANUAL';
    }
  }

  return {
    videoId,
    canonicalUrl,
    title,
    channelTitle,
    channelId,
    durationSeconds,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    description,
    chapters,
    transcript,
    transcriptLanguage,
    transcriptSource,
    hasUsableTranscript: transcript.length >= 120,
  };
}

/**
 * Tầng 2 (Fallback đa phương thức): Khi video không có phụ đề đủ chi tiết, gọi Gemini 2.5 Flash xem/nghe trực tiếp URL video YouTube.
 */
export async function extractRoadmapWithGeminiVideo(
  canonicalUrl: string,
  titleHint?: string
): Promise<{ text: string; model: string } | null> {
  const aiConfig = await getEffectiveAiConfig();
  const apiKey = aiConfig.gemini.apiKey;
  if (!apiKey) return null;

  const trimmedKey = apiKey.trim();
  const candidateModels = getGeminiCandidateModels(aiConfig.gemini.model);

  const extractionPrompt = `Hãy xem và nghe toàn bộ video YouTube này${titleHint ? ` (tiêu đề: "${titleHint}")` : ''}.
Nhiệm vụ của bạn:
1. Dòng đầu tiên ghi rõ: LOAI_VIDEO: NAU_AN (nếu đây là video hướng dẫn nấu ăn / làm món ăn / pha chế) hoặc LOAI_VIDEO: KHONG_PHAI_NAU_AN (nếu là vlog đi ăn, review quán, mukbang thuần ăn uống không hướng dẫn cách chế biến).
2. Nếu là video hướng dẫn nấu ăn, hãy liệt kê ngắn gọn nhưng ĐẦY ĐỦ:
   - Tên món ăn chính xác.
   - Danh sách tất cả nguyên liệu & gia vị cùng định lượng ước lượng theo khẩu phần trong video.
   - Lộ trình từng giai đoạn chế biến đúng theo trình tự thời gian trong video kèm mốc [mm:ss], mức lửa, thời gian nấu, thao tác kỹ thuật (sơ chế, ướp, chiên/xào/kho, dấu hiệu hoàn thành) và các bí quyết mà đầu bếp nhắc tới.`;

  for (const model of candidateModels) {
    const targets = getGeminiGenerateTargets(trimmedKey, model);
    let allTargetsAuthFailed = true;

    for (const target of targets) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35_000);

      try {
        const response = await fetch(target.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': trimmedKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    fileData: {
                      fileUri: canonicalUrl,
                    },
                  },
                  {
                    text: extractionPrompt,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 2800,
            },
          }),
          redirect: 'error',
          signal: controller.signal,
        });

        if (!response.ok) {
          const errBody = await response.text().catch(() => '');
          logger.warn('Gemini video multimodal extraction HTTP non-OK', {
            model,
            backend: target.backend,
            status: response.status,
            snippet: sanitizeGeminiErrorText(errBody.slice(0, 180)),
          });
          if (!isFatalGeminiAuthError(response.status, errBody)) {
            allTargetsAuthFailed = false;
            break;
          }
          continue;
        }

        allTargetsAuthFailed = false;

        const data = await response.json();
        const parts: Array<{ thought?: boolean; text?: string }> =
          data?.candidates?.[0]?.content?.parts || [];
        const text = parts
          .filter((p) => !p.thought && typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
          .trim();

        if (text.length >= 60) {
          return { text, model };
        }
        break;
      } catch (err) {
        allTargetsAuthFailed = false;
        const rawMsg = err instanceof Error ? err.message : 'Request failed';
        logger.warn('Gemini video multimodal extraction failed', {
          model,
          backend: target.backend,
          error: sanitizeGeminiErrorText(rawMsg),
        });
      } finally {
        clearTimeout(timer);
      }
    }

    if (allTargetsAuthFailed) {
      break;
    }
  }

  return null;
}

/**
 * Chuẩn hóa link kênh bất kỳ (URL Video của kênh, /channel/UC..., hoặc /@handle) thành thông tin kênh YouTube.
 */
export async function resolveYoutubeChannel(rawUrl: string): Promise<ResolvedYoutubeChannel> {
  await assertAllowedYoutubeUrl(rawUrl);
  const parsed = parseYoutubeInput(rawUrl);

  if (parsed.kind === 'VIDEO') {
    const ctx = await fetchYoutubeVideoContext(parsed.canonicalUrl);
    if (!ctx.channelId || !CHANNEL_ID_REGEX.test(ctx.channelId)) {
      throw new Error('Không tìm thấy mã kênh (Channel ID) từ video YouTube này.');
    }
    return {
      channelId: ctx.channelId,
      channelName: ctx.channelTitle,
      channelUrl: `https://www.youtube.com/channel/${ctx.channelId}`,
    };
  }

  if (parsed.kind === 'CHANNEL_ID') {
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${parsed.channelId}`;
    const feedRes = await safeFetchText(feedUrl, {
      timeoutMs: 10_000,
      maxBytes: 1_500_000,
      headers: YOUTUBE_FETCH_HEADERS,
    }).catch(() => null);

    let channelName = '';
    if (feedRes?.ok && feedRes.text) {
      const feedItems = parseYoutubeAtomFeed(feedRes.text, 1);
      channelName = feedItems[0]?.channelTitle || '';
      if (!channelName) {
        const titleMatch = feedRes.text.match(/<feed[\s\S]*?<title>([\s\S]*?)<\/title>/i);
        if (titleMatch) channelName = decodeHtmlEntities(titleMatch[1]).trim();
      }
    }

    if (!channelName) {
      const htmlRes = await safeFetchText(parsed.canonicalUrl, {
        timeoutMs: 10_000,
        maxBytes: 3_500_000,
        headers: YOUTUBE_FETCH_HEADERS,
      }).catch(() => null);
      const ogTitle = htmlRes?.text.match(
        /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
      );
      channelName = ogTitle ? decodeHtmlEntities(ogTitle[1]).trim() : parsed.channelId;
    }

    return {
      channelId: parsed.channelId,
      channelName,
      channelUrl: parsed.canonicalUrl,
    };
  }

  if (parsed.kind === 'CHANNEL_HANDLE') {
    const res = await safeFetchText(parsed.canonicalUrl, {
      timeoutMs: 12_000,
      maxBytes: 3_500_000,
      headers: YOUTUBE_FETCH_HEADERS,
    });
    if (!res.ok || !res.text) {
      throw new Error('Không thể truy cập trang kênh YouTube này.');
    }

    const cidMatch =
      res.text.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/) ||
      res.text.match(/"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/) ||
      res.text.match(/itemprop=["']channelId["'][^>]+content=["'](UC[a-zA-Z0-9_-]{22})["']/i) ||
      res.text.match(/https:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/);

    if (!cidMatch || !CHANNEL_ID_REGEX.test(cidMatch[1])) {
      throw new Error(
        'Không tìm thấy mã kênh UC... từ địa chỉ @handle này. Thử dán trực tiếp link một video của kênh để nhận diện tự động.'
      );
    }

    const ogTitle = res.text.match(
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
    );
    const channelName = ogTitle
      ? decodeHtmlEntities(ogTitle[1]).trim()
      : parsed.handleOrPath.replace(/^\//, '');

    return {
      channelId: cidMatch[1],
      channelName,
      channelUrl: parsed.canonicalUrl,
    };
  }

  throw new Error('Liên kết Playlist không phải là trang Kênh YouTube. Hãy dán link kênh hoặc link 1 video thuộc kênh.');
}

/**
 * Lấy danh sách tối đa 15 video mới nhất từ Atom RSS Feed của Kênh hoặc Playlist YouTube.
 */
export async function fetchYoutubeFeedVideos(
  rawUrl: string,
  limit = 15
): Promise<{
  feedKind: 'PLAYLIST' | 'CHANNEL';
  feedTitle: string;
  channelId?: string;
  videos: YoutubeFeedItem[];
}> {
  await assertAllowedYoutubeUrl(rawUrl);
  const parsed = parseYoutubeInput(rawUrl);
  const safeLimit = Math.min(Math.max(1, limit), 15);

  if (parsed.kind === 'PLAYLIST' || (parsed.kind === 'VIDEO' && parsed.playlistId)) {
    const playlistId = parsed.playlistId!;
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistId}`;
    const res = await safeFetchText(feedUrl, {
      timeoutMs: 10_000,
      maxBytes: 1_500_000,
      headers: YOUTUBE_FETCH_HEADERS,
    });
    if (!res.ok || !res.text) {
      throw new Error('Không thể tải danh sách phát YouTube (Playlist có thể đang ở chế độ riêng tư).');
    }
    const titleMatch = res.text.match(/<feed[\s\S]*?<title>([\s\S]*?)<\/title>/i);
    const videos = parseYoutubeAtomFeed(res.text, safeLimit);
    return {
      feedKind: 'PLAYLIST',
      feedTitle: titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : `Playlist ${playlistId}`,
      videos,
    };
  }

  const resolvedChannel = await resolveYoutubeChannel(rawUrl);
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${resolvedChannel.channelId}`;
  const res = await safeFetchText(feedUrl, {
    timeoutMs: 10_000,
    maxBytes: 1_500_000,
    headers: YOUTUBE_FETCH_HEADERS,
  });
  if (!res.ok || !res.text) {
    throw new Error(`Không thể tải danh sách video mới từ kênh ${resolvedChannel.channelName}.`);
  }
  const videos = parseYoutubeAtomFeed(res.text, safeLimit);
  return {
    feedKind: 'CHANNEL',
    feedTitle: resolvedChannel.channelName,
    channelId: resolvedChannel.channelId,
    videos,
  };
}

/**
 * Học kỹ thuật & lộ trình nấu ăn từ một video YouTube -> sinh bản thảo DRAFT chuẩn Ăn Gì Mom.
 */
export async function learnRecipeFromYoutubeVideo(params: {
  videoUrl: string;
  role?: YoutubeRole;
  region?: string;
  styleNotes?: string;
  baseServings?: number;
  clientId?: string;
}): Promise<LearnedYoutubeRecipeResult> {
  const ctx = await fetchYoutubeVideoContext(params.videoUrl);

  let extractMethod: YoutubeExtractMethod = 'DESCRIPTION';
  let geminiNotes = '';

  if (ctx.hasUsableTranscript) {
    extractMethod = 'TRANSCRIPT';
  } else {
    const geminiVideo = await extractRoadmapWithGeminiVideo(ctx.canonicalUrl, ctx.title);
    if (geminiVideo && geminiVideo.text.length >= 60) {
      extractMethod = 'GEMINI_VIDEO';
      geminiNotes = geminiVideo.text;
    } else if (ctx.description.length >= 60 || ctx.chapters.length >= 2) {
      extractMethod = 'DESCRIPTION';
    } else {
      throw new Error(
        `Video "${ctx.title}" chưa có phụ đề tiếng Việt/Anh công khai và chưa bật khóa Gemini AI để xem video trực tiếp.`
      );
    }
  }

  if (extractMethod === 'GEMINI_VIDEO' && /LOAI_VIDEO\s*:\s*KHONG_PHAI_NAU_AN/i.test(geminiNotes)) {
    const stubResult = await generateRecipeDraft({
      dishTitle: ctx.title,
      sourceText: `LOAI_VIDEO: KHONG_PHAI_NAU_AN\n${geminiNotes}`,
      skipUrlFetch: true,
      role: params.role || 'MAIN',
      region: params.region || 'Toàn quốc',
      styleNotes: params.styleNotes,
      baseServings: params.baseServings || 4,
      clientId: params.clientId,
      roadmapGuidance:
        'Video này đã được nhận diện là KHÔNG phải hướng dẫn nấu ăn. Hãy đặt "isCookingVideo": false.',
    });
    return {
      draft: { ...stubResult.draft, isCookingVideo: false },
      videoContext: ctx,
      extractMethod,
      isCookingVideo: false,
      provider: stubResult.provider,
      isFallback: stubResult.isFallback,
    };
  }

  const chapterLines =
    ctx.chapters.length > 0
      ? ctx.chapters.map((c) => `- [${c.timestamp}] ${c.label}`).join('\n')
      : '(Video không đánh dấu mục lục riêng)';

  const sourceParts = [
    `[KÊNH YOUTUBE HỌC HỎI]: ${ctx.channelTitle}`,
    `[TIÊU ĐỀ VIDEO]: ${ctx.title}`,
    `[THỜI LƯỢNG VIDEO]: ${ctx.durationSeconds > 0 ? `${Math.round(ctx.durationSeconds / 60)} phút` : 'Không rõ'}`,
    `\n[MỤC LỤC CÁC MỐC THỜI GIAN TRONG VIDEO]:\n${chapterLines}`,
  ];

  if (ctx.transcript) {
    sourceParts.push(
      `\n[LỜI THOẠI / PHỤ ĐỀ VIDEO (${ctx.transcriptLanguage || 'vi'} - ${ctx.transcriptSource})]:\n${ctx.transcript}`
    );
  }
  if (geminiNotes) {
    sourceParts.push(`\n[PHÂN TÍCH VIDEO TRỰC TIẾP BỞI GEMINI AI]:\n${geminiNotes}`);
  }
  if (ctx.description) {
    sourceParts.push(`\n[MÔ TẢ BỔ SUNG TỪ VIDEO]:\n${ctx.description.slice(0, 2200)}`);
  }

  const roadmapGuidance = [
    '1. Bám sát ĐÚNG TRÌNH TỰ LỘ TRÌNH CHẾ BIẾN theo dòng thời gian trong video (Sơ chế -> Ướp/Pha sốt -> Chế biến nhiệt từng công đoạn -> Canh lửa/Thời gian -> Hoàn thiện).',
    '2. TỰ BIÊN SOẠN LẠI 100% bằng văn phong sư phạm ấm áp của Bếp Ăn Gì Mom — TUYỆT ĐỐI KHÔNG sao chép nguyên văn mô tả YouTube hay giữ lời kêu gọi đăng ký kênh, quảng cáo, link mua hàng.',
    '3. Khớp toàn bộ nguyên liệu sang tên nguyên liệu chuẩn Việt Nam để tính đúng Calo FCT.',
    '4. Nếu nội dung video KHÔNG phải hướng dẫn công thức nấu ăn/pha chế (ví dụ vlog đi ăn hàng, review quán, thử thách ăn uống), hãy đặt "isCookingVideo": false.',
  ].join('\n');

  const reviewNotes = `[YouTube Học hỏi] Kênh: ${ctx.channelTitle} | Video: ${ctx.canonicalUrl} | Trích xuất: ${extractMethod} | Cần Biên tập viên duyệt trước khi xuất bản.`;
  const sourceAttribution = `Tham khảo kỹ thuật nấu ăn từ kênh YouTube ${ctx.channelTitle} (đã biên soạn lại theo chuẩn Bếp Mom)`;

  const generated = await generateRecipeDraft({
    dishTitle: ctx.title,
    sourceUrl: ctx.canonicalUrl,
    sourceText: sourceParts.join('\n'),
    skipUrlFetch: true,
    role: params.role || 'MAIN',
    region: params.region || 'Toàn quốc',
    styleNotes: params.styleNotes,
    baseServings: params.baseServings || 4,
    clientId: params.clientId,
    roadmapGuidance,
    reviewNotes,
    sourceAttribution,
  });

  return {
    draft: generated.draft,
    videoContext: ctx,
    extractMethod,
    isCookingVideo: generated.draft.isCookingVideo !== false,
    provider: generated.provider,
    isFallback: generated.isFallback,
  };
}
