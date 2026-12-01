// API học công thức theo lộ trình từ Video / Playlist / Kênh YouTube
// Invariants Gate P4 & D23:
// - Bắt buộc CSRF check + phiên đăng nhập (EDITOR/ADMIN mới được ghi trực tiếp DB).
// - Bảo vệ SSRF chỉ cho phép tên miền chính thức của YouTube.
// - Mọi bản nháp lưu vào DB luôn có status = 'DRAFT' và provenance = 'AI_ASSISTED'.

import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimitShared, getClientIp } from '@/lib/auth/rateLimit';
import { isCrossSiteRequest } from '@/lib/http/sameOrigin';
import { UnsafeOutboundUrlError } from '@/lib/security/safeUrl';
import { getEffectiveAiConfig } from '@/lib/ai/configStore';
import {
  resolveSmartDishIllustration,
  saveAiDraftToDatabase,
  type AiRecipeDraftPayload,
} from '@/lib/ai/recipeDraftGenerator';
import {
  assertAllowedYoutubeUrl,
  fetchYoutubeFeedVideos,
  fetchYoutubeVideoContext,
  learnRecipeFromYoutubeVideo,
  parseYoutubeInput,
  type YoutubeExtractMethod,
  type YoutubeRole,
} from '@/lib/ai/youtubeExtractor';
import {
  getProcessedVideoStatusMap,
  recordYoutubeImport,
} from '@/lib/ai/youtubeChannelsServer';
import { logger } from '@/lib/logger';

function parseRole(raw: unknown): YoutubeRole {
  return raw === 'MAIN' || raw === 'SOUP' || raw === 'SIDE' || raw === 'ONE_DISH_MEAL'
    ? raw
    : 'MAIN';
}

function parseExtractMethod(raw: unknown): YoutubeExtractMethod {
  return raw === 'GEMINI_VIDEO' || raw === 'DESCRIPTION' ? raw : 'TRANSCRIPT';
}

function sanitizeClientDraft(rawDraft: unknown, videoUrl: string, channelTitle: string, extractMethod: YoutubeExtractMethod): AiRecipeDraftPayload | null {
  if (!rawDraft || typeof rawDraft !== 'object') return null;
  const d = rawDraft as Record<string, unknown>;
  const name = typeof d.name === 'string' ? d.name.trim() : '';
  if (!name || !Array.isArray(d.ingredients) || d.ingredients.length === 0 || !Array.isArray(d.steps) || d.steps.length === 0) {
    return null;
  }

  const role = parseRole(d.role);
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
    sourceUrl: videoUrl,
    region: typeof d.region === 'string' ? d.region.trim() : 'GENERAL',
    reviewNotes: `[YouTube Học hỏi] Kênh: ${channelTitle} | Video: ${videoUrl} | Trích xuất: ${extractMethod} | Cần Biên tập viên duyệt trước khi xuất bản.`,
    sourceAttribution: `Tham khảo kỹ thuật nấu ăn từ kênh YouTube ${channelTitle} (đã biên soạn lại theo chuẩn Bếp Mom)`,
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
        { error: 'Vui lòng đăng nhập để sử dụng công cụ học công thức từ YouTube.' },
        { status: 401 }
      );
    }

    const clientIp = getClientIp(req);
    const rate = await checkRateLimitShared(
      'ai-youtube-extract',
      `${user.id}:${clientIp}`,
      15,
      60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Bạn đã gửi quá nhiều yêu cầu YouTube. Vui lòng thử lại sau ít phút.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const role = parseRole(body.role);
    const region = typeof body.region === 'string' ? body.region.trim() : 'Toàn quốc';
    const styleNotes = typeof body.styleNotes === 'string' ? body.styleNotes.trim() : '';
    const baseServings = Number(body.baseServings) > 0 ? Number(body.baseServings) : 4;

    if (action === 'PREVIEW_VIDEO') {
      const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      const ctx = await fetchYoutubeVideoContext(videoUrl);
      const [statusMap, aiConfig] = await Promise.all([
        getProcessedVideoStatusMap([ctx.videoId]),
        getEffectiveAiConfig(),
      ]);
      const existing = statusMap.get(ctx.videoId);

      return NextResponse.json({
        success: true,
        video: {
          videoId: ctx.videoId,
          canonicalUrl: ctx.canonicalUrl,
          title: ctx.title,
          channelTitle: ctx.channelTitle,
          channelId: ctx.channelId,
          durationSeconds: ctx.durationSeconds,
          thumbnailUrl: ctx.thumbnailUrl,
          chapters: ctx.chapters,
          transcriptChars: ctx.transcript.length,
          transcriptLanguage: ctx.transcriptLanguage,
          transcriptSource: ctx.transcriptSource,
          hasUsableTranscript: ctx.hasUsableTranscript,
          descriptionSnippet: ctx.description.slice(0, 400),
          alreadyImported: existing?.status === 'IMPORTED',
          existingRecipeId: existing?.recipeId ?? null,
        },
        geminiVideoFallbackAvailable: Boolean(aiConfig.gemini.apiKey),
      });
    }

    if (action === 'LOAD_FEED') {
      const feedUrl = typeof body.feedUrl === 'string' ? body.feedUrl.trim() : '';
      const limit = Math.min(15, Math.max(1, Number(body.limit) || 12));
      const feed = await fetchYoutubeFeedVideos(feedUrl, limit);
      const statusMap = await getProcessedVideoStatusMap(feed.videos.map((v) => v.videoId));

      return NextResponse.json({
        success: true,
        feedKind: feed.feedKind,
        feedTitle: feed.feedTitle,
        channelId: feed.channelId || null,
        videos: feed.videos.map((v) => {
          const existing = statusMap.get(v.videoId);
          return {
            ...v,
            alreadyImported: existing?.status === 'IMPORTED',
            previousStatus: existing?.status || null,
            existingRecipeId: existing?.recipeId ?? null,
          };
        }),
      });
    }

    if (action === 'GENERATE_DRAFT') {
      const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      const learned = await learnRecipeFromYoutubeVideo({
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
        videoMeta: {
          videoId: learned.videoContext.videoId,
          canonicalUrl: learned.videoContext.canonicalUrl,
          title: learned.videoContext.title,
          channelTitle: learned.videoContext.channelTitle,
          channelId: learned.videoContext.channelId,
          thumbnailUrl: learned.videoContext.thumbnailUrl,
          chaptersCount: learned.videoContext.chapters.length,
        },
      });
    }

    if (action === 'SAVE_SINGLE_DRAFT' || action === 'BATCH_SAVE_DRAFTS') {
      if (user.role !== 'EDITOR' && user.role !== 'ADMIN') {
        return NextResponse.json(
          { error: 'Chỉ Biên tập viên hoặc Quản trị viên mới được lưu bản nháp YouTube vào kho.' },
          { status: 403 }
        );
      }
    } else {
      return NextResponse.json({ error: 'Hành động YouTube không hợp lệ.' }, { status: 400 });
    }

    if (action === 'SAVE_SINGLE_DRAFT') {
      const rawVideoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      await assertAllowedYoutubeUrl(rawVideoUrl);
      const parsed = parseYoutubeInput(rawVideoUrl);
      if (parsed.kind !== 'VIDEO') {
        return NextResponse.json({ error: 'Đường dẫn không trỏ tới một video YouTube hợp lệ.' }, { status: 400 });
      }

      const extractMethod = parseExtractMethod(body.extractMethod);
      const videoMeta = (body.videoMeta && typeof body.videoMeta === 'object' ? body.videoMeta : {}) as Record<string, unknown>;
      const channelTitle =
        typeof videoMeta.channelTitle === 'string' && videoMeta.channelTitle.trim()
          ? videoMeta.channelTitle.trim()
          : 'Kênh YouTube Ẩm thực';
      const videoTitle =
        typeof videoMeta.title === 'string' && videoMeta.title.trim()
          ? videoMeta.title.trim()
          : `Video ${parsed.videoId}`;

      let draftToSave = sanitizeClientDraft(body.draft, parsed.canonicalUrl, channelTitle, extractMethod);
      let finalExtractMethod = extractMethod;
      let finalVideoTitle = videoTitle;
      let finalChannelTitle = channelTitle;

      if (!draftToSave || draftToSave.ingredients.length < 1 || draftToSave.steps.length < 1) {
        const learned = await learnRecipeFromYoutubeVideo({
          videoUrl: parsed.canonicalUrl,
          role,
          region,
          styleNotes,
          baseServings,
          clientId: `${user.id}:${clientIp}`,
        });
        draftToSave = learned.draft;
        finalExtractMethod = learned.extractMethod;
        finalVideoTitle = learned.videoContext.title;
        finalChannelTitle = learned.videoContext.channelTitle;
      }

      const saved = await saveAiDraftToDatabase(draftToSave, user.id);
      await recordYoutubeImport({
        videoId: parsed.videoId,
        channelDbId: null,
        channelName: finalChannelTitle,
        videoTitle: finalVideoTitle,
        videoUrl: parsed.canonicalUrl,
        recipeId: saved.recipeId,
        extractMethod: finalExtractMethod,
        status: 'IMPORTED',
      });

      return NextResponse.json({
        success: true,
        recipeId: saved.recipeId,
        slug: saved.slug,
        name: draftToSave.name,
        extractMethod: finalExtractMethod,
      });
    }

    // BATCH_SAVE_DRAFTS
    const rawVideos = Array.isArray(body.videos) ? body.videos.slice(0, 6) : [];
    if (rawVideos.length === 0) {
      return NextResponse.json(
        { error: 'Vui lòng chọn ít nhất 1 video YouTube để học và tạo bản nháp.' },
        { status: 400 }
      );
    }

    const validatedVideos: Array<{ videoId: string; url: string; titleHint: string }> = [];
    for (const item of rawVideos) {
      const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      const urlStr = typeof rec.url === 'string' ? rec.url.trim() : '';
      const titleHint = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (!urlStr) continue;
      await assertAllowedYoutubeUrl(urlStr);
      const parsed = parseYoutubeInput(urlStr);
      if (parsed.kind !== 'VIDEO') {
        throw new Error(`Liên kết "${urlStr}" không phải video YouTube đơn lẻ.`);
      }
      validatedVideos.push({
        videoId: parsed.videoId,
        url: parsed.canonicalUrl,
        titleHint: titleHint || parsed.videoId,
      });
    }

    const existingMap = await getProcessedVideoStatusMap(validatedVideos.map((v) => v.videoId));
    const createdRecipes: Array<{
      recipeId: number;
      slug: string;
      name: string;
      role: string;
      extractMethod: YoutubeExtractMethod;
    }> = [];
    const skipped: string[] = [];
    const errors: string[] = [];

    for (const v of validatedVideos) {
      const existing = existingMap.get(v.videoId);
      if (existing?.status === 'IMPORTED') {
        skipped.push(`${v.titleHint} (Đã từng học trước đó)`);
        continue;
      }

      try {
        const learned = await learnRecipeFromYoutubeVideo({
          videoUrl: v.url,
          role,
          region,
          styleNotes,
          baseServings,
          clientId: `${user.id}:${clientIp}-ytbatch`,
        });

        if (!learned.isCookingVideo) {
          await recordYoutubeImport({
            videoId: v.videoId,
            channelDbId: null,
            channelName: learned.videoContext.channelTitle,
            videoTitle: learned.videoContext.title,
            videoUrl: v.url,
            recipeId: null,
            extractMethod: learned.extractMethod,
            status: 'SKIPPED',
            errorMessage: 'Video không phải hướng dẫn công thức nấu ăn',
          });
          skipped.push(`${learned.videoContext.title} (Không phải hướng dẫn nấu ăn)`);
          continue;
        }

        const saved = await saveAiDraftToDatabase(learned.draft, user.id);
        await recordYoutubeImport({
          videoId: v.videoId,
          channelDbId: null,
          channelName: learned.videoContext.channelTitle,
          videoTitle: learned.videoContext.title,
          videoUrl: v.url,
          recipeId: saved.recipeId,
          extractMethod: learned.extractMethod,
          status: 'IMPORTED',
        });

        createdRecipes.push({
          recipeId: saved.recipeId,
          slug: saved.slug,
          name: learned.draft.name,
          role: learned.draft.role,
          extractMethod: learned.extractMethod,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi trích xuất video';
        errors.push(`${v.titleHint}: ${msg}`);
      }
    }

    return NextResponse.json({
      success: true,
      createdRecipes,
      skipped,
      errors,
    });
  } catch (error) {
    if (error instanceof UnsafeOutboundUrlError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && (
      error.message.includes('YouTube') ||
      error.message.includes('video') ||
      error.message.includes('Video') ||
      error.message.includes('Playlist') ||
      error.message.includes('kênh')
    )) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logger.error('Error in POST /api/ai/youtube-extract', { error });
    return NextResponse.json(
      { error: 'Không thể trích xuất công thức từ video YouTube lúc này.' },
      { status: 500 }
    );
  }
}
