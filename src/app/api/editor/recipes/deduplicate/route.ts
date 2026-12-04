import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimitShared, getClientIp } from '@/lib/auth/rateLimit';
import { isCrossSiteRequest } from '@/lib/http/sameOrigin';
import { PUBLIC_RECIPES_TAG } from '@/lib/recipes/public';
import {
  scanDuplicateRecipesInDb,
  executeRecipeDeduplicationInDb,
} from '@/lib/recipes/deduplicate';
import { logger } from '@/lib/logger';

// GET /api/editor/recipes/deduplicate — Quét chỉ đọc các công thức trùng lặp hoặc bị lỗi tên (ADMIN)
export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Vui lòng đăng nhập tài khoản Quản trị viên.' },
        { status: 401 }
      );
    }
    if (user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Chỉ Quản trị viên (ADMIN) mới được phép quét và dọn dẹp món trùng.' },
        { status: 403 }
      );
    }

    const plan = await scanDuplicateRecipesInDb();
    return NextResponse.json({
      success: true,
      plan: {
        scannedCount: plan.scannedCount,
        skippedRevisionOrVariantCount: plan.skippedRevisionOrVariantCount,
        duplicateGroupsCount: plan.duplicateGroups.length,
        duplicateRemoveCount: plan.duplicateRemoveCount,
        corruptCount: plan.corruptRecipes.length,
        totalRemoveCount: plan.totalRemoveCount,
        projectedRemainingCount: plan.projectedRemainingCount,
        corruptRecipes: plan.corruptRecipes.map((r) => ({
          id: r.id,
          name: r.name,
          slug: r.slug,
          role: r.role,
          status: r.status,
        })),
        duplicateGroups: plan.duplicateGroups.map((g) => ({
          key: g.key,
          role: g.role,
          keep: {
            id: g.keep.id,
            name: g.keep.name,
            slug: g.keep.slug,
            status: g.keep.status,
            provenance: g.keep.provenance,
            caloriesPerServing: g.keep.caloriesPerServing,
          },
          removeCount: g.remove.length,
          remove: g.remove.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            status: r.status,
            provenance: r.provenance,
            caloriesPerServing: r.caloriesPerServing,
          })),
        })),
      },
    });
  } catch (error) {
    logger.error('Failed to scan duplicate recipes', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return NextResponse.json(
      { error: 'Không thể quét danh sách món trùng lặp lúc này.' },
      { status: 500 }
    );
  }
}

// POST /api/editor/recipes/deduplicate — Gộp & loại bỏ an toàn toàn bộ món trùng / lỗi tên (ADMIN)
export async function POST(request: NextRequest) {
  try {
    if (isCrossSiteRequest(request)) {
      return NextResponse.json(
        { error: 'Yêu cầu bị từ chối do khác nguồn gốc (CSRF).' },
        { status: 403 }
      );
    }

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Vui lòng đăng nhập tài khoản Quản trị viên.' },
        { status: 401 }
      );
    }
    if (user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Chỉ Quản trị viên (ADMIN) mới được phép xóa công thức trùng lặp.' },
        { status: 403 }
      );
    }

    const rate = await checkRateLimitShared(
      'editor-recipes-deduplicate',
      `${user.id}:${getClientIp(request)}`,
      5,
      60_000
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Bạn vừa thực hiện dọn dẹp gần đây. Vui lòng đợi ít phút.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    const result = await executeRecipeDeduplicationInDb();
    revalidateTag(PUBLIC_RECIPES_TAG, { expire: 0 });

    logger.info('Admin executed recipe deduplication cleanup', {
      adminId: user.id,
      totalRemoved: result.totalRemoved,
      corruptRemoved: result.corruptRemoved,
      duplicateRowsRemoved: result.duplicateRowsRemoved,
      remainingActiveCount: result.remainingActiveCount,
    });

    return NextResponse.json({
      success: true,
      result,
    });
  } catch (error) {
    logger.error('Failed to execute recipe deduplication', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return NextResponse.json(
      { error: 'Không thể dọn dẹp món trùng lặp lúc này. Giao dịch đã được hoàn tác an toàn.' },
      { status: 500 }
    );
  }
}
