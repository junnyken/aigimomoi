/**
 * Test Suite: YouTube Culinary Learning Engine & Security Audit (Offline-Runnable)
 * Kiểm thử parser YouTube, bảo vệ SSRF domain allow-list, giải mã phụ đề/Atom RSS
 * và kiểm định tĩnh CSRF/RBAC/RateLimit/Gate P4 trên 4 API endpoint mới.
 *
 * Chạy bằng lệnh:
 * node --experimental-transform-types --import ./src/scripts/register-paths.mjs src/scripts/test_youtube_learning.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertAllowedYoutubeUrl,
  decodeHtmlEntities,
  extractBalancedJsonObject,
  parseChaptersFromDescription,
  parseYoutubeAtomFeed,
  parseYoutubeCaptionPayload,
  parseYoutubeInput,
} from '../lib/ai/youtubeExtractor';
import { UnsafeOutboundUrlError } from '../lib/security/safeUrl';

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
  console.log('=== KIỂM THỬ MODULE HỌC CÔNG THỨC TỪ YOUTUBE ===\n');

  // 1. parseYoutubeInput
  console.log('[1] Kiểm thử phân tích URL YouTube (Video / Playlist / Channel / Handle):');
  const vWatch = parseYoutubeInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
  assert(vWatch.kind === 'VIDEO' && vWatch.videoId === 'dQw4w9WgXcQ', 'Nhận diện URL watch?v= chuẩn');

  const vShort = parseYoutubeInput('https://youtu.be/abc123XYZ_9?si=sharetoken');
  assert(vShort.kind === 'VIDEO' && vShort.videoId === 'abc123XYZ_9', 'Nhận diện URL rút gọn youtu.be/');

  const vShorts = parseYoutubeInput('https://m.youtube.com/shorts/987654321ab');
  assert(vShorts.kind === 'VIDEO' && vShorts.videoId === '987654321ab', 'Nhận diện URL YouTube Shorts');

  const pPlaylist = parseYoutubeInput('https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf');
  assert(
    pPlaylist.kind === 'PLAYLIST' && pPlaylist.playlistId === 'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf',
    'Nhận diện URL Playlist YouTube'
  );

  const cId = parseYoutubeInput('https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw');
  assert(cId.kind === 'CHANNEL_ID' && cId.channelId === 'UC_x5XG1OV2P6uZZ5FSM9Ttw', 'Nhận diện /channel/UC...');

  const cHandle = parseYoutubeInput('https://www.youtube.com/@BepNhaVietOfficial/videos');
  assert(
    cHandle.kind === 'CHANNEL_HANDLE' && cHandle.handleOrPath === '/@BepNhaVietOfficial',
    'Nhận diện /@handle và bỏ phần /videos dư'
  );

  // 2. SSRF & YouTube domain allow-list rejection
  console.log('\n[2] Kiểm thử chặn SSRF & tên miền ngoài YouTube:');
  const badUrls = [
    'http://127.0.0.1/watch?v=dQw4w9WgXcQ',
    'http://169.254.169.254/latest/meta-data/',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'ftp://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
  ];
  for (const bad of badUrls) {
    let blocked = false;
    try {
      await assertAllowedYoutubeUrl(bad);
    } catch (err) {
      if (err instanceof UnsafeOutboundUrlError) {
        blocked = true;
      }
    }
    assert(blocked, `Chặn an toàn URL không hợp lệ/ngoài YouTube: ${bad}`);
  }

  // 3. Entity decoder, chapters parser, caption parser & JSON extractor
  console.log('\n[3] Kiểm thử giải mã phụ đề tiếng Việt, chapters & Atom RSS feed:');
  assert(
    decodeHtmlEntities('Th&#7883;t kho &amp; d&#7915;a &quot;ngon&quot;') === 'Thịt kho & dừa "ngon"',
    'Giải mã HTML entities tiếng Việt có dấu & ký tự đặc biệt'
  );

  const chapters = parseChaptersFromDescription(`
Mô tả món ăn
00:00 Giới thiệu nguyên liệu thịt ba chỉ
01:15 Sơ chế và khử mùi hôi thịt
03:40 Thắng nước màu đường phèn
08:10 Kho lửa nhỏ liu riu & hoàn thành
  `);
  assert(
    chapters.length === 4 && chapters[1].seconds === 75 && chapters[2].label.includes('Thắng nước màu'),
    'Bóc tách đúng danh sách mốc thời gian Chapters và quy đổi giây'
  );

  const json3Caption = JSON.stringify({
    events: [
      { tStartMs: 2000, segs: [{ utf8: 'Xin chào cả nhà, ' }, { utf8: 'hôm nay làm thịt kho tàu.' }] },
      { tStartMs: 32000, segs: [{ utf8: 'Ướp thịt với 3 muỗng nước mắm trong 20 phút.' }] },
    ],
  });
  const parsedJson3 = parseYoutubeCaptionPayload(json3Caption);
  assert(
    parsedJson3.includes('[00:02]') &&
      parsedJson3.includes('thịt kho tàu') &&
      parsedJson3.includes('[00:32]') &&
      parsedJson3.includes('3 muỗng nước mắm'),
    'Phân tích phụ đề YouTube định dạng json3 kèm mốc [mm:ss]'
  );

  const xmlCaption = `
    <transcript>
      <text start="5.2" dur="4.0">B&#7855;c ch&#7843;o n&#243;ng cho 2 mu&#7895;ng d&#7847;u &#259;n</text>
      <text start="40.5" dur="5.0">Phi th&#417;m h&#224;nh t&#7887;i &#273;&#7871;n khi v&#224;ng nh&#7865;</text>
    </transcript>
  `;
  const parsedXmlCap = parseYoutubeCaptionPayload(xmlCaption);
  assert(
    parsedXmlCap.includes('[00:05]') && parsedXmlCap.includes('2 muỗng dầu ăn') && parsedXmlCap.includes('[00:40]'),
    'Phân tích phụ đề YouTube định dạng XML & giải mã HTML entities'
  );

  const balancedJson = extractBalancedJsonObject(
    '<script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Cơm {Tấm} Sườn","lengthSeconds":"420"}}; var x=1;</script>',
    'ytInitialPlayerResponse'
  );
  assert(
    balancedJson !== null && JSON.parse(balancedJson).videoDetails.title === 'Cơm {Tấm} Sườn',
    'Trích xuất JSON lồng dấu ngoặc nhọn ytInitialPlayerResponse chính xác'
  );

  const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
    <author><name>Bếp Thử Nghiệm</name></author>
    <yt:channelId>UC_x5XG1OV2P6uZZ5FSM9Ttw</yt:channelId>
    <entry>
      <yt:videoId>Vid12345678</yt:videoId>
      <title>Cá thu sốt cà chua đậm đà &amp; dễ làm</title>
      <published>2026-11-30T08:00:00+00:00</published>
      <media:thumbnail url="https://i.ytimg.com/vi/Vid12345678/hqdefault.jpg" />
    </entry>
  </feed>`;
  const feedItems = parseYoutubeAtomFeed(sampleAtom, 10);
  assert(
    feedItems.length === 1 &&
      feedItems[0].videoId === 'Vid12345678' &&
      feedItems[0].title === 'Cá thu sốt cà chua đậm đà & dễ làm' &&
      feedItems[0].channelId === 'UC_x5XG1OV2P6uZZ5FSM9Ttw',
    'Phân tích Atom RSS Feed chính thức của YouTube chính xác'
  );

  // 4. Static Security & Gate P4 audit of new API routes
  console.log('\n[4] Kiểm định tĩnh bảo mật & Gate P4 trên 4 route YouTube mới:');
  const root = process.cwd();
  const routeChecks = [
    {
      rel: 'src/app/api/ai/youtube-extract/route.ts',
      mustContain: ['isCrossSiteRequest', 'getSessionUser', 'checkRateLimitShared', 'UnsafeOutboundUrlError'],
    },
    {
      rel: 'src/app/api/editor/youtube-channels/route.ts',
      mustContain: ['isCrossSiteRequest', 'getSessionUser', 'checkRateLimitShared', 'UnsafeOutboundUrlError'],
    },
    {
      rel: 'src/app/api/editor/youtube-channels/[id]/route.ts',
      mustContain: ['isCrossSiteRequest', 'getSessionUser', 'checkRateLimitShared'],
    },
    {
      rel: 'src/app/api/editor/youtube-channels/scan/route.ts',
      mustContain: ['timingSafeEqual', 'isCrossSiteRequest', 'getSessionUser', 'checkRateLimitShared'],
    },
  ];

  for (const rc of routeChecks) {
    const content = fs.readFileSync(path.join(root, rc.rel), 'utf8');
    const missing = rc.mustContain.filter((token) => !content.includes(token));
    assert(missing.length === 0, `${rc.rel} có đủ chốt bảo mật (${rc.mustContain.join(', ')})`);
    assert(
      !content.includes('String(error)') && !content.includes('String(err)'),
      `${rc.rel} không làm lộ raw error detail ra response HTTP`
    );
  }

  const extractorSrc = fs.readFileSync(path.join(root, 'src/lib/ai/youtubeExtractor.ts'), 'utf8');
  assert(
    extractorSrc.includes('assertAllowedYoutubeUrl') && !extractorSrc.includes("status: 'PUBLISHED'"),
    'youtubeExtractor khóa chặt tên miền YouTube và không bao giờ đặt status PUBLISHED'
  );

  console.log(`\n=== KẾT QUẢ: ${passed}/${passed + failed} PASS (${failed} FAIL) ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal error in test_youtube_learning:', err);
  process.exit(1);
});
