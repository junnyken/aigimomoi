/**
 * Test Suite: Multi-Platform Social Video & Upload Media Learning (Offline-Runnable)
 * Kiểm thử parser Facebook Watch/Reel & TikTok, chống SSRF domain allow-list,
 * bóc tách JSON resolver & metadata HTML, kiểm tra magic bytes tệp video/âm thanh,
 * hỗ trợ đủ 7 vai trò món ăn (kể cả Nước chấm & Tráng miệng) và audit bảo mật tĩnh.
 *
 * Chạy bằng lệnh:
 * node --experimental-transform-types --import ./src/scripts/register-paths.mjs src/scripts/test_video_learning.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertAllowedSocialVideoUrl,
  extractFacebookHtmlMetadata,
  extractMediaUrlFromResolverJson,
  parseSocialVideoInput,
  probeVideoResolverEndpoint,
} from '../lib/ai/socialVideoExtractor';
import {
  detectAndValidateMediaMime,
  MAX_VIDEO_UPLOAD_BYTES,
} from '../lib/ai/geminiVideoAnalyzer';
import {
  normalizeAiRecipeRole,
  resolveSmartDishIllustration,
  VALID_AI_RECIPE_ROLES,
} from '../lib/ai/recipeDraftGenerator';
import {
  normalizeGeminiModelName,
  getGeminiCandidateModels,
  supportsDisableThinking,
  getGeminiGenerateTargets,
} from '../lib/ai/geminiEndpoints';
import { GeminiProvider } from '../lib/ai/geminiProvider';
import { safeFetchText, UnsafeOutboundUrlError } from '../lib/security/safeUrl';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${message}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${message}`);
  }
}

async function runTests() {
  console.log('=== KIỂM THỬ MODULE HỌC CÔNG THỨC VIDEO ĐA NỀN TẢNG (FB / TIKTOK / UPLOAD) ===\n');

  // 1. Parser Facebook Watch / Reel / Video & TikTok
  console.log('[1] Kiểm thử nhận diện link Facebook Watch/Reel & TikTok:');
  const fbWatch = parseSocialVideoInput('https://www.facebook.com/watch/?ref=saved&v=3349451008573061');
  assert(
    fbWatch.platform === 'FACEBOOK' &&
      fbWatch.videoId === '3349451008573061' &&
      fbWatch.canonicalUrl === 'https://www.facebook.com/watch/?v=3349451008573061',
    'Nhận diện đúng link Facebook Watch mẫu 1 (?v=3349451008573061)'
  );

  const fbReel = parseSocialVideoInput('https://www.facebook.com/reel/1568448651757616');
  assert(
    fbReel.platform === 'FACEBOOK' &&
      fbReel.videoId === '1568448651757616' &&
      fbReel.canonicalUrl === 'https://www.facebook.com/reel/1568448651757616',
    'Nhận diện đúng link Facebook Reel mẫu 2 (/reel/1568448651757616)'
  );

  const fbPageVid = parseSocialVideoInput('https://www.facebook.com/bay.cua.quan/videos/1568448651757616/');
  assert(
    fbPageVid.platform === 'FACEBOOK' && fbPageVid.videoId === '1568448651757616',
    'Nhận diện link video trang Facebook (/videos/...)'
  );

  const fbShort = parseSocialVideoInput('https://fb.watch/xYz123AbC/');
  assert(fbShort.platform === 'FACEBOOK' && fbShort.videoId === 'xYz123AbC', 'Nhận diện link rút gọn fb.watch');

  const ttVid = parseSocialVideoInput('https://www.tiktok.com/@bepnhamom/video/7399123456789012345');
  assert(
    ttVid.platform === 'TIKTOK' && ttVid.videoId === '7399123456789012345',
    'Nhận diện link TikTok tiêu chuẩn'
  );

  // 2. Chống SSRF & tên miền giả mạo
  console.log('\n[2] Kiểm thử chặn SSRF & tên miền ngoài cho phép:');
  const badUrls = [
    'http://127.0.0.1/watch/?v=3349451008573061',
    'http://169.254.169.254/latest/meta-data/',
    'https://facebook.com.evil.com/reel/1568448651757616',
    'https://evil.com/video.mp4',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ];
  for (const bad of badUrls) {
    let blocked = false;
    try {
      await assertAllowedSocialVideoUrl(bad);
    } catch (err) {
      if (err instanceof UnsafeOutboundUrlError) {
        blocked = true;
      }
    }
    assert(blocked, `Chặn SSRF/domain ngoài danh sách: ${bad}`);
  }

  // 3. Facebook HTML metadata & Resolver JSON parser
  console.log('\n[3] Kiểm thử bóc tách HTML Facebook & JSON từ Resolver:');
  const sampleFbHtml = `
    <html><head>
      <meta property="og:title" content="Công Thức Muối Ớt Đỏ Có Lá Chanh | Facebook" />
      <meta property="og:description" content="50g ớt hiểm, 10g tiêu, sữa đặc." />
    </head><body>
      <script>{"owning_profile":{"name":"Chú Béo Bán Ốc"},"browser_native_sd_url":"https:\\/\\/video.fsgn5-1.fna.fbcdn.net\\/v\\/t42.1790-2\\/sample.mp4?efg=1\\u0026oe=ABCD"}</script>
    </body></html>
  `;
  const fbMeta = extractFacebookHtmlMetadata(sampleFbHtml);
  assert(
    fbMeta.title === 'Công Thức Muối Ớt Đỏ Có Lá Chanh' &&
      fbMeta.creatorName === 'Chú Béo Bán Ốc' &&
      fbMeta.directMediaUrl === 'https://video.fsgn5-1.fna.fbcdn.net/v/t42.1790-2/sample.mp4?efg=1&oe=ABCD',
    'Bóc tách đúng tiêu đề, trang đăng bài và URL MP4 fcdn đã giải escape'
  );

  const resolverUrl = extractMediaUrlFromResolverJson({
    data: {
      formats: [
        { url: 'https://cdn.example.com/1080p.mp4', height: 1080, ext: 'mp4', hasAudio: true },
        { url: 'https://cdn.example.com/480p.mp4', height: 480, quality: 'SD', ext: 'mp4', hasAudio: true },
      ],
    },
  });
  assert(
    resolverUrl === 'https://cdn.example.com/480p.mp4',
    'Resolver ưu tiên luồng MP4 SD (480p) để tải nhanh dưới ngưỡng 100 MB'
  );

  // 4. Magic-byte media validation
  console.log('\n[4] Kiểm thử kiểm tra Magic Bytes Video & Audio (không tin phần mở rộng):');
  const mp4Buf = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00]);
  assert(detectAndValidateMediaMime(mp4Buf, '', 'video.mp4').mimeType === 'video/mp4', 'Nhận diện chuẩn MP4 magic bytes (ftypmp42)');

  const m4aBuf = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0x00]);
  assert(detectAndValidateMediaMime(m4aBuf, '', 'audio.m4a').mimeType === 'audio/mp4', 'Nhận diện chuẩn M4A magic bytes (ftypM4A)');

  const webmBuf = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
  assert(detectAndValidateMediaMime(webmBuf, '', 'clip.webm').mimeType === 'video/webm', 'Nhận diện chuẩn WebM magic bytes');

  const mp3Buf = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]);
  assert(detectAndValidateMediaMime(mp3Buf, '', 'voice.mp3').mimeType === 'audio/mpeg', 'Nhận diện chuẩn MP3 ID3 magic bytes');

  let rejectedHtml = false;
  try {
    detectAndValidateMediaMime(Buffer.from('<!doctype html><html><body>Login</body></html>'), 'video/mp4', 'fake.mp4');
  } catch {
    rejectedHtml = true;
  }
  assert(rejectedHtml, 'Từ chối tệp HTML giả mạo đuôi .mp4');

  // 5. 7 Official Meal Roles
  console.log('\n[5] Kiểm thử đủ 7 vai trò món ăn & ảnh minh họa thông minh:');
  assert(
    VALID_AI_RECIPE_ROLES.includes('DIPPING_SAUCE') &&
      VALID_AI_RECIPE_ROLES.includes('DESSERT') &&
      VALID_AI_RECIPE_ROLES.includes('BEVERAGE') &&
      VALID_AI_RECIPE_ROLES.length === 7,
    'Hỗ trợ đủ 7 vai trò chuẩn schema (bao gồm DIPPING_SAUCE, DESSERT, BEVERAGE)'
  );
  assert(
    normalizeAiRecipeRole('DIPPING_SAUCE') === 'DIPPING_SAUCE' &&
      normalizeAiRecipeRole('DESSERT') === 'DESSERT',
    'normalizeAiRecipeRole giữ nguyên DIPPING_SAUCE và DESSERT'
  );
  assert(
    resolveSmartDishIllustration('Muối ớt đỏ lá chanh', 'DIPPING_SAUCE').startsWith('https://images.unsplash.com/') &&
      resolveSmartDishIllustration('Bánh pudding bánh mì caramel', 'DESSERT').startsWith('https://images.unsplash.com/'),
    'resolveSmartDishIllustration trả về ảnh minh họa chuẩn Unsplash nội bộ'
  );

  // 6. Static Security & Gate P4 audit
  console.log('\n[6] Kiểm định tĩnh bảo mật & Gate P4 trên endpoint /api/ai/video-learn và /api/editor/ai-settings:');
  const root = process.cwd();
  const videoLearnSrc = fs.readFileSync(path.join(root, 'src/app/api/ai/video-learn/route.ts'), 'utf8');
  assert(
    videoLearnSrc.includes('isCrossSiteRequest') &&
      videoLearnSrc.includes('getSessionUser') &&
      videoLearnSrc.includes('checkRateLimitShared') &&
      videoLearnSrc.includes('MAX_VIDEO_UPLOAD_BYTES'),
    'src/app/api/ai/video-learn/route.ts có đủ CSRF, Auth, Rate Limit và giới hạn 100 MB'
  );
  assert(
    !videoLearnSrc.includes('String(error)') && !videoLearnSrc.includes("status: 'PUBLISHED'"),
    'src/app/api/ai/video-learn/route.ts không lộ raw error 500 và tuyệt đối không auto-publish'
  );

  const aiSettingsSrc = fs.readFileSync(path.join(root, 'src/app/api/editor/ai-settings/route.ts'), 'utf8');
  assert(
    aiSettingsSrc.includes('validateOutboundUrl') && aiSettingsSrc.includes('UnsafeOutboundUrlError'),
    'src/app/api/editor/ai-settings/route.ts kiểm tra chống SSRF khi lưu Video Resolver URL'
  );

  // 7. Regression Test: Stalled chunked body stream MUST abort cleanly inside timeoutMs
  console.log('\n[7] Kiểm thử chống treo khi máy chủ bên ngoài trả HTTP 200 nhưng ngâm stream body:');
  const startAt = Date.now();
  let abortedCleanly = false;
  try {
    await safeFetchText('https://example.com/stalled-video-page', {
      timeoutMs: 150,
      resolveDns: async () => ['93.184.216.34'],
      fetchImpl: async () => {
        const stalledStream = new ReadableStream<Uint8Array>({
          start() {
            // Cố tình không đóng stream để mô phỏng kết nối bị treo vô hạn
          },
        });
        return new Response(stalledStream, { status: 200 });
      },
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      abortedCleanly = true;
    }
  }
  const elapsedMs = Date.now() - startAt;
  assert(
    abortedCleanly && elapsedMs < 1500,
    `safeFetchText tự ngắt stream treo đúng hạn (AbortError sau ${elapsedMs}ms)`
  );

  // 8. Gemini endpoint routing (AI Studio first vs Vertex Express fallback) & active 3.5/3.8 migration
  console.log('\n[8] Kiểm thử định tuyến Endpoint Gemini (ưu tiên AI Studio cho khóa AQ.) & nâng cấp model 3.5/3.8:');
  assert(
    normalizeGeminiModelName('gemini-1.5-flash') === 'gemini-3.5-flash-lite' &&
      normalizeGeminiModelName('gemini-2.5-flash') === 'gemini-3.5-flash-lite' &&
      normalizeGeminiModelName('gemini-2.5-pro') === 'gemini-3.8-flash' &&
      normalizeGeminiModelName('gemini-3.5-flash-lite') === 'gemini-3.5-flash-lite',
    'normalizeGeminiModelName tự động chuyển đổi model đã ngưng hỗ trợ (1.5/2.0/2.5) sang 3.5-flash-lite / 3.8-flash'
  );

  const candidates = getGeminiCandidateModels('gemini-3.5-flash-lite');
  const strictCandidates = getGeminiCandidateModels('gemini-3.5-flash-lite', { includeFallbacks: false });
  assert(
    candidates[0] === 'gemini-3.5-flash-lite' &&
      candidates.includes('gemini-3.8-flash') &&
      candidates.includes('gemini-2.5-flash-lite') &&
      !candidates.includes('gemini-1.5-flash') &&
      !candidates.includes('gemini-2.5-flash') &&
      strictCandidates.length === 1 &&
      strictCandidates[0] === 'gemini-3.5-flash-lite',
    'Danh sách model Gemini dùng 3.5-flash-lite / 3.8-flash / 2.5-flash-lite và loại bỏ hoàn toàn 1.5/2.5-flash cũ'
  );

  assert(
    supportsDisableThinking('gemini-3.5-flash-lite') === false &&
      supportsDisableThinking('gemini-3.8-flash') === false &&
      supportsDisableThinking('gemini-2.5-flash-lite') === false,
    'supportsDisableThinking trả về false cho gemini-3.5-flash-lite, gemini-3.8-flash và gemini-2.5-flash-lite'
  );

  const aqTargets = getGeminiGenerateTargets('AQ.Ab8RN6test', 'gemini-3.5-flash-lite');
  const aizaTargets = getGeminiGenerateTargets('AIzaSyTest', 'gemini-3.5-flash-lite');
  assert(
    aqTargets.length === 2 &&
      aqTargets[0].backend === 'ai-studio' &&
      aqTargets[0].endpoint.includes('generativelanguage.googleapis.com') &&
      aqTargets[1].backend === 'vertex-express' &&
      aqTargets[1].endpoint.includes('aiplatform.googleapis.com') &&
      aizaTargets.length === 1 &&
      aizaTargets[0].backend === 'ai-studio',
    'Khóa AQ. ưu tiên Google AI Studio trước rồi mới dự phòng Vertex Express; khóa AIzaSy chỉ gọi AI Studio'
  );

  const originalFetch = global.fetch;
  try {
    let aiStudioCalls = 0;
    let vertexCalls = 0;
    let sawHeaderKey = false;
    let sawUrlKeyLeak = false;

    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (headers.get('x-goog-api-key') === 'AQ.MockAiStudioKey123456') {
        sawHeaderKey = true;
      }
      if (urlStr.includes('key=')) {
        sawUrlKeyLeak = true;
      }
      if (urlStr.includes('aiplatform.googleapis.com')) {
        vertexCalls++;
        return new Response('Should not hit Vertex Express', { status: 403 });
      }
      if (urlStr.includes('generativelanguage.googleapis.com')) {
        aiStudioCalls++;
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Kết nối Google AI Studio thành công.' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Unexpected endpoint', { status: 400 });
    }) as typeof fetch;

    const aqDirectProvider = new GeminiProvider('AQ.MockAiStudioKey123456', 'gemini-3.5-flash-lite');
    const aqDirectRes = await aqDirectProvider.generateCompletion({ prompt: 'Xin chào', disableModelFallback: true });
    assert(
      aiStudioCalls === 1 &&
        vertexCalls === 0 &&
        aqDirectRes.model === 'gemini-3.5-flash-lite' &&
        aqDirectRes.text.includes('Google AI Studio') &&
        sawHeaderKey &&
        !sawUrlKeyLeak,
      'Khóa AQ. trên AI Studio gọi 1 lần thành công ngay (không chạm Vertex Express), truyền khóa qua header x-goog-api-key'
    );

    let vertexCallsOn429 = 0;
    global.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.includes('aiplatform.googleapis.com')) {
        vertexCallsOn429++;
        return new Response('Should not call vertex', { status: 403 });
      }
      if (urlStr.includes('models/gemini-3.5-flash-lite:')) {
        return new Response(
          JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ error: { code: 503, message: 'Fallback overloaded' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    let thrownMsg = '';
    try {
      const p429 = new GeminiProvider('AQ.MockAiStudioKey123456', 'gemini-3.5-flash-lite');
      await p429.generateCompletion({ prompt: 'Xin chào' });
    } catch (err) {
      thrownMsg = err instanceof Error ? err.message : String(err);
    }
    assert(
      thrownMsg.includes('[429]') &&
        thrownMsg.includes('gemini-3.5-flash-lite') &&
        !thrownMsg.includes('gemini-1.5-flash') &&
        !thrownMsg.includes('vertex-express') &&
        vertexCallsOn429 === 0,
      'Lỗi 429 trên AI Studio giữ nguyên lỗi gốc gemini-3.5-flash-lite và không gọi nhầm sang Vertex Express'
    );

    let fellBackToVertex = false;
    global.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({ error: { code: 401, message: 'API key not valid on AI Studio' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.startsWith('https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent')) {
        fellBackToVertex = true;
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Kết nối Vertex AI Express thành công.' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Unexpected endpoint', { status: 400 });
    }) as typeof fetch;

    const aqVertexProvider = new GeminiProvider('AQ.MockVertexKey123456', 'gemini-3.5-flash-lite');
    const aqVertexRes = await aqVertexProvider.generateCompletion({ prompt: 'Xin chào', disableModelFallback: true });
    assert(
      fellBackToVertex && aqVertexRes.model === 'gemini-3.5-flash-lite' && aqVertexRes.text.includes('Vertex AI Express'),
      'Khi AI Studio trả 401 cho khóa AQ. thuần Vertex Express, hệ thống tự fallback mượt sang aiplatform.googleapis.com'
    );
  } finally {
    global.fetch = originalFetch;
  }

  // 9. Cobalt 11 Video Resolver API (Api-Key auth, picker priority & SSRF guard)
  console.log('\n[9] Kiểm thử Cổng giải mã Video Cobalt 11 (Api-Key, picker & chống SSRF):');
  const cobaltTunnelUrl = extractMediaUrlFromResolverJson({
    status: 'tunnel',
    url: 'https://dvid-cobalt.vibe.tinhgon.xyz/tunnel?id=abc123',
    filename: 'video.mp4',
  });
  const cobaltPickerUrl = extractMediaUrlFromResolverJson({
    status: 'picker',
    picker: [
      { type: 'photo', url: 'https://cdn.example.com/thumb.jpg' },
      { type: 'video', url: 'https://cdn.example.com/clip.mp4' },
    ],
  });
  assert(
    cobaltTunnelUrl === 'https://dvid-cobalt.vibe.tinhgon.xyz/tunnel?id=abc123' &&
      cobaltPickerUrl === 'https://cdn.example.com/clip.mp4',
    'extractMediaUrlFromResolverJson giải mã đúng Cobalt tunnel & ưu tiên video trên picker'
  );

  let cobaltAuthHeader = '';
  let cobaltBodyParsed: Record<string, unknown> = {};
  const cobaltProbe = await probeVideoResolverEndpoint(
    'https://dvid-cobalt.vibe.tinhgon.xyz/',
    'https://www.facebook.com/watch/?v=3349451008573061',
    'secret-cobalt-key',
    {
      resolveDns: async () => ['104.21.10.20'],
      fetchImpl: async (_input, init) => {
        const headers = new Headers(init?.headers);
        cobaltAuthHeader = headers.get('Authorization') || '';
        cobaltBodyParsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: 'tunnel',
            url: 'https://dvid-cobalt.vibe.tinhgon.xyz/tunnel?id=fb1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );
  assert(
    cobaltProbe.protocol === 'cobalt' &&
      cobaltProbe.mediaUrl === 'https://dvid-cobalt.vibe.tinhgon.xyz/tunnel?id=fb1' &&
      cobaltAuthHeader === 'Api-Key secret-cobalt-key' &&
      cobaltBodyParsed.downloadMode === 'auto' &&
      cobaltBodyParsed.videoQuality === '480',
    'probeVideoResolverEndpoint tự gửi Authorization: Api-Key & videoQuality: 480 cho máy chủ Cobalt'
  );

  const retryAttemptHeaders: string[] = [];
  const retryProbe = await probeVideoResolverEndpoint(
    'https://resolver.example.com/api/extract',
    'https://www.facebook.com/watch/?v=3349451008573061',
    'secret-cobalt-key',
    {
      resolveDns: async () => ['93.184.216.34'],
      fetchImpl: async (_input, init) => {
        const headers = new Headers(init?.headers);
        const auth = headers.get('Authorization') || '';
        retryAttemptHeaders.push(auth);
        if (auth.startsWith('Bearer ')) {
          return new Response(
            JSON.stringify({ status: 'error', error: { code: 'error.api.auth.key.missing' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            status: 'redirect',
            url: 'https://cdn.example.com/video.mp4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );
  assert(
    retryAttemptHeaders.length === 2 &&
      retryAttemptHeaders[0] === 'Bearer secret-cobalt-key' &&
      retryAttemptHeaders[1] === 'Api-Key secret-cobalt-key' &&
      retryProbe.mediaUrl === 'https://cdn.example.com/video.mp4',
    'probeVideoResolverEndpoint tự động thử lại Authorization: Api-Key khi endpoint trả error.api.auth.key.missing'
  );

  let resolverSsrfBlocked = false;
  try {
    await probeVideoResolverEndpoint(
      'http://127.0.0.1/',
      'https://www.facebook.com/watch/?v=3349451008573061',
      'secret'
    );
  } catch (err) {
    if (err instanceof UnsafeOutboundUrlError) {
      resolverSsrfBlocked = true;
    }
  }
  assert(resolverSsrfBlocked, 'probeVideoResolverEndpoint chặn URL nội bộ (127.0.0.1) bằng UnsafeOutboundUrlError');

  assert(
    MAX_VIDEO_UPLOAD_BYTES === 100 * 1024 * 1024,
    'Giới hạn dung lượng video tối đa được nâng lên 100 MB (104857600 bytes)'
  );

  let audioBodyParsed: Record<string, unknown> = {};
  let audioAuthHeader = '';
  const cobaltAudioProbe = await probeVideoResolverEndpoint(
    'https://angimom-cobalt.vibe.tinhgon.xyz/',
    'https://www.facebook.com/reel/1568448651757616',
    'secret-cobalt-key',
    {
      downloadMode: 'audio',
      resolveDns: async () => ['104.21.10.20'],
      fetchImpl: async (_input, init) => {
        const headers = new Headers(init?.headers);
        audioAuthHeader = headers.get('Authorization') || '';
        audioBodyParsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: 'tunnel',
            url: 'https://angimom-cobalt.vibe.tinhgon.xyz/tunnel?id=audio1',
            filename: 'audio.mp3',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );
  assert(
    cobaltAudioProbe.protocol === 'cobalt' &&
      cobaltAudioProbe.mediaUrl === 'https://angimom-cobalt.vibe.tinhgon.xyz/tunnel?id=audio1' &&
      audioAuthHeader === 'Api-Key secret-cobalt-key' &&
      audioBodyParsed.downloadMode === 'audio' &&
      audioBodyParsed.audioFormat === 'mp3',
    'probeVideoResolverEndpoint chế độ audio fallback gửi downloadMode: audio & audioFormat: mp3 cho Cobalt'
  );

  console.log(`\n=== KẾT QUẢ: ${passed}/${passed + failed} PASS (${failed} FAIL) ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal error in test_video_learning:', err);
  process.exit(1);
});
