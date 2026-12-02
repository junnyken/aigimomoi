// API quản lý danh sách Kênh YouTube Ẩm thực Theo dõi học công thức (EDITOR / ADMIN)
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimitShared, getClientIp } from '@/lib/auth/rateLimit';
import { isCrossSiteRequest } from '@/lib/http/sameOrigin';
import { UnsafeOutboundUrlError } from '@/lib/security/safeUrl';
import { getEffectiveAiConfig } from '@/lib/ai/configStore';
import {
  addYoutubeChannel,
  listYoutubeChannelsWithStats,
} from '@/lib/ai/youtubeChannelsServer';
import { normalizeAiRecipeRole } from '@/lib/ai/recipeDraftGenerator';
import type { YoutubeRole } from '@/lib/ai/youtubeExtractor';
import { logger } from '@/lib/logger';

function parseRole(raw: unknown): YoutubeRole {
  return normalizeAiRecipeRole(raw, 'MAIN');
}

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user || (user.role !== 'ADMIN' && user.role !== 'EDITOR')) {
      return NextResponse.json(
        { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được xem danh sách kênh YouTube.' },
        { status: 403 }
      );
    }

    const [stats, aiConfig] = await Promise.all([
      listYoutubeChannelsWithStats(),
      getEffectiveAiConfig(),
    ]);

    return NextResponse.json({
      success: true,
      channels: stats.channels,
      recentImports: stats.recentImports,
      geminiVideoFallbackAvailable: Boolean(aiConfig.gemini.apiKey),
    });
  } catch (error) {
    logger.error('Error in GET /api/editor/youtube-channels', { error });
    return NextResponse.json(
      { error: 'Không thể tải danh sách kênh YouTube học hỏi.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (isCrossSiteRequest(request)) {
      return NextResponse.json(
        { error: 'Yêu cầu bị từ chối do khác nguồn gốc (CSRF).' },
        { status: 403 }
      );
    }

    const user = await getSessionUser(request);
    if (!user || (user.role !== 'ADMIN' && user.role !== 'EDITOR')) {
      return NextResponse.json(
        { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được thêm kênh YouTube.' },
        { status: 403 }
      );
    }

    const clientIp = getClientIp(request);
    const rate = await checkRateLimitShared(
      'editor-yt-channels',
      `${user.id}:${clientIp}`,
      20,
      60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Thao tác quá nhanh, vui lòng thử lại sau ít phút.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const body = await request.json().catch(() => ({}));
    const channelUrl = typeof body.channelUrl === 'string' ? body.channelUrl.trim() : '';
    if (!channelUrl) {
      return NextResponse.json(
        { error: 'Vui lòng nhập đường dẫn kênh YouTube hoặc link 1 video của kênh đó.' },
        { status: 400 }
      );
    }

    const result = await addYoutubeChannel({
      channelUrl,
      defaultRole: parseRole(body.defaultRole),
      defaultRegion: typeof body.defaultRegion === 'string' ? body.defaultRegion : 'Toàn quốc',
      styleNotes: typeof body.styleNotes === 'string' ? body.styleNotes : undefined,
      createdById: user.id,
    });

    return NextResponse.json({
      success: true,
      alreadyExists: result.alreadyExists,
      channel: result.channel,
    });
  } catch (error) {
    if (error instanceof UnsafeOutboundUrlError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && (
      error.message.includes('YouTube') ||
      error.message.includes('kênh') ||
      error.message.includes('Playlist') ||
      error.message.includes('@handle')
    )) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logger.error('Error in POST /api/editor/youtube-channels', { error });
    return NextResponse.json(
      { error: 'Không thể thêm kênh YouTube vào danh sách theo dõi.' },
      { status: 500 }
    );
  }
}
