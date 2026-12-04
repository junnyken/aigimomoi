/**
 * Test Suite: Recipe Deduplication, Corrupt Title Guard, Harvester Fix & Dipping Sauce Filter (Offline-Runnable)
 * Chạy bằng lệnh:
 * node --experimental-transform-types --import ./src/scripts/register-paths.mjs src/scripts/test_recipe_deduplication.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalizeRecipeTitle,
  isCorruptRecipeTitle,
  planRecipeDeduplication,
  type RecipeDedupCandidate,
} from '../lib/recipes/deduplicate';
import { MockHeuristicProvider } from '../lib/ai/mockProvider';

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ PASS: ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${msg}`);
  }
}

function makeCandidate(
  overrides: Partial<RecipeDedupCandidate> & { id: number; name: string; slug: string }
): RecipeDedupCandidate {
  return {
    dishId: null,
    role: 'MAIN',
    status: 'PUBLISHED',
    provenance: 'AI_ASSISTED',
    caloriesPerServing: 200,
    isCookTested: false,
    isEditorialReviewed: true,
    revisionOfId: null,
    variantOfId: null,
    sourceAttribution: null,
    ...overrides,
  };
}

async function runTests() {
  console.log('=== KIỂM THỬ CHỐNG TRÙNG MÓN ĂN, LỌC LỖI AI & BỘ LỌC NƯỚC CHẤM ===\n');

  // 1. Corrupt AI title guard
  console.log('[1] Kiểm thử nhận diện tiêu đề bị cắt lỗi từ prompt AI:');
  assert(isCorruptRecipeTitle('CHI TIẾT CHUẨN ĐẦU BẾP:'), 'Nhận diện "CHI TIẾT CHUẨN ĐẦU BẾP:" là tiêu đề lỗi');
  assert(isCorruptRecipeTitle('YÊU CẦU BIÊN SOẠN CÔNG THỨC'), 'Nhận diện dòng header prompt AI là lỗi');
  assert(isCorruptRecipeTitle('  '), 'Nhận diện tên rỗng là lỗi');
  assert(!isCorruptRecipeTitle('Thịt ba chỉ kho tiêu đậm đà'), 'Không bắt nhầm tên món ăn thật');
  assert(!isCorruptRecipeTitle('Đậu bắp luộc chấm chao & kho quẹt'), 'Giữ nguyên món rau chấm chao hợp lệ');

  // 2. MockHeuristicProvider regex extraction bug fix
  console.log('\n[2] Kiểm thử MockHeuristicProvider trích xuất đúng tên món, không còn lỗi "CHI TIẾT CHUẨN ĐẦU BẾP:":');
  const mock = new MockHeuristicProvider();
  const mockChefPrompt = `YÊU CẦU BIÊN SOẠN CÔNG THỨC CHI TIẾT CHUẨN ĐẦU BẾP:
- Tên món ăn: Thịt ba chỉ kho măng tươi đậm đà
- Vai trò dự kiến: MAIN
- Vùng miền ẩm thực: Miền Bắc`;
  const mockChefRes = await mock.generateCompletion({ prompt: mockChefPrompt, jsonMode: true });
  const mockChefJson = JSON.parse(mockChefRes.text) as { name?: string };
  assert(
    mockChefJson.name === 'Thịt ba chỉ kho măng tươi đậm đà' && !isCorruptRecipeTitle(mockChefJson.name || ''),
    'Prompt soạn món lấy đúng "Thịt ba chỉ kho măng tươi đậm đà" thay vì dòng 1 "CHI TIẾT CHUẨN ĐẦU BẾP:"'
  );

  const mockSourcePrompt = `YÊU CẦU TRÍCH XUẤT & CHUẨN HÓA CÔNG THỨC CHI TIẾT TỪ NGUỒN KIẾN THỨC NẤU ĂN:
- Tên gợi ý / Tiêu đề gốc: Đậu bắp luộc chấm chao & kho quẹt
- Nguồn tham khảo: https://www.bachhoaxanh.com/`;
  const mockSourceRes = await mock.generateCompletion({ prompt: mockSourcePrompt, jsonMode: true });
  const mockSourceJson = JSON.parse(mockSourceRes.text) as { name?: string };
  assert(
    mockSourceJson.name === 'Đậu bắp luộc chấm chao & kho quẹt',
    'Prompt trích xuất lấy đúng tên món "Đậu bắp luộc chấm chao & kho quẹt"'
  );

  // 3. Canonicalization & planning deduplication
  console.log('\n[3] Kiểm thử gộp nhóm trùng lặp theo ngữ nghĩa/dishId và giữ đúng món chuẩn nhất:');
  assert(
    canonicalizeRecipeTitle('Đậu hũ nhồi thịt sốt cà chua đậm đà') ===
      canonicalizeRecipeTitle('Đậu phụ nhồi thịt sốt cà chua đậm đà'),
    'Chuẩn hóa trùng khớp "Đậu hũ" và "Đậu phụ" nhồi thịt sốt cà chua'
  );
  assert(
    canonicalizeRecipeTitle('Cải thìa xào nấm đông cô sốt dầu hào') ===
      canonicalizeRecipeTitle('Cải thìa sốt nấm đông cô dầu hào bóng mượt'),
    'Chuẩn hóa trùng khớp "Cải thìa xào nấm đông cô sốt dầu hào" & bản mượt'
  );
  assert(
    canonicalizeRecipeTitle('Canh bí đao nấu tôm tươi thanh nhiệt ít Calo') ===
      canonicalizeRecipeTitle('Canh bí đao nấu tôm tươi thanh nhiệt giảm cân'),
    'Chuẩn hóa trùng khớp 2 bản Canh bí đao nấu tôm tươi ít Calo / giảm cân'
  );
  assert(
    canonicalizeRecipeTitle('Cábasa kho tộ tiêu xanh miền Tây') ===
      canonicalizeRecipeTitle('Cá basa kho tộ tiêu xanh miền Tây'),
    'Chuẩn hóa xử lý lỗi chính tả "Cábasa" -> "Ca basa"'
  );

  const sampleRows: RecipeDedupCandidate[] = [
    // Corrupt AI rows
    makeCandidate({ id: 114, dishId: 75, name: 'CHI TIẾT CHUẨN ĐẦU BẾP:', slug: 'chi-tiet-chuan-dau-bep' }),
    makeCandidate({ id: 178, dishId: 75, name: 'CHI TIẾT CHUẨN ĐẦU BẾP:', slug: 'chi-tiet-chuan-dau-bep-860' }),
    // Same dish with random suffix clones
    makeCandidate({
      id: 106,
      dishId: 71,
      role: 'SIDE',
      name: 'Đậu bắp luộc chấm chao & kho quẹt chuẩn vị miền Nam',
      slug: 'dau-bap-luoc-cham-chao-kho-quet-chuan-vi-mien-nam',
    }),
    makeCandidate({
      id: 193,
      dishId: 71,
      role: 'SIDE',
      name: 'Đậu bắp luộc chấm chao & kho quẹt chuẩn vị miền Nam',
      slug: 'dau-bap-luoc-cham-chao-kho-quet-chuan-vi-mien-nam-175',
    }),
    // Different dishId & MANUAL vs AI_ASSISTED
    makeCandidate({
      id: 45,
      dishId: 18,
      name: 'Đậu hũ nhồi thịt sốt cà chua đậm đà',
      slug: 'dau-hu-nhoi-thit-sot-ca',
      provenance: 'MANUAL',
    }),
    makeCandidate({
      id: 100,
      dishId: 66,
      name: 'Đậu phụ nhồi thịt sốt cà chua đậm đà',
      slug: 'dau-phu-nhoi-thit-sot-ca-chua-dam-da',
      provenance: 'AI_ASSISTED',
    }),
    // Distinct dishes that MUST remain separate
    makeCandidate({
      id: 61,
      dishId: 34,
      name: 'Cá hồi áp chảo bông cải sốt chanh tỏi giàu Omega-3 (Fit Men Cook)',
      slug: 'ca-hoi-ap-chao-mang-tay-chanh-toi',
    }),
    makeCandidate({
      id: 101,
      dishId: 67,
      name: 'Cá hồi áp chảo măng tây bơ tỏi nhẹ bụng (Giảm cân)',
      slug: 'ca-hoi-ap-chao-mang-tay-bo-toi-nhe-bung-giam-can',
    }),
    makeCandidate({
      id: 33,
      dishId: 6,
      role: 'SOUP',
      name: 'Canh rau ngót thịt băm thanh mát',
      slug: 'canh-rau-ngot-thit-bam',
      provenance: 'MANUAL',
    }),
    makeCandidate({
      id: 151,
      dishId: 87,
      role: 'SOUP',
      name: 'Canh rau ngót nấu tôm tươi ngọt mát',
      slug: 'canh-rau-ngot-nau-tom-tuoi-ngot-mat',
    }),
    makeCandidate({
      id: 44,
      dishId: 17,
      name: 'Tôm sú rim mặn ngọt bóng bẩy đưa cơm',
      slug: 'tom-su-rim-man-ngot',
      provenance: 'MANUAL',
    }),
    makeCandidate({
      id: 80,
      dishId: 53,
      name: 'Tôm rim thịt ba chỉ mặn ngọt hao cơm đậm đà chuẩn vị miền Nam',
      slug: 'tom-rim-thit-ba-chi-man-ngot-hao-com-dam-da-chuan-vi-mien-nam',
    }),
    // Immutable / Revision / Variant records that MUST be ignored
    makeCandidate({
      id: 201,
      dishId: 71,
      role: 'SIDE',
      name: 'Đậu bắp luộc chấm chao & kho quẹt chuẩn vị miền Nam',
      slug: 'dau-bap-luoc-archived',
      status: 'ARCHIVED',
    }),
    makeCandidate({
      id: 202,
      dishId: 18,
      name: 'Đậu hũ nhồi thịt sốt cà chua đậm đà',
      slug: 'dau-hu-nhoi-thit-sot-ca-v2',
      status: 'DRAFT',
      revisionOfId: 45,
    }),
    makeCandidate({
      id: 203,
      dishId: 18,
      name: 'Đậu hũ nhồi thịt sốt cà chua miền Nam',
      slug: 'dau-hu-nhoi-thit-sot-ca-mien-nam',
      variantOfId: 45,
    }),
  ];

  const plan = planRecipeDeduplication(sampleRows);
  assert(
    plan.corruptRecipes.length === 2 && plan.duplicateGroups.length === 2 && plan.totalRemoveCount === 4,
    'Phát hiện đúng 2 công thức lỗi tên + 2 nhóm trùng (loại 4 bản ghi, bỏ qua ARCHIVED/revision/variant)'
  );
  const okGroup = plan.duplicateGroups.find((g) => g.keep.id === 106);
  const tofuGroup = plan.duplicateGroups.find((g) => g.keep.id === 45);
  assert(
    Boolean(okGroup && okGroup.remove.length === 1 && okGroup.remove[0].id === 193),
    'Ưu tiên giữ bản Đậu bắp luộc slug sạch (#106) và loại bản đuôi số (#193)'
  );
  assert(
    Boolean(tofuGroup && tofuGroup.remove.length === 1 && tofuGroup.remove[0].id === 100),
    'Ưu tiên giữ bản MANUAL (#45 Đậu hũ) và loại bản AI trùng (#100 Đậu phụ)'
  );
  assert(
    plan.skippedRevisionOrVariantCount === 2,
    'Giữ nguyên các bản sửa đổi (revisionOfId) và biến thể vùng miền (variantOfId)'
  );

  // 4. Static security & root-cause regression guards
  console.log('\n[4] Kiểm định tĩnh root-cause trên dailyHarvester, searchQueries & API /deduplicate:');
  const root = process.cwd();
  const harvesterSrc = fs.readFileSync(path.join(root, 'src/lib/ai/dailyHarvester.ts'), 'utf8');
  assert(
    harvesterSrc.includes("currentDefaultPublishMode: HarvestPublishMode = 'REVIEW_QUEUE'") &&
      !harvesterSrc.includes('Math.floor(100 + Math.random() * 900)') &&
      harvesterSrc.includes('draftRes.isFallback') &&
      harvesterSrc.includes('isCorruptRecipeTitle') &&
      !harvesterSrc.includes('Cábasa'),
    'dailyHarvester.ts mặc định REVIEW_QUEUE, bỏ sinh đuôi số trùng lặp, chặn lưu fallback & hết lỗi "Cábasa"'
  );

  const searchSrc = fs.readFileSync(path.join(root, 'src/lib/recipes/searchQueries.ts'), 'utf8');
  assert(
    !searchSrc.includes("'%kho quẹt%'") && searchSrc.includes('eq(recipes.role, params.role as MealRoleType)'),
    'searchQueries.ts lọc vai trò DIPPING_SAUCE chính xác theo cột role (không kéo nhầm Món rau/phụ)'
  );

  const dedupRouteSrc = fs.readFileSync(
    path.join(root, 'src/app/api/editor/recipes/deduplicate/route.ts'),
    'utf8'
  );
  assert(
    dedupRouteSrc.includes('isCrossSiteRequest') &&
      dedupRouteSrc.includes('getSessionUser') &&
      dedupRouteSrc.includes("user.role !== 'ADMIN'") &&
      dedupRouteSrc.includes('checkRateLimitShared') &&
      !dedupRouteSrc.includes('String(error)'),
    'API /api/editor/recipes/deduplicate đủ chốt CSRF, ADMIN-only, Rate Limit và không lộ raw error'
  );

  console.log(`\n=== KẾT QUẢ: ${passed}/${passed + failed} PASS (${failed} FAIL) ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal error in test_recipe_deduplication:', err);
  process.exit(1);
});
