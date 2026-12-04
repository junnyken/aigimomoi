// Công cụ chuẩn hóa tiêu đề, phát hiện & loại bỏ công thức trùng lặp hoặc bị lỗi tên từ AI/Harvester
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  db,
  dishes,
  recipes,
  savedRecipes,
  recipeBundleItems,
  userEntitlements,
  recipeCookedFeedbacks,
  mealItems,
  recipeReports,
  mealDiaryEntries,
  mealPlans,
  youtubeImportedVideos,
} from '@/lib/db';

export interface RecipeDedupCandidate {
  id: number;
  dishId: number | null;
  slug: string;
  name: string;
  role: string;
  status: string;
  provenance: string;
  caloriesPerServing: number | null;
  isCookTested: boolean;
  isEditorialReviewed: boolean;
  revisionOfId: number | null;
  variantOfId: number | null;
  sourceAttribution: string | null;
  createdAt?: Date | string | null;
}

export interface DuplicateRecipeGroup {
  key: string;
  role: string;
  keep: RecipeDedupCandidate;
  remove: RecipeDedupCandidate[];
}

export interface RecipeDedupPlan {
  scannedCount: number;
  skippedRevisionOrVariantCount: number;
  corruptRecipes: RecipeDedupCandidate[];
  duplicateGroups: DuplicateRecipeGroup[];
  duplicateRemoveCount: number;
  totalRemoveCount: number;
  projectedRemainingCount: number;
}

export interface RecipeDedupExecutionResult {
  scannedCount: number;
  corruptRemoved: number;
  duplicateGroupsMerged: number;
  duplicateRowsRemoved: number;
  totalRemoved: number;
  orphanDishesRemoved: number;
  typoFixedCount: number;
  remainingActiveCount: number;
  groups: Array<{
    role: string;
    keepId: number;
    keepName: string;
    keepSlug: string;
    removedIds: number[];
    removedNames: string[];
  }>;
  corruptItems: Array<{
    id: number;
    name: string;
    slug: string;
    status: string;
  }>;
}

const DECORATIVE_TITLE_PHRASES = [
  'chuan vi mien nam',
  'chuan vi mien bac',
  'chuan vi mien trung',
  'chuan vi ha noi',
  'chuan vi nha hang',
  'chuan vi com nha',
  'chuan vi bac',
  'chuan vi nam',
  'chuan vi',
  'truyen thong',
  'dam da',
  'thom mem mong',
  'bong muot',
  'xanh gion',
  'gion xanh',
  'gion ngot',
  'giau sat',
  'thanh nhiet',
  'it calo',
  'giam can',
  'hao com',
  'man ngot',
  'ngot mat',
  'thanh mat',
  'thom ngon',
];

export function slugifyVietnamese(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function stripRandomNumericSlugSuffix(slug: string): string {
  return String(slug || '').trim().toLowerCase().replace(/-\d{3,}$/, '');
}

/**
 * Nhận diện tên công thức bị lỗi cắt nhầm dòng tiêu đề prompt AI hoặc rỗng.
 */
export function isCorruptRecipeTitle(name: string): boolean {
  const normalized = String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  return (
    normalized.length < 3 ||
    normalized.startsWith('chi tiet chuan dau bep') ||
    normalized.startsWith('yeu cau bien soan') ||
    normalized.startsWith('yeu cau trich xuat')
  );
}

/**
 * Chuẩn hóa tên món ăn về khóa ngữ nghĩa gọn để phát hiện các bản sao chép/thêm đuôi hoa mỹ của cùng 1 món.
 */
export function canonicalizeRecipeTitle(name: string): string {
  let s = String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\bcabasa\b/g, 'ca basa')
    .replace(/\bdau phu\b/g, 'dau hu')
    .replace(/\bba roi\b/g, 'ba chi')
    .replace(/\bkho qua\b/g, 'muop dang')
    .replace(/\bsup lo\b/g, 'bong cai')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  for (const phrase of DECORATIVE_TITLE_PHRASES) {
    s = s.replace(new RegExp(`\\b${phrase}\\b`, 'g'), ' ');
  }

  return s
    .replace(/\bxao\s+(?=.*\bsot\b)/g, '')
    .replace(/\bsot\b/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

function computeKeepPriorityScore(candidate: RecipeDedupCandidate): number {
  const statusScore =
    candidate.status === 'PUBLISHED'
      ? 5000
      : candidate.status === 'SUBMITTED'
      ? 2000
      : candidate.status === 'DRAFT'
      ? 500
      : 0;
  const testedScore = candidate.isCookTested ? 1000 : 0;
  const provenanceScore =
    candidate.provenance === 'MANUAL'
      ? 300
      : candidate.provenance === 'COMMUNITY_SUBMITTED'
      ? 200
      : 0;
  const editorialScore = candidate.isEditorialReviewed ? 100 : 0;
  const cleanSlugScore = /-\d{3,}$/.test(candidate.slug) ? 0 : 80;
  const calorieScore = candidate.caloriesPerServing && candidate.caloriesPerServing > 0 ? 40 : 0;

  return (
    statusScore +
    testedScore +
    provenanceScore +
    editorialScore +
    cleanSlugScore +
    calorieScore -
    candidate.slug.length * 0.1 -
    candidate.id * 0.0001
  );
}

/**
 * Lập kế hoạch dọn dẹp & gộp các công thức trùng lặp (bỏ qua bản ARCHIVED, revision và variant hợp lệ).
 */
export function planRecipeDeduplication(rows: RecipeDedupCandidate[]): RecipeDedupPlan {
  const activeRows = rows.filter((r) => r.status !== 'ARCHIVED');
  const standaloneRows: RecipeDedupCandidate[] = [];
  let skippedRevisionOrVariantCount = 0;

  for (const r of activeRows) {
    if (r.revisionOfId !== null || r.variantOfId !== null) {
      skippedRevisionOrVariantCount++;
      continue;
    }
    standaloneRows.push(r);
  }

  const corruptRecipes: RecipeDedupCandidate[] = [];
  const cleanRows: RecipeDedupCandidate[] = [];
  for (const r of standaloneRows) {
    if (isCorruptRecipeTitle(r.name)) {
      corruptRecipes.push(r);
    } else {
      cleanRows.push(r);
    }
  }

  const parent = new Map<number, number>();
  for (const r of cleanRows) parent.set(r.id, r.id);

  const find = (x: number): number => {
    const p = parent.get(x);
    if (p === undefined || p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const byDishRole = new Map<string, number>();
  const byCanonRole = new Map<string, number>();

  for (const r of cleanRows) {
    if (r.dishId !== null) {
      const dishKey = `${r.role}::dish:${r.dishId}`;
      const existing = byDishRole.get(dishKey);
      if (existing !== undefined) {
        union(existing, r.id);
      } else {
        byDishRole.set(dishKey, r.id);
      }
    }

    const canon = canonicalizeRecipeTitle(r.name);
    if (canon.length > 0) {
      const canonKey = `${r.role}::title:${canon}`;
      const existing = byCanonRole.get(canonKey);
      if (existing !== undefined) {
        union(existing, r.id);
      } else {
        byCanonRole.set(canonKey, r.id);
      }
    }
  }

  const grouped = new Map<number, RecipeDedupCandidate[]>();
  for (const r of cleanRows) {
    const root = find(r.id);
    const arr = grouped.get(root);
    if (arr) arr.push(r);
    else grouped.set(root, [r]);
  }

  const duplicateGroups: DuplicateRecipeGroup[] = [];
  let duplicateRemoveCount = 0;

  for (const arr of grouped.values()) {
    if (arr.length <= 1) continue;
    arr.sort((a, b) => computeKeepPriorityScore(b) - computeKeepPriorityScore(a));
    const keep = arr[0];
    const remove = arr.slice(1);
    duplicateRemoveCount += remove.length;
    duplicateGroups.push({
      key: `${keep.role}:${canonicalizeRecipeTitle(keep.name) || keep.slug}`,
      role: keep.role,
      keep,
      remove,
    });
  }

  duplicateGroups.sort((a, b) => b.remove.length - a.remove.length);

  const totalRemoveCount = corruptRecipes.length + duplicateRemoveCount;
  return {
    scannedCount: activeRows.length,
    skippedRevisionOrVariantCount,
    corruptRecipes,
    duplicateGroups,
    duplicateRemoveCount,
    totalRemoveCount,
    projectedRemainingCount: Math.max(0, activeRows.length - totalRemoveCount),
  };
}

/**
 * Quét trực tiếp CSDL (chỉ đọc) để xem danh sách các công thức trùng lặp & bị lỗi tên.
 */
export async function scanDuplicateRecipesInDb(): Promise<RecipeDedupPlan> {
  const rows = await db
    .select({
      id: recipes.id,
      dishId: recipes.dishId,
      slug: recipes.slug,
      name: recipes.name,
      role: recipes.role,
      status: recipes.status,
      provenance: recipes.provenance,
      caloriesPerServing: recipes.caloriesPerServing,
      isCookTested: recipes.isCookTested,
      isEditorialReviewed: recipes.isEditorialReviewed,
      revisionOfId: recipes.revisionOfId,
      variantOfId: recipes.variantOfId,
      sourceAttribution: recipes.sourceAttribution,
      createdAt: recipes.createdAt,
    })
    .from(recipes)
    .where(ne(recipes.status, 'ARCHIVED'));

  return planRecipeDeduplication(rows);
}

/**
 * Thực thi dọn dẹp các công thức trùng lặp và công thức lỗi tên trong 1 transaction an toàn FK.
 */
export async function executeRecipeDeduplicationInDb(): Promise<RecipeDedupExecutionResult> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: recipes.id,
        dishId: recipes.dishId,
        slug: recipes.slug,
        name: recipes.name,
        role: recipes.role,
        status: recipes.status,
        provenance: recipes.provenance,
        caloriesPerServing: recipes.caloriesPerServing,
        isCookTested: recipes.isCookTested,
        isEditorialReviewed: recipes.isEditorialReviewed,
        revisionOfId: recipes.revisionOfId,
        variantOfId: recipes.variantOfId,
        sourceAttribution: recipes.sourceAttribution,
        createdAt: recipes.createdAt,
      })
      .from(recipes)
      .where(ne(recipes.status, 'ARCHIVED'));

    const plan = planRecipeDeduplication(rows);

    for (const grp of plan.duplicateGroups) {
      const keepId = grp.keep.id;
      const removeIds = grp.remove.map((r) => r.id);
      if (removeIds.length === 0) continue;

      // Chuyển tham chiếu các bảng tự tham chiếu và bảng không có ràng buộc UNIQUE
      await tx
        .update(recipes)
        .set({ revisionOfId: keepId })
        .where(inArray(recipes.revisionOfId, removeIds));
      await tx
        .update(recipes)
        .set({ variantOfId: keepId })
        .where(inArray(recipes.variantOfId, removeIds));
      await tx
        .update(mealItems)
        .set({ recipeId: keepId })
        .where(inArray(mealItems.recipeId, removeIds));
      await tx
        .update(recipeReports)
        .set({ recipeId: keepId })
        .where(inArray(recipeReports.recipeId, removeIds));
      await tx
        .update(mealDiaryEntries)
        .set({ recipeId: keepId })
        .where(inArray(mealDiaryEntries.recipeId, removeIds));
      await tx
        .update(mealPlans)
        .set({ recipeId: keepId })
        .where(inArray(mealPlans.recipeId, removeIds));
      await tx
        .update(youtubeImportedVideos)
        .set({ recipeId: keepId })
        .where(inArray(youtubeImportedVideos.recipeId, removeIds));

      // Gộp an toàn các bảng có UNIQUE INDEX (userId, recipeId) / (bundleId, recipeId)
      const savedRows = await tx
        .select({ userId: savedRecipes.userId })
        .from(savedRecipes)
        .where(inArray(savedRecipes.recipeId, removeIds));
      if (savedRows.length > 0) {
        const uniqUsers = [...new Set(savedRows.map((s) => s.userId))];
        await tx
          .insert(savedRecipes)
          .values(uniqUsers.map((userId) => ({ userId, recipeId: keepId })))
          .onConflictDoNothing();
      }

      const bundleRows = await tx
        .select({
          bundleId: recipeBundleItems.bundleId,
          orderIndex: recipeBundleItems.orderIndex,
        })
        .from(recipeBundleItems)
        .where(inArray(recipeBundleItems.recipeId, removeIds));
      if (bundleRows.length > 0) {
        const seenBundles = new Set<number>();
        const toInsert: Array<{ bundleId: number; recipeId: number; orderIndex: number }> = [];
        for (const b of bundleRows) {
          if (seenBundles.has(b.bundleId)) continue;
          seenBundles.add(b.bundleId);
          toInsert.push({ bundleId: b.bundleId, recipeId: keepId, orderIndex: b.orderIndex });
        }
        await tx.insert(recipeBundleItems).values(toInsert).onConflictDoNothing();
      }

      const entRows = await tx
        .select({
          userId: userEntitlements.userId,
          grantedReason: userEntitlements.grantedReason,
        })
        .from(userEntitlements)
        .where(
          and(
            eq(userEntitlements.itemType, 'RECIPE'),
            inArray(userEntitlements.recipeId, removeIds)
          )
        );
      if (entRows.length > 0) {
        const existingKeepEnt = await tx
          .select({ userId: userEntitlements.userId })
          .from(userEntitlements)
          .where(
            and(
              eq(userEntitlements.itemType, 'RECIPE'),
              eq(userEntitlements.recipeId, keepId)
            )
          );
        const keepEntUsers = new Set(existingKeepEnt.map((e) => e.userId));
        for (const ent of entRows) {
          if (keepEntUsers.has(ent.userId)) continue;
          keepEntUsers.add(ent.userId);
          await tx
            .insert(userEntitlements)
            .values({
              userId: ent.userId,
              itemType: 'RECIPE',
              recipeId: keepId,
              grantedReason: ent.grantedReason,
            })
            .onConflictDoNothing();
        }
      }

      // Chuyển Cooksnap feedbacks không trùng (recipeId, userId)
      const fbRows = await tx
        .select({
          id: recipeCookedFeedbacks.id,
          userId: recipeCookedFeedbacks.userId,
        })
        .from(recipeCookedFeedbacks)
        .where(inArray(recipeCookedFeedbacks.recipeId, removeIds));
      if (fbRows.length > 0) {
        const existingKeepFb = await tx
          .select({ userId: recipeCookedFeedbacks.userId })
          .from(recipeCookedFeedbacks)
          .where(eq(recipeCookedFeedbacks.recipeId, keepId));
        const keepFbUsers = new Set(
          existingKeepFb.map((f) => f.userId).filter((u): u is number => u !== null)
        );
        for (const fb of fbRows) {
          if (fb.userId === null) {
            await tx
              .update(recipeCookedFeedbacks)
              .set({ recipeId: keepId })
              .where(eq(recipeCookedFeedbacks.id, fb.id));
          } else if (!keepFbUsers.has(fb.userId)) {
            keepFbUsers.add(fb.userId);
            await tx
              .update(recipeCookedFeedbacks)
              .set({ recipeId: keepId })
              .where(eq(recipeCookedFeedbacks.id, fb.id));
          }
        }
      }
    }

    const allRemoveIds = [
      ...plan.corruptRecipes.map((r) => r.id),
      ...plan.duplicateGroups.flatMap((g) => g.remove.map((r) => r.id)),
    ];

    if (allRemoveIds.length > 0) {
      await tx.delete(recipes).where(inArray(recipes.id, allRemoveIds));
    }

    // Sửa lỗi chính tả "Cábasa" -> "Cá basa" trên tên công thức & món ăn còn lại (giữ nguyên slug để không hỏng URL)
    const cabasaRecipes = await tx
      .select({ id: recipes.id, name: recipes.name })
      .from(recipes)
      .where(sql`${recipes.name} ILIKE '%Cábasa%'`);
    let typoFixedCount = 0;
    for (const cr of cabasaRecipes) {
      const fixedName = cr.name.replace(/Cábasa/gi, 'Cá basa');
      if (fixedName !== cr.name) {
        await tx
          .update(recipes)
          .set({ name: fixedName, updatedAt: new Date() })
          .where(eq(recipes.id, cr.id));
        typoFixedCount++;
      }
    }

    const cabasaDishes = await tx
      .select({ id: dishes.id, name: dishes.name })
      .from(dishes)
      .where(sql`${dishes.name} ILIKE '%Cábasa%'`);
    for (const cd of cabasaDishes) {
      const fixedName = cd.name.replace(/Cábasa/gi, 'Cá basa');
      if (fixedName !== cd.name) {
        await tx.update(dishes).set({ name: fixedName }).where(eq(dishes.id, cd.id));
        typoFixedCount++;
      }
    }

    // Xóa các bản ghi dishes mồ côi không còn công thức nào trỏ tới
    const removedDishCandidates = [
      ...new Set(
        [...plan.corruptRecipes, ...plan.duplicateGroups.flatMap((g) => g.remove)]
          .map((r) => r.dishId)
          .filter((d): d is number => d !== null)
      ),
    ];
    let orphanDishesRemoved = 0;
    if (removedDishCandidates.length > 0) {
      const deletedOrphans = await tx
        .delete(dishes)
        .where(
          and(
            inArray(dishes.id, removedDishCandidates),
            sql`NOT EXISTS (SELECT 1 FROM recipes r WHERE r.dish_id = ${dishes.id})`
          )
        )
        .returning({ id: dishes.id });
      orphanDishesRemoved = deletedOrphans.length;
    }

    const [{ cnt: remainingActiveCount }] = await tx
      .select({ cnt: sql<number>`count(*)::int` })
      .from(recipes)
      .where(ne(recipes.status, 'ARCHIVED'));

    return {
      scannedCount: plan.scannedCount,
      corruptRemoved: plan.corruptRecipes.length,
      duplicateGroupsMerged: plan.duplicateGroups.length,
      duplicateRowsRemoved: plan.duplicateRemoveCount,
      totalRemoved: allRemoveIds.length,
      orphanDishesRemoved,
      typoFixedCount,
      remainingActiveCount: Number(remainingActiveCount || 0),
      groups: plan.duplicateGroups.map((g) => ({
        role: g.role,
        keepId: g.keep.id,
        keepName: g.keep.name,
        keepSlug: g.keep.slug,
        removedIds: g.remove.map((r) => r.id),
        removedNames: g.remove.map((r) => r.name),
      })),
      corruptItems: plan.corruptRecipes.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        status: r.status,
      })),
    };
  });
}
