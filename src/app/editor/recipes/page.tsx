'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Plus,
  Search,
  BookOpen,
  Clock,
  Users,
  ChefHat,
  ArrowLeft,
  Filter,
  CheckCircle2,
  FileEdit,
  Trash2,
  Tag,
  ShieldCheck,
  Sparkles,
  Flame,
  Flag,
  BarChart3,
  UserPlus,
  Award,
  AlertCircle,
  Loader2,
  Layers,
} from 'lucide-react';
import { AiDraftModal } from '@/components/editor/AiDraftModal';
import { AdminTopNav } from '@/components/editor/AdminTopNav';
import { DailyHarvesterPanel } from '@/components/editor/DailyHarvesterPanel';
import { YoutubeLearningPanel } from '@/components/editor/YoutubeLearningPanel';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

interface Recipe {
  id: number;
  slug: string;
  name: string;
  shortDescription: string;
  role: 'MAIN' | 'SOUP' | 'SIDE' | 'DIPPING_SAUCE' | 'ONE_DISH_MEAL' | 'DESSERT' | 'BEVERAGE';
  status: 'DRAFT' | 'SUBMITTED' | 'PUBLISHED' | 'NEEDS_CHANGES' | 'ARCHIVED';
  baseServings: number;
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  difficulty: string;
  caloriesPerServing: number | null;
  isEditorialReviewed?: boolean;
  isCookTested?: boolean;
  isNutritionVerified?: boolean;
  dish?: { id: number; name: string };
  author?: { displayName: string; email: string };
  tags?: Array<{ taxonomy: { id: number; name: string; type: string } }>;
  createdAt: string;
  versionNumber?: number;
  revisionOfId?: number | null;
  provenance?: string;
}

const ROLE_LABELS: Record<string, { label: string; color: string }> = {
  MAIN: { label: 'Món chính (Mặn)', color: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  SOUP: { label: 'Món canh', color: 'bg-blue-50 text-blue-800 border-blue-200' },
  SIDE: { label: 'Món phụ / Rau', color: 'bg-amber-50 text-amber-800 border-amber-200' },
  DIPPING_SAUCE: { label: 'Nước chấm / Sốt', color: 'bg-orange-50 text-orange-800 border-orange-200' },
  ONE_DISH_MEAL: { label: 'Món ăn một đĩa', color: 'bg-purple-50 text-purple-800 border-purple-200' },
  DESSERT: { label: 'Tráng miệng', color: 'bg-pink-50 text-pink-800 border-pink-200' },
  BEVERAGE: { label: 'Đồ uống', color: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
};

const STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  DRAFT: { label: 'Bản nháp', badge: 'bg-stone-100 text-stone-700 border-stone-200' },
  SUBMITTED: { label: 'Chờ duyệt', badge: 'bg-amber-100 text-amber-800 border-amber-200' },
  PUBLISHED: { label: 'Đã xuất bản', badge: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  NEEDS_CHANGES: { label: 'Cần sửa đổi', badge: 'bg-orange-100 text-orange-800 border-orange-200' },
  ARCHIVED: { label: 'Lưu trữ', badge: 'bg-stone-200 text-stone-500 border-stone-300' },
};

interface DedupPlanPreview {
  scannedCount: number;
  skippedRevisionOrVariantCount: number;
  duplicateGroupsCount: number;
  duplicateRemoveCount: number;
  corruptCount: number;
  totalRemoveCount: number;
  projectedRemainingCount: number;
  corruptRecipes: Array<{ id: number; name: string; slug: string; role: string; status: string }>;
  duplicateGroups: Array<{
    key: string;
    role: string;
    keep: { id: number; name: string; slug: string; status: string; provenance: string };
    removeCount: number;
    remove: Array<{ id: number; name: string; slug: string; status: string }>;
  }>;
}

interface DedupExecutionSummary {
  scannedCount: number;
  corruptRemoved: number;
  duplicateGroupsMerged: number;
  duplicateRowsRemoved: number;
  totalRemoved: number;
  orphanDishesRemoved: number;
  typoFixedCount: number;
  remainingActiveCount: number;
}

export default function EditorRecipesPage() {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedRole, setSelectedRole] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [pendingDeleteRecipe, setPendingDeleteRecipe] = useState<{ id: number; name: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchRecipes = async () => {
    try {
      setLoading(true);
      const url = new URL('/api/recipes', window.location.origin);
      if (searchTerm) url.searchParams.set('q', searchTerm);
      if (selectedRole !== 'ALL') url.searchParams.set('role', selectedRole);
      if (selectedStatus !== 'ALL') url.searchParams.set('status', selectedStatus);

      const res = await fetch(url.toString());
      if (res.ok) {
        const data = await res.json();
        setRecipes(data.recipes || []);
      }
    } catch (e) {
      console.error('Error fetching recipes:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecipes();
    }, 250);
    return () => clearTimeout(timer);
  }, [searchTerm, selectedRole, selectedStatus]);

  const handleDelete = (id: number, name: string) => {
    setPendingDeleteRecipe({ id, name });
  };

  const executeDeleteRecipe = async () => {
    if (!pendingDeleteRecipe) return;
    const { id } = pendingDeleteRecipe;
    try {
      setActionError(null);
      setDeletingId(id);
      const res = await fetch(`/api/recipes/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setRecipes((prev) => prev.filter((r) => r.id !== id));
      } else {
        const data = await res.json();
        setActionError(data.error || 'Không thể xóa công thức.');
      }
    } catch {
      setActionError('Đã xảy ra lỗi khi kết nối máy chủ.');
    } finally {
      setDeletingId(null);
      setPendingDeleteRecipe(null);
    }
  };

  const [calculatingNutId, setCalculatingNutId] = useState<number | null>(null);
  const [calculatingAllNut, setCalculatingAllNut] = useState(false);

  const handleCalculateNutrition = async (id: number) => {
    try {
      setActionError(null);
      setCalculatingNutId(id);
      const res = await fetch(`/api/recipes/${id}/nutrition`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.nutrition?.perServing) {
        setRecipes((prev) =>
          prev.map((r) =>
            r.id === id
              ? {
                  ...r,
                  caloriesPerServing: data.nutrition.perServing.calories,
                  isNutritionVerified: data.nutrition.isVerified,
                }
              : r
          )
        );
      } else {
        setActionError(data.error || 'Không thể tính toán dinh dưỡng cho công thức này.');
      }
    } catch {
      setActionError('Lỗi kết nối khi tính toán dinh dưỡng.');
    } finally {
      setCalculatingNutId(null);
    }
  };

  const handleCalculateAllNutrition = async () => {
    if (recipes.length === 0) return;
    try {
      setCalculatingAllNut(true);
      for (const r of recipes) {
        await fetch(`/api/recipes/${r.id}/nutrition`, { method: 'POST' }).catch(() => null);
      }
      await fetchRecipes();
    } finally {
      setCalculatingAllNut(false);
    }
  };

  const [togglingBadgeKey, setTogglingBadgeKey] = useState<string | null>(null);
  const [dedupScanning, setDedupScanning] = useState(false);
  const [dedupExecuting, setDedupExecuting] = useState(false);
  const [dedupPlan, setDedupPlan] = useState<DedupPlanPreview | null>(null);
  const [dedupResult, setDedupResult] = useState<DedupExecutionSummary | null>(null);

  const handleScanDuplicates = async () => {
    try {
      setActionError(null);
      setDedupResult(null);
      setDedupScanning(true);
      const res = await fetch('/api/editor/recipes/deduplicate');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.plan) {
        setDedupPlan(data.plan);
      } else {
        setActionError(data.error || 'Không thể quét danh sách món trùng.');
      }
    } catch {
      setActionError('Lỗi kết nối khi quét công thức trùng lặp.');
    } finally {
      setDedupScanning(false);
    }
  };

  const handleExecuteDeduplication = async () => {
    try {
      setActionError(null);
      setDedupExecuting(true);
      const res = await fetch('/api/editor/recipes/deduplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.result) {
        setDedupResult(data.result);
        setDedupPlan(null);
        await fetchRecipes();
      } else {
        setActionError(data.error || 'Không thể xóa công thức trùng lặp lúc này.');
      }
    } catch {
      setActionError('Lỗi kết nối khi dọn dẹp công thức trùng lặp.');
    } finally {
      setDedupExecuting(false);
    }
  };

  const handleToggleBadge = async (
    id: number,
    field: 'isEditorialReviewed' | 'isCookTested' | 'isNutritionVerified',
    currentVal: boolean
  ) => {
    const key = `${id}-${field}`;
    try {
      setActionError(null);
      setTogglingBadgeKey(key);
      const res = await fetch(`/api/editor/recipes/${id}/quick-badges`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: !currentVal }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.recipe) {
          setRecipes((prev) =>
            prev.map((r) =>
              r.id === id
                ? {
                    ...r,
                    isEditorialReviewed: data.recipe.isEditorialReviewed,
                    isCookTested: data.recipe.isCookTested,
                    isNutritionVerified: data.recipe.isNutritionVerified,
                  }
                : r
            )
          );
        }
      }
    } catch {
      setActionError('Không thể cập nhật huy hiệu kiểm định.');
    } finally {
      setTogglingBadgeKey(null);
    }
  };

  const draftCount = recipes.filter((r) => r.status === 'DRAFT').length;
  const submittedCount = recipes.filter((r) => r.status === 'SUBMITTED').length;
  const publishedCount = recipes.filter((r) => r.status === 'PUBLISHED').length;
  const nutritionVerifiedCount = recipes.filter((r) => r.caloriesPerServing !== null).length;

  return (
    <div className="min-h-screen bg-[#FAF7F0] text-[#2D2A26] pb-16">
      <AdminTopNav
        title="Kho Bài Viết & Công Thức (CMS)"
        subtitle="Quản lý bài viết, tạo bằng AI, duyệt chất lượng và đồng bộ Calo Viện Dinh Dưỡng"
        rightActions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsAiModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-amber-500 to-orange-600 text-white text-xs font-semibold rounded-xl hover:from-amber-600 hover:to-orange-700 transition-all shadow-xs cursor-pointer"
              title="Nhập công thức từ Link Web ẩm thực, tạo hàng loạt hoặc soạn bằng AI"
            >
              <Sparkles className="w-4 h-4 text-amber-200" />
              <span>Nhập từ Web / Tạo bằng AI</span>
            </button>
            <Link
              href="/editor/recipes/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3F6240] text-white text-xs font-semibold rounded-xl hover:bg-[#324f33] transition-all shadow-xs"
            >
              <Plus className="w-4 h-4" />
              Soạn công thức mới
            </Link>
          </div>
        }
      />

      <main className="w-full mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {actionError && (
          <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs sm:text-sm font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs underline font-bold cursor-pointer"
            >
              Đóng
            </button>
          </div>
        )}
        {/* Quick Admin Modules Spotlight Banner */}
        <div className="bg-gradient-to-r from-[#2D482E] via-[#3F6240] to-[#4E7550] rounded-2xl p-4 sm:p-5 text-white shadow-sm flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 text-emerald-100 text-[11px] font-bold">
              ✨ TRUNG TÂM QUẢN TRỊ TOÀN DIỆN ĂN GÌ MOM
            </div>
            <h2 className="text-base sm:text-lg font-extrabold">
              Quản lý Tài khoản, Tạo Nick trực tiếp & Bảng Thống Kê Số Liệu Toàn Hệ Thống
            </h2>
            <p className="text-xs text-emerald-100/90">
              Cấp quyền Admin/Editor/Cook không cần đợi OTP, đặt lại mật khẩu, xem biểu đồ Dinh dưỡng FCT và Nhật ký AI Quét món ăn thời gian thực.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href="/editor/users"
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white text-[#2D482E] hover:bg-emerald-50 text-xs font-extrabold rounded-xl shadow-xs transition-all"
            >
              <UserPlus className="w-4 h-4 text-[#B75B35]" />
              Quản lý & Tạo Tài Khoản
            </Link>
            <Link
              href="/editor/dashboard"
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-400 text-stone-950 hover:bg-amber-300 text-xs font-extrabold rounded-xl shadow-xs transition-all"
            >
              <BarChart3 className="w-4 h-4" />
              Bảng Thống Kê & Dữ Liệu
            </Link>
          </div>
        </div>

        {/* Bộ Thu Thập Món Ngon Mỗi Ngày (Phương án 3: Auto Harvester + 4-Stage Food & Quality Gate) */}
        <DailyHarvesterPanel onHarvestCompleted={fetchRecipes} />

        {/* Trình học công thức theo lộ trình từ Kênh YouTube Ẩm thực */}
        <YoutubeLearningPanel onImportCompleted={fetchRecipes} />

        {/* Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-white p-4 rounded-2xl border border-[#EADBC8] shadow-xs">
            <p className="text-xs font-medium text-[#7C6A59]">Tổng công thức</p>
            <p className="text-2xl font-bold text-[#3F6240] mt-1">{recipes.length}</p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-[#EADBC8] shadow-xs">
            <p className="text-xs font-medium text-[#7C6A59]">Bản nháp (Draft)</p>
            <p className="text-2xl font-bold text-[#5C4A3A] mt-1">{draftCount}</p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-[#EADBC8] shadow-xs">
            <p className="text-xs font-medium text-[#7C6A59]">Chờ duyệt (Submitted)</p>
            <p className="text-2xl font-bold text-amber-700 mt-1">{submittedCount}</p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-[#EADBC8] shadow-xs">
            <p className="text-xs font-medium text-[#7C6A59]">Đã xuất bản (Live)</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1">{publishedCount}</p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-[#EADBC8] shadow-xs col-span-2 sm:col-span-1 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-[#7C6A59] flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-amber-500" />
                Đã tính Calo FCT
              </p>
              <p className="text-2xl font-bold text-amber-700 mt-1">
                {nutritionVerifiedCount}/{recipes.length}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCalculateAllNutrition}
              disabled={calculatingAllNut || recipes.length === 0}
              className="mt-2 w-full px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              {calculatingAllNut ? 'Đang tính tất cả...' : '⚡ Đồng bộ toàn bộ'}
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="bg-white p-4 rounded-2xl border border-[#EADBC8] shadow-xs space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#7C6A59]" />
              <input
                type="text"
                placeholder="Tìm công thức theo tên hoặc món ăn..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-[#FAF7F0] border border-[#EADBC8] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#3F6240] focus:bg-white transition-all placeholder:text-[#9C8B7A]"
              />
            </div>

            <div className="flex gap-2">
              <select
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                className="px-3 py-2 bg-[#FAF7F0] border border-[#EADBC8] rounded-xl text-xs font-medium text-[#5C4A3A] focus:outline-none focus:ring-2 focus:ring-[#3F6240]"
              >
                <option value="ALL">Mọi vai trò</option>
                <option value="MAIN">Món chính (Mặn)</option>
                <option value="SOUP">Món canh</option>
                <option value="SIDE">Món phụ / Rau</option>
                <option value="DIPPING_SAUCE">Nước chấm / Sốt</option>
                <option value="ONE_DISH_MEAL">Món một đĩa</option>
                <option value="DESSERT">Tráng miệng</option>
                <option value="BEVERAGE">Đồ uống</option>
              </select>

              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="px-3 py-2 bg-[#FAF7F0] border border-[#EADBC8] rounded-xl text-xs font-medium text-[#5C4A3A] focus:outline-none focus:ring-2 focus:ring-[#3F6240]"
              >
                <option value="ALL">Mọi trạng thái</option>
                <option value="DRAFT">Bản nháp</option>
                <option value="SUBMITTED">Chờ duyệt</option>
                <option value="PUBLISHED">Đã xuất bản</option>
                <option value="NEEDS_CHANGES">Cần sửa đổi</option>
                <option value="ARCHIVED">Phiên bản lưu trữ</option>
              </select>

              <button
                type="button"
                onClick={handleScanDuplicates}
                disabled={dedupScanning || dedupExecuting}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold transition-all cursor-pointer disabled:opacity-60 shrink-0"
                title="Quét và dọn dẹp các công thức bị trùng lặp hoặc lỗi tiêu đề AI (chỉ ADMIN)"
              >
                {dedupScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Layers className="w-3.5 h-3.5" />
                )}
                <span>{dedupScanning ? 'Đang quét...' : 'Quét & Lọc món trùng'}</span>
              </button>
            </div>
          </div>

          {dedupPlan && (
            <div className="p-4 rounded-2xl bg-rose-50/70 border border-rose-200 space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="font-extrabold text-rose-950 text-sm">
                    {dedupPlan.totalRemoveCount > 0
                      ? `Phát hiện ${dedupPlan.totalRemoveCount} công thức trùng / lỗi tiêu đề trên tổng ${dedupPlan.scannedCount} bài`
                      : `Kho công thức sạch sẽ (${dedupPlan.scannedCount} bài duy nhất, 0 trùng lặp)`}
                  </p>
                  <p className="text-[#5C4A3A] mt-0.5">
                    {dedupPlan.duplicateGroupsCount} nhóm món trùng ({dedupPlan.duplicateRemoveCount} bản dư) · {dedupPlan.corruptCount} bài lỗi tiêu đề · Sau khi dọn còn {dedupPlan.projectedRemainingCount} công thức duy nhất.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {dedupPlan.totalRemoveCount > 0 && (
                    <button
                      type="button"
                      onClick={handleExecuteDeduplication}
                      disabled={dedupExecuting}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-xs cursor-pointer disabled:opacity-60"
                    >
                      {dedupExecuting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {dedupExecuting
                          ? 'Đang loại bỏ...'
                          : `Loại bỏ ngay ${dedupPlan.totalRemoveCount} món trùng`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDedupPlan(null)}
                    className="px-3 py-2 rounded-xl bg-white border border-stone-200 text-stone-700 font-semibold hover:bg-stone-50 cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </div>

              {dedupPlan.totalRemoveCount > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                  {dedupPlan.corruptRecipes.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-white border border-rose-200">
                      <p className="font-bold text-rose-800">
                        Lỗi tiêu đề AI ({dedupPlan.corruptRecipes.length} bài — xóa hoàn toàn)
                      </p>
                      <p className="text-[11px] text-stone-600 mt-0.5">
                        IDs: {dedupPlan.corruptRecipes.map((r) => `#${r.id} "${r.name}"`).join(', ')}
                      </p>
                    </div>
                  )}
                  {dedupPlan.duplicateGroups.map((g) => (
                    <div key={g.key} className="p-2.5 rounded-xl bg-white border border-rose-200">
                      <p className="font-bold text-emerald-800">
                        Giữ #{g.keep.id} — {g.keep.name} ({g.role})
                      </p>
                      <p className="text-[11px] text-rose-700 mt-0.5">
                        Loại {g.removeCount} bản: {g.remove.map((r) => `#${r.id}`).join(', ')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {dedupResult && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  <strong>Đã dọn sạch {dedupResult.totalRemoved} công thức</strong> ({dedupResult.duplicateRowsRemoved} bản trùng trong {dedupResult.duplicateGroupsMerged} nhóm + {dedupResult.corruptRemoved} bài lỗi tên), sửa {dedupResult.typoFixedCount} lỗi chính tả, dọn {dedupResult.orphanDishesRemoved} món gốc thừa. Kho hiện còn <strong>{dedupResult.remainingActiveCount}</strong> công thức duy nhất!
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDedupResult(null)}
                className="text-emerald-800 font-bold underline cursor-pointer"
              >
                Đóng
              </button>
            </div>
          )}
        </div>

        {/* Recipe Cards List */}
        {loading ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-[#EADBC8]">
            <p className="text-sm text-[#7C6A59]">Đang tải danh sách công thức...</p>
          </div>
        ) : recipes.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-[#EADBC8] space-y-4">
            <BookOpen className="w-12 h-12 text-[#9C8B7A] mx-auto opacity-50" />
            <div className="space-y-1">
              <h3 className="font-semibold text-[#3F6240]">Chưa có công thức nào phù hợp</h3>
              <p className="text-xs text-[#7C6A59]">
                Bắt đầu bằng việc bấm &ldquo;Soạn công thức mới&rdquo; để đưa món ngon cơm nhà vào hệ thống.
              </p>
            </div>
            <Link
              href="/editor/recipes/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3F6240] text-white text-xs font-semibold rounded-xl hover:bg-[#324f33] transition-all"
            >
              <Plus className="w-4 h-4" />
              Soạn công thức ngay
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {recipes.map((recipe) => {
              const roleMeta = ROLE_LABELS[recipe.role] || {
                label: recipe.role,
                color: 'bg-stone-50 text-stone-700 border-stone-200',
              };
              const statusMeta = STATUS_LABELS[recipe.status] || {
                label: recipe.status,
                badge: 'bg-stone-100 text-stone-700 border-stone-200',
              };

              return (
                <div
                  key={recipe.id}
                  className="bg-white rounded-2xl border border-[#EADBC8] p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md border ${roleMeta.color}`}
                          >
                            {roleMeta.label}
                          </span>
                          {recipe.provenance === 'AI_ASSISTED' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                              <Sparkles className="w-3 h-3 text-amber-600" />
                              <span>AI Assistant</span>
                            </span>
                          )}
                        </div>
                        <h2 className="text-base font-bold text-[#2D2A26] line-clamp-1 hover:text-[#3F6240] transition-colors">
                          {recipe.name}
                          {recipe.versionNumber && recipe.versionNumber > 1 && (
                            <span className="ml-2 align-middle text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#3F6240]/10 text-[#3F6240]">
                              v{recipe.versionNumber}
                            </span>
                          )}
                        </h2>
                      </div>
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-full border shrink-0 ${statusMeta.badge}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <p className="text-xs text-[#5C4A3A] line-clamp-2 leading-relaxed">
                      {recipe.shortDescription}
                    </p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-[#7C6A59] pt-1 border-t border-[#F3E9DD]">
                      <span className="flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-[#B75B35]" />
                        {recipe.baseServings} người
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-[#3F6240]" />
                        {recipe.prepTimeMinutes + recipe.cookTimeMinutes} phút
                      </span>
                      <span className="text-[11px] font-medium px-1.5 py-0.5 bg-[#FAF7F0] rounded text-[#5C4A3A]">
                        {recipe.difficulty}
                      </span>
                      {recipe.caloriesPerServing !== null && recipe.caloriesPerServing > 0 ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200">
                          <Flame className="w-3 h-3 text-amber-500" />
                          ~{recipe.caloriesPerServing} kcal/phần
                        </span>
                      ) : (
                        <span className="text-[11px] text-stone-400 italic">Chưa tính Calo</span>
                      )}
                    </div>

                    {/* Taxonomy Tags */}
                    {recipe.tags && recipe.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {recipe.tags.slice(0, 4).map((t, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-0.5 text-[10px] font-medium px-2 py-0.5 bg-[#F3E9DD]/60 text-[#5C4A3A] rounded-md"
                          >
                            <Tag className="w-2.5 h-2.5 opacity-60" />
                            {t.taxonomy.name}
                          </span>
                        ))}
                        {recipe.tags.length > 4 && (
                          <span className="text-[10px] text-[#9C8B7A] self-center">
                            +{recipe.tags.length - 4}
                          </span>
                        )}
                      </div>
                    )}
                    {/* Quick Verification Badge Toggles */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#F3E9DD]">
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleBadge(recipe.id, 'isEditorialReviewed', Boolean(recipe.isEditorialReviewed))
                        }
                        disabled={togglingBadgeKey === `${recipe.id}-isEditorialReviewed`}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                          recipe.isEditorialReviewed
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-stone-50 text-stone-500 border-stone-200 hover:bg-stone-100'
                        }`}
                        title="Bật/tắt Huy hiệu Đã duyệt Biên tập"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {recipe.isEditorialReviewed ? '✓ Đã duyệt BTV' : '+ Duyệt BTV'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleToggleBadge(recipe.id, 'isCookTested', Boolean(recipe.isCookTested))
                        }
                        disabled={togglingBadgeKey === `${recipe.id}-isCookTested`}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                          recipe.isCookTested
                            ? 'bg-blue-50 text-blue-800 border-blue-300'
                            : 'bg-stone-50 text-stone-500 border-stone-200 hover:bg-stone-100'
                        }`}
                        title="Bật/tắt Huy hiệu Đã nấu thử thực tế"
                      >
                        <Award className="w-3 h-3" />
                        {recipe.isCookTested ? '✓ Đã nấu thử' : '+ Đã nấu thử'}
                      </button>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-3 border-t border-[#F3E9DD]">
                    <span className="text-[11px] text-[#9C8B7A]">
                      ID: #{recipe.id} · {new Date(recipe.createdAt).toLocaleDateString('vi-VN')}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCalculateNutrition(recipe.id)}
                        disabled={calculatingNutId === recipe.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold rounded-lg border border-amber-200 transition-colors cursor-pointer disabled:opacity-50"
                        title="Tính chuẩn Dinh dưỡng theo Bảng Thành phần Thực phẩm Viện Dinh Dưỡng"
                      >
                        <Flame className="w-3 h-3 text-amber-600" />
                        {calculatingNutId === recipe.id ? 'Đang tính...' : 'Tính Calo FCT'}
                      </button>
                      {recipe.status === 'DRAFT' && (
                        <button
                          onClick={() => handleDelete(recipe.id, recipe.name)}
                          disabled={deletingId === recipe.id}
                          className="p-1.5 text-[#9C8B7A] hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors"
                          title="Xóa bản nháp"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      <Link
                        href={`/editor/recipes/${recipe.id}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#FAF7F0] hover:bg-[#F3E9DD] text-[#3F6240] text-xs font-semibold rounded-lg border border-[#EADBC8] transition-colors"
                      >
                        <FileEdit className="w-3.5 h-3.5" />
                        Chỉnh sửa
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* AI Authoring Draft Modal */}
      <AiDraftModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        onBatchSaved={fetchRecipes}
      />

      <ConfirmDialog
        open={pendingDeleteRecipe !== null}
        title="Xóa bản nháp công thức?"
        description={
          pendingDeleteRecipe
            ? `Bạn có chắc chắn muốn xóa bản nháp "${pendingDeleteRecipe.name}"? Thao tác này không thể hoàn tác.`
            : ''
        }
        confirmLabel="Xóa bản nháp"
        loading={pendingDeleteRecipe !== null && deletingId === pendingDeleteRecipe.id}
        onConfirm={executeDeleteRecipe}
        onCancel={() => setPendingDeleteRecipe(null)}
      />
    </div>
  );
}
