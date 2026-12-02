'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Flame,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';

import type { AiRecipeRole } from '@/lib/ai/recipeDraftGenerator';

type YoutubeRole = AiRecipeRole;

interface WatchedYoutubeChannel {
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

interface RecentYoutubeImport {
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

interface ScanResultSummary {
  scannedChannels: number;
  createdRecipes: Array<{
    recipeId: number;
    slug: string;
    name: string;
    role: string;
    videoId: string;
    channelName: string;
    extractMethod: string;
  }>;
  skippedVideos: Array<{ videoId: string; title: string; reason: string }>;
  errors: string[];
}

interface YoutubeLearningPanelProps {
  onImportCompleted?: () => void;
}

function roleLabelVi(role: string): string {
  switch (role) {
    case 'SOUP':
      return 'Món canh';
    case 'SIDE':
      return 'Món rau/xào';
    case 'DIPPING_SAUCE':
      return 'Nước chấm / Sốt';
    case 'ONE_DISH_MEAL':
      return 'Một đĩa';
    case 'DESSERT':
      return 'Tráng miệng';
    case 'BEVERAGE':
      return 'Đồ uống';
    default:
      return 'Món mặn';
  }
}

function methodLabelVi(method: string): string {
  switch (method) {
    case 'GEMINI_VIDEO':
      return 'Gemini Xem Video';
    case 'GEMINI_SOCIAL_VIDEO':
      return 'Facebook + Gemini Video';
    case 'GEMINI_RESOLVER_VIDEO':
      return 'Resolver + Gemini Video';
    case 'GEMINI_UPLOAD_VIDEO':
      return 'Video Upload (Gemini)';
    case 'DESCRIPTION':
      return 'Mô tả & Mục lục';
    default:
      return 'Phụ đề YouTube';
  }
}

export function YoutubeLearningPanel({ onImportCompleted }: YoutubeLearningPanelProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [channels, setChannels] = useState<WatchedYoutubeChannel[]>([]);
  const [recentImports, setRecentImports] = useState<RecentYoutubeImport[]>([]);
  const [geminiAvailable, setGeminiAvailable] = useState(false);

  // Add channel form
  const [channelUrl, setChannelUrl] = useState('');
  const [defaultRole, setDefaultRole] = useState<YoutubeRole>('MAIN');
  const [defaultRegion, setDefaultRegion] = useState('Toàn quốc');
  const [styleNotes, setStyleNotes] = useState('');
  const [adding, setAdding] = useState(false);

  // Actions state
  const [scanningId, setScanningId] = useState<number | 'ALL' | null>(null);
  const [maxItems, setMaxItems] = useState<number>(3);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [scanResult, setScanResult] = useState<ScanResultSummary | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const res = await fetch('/api/editor/youtube-channels');
      if (res.ok) {
        const data = await res.json();
        setChannels(data.channels || []);
        setRecentImports(data.recentImports || []);
        setGeminiAvailable(Boolean(data.geminiVideoFallbackAvailable));
      }
    } catch {
      // ignore initial load errors gracefully
    }
  };

  useEffect(() => {
    let active = true;
    fetch('/api/editor/youtube-channels')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setChannels(data.channels || []);
        setRecentImports(data.recentImports || []);
        setGeminiAvailable(Boolean(data.geminiVideoFallbackAvailable));
      })
      .catch(() => {
        // ignore initial load errors gracefully
      });
    return () => {
      active = false;
    };
  }, []);

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedbackMsg(null);

    if (!channelUrl.trim()) {
      setErrorMsg('Vui lòng dán đường dẫn kênh YouTube (@tenkenh, /channel/UC...) hoặc link 1 video của kênh.');
      return;
    }

    setAdding(true);
    try {
      const res = await fetch('/api/editor/youtube-channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelUrl: channelUrl.trim(),
          defaultRole,
          defaultRegion,
          styleNotes: styleNotes.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể thêm kênh YouTube.');
      }

      setChannelUrl('');
      setStyleNotes('');
      setFeedbackMsg(
        data.alreadyExists
          ? `Kênh "${data.channel?.channelName || ''}" đã có sẵn trong danh sách theo dõi.`
          : `Đã thêm kênh "${data.channel?.channelName || ''}" vào danh sách học hỏi!`
      );
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi thêm kênh YouTube.');
    } finally {
      setAdding(false);
    }
  };

  const handleToggleActive = async (ch: WatchedYoutubeChannel) => {
    setTogglingId(ch.id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/editor/youtube-channels/${ch.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !ch.isActive }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Không thể cập nhật trạng thái kênh.');
      }
      setChannels((prev) =>
        prev.map((item) => (item.id === ch.id ? { ...item, isActive: !ch.isActive } : item))
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi cập nhật kênh.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async (id: number) => {
    setDeletingId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/editor/youtube-channels/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Không thể xóa kênh YouTube.');
      }
      setConfirmDeleteId(null);
      setChannels((prev) => prev.filter((item) => item.id !== id));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi xóa kênh YouTube.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleScan = async (channelDbId?: number) => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    setScanResult(null);
    setScanningId(channelDbId ?? 'ALL');

    try {
      const res = await fetch('/api/editor/youtube-channels/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelDbId,
          maxItems,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể quét video mới từ kênh YouTube.');
      }
      setScanResult(data.result || null);
      setIsExpanded(true);
      await loadData();
      if (data.result?.createdRecipes?.length > 0 && onImportCompleted) {
        onImportCompleted();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi quét video từ kênh YouTube.');
    } finally {
      setScanningId(null);
    }
  };

  const activeCount = channels.filter((c) => c.isActive).length;
  const importedTotal = channels.reduce((sum, c) => sum + c.importedCount, 0);

  return (
    <section className="bg-white rounded-2xl border border-[#EADBC8] shadow-xs overflow-hidden">
      {/* Header Bar */}
      <div className="p-4 sm:p-5 bg-gradient-to-r from-[#FFF5F5] via-[#FFF9F2] to-[#FAF7F0] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-bold border border-rose-200">
              <Video className="w-3.5 h-3.5 text-rose-600" />
              HỌC TỪ KÊNH YOUTUBE ẨM THỰC
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
              {activeCount} kênh đang bật · {importedTotal} công thức đã học
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                geminiAvailable
                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                  : 'bg-stone-100 text-stone-600 border-stone-200'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              {geminiAvailable ? 'Phụ đề VN + Gemini AI Xem Video' : 'Chế độ Phụ đề VN & Mô tả'}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-[#2D2A26]">
            Theo Dõi Kênh YouTube Bếp Việt & Tự Động Học Lộ Trình Nấu
          </h3>
          <p className="text-xs text-[#6B5A48]">
            Lưu các kênh ẩm thực yêu thích → Quét video mới 1 chạm → Bắt lời nói/phụ đề tiếng Việt & biên soạn lại thành Bản nháp (DRAFT) chuẩn Ăn Gì Mom.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleScan(undefined)}
            disabled={scanningId !== null || activeCount === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50"
          >
            {scanningId === 'ALL' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span>{scanningId === 'ALL' ? 'Đang quét kênh...' : 'Quét video mới'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white hover:bg-[#FAF7F0] text-[#5C4A3A] text-xs font-bold border border-[#EADBC8] transition-colors cursor-pointer"
          >
            {isExpanded ? (
              <>
                <ChevronUp className="w-4 h-4" /> Thu gọn
              </>
            ) : (
              <>
                <ChevronDown className="w-4 h-4" /> Quản lý kênh ({channels.length})
              </>
            )}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="p-4 sm:p-5 border-t border-[#EADBC8] space-y-5">
          {/* Gate P4 Invariant Info */}
          <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 text-amber-900 text-xs flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              <strong>Chuẩn bản quyền & Gate P4:</strong> Hệ thống học kỹ thuật chế biến đúng trình tự video rồi tự biên soạn lại bằng văn phong Bếp Mom, lọc trùng theo <code>videoId</code> và <strong>chỉ lưu Bản nháp (DRAFT)</strong> để Biên tập viên kiểm duyệt trước khi xuất bản.
            </span>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {feedbackMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
          )}

          {/* Scan Result Summary */}
          {scanResult && (
            <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Hoàn tất quét {scanResult.scannedChannels} kênh: Đã tạo {scanResult.createdRecipes.length} bản nháp mới!
                </p>
              </div>

              {scanResult.createdRecipes.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {scanResult.createdRecipes.map((item) => (
                    <div
                      key={item.recipeId}
                      className="p-3 rounded-xl bg-white border border-emerald-200 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-stone-900 truncate">{item.name}</p>
                        <p className="text-[11px] text-stone-500 truncate">
                          {item.channelName} · {methodLabelVi(item.extractMethod)}
                        </p>
                      </div>
                      <Link
                        href={`/editor/recipes/${item.recipeId}`}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold shrink-0"
                      >
                        Mở duyệt
                      </Link>
                    </div>
                  ))}
                </div>
              )}

              {scanResult.skippedVideos.length > 0 && (
                <div className="text-[11px] text-sky-900 bg-sky-50 border border-sky-200 rounded-xl p-2.5 space-y-1">
                  <p className="font-bold">Đã bỏ qua ({scanResult.skippedVideos.length} video không phải nấu ăn):</p>
                  {scanResult.skippedVideos.map((sk) => (
                    <p key={sk.videoId}>• {sk.title} — {sk.reason}</p>
                  ))}
                </div>
              )}

              {scanResult.errors.length > 0 && (
                <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5 space-y-1">
                  <p className="font-bold">Video chưa trích xuất được:</p>
                  {scanResult.errors.map((err, i) => (
                    <p key={i}>• {err}</p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Add Channel Form */}
          <form onSubmit={handleAddChannel} className="p-4 rounded-2xl bg-[#FAF7F0] border border-[#EADBC8] space-y-3">
            <p className="text-xs font-bold text-[#5C4A3A] uppercase tracking-wider">
              + Thêm kênh YouTube ẩm thực mới để theo dõi
            </p>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
              <div className="lg:col-span-5">
                <input
                  type="text"
                  value={channelUrl}
                  onChange={(e) => setChannelUrl(e.target.value)}
                  placeholder="Link kênh (@tenkenh, /channel/UC...) hoặc link 1 video của kênh"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#EADBC8] bg-white text-xs text-[#2D2A26] focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>
              <div className="lg:col-span-2">
                <select
                  value={defaultRole}
                  onChange={(e) => setDefaultRole(e.target.value as YoutubeRole)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#EADBC8] bg-white text-xs text-[#2D2A26]"
                >
                  <option value="MAIN">Món mặn</option>
                  <option value="SOUP">Món canh</option>
                  <option value="SIDE">Món rau / xào</option>
                  <option value="DIPPING_SAUCE">Nước chấm / Sốt</option>
                  <option value="ONE_DISH_MEAL">Món một đĩa</option>
                  <option value="DESSERT">Tráng miệng / Bánh</option>
                  <option value="BEVERAGE">Đồ uống</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <select
                  value={defaultRegion}
                  onChange={(e) => setDefaultRegion(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#EADBC8] bg-white text-xs text-[#2D2A26]"
                >
                  <option value="Toàn quốc">Toàn quốc</option>
                  <option value="Miền Bắc">Miền Bắc</option>
                  <option value="Miền Trung">Miền Trung</option>
                  <option value="Miền Nam">Miền Nam</option>
                </select>
              </div>
              <div className="lg:col-span-3 flex gap-2">
                <input
                  type="text"
                  value={styleNotes}
                  onChange={(e) => setStyleNotes(e.target.value)}
                  placeholder="Ghi chú (VD: Nấu nhanh 15p)"
                  className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-[#EADBC8] bg-white text-xs text-[#2D2A26]"
                />
                <button
                  type="submit"
                  disabled={adding}
                  className="inline-flex items-center gap-1 px-3.5 py-2.5 rounded-xl bg-[#3F6240] hover:bg-[#324f33] text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  <span>Thêm</span>
                </button>
              </div>
            </div>
          </form>

          {/* Saved Channels List & Batch Scan Controls */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-[#5C4A3A] uppercase tracking-wider">
                Danh sách kênh đang theo dõi ({channels.length})
              </h4>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-[#7C6A59]">Số món học mỗi lượt quét:</span>
                {[1, 2, 3, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setMaxItems(n)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                      maxItems === n
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white text-[#5C4A3A] border-[#EADBC8] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {channels.length === 0 ? (
              <div className="p-6 text-center rounded-2xl border border-dashed border-[#EADBC8] text-xs text-[#7C6A59]">
                Chưa có kênh YouTube nào trong danh sách theo dõi. Hãy dán link kênh hoặc 1 video từ kênh bạn muốn học ở ô phía trên.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {channels.map((ch) => (
                  <div
                    key={ch.id}
                    className={`p-3.5 rounded-2xl border transition-all space-y-2.5 ${
                      ch.isActive
                        ? 'bg-white border-[#EADBC8]'
                        : 'bg-stone-50 border-stone-200 opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-sm text-[#2D2A26] truncate">
                            {ch.channelName}
                          </span>
                          <a
                            href={ch.channelUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-stone-400 hover:text-rose-600 shrink-0"
                            title="Mở kênh YouTube"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                            {roleLabelVi(ch.defaultRole)} · {ch.defaultRegion}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                            Đã học {ch.importedCount} món
                          </span>
                          {ch.lastScannedAt && (
                            <span className="inline-flex items-center gap-1 text-stone-500">
                              <Clock className="w-3 h-3" />
                              Quét {new Date(ch.lastScannedAt).toLocaleDateString('vi-VN')}
                            </span>
                          )}
                        </div>
                        {ch.styleNotes && (
                          <p className="text-[11px] text-stone-500 italic line-clamp-1">
                            Ghi chú: {ch.styleNotes}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleActive(ch)}
                        disabled={togglingId === ch.id}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 cursor-pointer ${
                          ch.isActive
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-stone-200 text-stone-700 border-stone-300 hover:bg-stone-300'
                        }`}
                      >
                        {ch.isActive ? (
                          <>
                            <Play className="w-3 h-3" /> Đang bật
                          </>
                        ) : (
                          <>
                            <Pause className="w-3 h-3" /> Tạm dừng
                          </>
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F3E9DD]">
                      <button
                        type="button"
                        onClick={() => handleScan(ch.id)}
                        disabled={scanningId !== null}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {scanningId === ch.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{scanningId === ch.id ? 'Đang quét...' : 'Quét riêng kênh này'}</span>
                      </button>

                      {confirmDeleteId === ch.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleConfirmDelete(ch.id)}
                            disabled={deletingId === ch.id}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === ch.id ? 'Đang xóa...' : 'Xác nhận xóa?'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(ch.id)}
                          className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          title="Xóa kênh khỏi danh sách"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Imported Videos Log */}
          {recentImports.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-[#EADBC8]">
              <h4 className="text-xs font-bold text-[#5C4A3A] uppercase tracking-wider">
                Lịch sử video YouTube đã xử lý gần đây ({recentImports.length})
              </h4>
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {recentImports.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-[#FAF7F0] border border-[#EADBC8] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            item.status === 'IMPORTED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'SKIPPED'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {item.status === 'IMPORTED'
                            ? 'Đã tạo nháp'
                            : item.status === 'SKIPPED'
                            ? 'Bỏ qua'
                            : 'Lỗi'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white border border-stone-200 text-[10px] text-stone-600 font-semibold">
                          {methodLabelVi(item.extractMethod)}
                        </span>
                        <span className="font-semibold text-[#2D2A26] truncate">
                          {item.recipeName || item.videoTitle}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#7C6A59] truncate">
                        {item.channelName || 'YouTube'} · Video: {item.videoTitle}
                        {item.errorMessage ? ` (${item.errorMessage})` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.caloriesPerServing !== null && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-amber-800 font-semibold">
                          <Flame className="w-3 h-3 text-amber-600" />
                          {item.caloriesPerServing} kcal
                        </span>
                      )}
                      {item.recipeId && (
                        <Link
                          href={`/editor/recipes/${item.recipeId}`}
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#F3E9DD] text-[#3F6240] border border-[#EADBC8] text-[11px] font-bold"
                        >
                          Sửa nháp ({item.recipeStatus || 'DRAFT'})
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
