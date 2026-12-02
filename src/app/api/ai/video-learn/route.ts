// API học công thức từ Video Facebook Watch/Reel, TikTok hoặc Tải lên file Video/Âm thanh trực tiếp
// Invariants Gate P4 & D23:
// - Bắt buộc CSRF (isCrossSiteRequest) + phiên đăng nhập + Rate Limiting.
// - Tệp tải lên kiểm tra dung lượng (<= 100 MB) & magic bytes thật, chỉ xử lý trong bộ nhớ không lưu rác xuống ổ đĩa.
// - Lưu xuống CSDL chỉ mở cho EDITOR / ADMIN và luôn ở trạng thái DRAFT + AI_ASSISTED.

import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimitShared, getClientIp } from '@/lib/auth/rateLimit';
import { isCrossSiteRequest } from '@/lib/http/sameOrigin';
import { UnsafeOutboundUrlError } from '@/lib/security/safeUrl';
import {
  normalizeAiRecipeRole,
  resolveSmartDishIllustration,
  saveAiDraftToDatabase,
  type AiRecipeDraftPayload,
  type AiRecipeRole,
} from '@/lib/ai/recipeDraftGenerator';
import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/ai/geminiVideoAnalyzer';
import {
  learnRecipeFromSocialVideo,
  learnRecipeFromUploadedMedia,
  NeedsVideoUploadError,
} from '@/lib/ai/socialVideoExtractor';
import { recordYoutubeImport } from '@/lib/ai/youtubeChannelsServer';
import { logger } from '@/lib/logger';

export const maxDuration = 180;

function parseRequestedRole(raw: unknown): AiRecipeRole | 'AUTO' {
  if (raw === 'AUTO') return 'AUTO';
  if (typeof raw === 'string' && raw.trim()) {
    return normalizeAiRecipeRole(raw.trim(), 'AUTO' as AiRecipeRole) as AiRecipeRole | 'AUTO';
  }
  return 'AUTO';
}

function sanitizeClientVideoDraft(
  rawDraft: unknown,
  sourceUrl: string,
  channelTitle: string,
  extractMethod: string
): AiRecipeDraftPayload | null {
  if (!rawDraft || typeof rawDraft !== 'object') return null;
  const d = rawDraft as Record<string, unknown>;
  const name = typeof d.name === 'string' ? d.name.trim() : '';
  if (!name || !Array.isArray(d.ingredients) || d.ingredients.length === 0 || !Array.isArray(d.steps) || d.steps.length === 0) {
    return null;
  }

  const role = normalizeAiRecipeRole(d.role, 'MAIN');
  const baseServings = Number(d.baseServings) > 0 ? Math.min(20, Math.round(Number(d.baseServings))) : 4;

  return {
    name: name.slice(0, 200),
    dishName: (typeof d.dishName === 'string' && d.dishName.trim() ? d.dishName.trim() : name).slice(0, 150),
    shortDescription: (typeof d.shortDescription === 'string' ? d.shortDescription.trim() : name).slice(0, 1000),
    role,
    status: 'DRAFT',
    provenance: 'AI_ASSISTED',
    difficulty: ['Dễ', 'Trung bình', 'Khó'].includes(String(d.difficulty)) ? String(d.difficulty) : 'Dễ',
    baseServings,
    prepTimeMinutes: Number(d.prepTimeMinutes) > 0 ? Math.min(300, Math.round(Number(d.prepTimeMinutes))) : 15,
    cookTimeMinutes: Number(d.cookTimeMinutes) > 0 ? Math.min(480, Math.round(Number(d.cookTimeMinutes))) : 25,
    isCookTested: false,
    isEditorialReviewed: false,
    isNutritionVerified: false,
    heroImage: resolveSmartDishIllustration(name, role),
    hasExtractedRealPhoto: false,
    sourceUrl: sourceUrl.startsWith('http') ? sourceUrl : undefined,
    region: typeof d.region === 'string' ? d.region.trim() : 'GENERAL',
    reviewNotes: `[Video Học hỏi] Nguồn: ${channelTitle} | ${sourceUrl} | Trích xuất: ${extractMethod} | Cần Biên tập viên duyệt trước khi xuất bản.`,
    sourceAttribution: `Tham khảo kỹ thuật nấu ăn từ ${channelTitle} (đã biên soạn lại theo chuẩn Bếp Mom)`,
    ingredients: d.ingredients
      .filter((ing): ing is Record<string, unknown> => Boolean(ing && typeof ing === 'object'))
      .map((ing) => {
        const scalePolicy: 'LINEAR' | 'FIXED' | 'MANUAL_ADJUST' =
          ing.scalePolicy === 'FIXED'
            ? 'FIXED'
            : ing.scalePolicy === 'MANUAL_ADJUST'
            ? 'MANUAL_ADJUST'
            : 'LINEAR';
        return {
          ingredientId: Number(ing.ingredientId) || 0,
          name: String(ing.name || '').trim(),
          amount: Number(ing.amount) > 0 ? Number(ing.amount) : 1,
          unit: String(ing.unit || 'g').trim() || 'g',
          scalePolicy,
          preparation: String(ing.preparation || '').trim(),
          isOptional: Boolean(ing.isOptional),
        };
      })
      .filter((ing) => ing.ingredientId > 0 && ing.name.length > 0),
    steps: d.steps
      .filter((st): st is Record<string, unknown> => Boolean(st && typeof st === 'object'))
      .map((st, idx) => ({
        stepNumber: idx + 1,
        phaseName: String(st.phaseName || 'Chế biến').trim(),
        instruction: String(st.instruction || '').trim(),
        timerSeconds: Number(st.timerSeconds) >= 0 ? Math.round(Number(st.timerSeconds)) : 0,
        tipText: String(st.tipText || '').trim(),
      }))
      .filter((st) => st.instruction.length > 0),
  };
}

export async function POST(req: NextRequest) {
  try {
    if (isCrossSiteRequest(req)) {
      return NextResponse.json(
        { error: 'Yêu cầu bị từ chối do khác nguồn gốc (CSRF).' },
        { status: 403 }
      );
    }

    const user = await getSessionUser(req);
    if (!user) {
      return NextResponse.json(
        { error: 'Vui lòng đăng nhập để sử dụng công cụ học công thức từ Video.' },
        { status: 401 }
      );
    }

    const clientIp = getClientIp(req);
    const rate = await checkRateLimitShared(
      'ai-video-learn',
      `${user.id}:${clientIp}`,
      10,
      60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Bạn vừa gửi nhiều yêu cầu phân tích video. Vui lòng đợi ít phút.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const contentType = (req.headers.get('content-type') || '').toLowerCase();

    // Luồng 1: Upload trực tiếp file Video / Âm thanh (multipart/form-data)
    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: 'Vui lòng chọn tệp video (.mp4, .mov, .webm) hoặc âm thanh (.mp3, .m4a, .wav, .ogg).' },
          { status: 400 }
        );
      }
      if (file.size <= 0) {
        return NextResponse.json({ error: 'Tệp video tải lên bị rỗng.' }, { status: 400 });
      }
      if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: 'Dung lượng video vượt quá giới hạn tối đa 100 MB.' },
          { status: 413 }
        );
      }

      const dishHint = typeof formData.get('dishHint') === 'string' ? String(formData.get('dishHint')).trim() : '';
      const sourceUrl = typeof formData.get('sourceUrl') === 'string' ? String(formData.get('sourceUrl')).trim() : '';
      const role = parseRequestedRole(formData.get('role'));
      const region = typeof formData.get('region') === 'string' ? String(formData.get('region')).trim() : 'Toàn quốc';
      const styleNotes = typeof formData.get('styleNotes') === 'string' ? String(formData.get('styleNotes')).trim() : '';
      const baseServings = Number(formData.get('baseServings')) > 0 ? Number(formData.get('baseServings')) : 4;

      const buffer = Buffer.from(await file.arrayBuffer());
      const learned = await learnRecipeFromUploadedMedia({
        buffer,
        declaredMime: file.type,
        filename: file.name || 'cooking-video.mp4',
        dishHint: dishHint || undefined,
        sourceUrl: sourceUrl || undefined,
        role,
        region,
        styleNotes,
        baseServings,
        clientId: `${user.id}:${clientIp}`,
      });

      return NextResponse.json({
        success: true,
        draft: learned.draft,
        extractMethod: learned.extractMethod,
        isCookingVideo: learned.isCookingVideo,
        provider: learned.provider,
        isFallback: learned.isFallback,
        videoMeta: learned.videoMeta,
      });
    }

    // Luồng 2: JSON (LEARN_SOCIAL_URL hoặc SAVE_VIDEO_DRAFT)
    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (action === 'LEARN_SOCIAL_URL') {
      const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      const role = parseRequestedRole(body.role);
      const region = typeof body.region === 'string' ? body.region.trim() : 'Toàn quốc';
      const styleNotes = typeof body.styleNotes === 'string' ? body.styleNotes.trim() : '';
      const baseServings = Number(body.baseServings) > 0 ? Number(body.baseServings) : 4;

      const learned = await learnRecipeFromSocialVideo({
        videoUrl,
        role,
        region,
        styleNotes,
        baseServings,
        clientId: `${user.id}:${clientIp}`,
      });

      return NextResponse.json({
        success: true,
        draft: learned.draft,
        extractMethod: learned.extractMethod,
        isCookingVideo: learned.isCookingVideo,
        provider: learned.provider,
        isFallback: learned.isFallback,
        videoMeta: learned.videoMeta,
      });
    }

    if (action === 'SAVE_VIDEO_DRAFT') {
      if (user.role !== 'EDITOR' && user.role !== 'ADMIN') {
        return NextResponse.json(
          { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được lưu bản nháp vào kho.' },
          { status: 403 }
        );
      }

      const meta = (body.videoMeta && typeof body.videoMeta === 'object' ? body.videoMeta : {}) as Record<string, unknown>;
      const sourceUrl =
        typeof meta.canonicalUrl === 'string' && meta.canonicalUrl.trim()
          ? meta.canonicalUrl.trim()
          : typeof body.videoUrl === 'string' && body.videoUrl.trim()
          ? body.videoUrl.trim()
          : 'upload://video';
      const channelTitle =
        typeof meta.channelTitle === 'string' && meta.channelTitle.trim()
          ? meta.channelTitle.trim()
          : 'Video Ẩm thực';
      const extractMethod =
        typeof body.extractMethod === 'string' && body.extractMethod.trim()
          ? body.extractMethod.trim()
          : 'GEMINI_UPLOAD_VIDEO';

      const sanitized = sanitizeClientVideoDraft(
        body.draft,
        sourceUrl,
        channelTitle,
        extractMethod
      );
      if (!sanitized || sanitized.ingredients.length === 0 || sanitized.steps.length === 0) {
        return NextResponse.json(
          { error: 'Dữ liệu bản nháp chưa hợp lệ để lưu vào cơ sở dữ liệu.' },
          { status: 400 }
        );
      }

      const saved = await saveAiDraftToDatabase(sanitized, user.id);
      const trackingId =
        typeof meta.trackingId === 'string' && meta.trackingId.trim()
          ? meta.trackingId.trim()
          : `video:${Date.now()}`;
      const videoTitle =
        typeof meta.title === 'string' && meta.title.trim()
          ? meta.title.trim()
          : sanitized.name;

      await recordYoutubeImport({
        videoId: trackingId,
        channelDbId: null,
        channelName: channelTitle,
        videoTitle,
        videoUrl: sourceUrl,
        recipeId: saved.recipeId,
        extractMethod,
        status: 'IMPORTED',
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        recipeId: saved.recipeId,
        slug: saved.slug,
        name: sanitized.name,
      });
    }

    return NextResponse.json({ error: 'Hành động không hợp lệ.' }, { status: 400 });
  } catch (error) {
    if (error instanceof NeedsVideoUploadError) {
      return NextResponse.json(
        {
          error: error.message,
          needsUploadFallback: true,
          metadata: error.metadata,
        },
        { status: 422 }
      );
    }
    if (error instanceof UnsafeOutboundUrlError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (
      error instanceof Error &&
      (error.message.includes('Định dạng') ||
        error.message.includes('Dung lượng') ||
        error.message.includes('rỗng') ||
        error.message.includes('Gemini API Key') ||
        error.message.includes('Facebook') ||
        error.message.includes('TikTok') ||
        error.message.includes('video'))
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    logger.error('Error in POST /api/ai/video-learn', { error });
    return NextResponse.json(
      { error: 'Không thể xử lý phân tích công thức từ video lúc này.' },
      { status: 500 }
    );
  }
}
