// API quét video mới từ các kênh YouTube đang theo dõi -> sinh bản nháp DRAFT (hỗ trợ cả CRON_SECRET và EDITOR/ADMIN)
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimitShared, getClientIp } from '@/lib/auth/rateLimit';
import { isCrossSiteRequest } from '@/lib/http/sameOrigin';
import { scanYoutubeChannels } from '@/lib/ai/youtubeChannelsServer';
import { logger } from '@/lib/logger';

function isValidCronBearer(authHeader: string | null, cronSecret: string | undefined): boolean {
  if (!cronSecret || !authHeader) return false;
  const expected = `Bearer ${cronSecret}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  try {
    const isCronAuthorized = isValidCronBearer(
      request.headers.get('authorization'),
      process.env.CRON_SECRET
    );

    const clientIp = getClientIp(request);
    let authorId: number | null = null;
    let clientId = `cron:${clientIp}`;

    if (!isCronAuthorized) {
      if (isCrossSiteRequest(request)) {
        return NextResponse.json(
          { error: 'Yêu cầu bị từ chối do khác nguồn gốc (CSRF).' },
          { status: 403 }
        );
      }

      const user = await getSessionUser(request);
      if (!user || (user.role !== 'ADMIN' && user.role !== 'EDITOR')) {
        return NextResponse.json(
          { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được quét video YouTube.' },
          { status: 403 }
        );
      }

      const rate = await checkRateLimitShared(
        'editor-yt-scan',
        `${user.id}:${clientIp}`,
        10,
        60_000
      );
      if (!rate.allowed) {
        return NextResponse.json(
          { error: 'Bạn vừa quét kênh YouTube gần đây, vui lòng chờ ít phút trước khi quét tiếp.' },
          { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
        );
      }

      authorId = user.id;
      clientId = `${user.id}:${clientIp}`;
    }

    const body = await request.json().catch(() => ({}));
    const rawChannelDbId = body.channelDbId;
    const channelDbId =
      rawChannelDbId !== undefined && rawChannelDbId !== null
        ? Number(rawChannelDbId)
        : undefined;

    if (channelDbId !== undefined && (!Number.isInteger(channelDbId) || channelDbId <= 0)) {
      return NextResponse.json({ error: 'Mã kênh YouTube không hợp lệ.' }, { status: 400 });
    }

    const maxItems = Math.min(5, Math.max(1, Number(body.maxItems) || 3));
    const result = await scanYoutubeChannels({
      channelDbId,
      maxItems,
      authorId,
      clientId,
    });

    return NextResponse.json({
      success: true,
      result,
    });
  } catch (error) {
    logger.error('Error in POST /api/editor/youtube-channels/scan', { error });
    return NextResponse.json(
      { error: 'Không thể quét video mới từ các kênh YouTube lúc này.' },
      { status: 500 }
    );
  }
}
