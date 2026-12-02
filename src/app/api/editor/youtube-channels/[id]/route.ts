// API cập nhật / xóa từng Kênh YouTube theo dõi (EDITOR / ADMIN)
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimitShared, getClientIp } from '@/lib/auth/rateLimit';
import { isCrossSiteRequest } from '@/lib/http/sameOrigin';
import {
  deleteYoutubeChannel,
  updateYoutubeChannel,
} from '@/lib/ai/youtubeChannelsServer';
import { VALID_AI_RECIPE_ROLES } from '@/lib/ai/recipeDraftGenerator';
import type { YoutubeRole } from '@/lib/ai/youtubeExtractor';
import { logger } from '@/lib/logger';

function parseRole(raw: unknown): YoutubeRole | undefined {
  if (typeof raw === 'string' && VALID_AI_RECIPE_ROLES.includes(raw as YoutubeRole)) {
    return raw as YoutubeRole;
  }
  return undefined;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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
        { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được chỉnh sửa kênh YouTube.' },
        { status: 403 }
      );
    }

    const clientIp = getClientIp(request);
    const rate = await checkRateLimitShared(
      'editor-yt-channel-mutate',
      `${user.id}:${clientIp}`,
      30,
      60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Thao tác quá nhanh, vui lòng thử lại sau ít phút.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const { id } = await context.params;
    const channelDbId = Number(id);
    if (!Number.isInteger(channelDbId) || channelDbId <= 0) {
      return NextResponse.json({ error: 'Mã kênh không hợp lệ.' }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const updated = await updateYoutubeChannel(channelDbId, {
      isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      defaultRole: parseRole(body.defaultRole),
      defaultRegion: typeof body.defaultRegion === 'string' ? body.defaultRegion : undefined,
      styleNotes:
        body.styleNotes === null
          ? null
          : typeof body.styleNotes === 'string'
          ? body.styleNotes
          : undefined,
    });

    if (!updated) {
      return NextResponse.json({ error: 'Không tìm thấy kênh YouTube cần cập nhật.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, channel: updated });
  } catch (error) {
    logger.error('Error in PATCH /api/editor/youtube-channels/[id]', { error });
    return NextResponse.json(
      { error: 'Không thể cập nhật thông tin kênh YouTube.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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
        { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được xóa kênh YouTube.' },
        { status: 403 }
      );
    }

    const clientIp = getClientIp(request);
    const rate = await checkRateLimitShared(
      'editor-yt-channel-mutate',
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

    const { id } = await context.params;
    const channelDbId = Number(id);
    if (!Number.isInteger(channelDbId) || channelDbId <= 0) {
      return NextResponse.json({ error: 'Mã kênh không hợp lệ.' }, { status: 400 });
    }

    const deleted = await deleteYoutubeChannel(channelDbId);
    if (!deleted) {
      return NextResponse.json({ error: 'Không tìm thấy kênh YouTube cần xóa.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, deletedId: channelDbId });
  } catch (error) {
    logger.error('Error in DELETE /api/editor/youtube-channels/[id]', { error });
    return NextResponse.json(
      { error: 'Không thể xóa kênh YouTube khỏi danh sách.' },
      { status: 500 }
    );
  }
}
