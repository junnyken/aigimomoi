// Service quản lý Kênh YouTube Ẩm thực Theo dõi & Quét Video mới thành Bản nháp Công thức
import { desc, eq, inArray, sql } from 'drizzle-orm';
import {
  db,
  recipes,
  youtubeLearningChannels,
  youtubeImportedVideos,
} from '@/lib/db';
import { saveAiDraftToDatabase } from './recipeDraftGenerator';
import {
  fetchYoutubeFeedVideos,
  learnRecipeFromYoutubeVideo,
  resolveYoutubeChannel,
  type YoutubeExtractMethod,
  type YoutubeFeedItem,
  type YoutubeRole,
} from './youtubeExtractor';
import { logger } from '../logger';

let ensureTablesPromise: Promise<void> | null = null;

function normalizeYoutubeRole(raw: string): YoutubeRole {
  return raw === 'MAIN' || raw === 'SOUP' || raw === 'SIDE' || raw === 'ONE_DISH_MEAL'
    ? raw
    : 'MAIN';
}

/**
 * Đảm bảo bảng youtube_learning_channels & youtube_imported_videos tồn tại idempotent trước khi dùng.
 */
export function ensureYoutubeLearningTables(): Promise<void> {
  if (!ensureTablesPromise) {
    ensureTablesPromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "youtube_learning_channels" (
          "id" serial PRIMARY KEY NOT NULL,
          "channel_id" text NOT NULL UNIQUE,
          "channel_name" text NOT NULL,
          "channel_url" text NOT NULL,
          "default_role" "meal_role" DEFAULT 'MAIN' NOT NULL,
          "default_region" text DEFAULT 'Toàn quốc' NOT NULL,
          "style_notes" text,
          "is_active" boolean DEFAULT true NOT NULL,
          "last_scanned_at" timestamp with time zone,
          "created_by_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
          "created_at" timestamp with time zone DEFAULT now() NOT NULL,
          "updated_at" timestamp with time zone DEFAULT now() NOT NULL
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "youtube_learning_channels_channel_id_idx"
        ON "youtube_learning_channels" ("channel_id");
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "youtube_learning_channels_active_idx"
        ON "youtube_learning_channels" ("is_active");
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "youtube_imported_videos" (
          "id" serial PRIMARY KEY NOT NULL,
          "video_id" text NOT NULL UNIQUE,
          "channel_db_id" integer REFERENCES "youtube_learning_channels"("id") ON DELETE SET NULL,
          "channel_name" text,
          "video_title" text NOT NULL,
          "video_url" text NOT NULL,
          "recipe_id" integer REFERENCES "recipes"("id") ON DELETE SET NULL,
          "extract_method" text DEFAULT 'TRANSCRIPT' NOT NULL,
          "status" text DEFAULT 'IMPORTED' NOT NULL,
          "error_message" text,
          "imported_at" timestamp with time zone DEFAULT now() NOT NULL
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "youtube_imported_videos_video_id_idx"
        ON "youtube_imported_videos" ("video_id");
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "youtube_imported_videos_channel_idx"
        ON "youtube_imported_videos" ("channel_db_id");
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "youtube_imported_videos_recipe_idx"
        ON "youtube_imported_videos" ("recipe_id");
      `);
    })().catch((err) => {
      ensureTablesPromise = null;
      throw err;
    });
  }
  return ensureTablesPromise;
}

export interface YoutubeChannelWithStats {
  id: number;
  channelId: string;
  channelName: string;
  channelUrl: string;
  defaultRole: YoutubeRole;
  defaultRegion: string;
  styleNotes: string | null;
  isActive: boolean;
  lastScannedAt: string | null;
  createdAt: string;
  importedCount: number;
  skippedCount: number;
}

export interface RecentYoutubeImportRow {
  id: number;
  videoId: string;
  channelDbId: number | null;
  channelName: string | null;
  videoTitle: string;
  videoUrl: string;
  recipeId: number | null;
  recipeSlug: string | null;
  recipeName: string | null;
  recipeStatus: string | null;
  caloriesPerServing: number | null;
  extractMethod: string;
  status: string;
  errorMessage: string | null;
  importedAt: string;
}

export async function listYoutubeChannelsWithStats(): Promise<{
  channels: YoutubeChannelWithStats[];
  recentImports: RecentYoutubeImportRow[];
}> {
  await ensureYoutubeLearningTables();

  const [channelRows, countRows, recentRows] = await Promise.all([
    db
      .select()
      .from(youtubeLearningChannels)
      .orderBy(desc(youtubeLearningChannels.createdAt)),
    db
      .select({
        channelDbId: youtubeImportedVideos.channelDbId,
        status: youtubeImportedVideos.status,
        cnt: sql<number>`count(*)::int`,
      })
      .from(youtubeImportedVideos)
      .groupBy(youtubeImportedVideos.channelDbId, youtubeImportedVideos.status),
    db
      .select({
        id: youtubeImportedVideos.id,
        videoId: youtubeImportedVideos.videoId,
        channelDbId: youtubeImportedVideos.channelDbId,
        channelName: youtubeImportedVideos.channelName,
        videoTitle: youtubeImportedVideos.videoTitle,
        videoUrl: youtubeImportedVideos.videoUrl,
        recipeId: youtubeImportedVideos.recipeId,
        recipeSlug: recipes.slug,
        recipeName: recipes.name,
        recipeStatus: recipes.status,
        caloriesPerServing: recipes.caloriesPerServing,
        extractMethod: youtubeImportedVideos.extractMethod,
        status: youtubeImportedVideos.status,
        errorMessage: youtubeImportedVideos.errorMessage,
        importedAt: youtubeImportedVideos.importedAt,
      })
      .from(youtubeImportedVideos)
      .leftJoin(recipes, eq(youtubeImportedVideos.recipeId, recipes.id))
      .orderBy(desc(youtubeImportedVideos.importedAt))
      .limit(20),
  ]);

  const countsMap = new Map<number, { imported: number; skipped: number }>();
  for (const r of countRows) {
    if (!r.channelDbId) continue;
    const cur = countsMap.get(r.channelDbId) || { imported: 0, skipped: 0 };
    if (r.status === 'IMPORTED') cur.imported += Number(r.cnt || 0);
    if (r.status === 'SKIPPED') cur.skipped += Number(r.cnt || 0);
    countsMap.set(r.channelDbId, cur);
  }

  return {
    channels: channelRows.map((ch) => {
      const counts = countsMap.get(ch.id) || { imported: 0, skipped: 0 };
      return {
        id: ch.id,
        channelId: ch.channelId,
        channelName: ch.channelName,
        channelUrl: ch.channelUrl,
        defaultRole: normalizeYoutubeRole(ch.defaultRole),
        defaultRegion: ch.defaultRegion,
        styleNotes: ch.styleNotes,
        isActive: ch.isActive,
        lastScannedAt: ch.lastScannedAt ? ch.lastScannedAt.toISOString() : null,
        createdAt: ch.createdAt.toISOString(),
        importedCount: counts.imported,
        skippedCount: counts.skipped,
      };
    }),
    recentImports: recentRows.map((row) => ({
      ...row,
      importedAt: row.importedAt.toISOString(),
    })),
  };
}

export async function addYoutubeChannel(params: {
  channelUrl: string;
  defaultRole?: YoutubeRole;
  defaultRegion?: string;
  styleNotes?: string;
  createdById?: number | null;
}) {
  await ensureYoutubeLearningTables();
  const resolved = await resolveYoutubeChannel(params.channelUrl);

  const existing = await db
    .select()
    .from(youtubeLearningChannels)
    .where(eq(youtubeLearningChannels.channelId, resolved.channelId))
    .limit(1);

  if (existing.length > 0) {
    return { alreadyExists: true, channel: existing[0] };
  }

  const [created] = await db
    .insert(youtubeLearningChannels)
    .values({
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      channelUrl: resolved.channelUrl,
      defaultRole: params.defaultRole || 'MAIN',
      defaultRegion: (params.defaultRegion || 'Toàn quốc').trim() || 'Toàn quốc',
      styleNotes: params.styleNotes?.trim() || null,
      isActive: true,
      createdById: params.createdById ?? null,
    })
    .returning();

  return { alreadyExists: false, channel: created };
}

export async function updateYoutubeChannel(
  id: number,
  patch: {
    isActive?: boolean;
    defaultRole?: YoutubeRole;
    defaultRegion?: string;
    styleNotes?: string | null;
  }
) {
  await ensureYoutubeLearningTables();
  const values: Partial<typeof youtubeLearningChannels.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (typeof patch.isActive === 'boolean') values.isActive = patch.isActive;
  if (patch.defaultRole) values.defaultRole = patch.defaultRole;
  if (typeof patch.defaultRegion === 'string' && patch.defaultRegion.trim()) {
    values.defaultRegion = patch.defaultRegion.trim();
  }
  if (patch.styleNotes !== undefined) {
    values.styleNotes = patch.styleNotes ? patch.styleNotes.trim() : null;
  }

  const [updated] = await db
    .update(youtubeLearningChannels)
    .set(values)
    .where(eq(youtubeLearningChannels.id, id))
    .returning();

  return updated || null;
}

export async function deleteYoutubeChannel(id: number) {
  await ensureYoutubeLearningTables();
  const [deleted] = await db
    .delete(youtubeLearningChannels)
    .where(eq(youtubeLearningChannels.id, id))
    .returning();
  return deleted || null;
}

export async function getProcessedVideoStatusMap(
  videoIds: string[]
): Promise<Map<string, { status: string; recipeId: number | null }>> {
  await ensureYoutubeLearningTables();
  const cleanIds = Array.from(new Set(videoIds.map((v) => v.trim()).filter(Boolean)));
  const result = new Map<string, { status: string; recipeId: number | null }>();
  if (cleanIds.length === 0) return result;

  const rows = await db
    .select({
      videoId: youtubeImportedVideos.videoId,
      status: youtubeImportedVideos.status,
      recipeId: youtubeImportedVideos.recipeId,
    })
    .from(youtubeImportedVideos)
    .where(inArray(youtubeImportedVideos.videoId, cleanIds));

  for (const r of rows) {
    result.set(r.videoId, { status: r.status, recipeId: r.recipeId });
  }
  return result;
}

export async function getImportedVideoIdSet(videoIds: string[]): Promise<Set<string>> {
  const statusMap = await getProcessedVideoStatusMap(videoIds);
  const imported = new Set<string>();
  for (const [vid, info] of statusMap.entries()) {
    if (info.status === 'IMPORTED' || info.status === 'SKIPPED') {
      imported.add(vid);
    }
  }
  return imported;
}

export async function recordYoutubeImport(input: {
  videoId: string;
  channelDbId?: number | null;
  channelName?: string | null;
  videoTitle: string;
  videoUrl: string;
  recipeId?: number | null;
  extractMethod: YoutubeExtractMethod;
  status: 'IMPORTED' | 'SKIPPED' | 'FAILED';
  errorMessage?: string | null;
}) {
  await ensureYoutubeLearningTables();
  await db
    .insert(youtubeImportedVideos)
    .values({
      videoId: input.videoId,
      channelDbId: input.channelDbId ?? null,
      channelName: input.channelName ?? null,
      videoTitle: input.videoTitle.slice(0, 300),
      videoUrl: input.videoUrl,
      recipeId: input.recipeId ?? null,
      extractMethod: input.extractMethod,
      status: input.status,
      errorMessage: input.errorMessage ? input.errorMessage.slice(0, 400) : null,
    })
    .onConflictDoUpdate({
      target: youtubeImportedVideos.videoId,
      set: {
        channelDbId: input.channelDbId ?? null,
        channelName: input.channelName ?? null,
        videoTitle: input.videoTitle.slice(0, 300),
        videoUrl: input.videoUrl,
        recipeId: input.recipeId ?? null,
        extractMethod: input.extractMethod,
        status: input.status,
        errorMessage: input.errorMessage ? input.errorMessage.slice(0, 400) : null,
        importedAt: new Date(),
      },
    });
}

export interface YoutubeScanCreatedRecipe {
  recipeId: number;
  slug: string;
  name: string;
  role: string;
  videoId: string;
  channelName: string;
  extractMethod: YoutubeExtractMethod;
}

export interface YoutubeScanResult {
  scannedChannels: number;
  createdRecipes: YoutubeScanCreatedRecipe[];
  skippedVideos: Array<{ videoId: string; title: string; reason: string }>;
  errors: string[];
}

/**
 * Quét Atom RSS feed các kênh YouTube đang bật, lọc trùng videoId và học tối đa maxItems công thức mới (DRAFT).
 */
export async function scanYoutubeChannels(params: {
  channelDbId?: number;
  maxItems?: number;
  authorId?: number | null;
  clientId?: string;
}): Promise<YoutubeScanResult> {
  await ensureYoutubeLearningTables();
  const safeMaxItems = Math.min(Math.max(1, Number(params.maxItems) || 3), 5);

  const channels = params.channelDbId
    ? await db
        .select()
        .from(youtubeLearningChannels)
        .where(eq(youtubeLearningChannels.id, params.channelDbId))
        .limit(1)
    : await db
        .select()
        .from(youtubeLearningChannels)
        .where(eq(youtubeLearningChannels.isActive, true))
        .orderBy(desc(youtubeLearningChannels.createdAt));

  if (channels.length === 0) {
    return {
      scannedChannels: 0,
      createdRecipes: [],
      skippedVideos: [],
      errors: [
        params.channelDbId
          ? 'Không tìm thấy kênh YouTube cần quét.'
          : 'Chưa có kênh YouTube nào đang ở trạng thái Bật theo dõi.',
      ],
    };
  }

  const createdRecipes: YoutubeScanCreatedRecipe[] = [];
  const skippedVideos: Array<{ videoId: string; title: string; reason: string }> = [];
  const errors: string[] = [];

  type ChannelRow = (typeof channels)[number];
  const channelFeeds: Array<{ channel: ChannelRow; items: YoutubeFeedItem[] }> = [];
  const allCandidateVideoIds: string[] = [];

  for (const ch of channels) {
    try {
      const feed = await fetchYoutubeFeedVideos(
        `https://www.youtube.com/channel/${ch.channelId}`,
        10
      );
      channelFeeds.push({ channel: ch, items: feed.videos });
      for (const item of feed.videos) {
        allCandidateVideoIds.push(item.videoId);
      }
    } catch (err) {
      errors.push(
        `Kênh ${ch.channelName}: ${err instanceof Error ? err.message : 'Không thể đọc RSS feed.'}`
      );
    }
  }

  const alreadyProcessedIds = await getImportedVideoIdSet(allCandidateVideoIds);

  // Xoay vòng (round-robin) từng kênh để chia đều công thức mới học khi theo dõi nhiều kênh
  const perChannelQueues = channelFeeds.map(({ channel, items }) => ({
    channel,
    unseen: items.filter((item) => !alreadyProcessedIds.has(item.videoId)),
  }));

  let examinedCount = 0;
  const maxExaminedPerRun = 8;

  while (createdRecipes.length < safeMaxItems && examinedCount < maxExaminedPerRun) {
    let anyPopped = false;

    for (const entry of perChannelQueues) {
      if (createdRecipes.length >= safeMaxItems || examinedCount >= maxExaminedPerRun) {
        break;
      }
      const nextVideo = entry.unseen.shift();
      if (!nextVideo) continue;

      anyPopped = true;
      examinedCount++;

      try {
        const learned = await learnRecipeFromYoutubeVideo({
          videoUrl: nextVideo.url,
          role: normalizeYoutubeRole(entry.channel.defaultRole),
          region: entry.channel.defaultRegion,
          styleNotes: entry.channel.styleNotes || undefined,
          clientId: params.clientId || 'youtube-channel-scanner',
        });

        if (!learned.isCookingVideo) {
          await recordYoutubeImport({
            videoId: nextVideo.videoId,
            channelDbId: entry.channel.id,
            channelName: entry.channel.channelName,
            videoTitle: nextVideo.title,
            videoUrl: nextVideo.url,
            recipeId: null,
            extractMethod: learned.extractMethod,
            status: 'SKIPPED',
            errorMessage: 'Video không phải hướng dẫn công thức nấu ăn',
          });
          skippedVideos.push({
            videoId: nextVideo.videoId,
            title: nextVideo.title,
            reason: 'Video vlog/review không phải hướng dẫn nấu ăn',
          });
          continue;
        }

        const saved = await saveAiDraftToDatabase(learned.draft, params.authorId ?? null);
        await recordYoutubeImport({
          videoId: nextVideo.videoId,
          channelDbId: entry.channel.id,
          channelName: entry.channel.channelName,
          videoTitle: nextVideo.title,
          videoUrl: nextVideo.url,
          recipeId: saved.recipeId,
          extractMethod: learned.extractMethod,
          status: 'IMPORTED',
        });

        createdRecipes.push({
          recipeId: saved.recipeId,
          slug: saved.slug,
          name: learned.draft.name,
          role: learned.draft.role,
          videoId: nextVideo.videoId,
          channelName: entry.channel.channelName,
          extractMethod: learned.extractMethod,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi trích xuất video';
        logger.warn('YouTube channel scan failed for video', {
          videoId: nextVideo.videoId,
          channelId: entry.channel.channelId,
          error: msg,
        });
        await recordYoutubeImport({
          videoId: nextVideo.videoId,
          channelDbId: entry.channel.id,
          channelName: entry.channel.channelName,
          videoTitle: nextVideo.title,
          videoUrl: nextVideo.url,
          recipeId: null,
          extractMethod: 'TRANSCRIPT',
          status: 'FAILED',
          errorMessage: msg,
        }).catch(() => {});
        errors.push(`${nextVideo.title}: ${msg}`);
      }
    }

    if (!anyPopped) break;
  }

  // Cập nhật mốc thời gian quét gần nhất
  const scannedIds = channelFeeds.map((cf) => cf.channel.id);
  if (scannedIds.length > 0) {
    await db
      .update(youtubeLearningChannels)
      .set({ lastScannedAt: new Date(), updatedAt: new Date() })
      .where(inArray(youtubeLearningChannels.id, scannedIds))
      .catch(() => {});
  }

  return {
    scannedChannels: channelFeeds.length,
    createdRecipes,
    skippedVideos,
    errors,
  };
}
