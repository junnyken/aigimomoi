'use client';

// AG-29+: AI Recipe Authoring & External Cooking Knowledge Importer Modal
// Hỗ trợ 3 chế độ:
// 1. Tạo từ tên món ăn (TITLE)
// 2. Kết nối trang kiến thức nấu ăn qua Link URL hoặc Văn bản thô (URL)
// 3. Nạp hàng loạt nhiều món / nhiều link cùng lúc (BATCH)

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Sparkles,
  Loader2,
  AlertCircle,
  Check,
  X,
  ArrowRight,
  ShieldCheck,
  Globe,
  Layers,
  ChefHat,
  ExternalLink,
  Video,
  ListVideo,
  Clock,
  Subtitles,
  Upload,
} from 'lucide-react';
import type { AiRecipeDraftPayload, AiRecipeRole } from '@/lib/ai/recipeDraftGenerator';

interface AiDraftModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyDraft?: (draft: AiRecipeDraftPayload) => void;
  onBatchSaved?: () => void;
}

const PRESET_BATCH_SETS = [
  {
    label: '🥗 Bộ 5 món Giảm cân · Ít Calo (NHS / BBC Good Food)',
    role: 'MAIN' as const,
    items: [
      'Ức gà nướng chanh thảo mộc nồi chiên không dầu (Ít Calo)',
      'Cá thu áp chảo sốt cà chua tươi ít dầu (Giảm cân)',
      'Tôm rim tỏi ớt mật ong thanh đạm ít béo',
      'Đậu hũ non hấp trứng thịt bằm nấm hương (Ít Calo)',
      'Thăn heo áp chảo măng tây & bông cải xanh (Giảm cân)',
    ],
  },
  {
    label: '💪 Bộ 5 món Tập Gym · Tăng cơ – Giảm mỡ (Eat the Gains / Fit Men Cook)',
    role: 'MAIN' as const,
    items: [
      'Bò lúc lắc ức gà & ớt chuông giàu Protein (Tập Gym)',
      'Cá hồi nướng bơ tỏi chanh & bông cải xanh (Tăng cơ)',
      'Ức gà sốt teriyaki mè rang Meal Prep 20 phút (Tăng cơ)',
      'Thăn bò xào nấm đùi gà & đậu Hà Lan giàu đạm (Tập Gym)',
      'Tôm áp chảo tỏi đen & trứng lòng đào giàu Protein',
    ],
  },
  {
    label: 'Bộ 5 món mặn cơm nhà kinh điển',
    role: 'MAIN' as const,
    items: [
      'Thịt ba chỉ kho củ cải trắng đậm đà',
      'Gà kho sả ớt miền Nam',
      'Cá thu sốt cà chua thơm béo',
      'Sườn non rim mặn ngọt chuẩn vị',
      'Đậu hũ nhồi thịt sốt dầu hào',
    ],
  },
  {
    label: 'Bộ 5 món canh thanh mát dễ nấu',
    role: 'SOUP' as const,
    items: [
      'Canh cua rau đay mồng tơi mướp hương',
      'Canh bí đao nấu tôm tươi ngọt mát',
      'Canh chua cá hú miền Tây',
      'Canh cải ngọt nấu thịt băm gừng tươi',
      'Canh khổ qua nhồi thịt thanh nhiệt',
    ],
  },
  {
    label: 'Bộ 5 món xào / rau nhanh gọn',
    role: 'SIDE' as const,
    items: [
      'Đậu cô ve xào thịt bò tỏi thơm',
      'Bầu non xào tôm tươi ngọt dịu',
      'Khổ qua xào trứng gà không đắng',
      'Cải thìa xào nấm đông cô sốt dầu hào',
      'Giá hẹ xào đậu hũ thanh đạm',
    ],
  },
];

const EXTERNAL_RECIPE_PORTALS = [
  {
    group: '🥗 Giảm cân · Ít Calo (Dưới 350–500 kcal)',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    sites: [
      { name: 'NHS Better Health', url: 'https://www.nhs.uk/healthier-families/recipes/', desc: 'Chuẩn y tế Anh, ít muối & đường' },
      { name: 'BBC Good Food Weight Loss', url: 'https://www.bbcgoodfood.com/recipes/collection/healthy-recipes-for-weight-loss', desc: '70+ món giảm cân dưới 500 kcal' },
      { name: 'BBC Food Low-Calorie', url: 'https://www.bbc.co.uk/food/diets/low-calorie_diet', desc: 'Chia rõ mốc 200–600 kcal' },
      { name: 'WeightWatchers', url: 'https://www.weightwatchers.com/us/recipe', desc: 'Món nồi chiên không dầu, dễ ăn' },
      { name: 'Hungry Girl', url: 'https://www.hungry-girl.com/', desc: 'Món nhẹ bụng, ít calo' },
    ],
  },
  {
    group: '💪 Tập Gym · Tăng cơ – Giảm mỡ (High-Protein / Macro)',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    sites: [
      { name: 'Eat the Gains', url: 'https://eatthegains.com/', desc: 'Giàu protein, One-Pan 30 phút' },
      { name: 'Fit Men Cook', url: 'https://fitmencook.com/recipes/', desc: 'Chuyên Meal Prep tăng cơ giảm mỡ' },
      { name: 'Strongr Fastr', url: 'https://www.strongrfastr.com/', desc: 'Thực đơn theo Macro chuẩn tập luyện' },
      { name: 'Muscle & Fitness', url: 'https://www.muscleandfitness.com/nutrition/', desc: 'Dinh dưỡng thể hình chuyên sâu' },
    ],
  },
];

interface YoutubePreviewData {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelTitle: string;
  channelId: string;
  durationSeconds: number;
  thumbnailUrl: string;
  chapters: Array<{ timestamp: string; seconds: number; label: string }>;
  transcriptChars: number;
  transcriptLanguage: string | null;
  transcriptSource: 'MANUAL' | 'ASR' | 'NONE';
  hasUsableTranscript: boolean;
  descriptionSnippet: string;
  alreadyImported: boolean;
  existingRecipeId: number | null;
}

interface YoutubeFeedVideoItem {
  videoId: string;
  title: string;
  url: string;
  publishedAt: string;
  channelTitle: string;
  thumbnailUrl: string;
  alreadyImported: boolean;
  previousStatus: string | null;
  existingRecipeId: number | null;
}

interface YoutubeGeneratedMeta {
  videoId?: string;
  trackingId?: string;
  canonicalUrl: string;
  title: string;
  channelTitle: string;
  extractMethod: string;
  isCookingVideo: boolean;
  saveTarget?: 'YOUTUBE_EXTRACT' | 'VIDEO_LEARN';
}

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

function detectVideoPlatformClient(rawUrl: string): 'YOUTUBE' | 'FACEBOOK' | 'TIKTOK' | 'UNKNOWN' {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return 'UNKNOWN';
  if (trimmed.startsWith('@')) return 'YOUTUBE';
  try {
    const host = new URL(trimmed).hostname.trim().toLowerCase();
    if (host === 'youtu.be' || host.endsWith('youtube.com')) return 'YOUTUBE';
    if (host === 'fb.watch' || host.endsWith('facebook.com')) return 'FACEBOOK';
    if (host.endsWith('tiktok.com')) return 'TIKTOK';
  } catch {
    // ignore invalid partial URL while typing
  }
  return 'UNKNOWN';
}

function formatVideoMethodVi(method: string): string {
  switch (method) {
    case 'TRANSCRIPT':
      return 'Phụ đề YouTube';
    case 'GEMINI_VIDEO':
      return 'Gemini Xem Video YouTube';
    case 'GEMINI_SOCIAL_VIDEO':
      return 'Facebook/TikTok + Gemini Video';
    case 'GEMINI_RESOLVER_VIDEO':
      return 'Cổng Video + Gemini AI';
    case 'GEMINI_RESOLVER_AUDIO':
      return 'Cổng Audio MP3 + Gemini AI';
    case 'GEMINI_UPLOAD_VIDEO':
      return 'Gemini Học File Video/Audio';
    default:
      return 'Mô tả & Mục lục';
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 75_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function AiDraftModal({ isOpen, onClose, onApplyDraft, onBatchSaved }: AiDraftModalProps) {
  const router = useRouter();

  // Tabs: TITLE | URL | YOUTUBE | BATCH
  const [activeTab, setActiveTab] = useState<'TITLE' | 'URL' | 'YOUTUBE' | 'BATCH'>('URL');

  // Inputs
  const [dishTitle, setDishTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [batchText, setBatchText] = useState('');
  const [role, setRole] = useState<AiRecipeRole | 'AUTO'>('MAIN');
  const [region, setRegion] = useState('Toàn quốc');
  const [styleNotes, setStyleNotes] = useState('');

  // Video (YouTube / Facebook / Upload MP4) tab states
  const [ytSubMode, setYtSubMode] = useState<'SINGLE' | 'UPLOAD' | 'FEED'>('SINGLE');
  const [ytVideoUrl, setYtVideoUrl] = useState('');
  const [ytFeedUrl, setYtFeedUrl] = useState('');
  const [ytLoadingPreview, setYtLoadingPreview] = useState(false);
  const [ytPreview, setYtPreview] = useState<YoutubePreviewData | null>(null);
  const [ytGeminiAvailable, setYtGeminiAvailable] = useState(false);
  const [ytFeedTitle, setYtFeedTitle] = useState('');
  const [ytFeedVideos, setYtFeedVideos] = useState<YoutubeFeedVideoItem[]>([]);
  const [ytSelectedUrls, setYtSelectedUrls] = useState<string[]>([]);
  const [ytGeneratedMeta, setYtGeneratedMeta] = useState<YoutubeGeneratedMeta | null>(null);

  // Local Video / Audio upload states
  const [ytUploadFile, setYtUploadFile] = useState<File | null>(null);
  const [ytUploadTitleHint, setYtUploadTitleHint] = useState('');
  const [ytUploadRefUrl, setYtUploadRefUrl] = useState('');
  const [needsUploadPrompt, setNeedsUploadPrompt] = useState<{
    titleHint: string;
    refUrl: string;
  } | null>(null);

  // States
  const [loading, setLoading] = useState(false);
  const [savingDirectly, setSavingDirectly] = useState(false);
  const [generatedDraft, setGeneratedDraft] = useState<AiRecipeDraftPayload | null>(null);
  const [batchResults, setBatchResults] = useState<Array<{
    recipeId: number;
    slug: string;
    name: string;
    role: string;
  }> | null>(null);
  const [batchSkipped, setBatchSkipped] = useState<string[]>([]);
  const [batchErrors, setBatchErrors] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const loadYoutubeFeed = async (targetUrl?: string) => {
    const feedTarget = (targetUrl ?? ytFeedUrl).trim();
    if (!feedTarget) {
      setErrorMsg('Vui lòng dán đường dẫn Playlist, Kênh (@tenkenh) hoặc URL của kênh YouTube.');
      return;
    }
    setErrorMsg(null);
    setYtLoadingPreview(true);
    setYtFeedVideos([]);
    setYtSelectedUrls([]);

    try {
      const res = await fetch('/api/ai/youtube-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'LOAD_FEED',
          feedUrl: feedTarget,
          limit: 15,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể tải danh sách video YouTube.');
      }
      const videos: YoutubeFeedVideoItem[] = data.videos || [];
      setYtFeedTitle(data.feedTitle || 'Danh sách video YouTube');
      setYtFeedVideos(videos);
      // Tự động chọn sẵn tối đa 3 video chưa học đầu tiên để biên tập viên thao tác nhanh
      const autoSelected = videos
        .filter((v) => !v.alreadyImported)
        .slice(0, 3)
        .map((v) => v.url);
      setYtSelectedUrls(autoSelected);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi tải danh sách video YouTube.');
    } finally {
      setYtLoadingPreview(false);
    }
  };

  const handlePreviewYoutubeVideo = async () => {
    const target = ytVideoUrl.trim();
    if (!target) {
      setErrorMsg('Vui lòng dán đường link Video YouTube trước khi kiểm tra.');
      return;
    }

    // Nếu người dùng dán link playlist/kênh vào ô 1 Video -> tự chuyển sang chế độ Playlist/Kênh
    if (
      target.includes('/playlist?') ||
      target.includes('/@') ||
      target.includes('/channel/')
    ) {
      setYtSubMode('FEED');
      setYtFeedUrl(target);
      await loadYoutubeFeed(target);
      return;
    }

    setErrorMsg(null);
    setYtLoadingPreview(true);
    setYtPreview(null);

    try {
      const res = await fetch('/api/ai/youtube-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PREVIEW_VIDEO',
          videoUrl: target,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Không thể kiểm tra video YouTube.');
      }
      setYtPreview(data.video || null);
      setYtGeminiAvailable(Boolean(data.geminiVideoFallbackAvailable));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi kiểm tra video YouTube.');
    } finally {
      setYtLoadingPreview(false);
    }
  };

  const toggleYtFeedVideo = (url: string) => {
    setYtSelectedUrls((prev) => {
      if (prev.includes(url)) {
        return prev.filter((item) => item !== url);
      }
      if (prev.length >= 6) {
        setErrorMsg('Mỗi lượt học hàng loạt hỗ trợ tối đa 6 video để đảm bảo chất lượng chi tiết.');
        return prev;
      }
      setErrorMsg(null);
      return [...prev, url];
    });
  };

  const effectiveNonVideoRole: AiRecipeRole = role === 'AUTO' ? 'MAIN' : role;

  const handleUploadFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setErrorMsg(null);
    setNeedsUploadPrompt(null);
    if (!file) {
      setYtUploadFile(null);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg('Dung lượng tệp vượt quá 100 MB. Vui lòng nén hoặc cắt ngắn video trước khi tải lên.');
      setYtUploadFile(null);
      return;
    }
    setYtUploadFile(file);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNeedsUploadPrompt(null);

    if (activeTab === 'YOUTUBE') {
      if (ytSubMode === 'FEED') {
        if (ytSelectedUrls.length === 0) {
          setErrorMsg('Vui lòng tải danh sách và tích chọn ít nhất 1 video (tối đa 6 video).');
          return;
        }
        const selectedPayload = ytFeedVideos
          .filter((v) => ytSelectedUrls.includes(v.url))
          .slice(0, 6)
          .map((v) => ({ url: v.url, title: v.title }));

        setLoading(true);
        try {
          const res = await fetch('/api/ai/youtube-extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'BATCH_SAVE_DRAFTS',
              videos: selectedPayload,
              role: effectiveNonVideoRole,
              region,
              styleNotes: styleNotes.trim(),
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || 'Không thể học hàng loạt video YouTube lúc này.');
          }
          setBatchResults(data.createdRecipes || []);
          setBatchSkipped(data.skipped || []);
          setBatchErrors(data.errors || []);
          if (onBatchSaved) onBatchSaved();
        } catch (err: unknown) {
          setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi học danh sách video YouTube.');
        } finally {
          setLoading(false);
        }
        return;
      }

      if (ytSubMode === 'UPLOAD') {
        if (!ytUploadFile) {
          setErrorMsg('Vui lòng chọn file Video (.mp4/.mov/.webm) hoặc Âm thanh (.mp3/.m4a/.wav).');
          return;
        }
        setLoading(true);
        try {
          const fd = new FormData();
          fd.append('file', ytUploadFile);
          fd.append('dishHint', ytUploadTitleHint.trim());
          fd.append('sourceUrl', ytUploadRefUrl.trim());
          fd.append('role', role);
          fd.append('region', region);
          fd.append('styleNotes', styleNotes.trim());

          const res = await fetchWithTimeout(
            '/api/ai/video-learn',
            {
              method: 'POST',
              body: fd,
            },
            180_000
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || 'Không thể phân tích video tải lên lúc này.');
          }
          setGeneratedDraft(data.draft);
          setYtGeneratedMeta({
            trackingId: data.videoMeta?.trackingId,
            canonicalUrl: data.videoMeta?.canonicalUrl || ytUploadRefUrl.trim() || 'upload://video',
            title: data.videoMeta?.title || data.draft?.name || ytUploadFile.name,
            channelTitle: data.videoMeta?.channelTitle || `File: ${ytUploadFile.name}`,
            extractMethod: data.extractMethod || 'GEMINI_UPLOAD_VIDEO',
            isCookingVideo: data.isCookingVideo !== false,
            saveTarget: 'VIDEO_LEARN',
          });
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') {
            setErrorMsg('Video mất quá nhiều thời gian để xử lý (> 180 giây). Bạn hãy thử cắt ngắn bớt clip hoặc nén nhẹ hơn nhé.');
          } else {
            setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi gửi video lên Gemini AI.');
          }
        } finally {
          setLoading(false);
        }
        return;
      }

      if (!ytVideoUrl.trim()) {
        setErrorMsg('Vui lòng dán đường link Video YouTube, Facebook Watch/Reel hoặc TikTok.');
        return;
      }

      const detectedPlatform = detectVideoPlatformClient(ytVideoUrl);

      // Nếu link thuộc Facebook / TikTok -> đi qua /api/ai/video-learn
      if (detectedPlatform === 'FACEBOOK' || detectedPlatform === 'TIKTOK') {
        setLoading(true);
        try {
          const res = await fetchWithTimeout(
            '/api/ai/video-learn',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'LEARN_SOCIAL_URL',
                videoUrl: ytVideoUrl.trim(),
                role,
                region,
                styleNotes: styleNotes.trim(),
              }),
            },
            180_000
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (data.needsUploadFallback) {
              setNeedsUploadPrompt({
                titleHint: data.metadata?.title || '',
                refUrl: data.metadata?.canonicalUrl || ytVideoUrl.trim(),
              });
            }
            throw new Error(data.error || 'Không thể trích xuất trực tiếp từ link video này.');
          }
          setGeneratedDraft(data.draft);
          setYtGeneratedMeta({
            trackingId: data.videoMeta?.trackingId,
            canonicalUrl: data.videoMeta?.canonicalUrl || ytVideoUrl.trim(),
            title: data.videoMeta?.title || data.draft?.name || '',
            channelTitle: data.videoMeta?.channelTitle || detectedPlatform,
            extractMethod: data.extractMethod || 'GEMINI_SOCIAL_VIDEO',
            isCookingVideo: data.isCookingVideo !== false,
            saveTarget: 'VIDEO_LEARN',
          });
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') {
            setNeedsUploadPrompt({
              titleHint: '',
              refUrl: ytVideoUrl.trim(),
            });
            setErrorMsg(
              'Máy chủ nguồn Facebook phản hồi quá chậm hoặc đang chặn tải tự động. Hãy bấm nút bên dưới để tải tệp .mp4 lên cho Gemini phân tích trực tiếp.'
            );
          } else {
            setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi học công thức từ link video.');
          }
        } finally {
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      try {
        const res = await fetchWithTimeout(
          '/api/ai/youtube-extract',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'GENERATE_DRAFT',
              videoUrl: ytVideoUrl.trim(),
              role: effectiveNonVideoRole,
              region,
              styleNotes: styleNotes.trim(),
            }),
          },
          75_000
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Không thể học công thức từ video YouTube này.');
        }
        setGeneratedDraft(data.draft);
        setYtGeneratedMeta({
          videoId: data.videoMeta?.videoId || '',
          canonicalUrl: data.videoMeta?.canonicalUrl || ytVideoUrl.trim(),
          title: data.videoMeta?.title || data.draft?.name || '',
          channelTitle: data.videoMeta?.channelTitle || 'Kênh YouTube Ẩm thực',
          extractMethod: data.extractMethod || 'TRANSCRIPT',
          isCookingVideo: data.isCookingVideo !== false,
          saveTarget: 'YOUTUBE_EXTRACT',
        });
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi kết nối trích xuất video YouTube.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (activeTab === 'TITLE' && !dishTitle.trim()) {
      setErrorMsg('Vui lòng nhập tên món ăn.');
      return;
    }

    if (activeTab === 'URL' && !sourceUrl.trim() && !sourceText.trim()) {
      setErrorMsg('Vui lòng dán đường link (URL) bài viết nấu ăn hoặc nội dung văn bản công thức.');
      return;
    }

    if (activeTab === 'BATCH') {
      const lines = batchText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) {
        setErrorMsg('Vui lòng nhập ít nhất 1 tên món hoặc 1 đường link (mỗi dòng 1 mục).');
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/ai/recipe-draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batchItems: lines.slice(0, 6),
            role: effectiveNonVideoRole,
            region,
            styleNotes: styleNotes.trim(),
            mode: 'BATCH_SAVE_DRAFT',
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Không thể nạp danh sách món lúc này.');
        }

        setBatchResults(data.createdRecipes || []);
        setBatchSkipped([]);
        setBatchErrors(data.errors || []);
        if (onBatchSaved) onBatchSaved();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi nạp hàng loạt công thức.');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/ai/recipe-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dishTitle: dishTitle.trim(),
          sourceUrl: activeTab === 'URL' ? sourceUrl.trim() : '',
          sourceText: activeTab === 'URL' ? sourceText.trim() : '',
          role: effectiveNonVideoRole,
          region,
          styleNotes: styleNotes.trim(),
          mode: 'GENERATE',
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Không thể tạo bản thảo lúc này.');
      }

      const data = await res.json();
      setYtGeneratedMeta(null);
      setGeneratedDraft(data.draft);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi kết nối tới Trợ lý AI.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyToForm = () => {
    if (generatedDraft && onApplyDraft) {
      onApplyDraft(generatedDraft);
      onClose();
    }
  };

  const handleSaveDirectly = async () => {
    setSavingDirectly(true);
    setErrorMsg(null);
    try {
      if (activeTab === 'YOUTUBE') {
        const useVideoLearnSave = ytGeneratedMeta?.saveTarget === 'VIDEO_LEARN';
        const res = await fetch(useVideoLearnSave ? '/api/ai/video-learn' : '/api/ai/youtube-extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            useVideoLearnSave
              ? {
                  action: 'SAVE_VIDEO_DRAFT',
                  draft: generatedDraft,
                  videoUrl: ytGeneratedMeta?.canonicalUrl || ytUploadRefUrl.trim() || ytVideoUrl.trim(),
                  extractMethod: ytGeneratedMeta?.extractMethod || 'GEMINI_UPLOAD_VIDEO',
                  videoMeta: ytGeneratedMeta,
                }
              : {
                  action: 'SAVE_SINGLE_DRAFT',
                  draft: generatedDraft,
                  videoUrl: ytGeneratedMeta?.canonicalUrl || ytVideoUrl.trim(),
                  extractMethod: ytGeneratedMeta?.extractMethod || 'TRANSCRIPT',
                  videoMeta: ytGeneratedMeta,
                  role: generatedDraft?.role || effectiveNonVideoRole,
                  region,
                  styleNotes: styleNotes.trim(),
                }
          ),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Không thể lưu bản nháp từ Video.');
        }
        if (onBatchSaved) onBatchSaved();
        onClose();
        router.push(`/editor/recipes/${data.recipeId}`);
        return;
      }

      const res = await fetch('/api/ai/recipe-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dishTitle: (generatedDraft?.name || dishTitle).trim(),
          sourceUrl: activeTab === 'URL' ? sourceUrl.trim() : '',
          sourceText: activeTab === 'URL' ? sourceText.trim() : '',
          role: generatedDraft?.role || effectiveNonVideoRole,
          region,
          styleNotes: styleNotes.trim(),
          mode: 'SAVE_DRAFT',
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Không thể lưu bản nháp.');
      }

      const data = await res.json();
      if (onBatchSaved) onBatchSaved();
      onClose();
      router.push(`/editor/recipes/${data.recipeId}`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi lưu bản nháp vào cơ sở dữ liệu.');
    } finally {
      setSavingDirectly(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-draft-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
    >
      <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-stone-200 p-6 md:p-8 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-stone-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 id="ai-draft-modal-title" className="text-xl font-bold text-stone-900">
                Trợ lý AI & Kết nối Kiến thức Ẩm thực
              </h2>
              <p className="text-xs text-stone-500">
                Nhập công thức từ Link trang web nấu ăn, soạn theo tên món hoặc nạp hàng loạt vào kho
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        {!generatedDraft && !batchResults && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-stone-100 p-1.5 rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setActiveTab('URL');
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'URL'
                  ? 'bg-white text-amber-800 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Globe className="w-4 h-4 text-amber-600" />
              <span>Link Web / Bài viết</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('YOUTUBE');
                setRole('AUTO');
                setErrorMsg(null);
                setNeedsUploadPrompt(null);
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'YOUTUBE'
                  ? 'bg-white text-rose-700 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Video className="w-4 h-4 text-rose-600" />
              <span>Video (YT / FB)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('BATCH');
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'BATCH'
                  ? 'bg-white text-amber-800 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Layers className="w-4 h-4 text-emerald-600" />
              <span>Nạp hàng loạt</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('TITLE');
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'TITLE'
                  ? 'bg-white text-amber-800 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <ChefHat className="w-4 h-4 text-stone-600" />
              <span>Từ Tên món</span>
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm space-y-2.5">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
            {needsUploadPrompt && (
              <div className="pl-8">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('YOUTUBE');
                    setYtSubMode('UPLOAD');
                    setYtUploadTitleHint(needsUploadPrompt.titleHint);
                    setYtUploadRefUrl(needsUploadPrompt.refUrl);
                    setErrorMsg(null);
                    setNeedsUploadPrompt(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>Chuyển sang Tải lên file MP4 / Audio ngay →</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Batch Results View */}
        {batchResults ? (
          <div className="space-y-5">
            <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
              <h3 className="text-base font-bold text-emerald-900 flex items-center gap-2">
                <Check className="w-5 h-5 text-emerald-600" />
                Đã nạp thành công {batchResults.length} công thức mới vào kho!
              </h3>
              <p className="text-xs text-emerald-800">
                Tất cả công thức đã được chuẩn hóa nguyên liệu, định lượng và các bước nấu ở trạng thái Bản nháp (DRAFT).
              </p>
            </div>

            <div className="space-y-2">
              {batchResults.map((item) => (
                <div
                  key={item.recipeId}
                  className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-3"
                >
                  <div>
                    <span className="font-bold text-sm text-stone-900">{item.name}</span>
                    <span className="ml-2 text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                      {item.role}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      router.push(`/editor/recipes/${item.recipeId}`);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-xs font-semibold text-stone-800"
                  >
                    <span>Mở duyệt</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {batchSkipped.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                <p className="font-bold">Video đã bỏ qua ({batchSkipped.length}):</p>
                {batchSkipped.map((s, idx) => (
                  <p key={idx}>• {s}</p>
                ))}
              </div>
            )}

            {batchErrors.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                <p className="font-bold">Một số mục gặp lỗi:</p>
                {batchErrors.map((e, idx) => (
                  <p key={idx}>• {e}</p>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-stone-200">
              <button
                type="button"
                onClick={() => {
                  setBatchResults(null);
                  setBatchSkipped([]);
                  setBatchErrors([]);
                  setBatchText('');
                }}
                className="px-4 py-2 rounded-xl text-stone-600 hover:bg-stone-100 text-xs font-semibold"
              >
                ← Nạp thêm đợt khác
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold shadow-xs"
              >
                Hoàn tất & Xem danh sách
              </button>
            </div>
          </div>
        ) : !generatedDraft ? (
          <form onSubmit={handleGenerate} className="space-y-4">
            {activeTab === 'URL' && (
              <>
                <div>
                  <label htmlFor="sourceUrlInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                    Đường dẫn (URL) trang kiến thức nấu ăn
                  </label>
                  <input
                    id="sourceUrlInput"
                    type="url"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="Dán link NHS, BBC Good Food, Eat the Gains, Fit Men Cook, Điện Máy Xanh..."
                    className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900"
                  />
                  <p className="text-[11px] text-stone-500 mt-1">
                    Hỗ trợ cả trang Tiếng Việt lẫn Tiếng Anh (NHS, BBC, Eat the Gains, Fit Men Cook...) — AI tự động dịch sang Tiếng Việt, đổi oz/cup sang gram/muỗng và gắn nhãn Giảm cân / Tập Gym.
                  </p>
                </div>

                {/* Kho nguồn tham khảo quốc tế Giảm cân & Tập Gym */}
                <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 space-y-2.5">
                  <p className="text-[11px] font-bold text-stone-700 uppercase tracking-wider">
                    🌐 Nguồn khai thác món Giảm cân & Tập Gym uy tín (Bấm để mở trang → Copy link món dán vào ô trên):
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {EXTERNAL_RECIPE_PORTALS.map((grp) => (
                      <div key={grp.group} className="space-y-1.5">
                        <span className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-md border ${grp.badgeClass}`}>
                          {grp.group}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {grp.sites.map((s) => (
                            <a
                              key={s.name}
                              href={s.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={s.desc}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-50 border border-stone-200 hover:border-amber-300 text-[11px] font-semibold text-stone-800 transition-colors"
                            >
                              <span>{s.name}</span>
                              <ExternalLink className="w-3 h-3 text-stone-400" />
                            </a>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="sourceTextInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                    Hoặc dán trực tiếp nội dung công thức từ trang khác (Tùy chọn)
                  </label>
                  <textarea
                    id="sourceTextInput"
                    rows={4}
                    value={sourceText}
                    onChange={(e) => setSourceText(e.target.value)}
                    placeholder="Nếu trang web chặn đọc tự động, bạn có thể copy nhanh đoạn nguyên liệu & cách làm rồi dán vào đây..."
                    className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900"
                  />
                </div>

                <div>
                  <label htmlFor="optionalTitleInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                    Tên món ăn (Để trống AI sẽ tự lấy theo bài viết)
                  </label>
                  <input
                    id="optionalTitleInput"
                    type="text"
                    value={dishTitle}
                    onChange={(e) => setDishTitle(e.target.value)}
                    placeholder="Ví dụ: Thịt kho tàu nước dừa tươi..."
                    className="w-full px-4 py-2.5 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900"
                  />
                </div>
              </>
            )}

            {activeTab === 'YOUTUBE' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 bg-rose-50/70 p-1.5 rounded-2xl border border-rose-200/70">
                  <button
                    type="button"
                    onClick={() => {
                      setYtSubMode('SINGLE');
                      setErrorMsg(null);
                      setNeedsUploadPrompt(null);
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                      ytSubMode === 'SINGLE'
                        ? 'bg-white text-rose-800 shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <Video className="w-4 h-4 text-rose-600" />
                    <span>Link Video (YT / FB)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setYtSubMode('UPLOAD');
                      setErrorMsg(null);
                      setNeedsUploadPrompt(null);
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                      ytSubMode === 'UPLOAD'
                        ? 'bg-white text-rose-800 shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <Upload className="w-4 h-4 text-rose-600" />
                    <span>Tải file MP4 / Audio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setYtSubMode('FEED');
                      setErrorMsg(null);
                      setNeedsUploadPrompt(null);
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                      ytSubMode === 'FEED'
                        ? 'bg-white text-rose-800 shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <ListVideo className="w-4 h-4 text-rose-600" />
                    <span>Playlist / Kênh YT</span>
                  </button>
                </div>

                {ytSubMode === 'UPLOAD' ? (
                  <div className="space-y-3">
                    <div className="p-4 rounded-2xl border-2 border-dashed border-rose-300 bg-rose-50/40 space-y-2.5">
                      <label
                        htmlFor="ytMediaUploadInput"
                        className="block text-xs font-bold text-stone-800 uppercase tracking-wider"
                      >
                        Chọn file Video (.mp4, .mov, .webm) hoặc Âm thanh (.mp3, .m4a, .wav) ≤ 100 MB
                      </label>
                      <input
                        id="ytMediaUploadInput"
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm,audio/mpeg,audio/mp4,audio/wav,audio/ogg,.mp4,.mov,.webm,.mp3,.m4a,.wav,.ogg"
                        onChange={handleUploadFileChange}
                        className="block w-full text-xs text-stone-700 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-rose-600 file:text-white hover:file:bg-rose-700 cursor-pointer"
                      />
                      {ytUploadFile && (
                        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-rose-200 text-xs">
                          <span className="font-semibold text-stone-800 truncate">
                            {ytUploadFile.name} ({(ytUploadFile.size / (1024 * 1024)).toFixed(1)} MB)
                          </span>
                          <button
                            type="button"
                            onClick={() => setYtUploadFile(null)}
                            className="text-rose-600 hover:underline font-bold shrink-0"
                          >
                            Bỏ chọn
                          </button>
                        </div>
                      )}
                      <p className="text-[11px] text-stone-600">
                        Gemini 2.5 Flash sẽ trực tiếp xem khung hình, đọc chữ định lượng hiện trên video (VD: 50g ớt hiểm, 10g tiêu...) và nghe lời hướng dẫn tiếng Việt rồi xóa tệp tạm ngay sau khi xử lý.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="ytUploadDishInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                          Tên món gợi ý (Tùy chọn)
                        </label>
                        <input
                          id="ytUploadDishInput"
                          type="text"
                          value={ytUploadTitleHint}
                          onChange={(e) => setYtUploadTitleHint(e.target.value)}
                          placeholder="Để trống AI tự nhận diện từ video"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-xs text-stone-900"
                        />
                      </div>
                      <div>
                        <label htmlFor="ytUploadRefUrlInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                          Link gốc tham khảo (Tùy chọn)
                        </label>
                        <input
                          id="ytUploadRefUrlInput"
                          type="url"
                          value={ytUploadRefUrl}
                          onChange={(e) => setYtUploadRefUrl(e.target.value)}
                          placeholder="https://www.facebook.com/watch/?v=..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-xs text-stone-900"
                        />
                      </div>
                    </div>
                  </div>
                ) : ytSubMode === 'SINGLE' ? (
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="ytSingleUrlInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                        Link Video YouTube, Facebook Watch/Reel hoặc TikTok
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="ytSingleUrlInput"
                          type="url"
                          value={ytVideoUrl}
                          onChange={(e) => {
                            setYtVideoUrl(e.target.value);
                            setNeedsUploadPrompt(null);
                          }}
                          placeholder="https://www.youtube.com/watch?v=... hoặc https://www.facebook.com/reel/..."
                          className="flex-1 px-4 py-2.5 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-rose-500 text-sm text-stone-900"
                        />
                        {(detectVideoPlatformClient(ytVideoUrl) === 'YOUTUBE' ||
                          detectVideoPlatformClient(ytVideoUrl) === 'UNKNOWN') && (
                          <button
                            type="button"
                            onClick={handlePreviewYoutubeVideo}
                            disabled={ytLoadingPreview}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold transition-colors disabled:opacity-50 shrink-0"
                          >
                            {ytLoadingPreview ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Subtitles className="w-4 h-4" />
                            )}
                            <span>{ytLoadingPreview ? 'Đang đọc...' : 'Kiểm tra phụ đề'}</span>
                          </button>
                        )}
                      </div>
                      {(detectVideoPlatformClient(ytVideoUrl) === 'FACEBOOK' ||
                        detectVideoPlatformClient(ytVideoUrl) === 'TIKTOK') && (
                        <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-sky-50 border border-sky-200 text-[11px] font-semibold text-sky-900">
                          <Sparkles className="w-3.5 h-3.5 text-sky-600" />
                          <span>
                            Đã nhận diện link {detectVideoPlatformClient(ytVideoUrl) === 'FACEBOOK' ? 'Facebook Watch/Reel' : 'TikTok'} · Dùng Gemini 2.5 Flash xem hình, đọc chữ nổi & nghe tiếng Việt (hoặc tự chuyển Upload MP4 nếu nền tảng chặn).
                          </span>
                        </div>
                      )}
                      <p className="text-[11px] text-stone-500 mt-1">
                        Hỗ trợ link YouTube (phụ đề Việt + Gemini xem video), link Facebook Watch/Reel & TikTok, hoặc tải trực tiếp tệp MP4 ở tab kế bên.
                      </p>
                    </div>

                    {ytPreview && (
                      <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 space-y-2.5">
                        <div className="flex flex-col sm:flex-row gap-3">
                          <img
                            src={ytPreview.thumbnailUrl}
                            alt={ytPreview.title}
                            className="w-full sm:w-36 h-24 object-cover rounded-xl bg-stone-200 shrink-0"
                          />
                          <div className="flex-1 min-w-0 space-y-1.5">
                            <p className="text-sm font-bold text-stone-900 line-clamp-2">
                              {ytPreview.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-600">
                              <span className="font-semibold text-stone-800">{ytPreview.channelTitle}</span>
                              {ytPreview.durationSeconds > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {Math.max(1, Math.round(ytPreview.durationSeconds / 60))} phút
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {ytPreview.hasUsableTranscript ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                                  Có phụ đề {ytPreview.transcriptLanguage === 'vi' ? 'tiếng Việt' : ytPreview.transcriptLanguage || ''} ({ytPreview.transcriptChars} ký tự)
                                </span>
                              ) : ytGeminiAvailable ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-100 text-sky-800 text-[11px] font-bold">
                                  Không có phụ đề — Sẽ dùng Gemini AI xem video
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-bold">
                                  Dùng mô tả & mục lục ({ytPreview.chapters.length} mốc)
                                </span>
                              )}
                              {ytPreview.alreadyImported && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 text-[11px] font-bold">
                                  Đã từng học trước đó
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {ytPreview.chapters.length > 0 && (
                          <div className="pt-1 border-t border-stone-200/70">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500 mb-1">
                              Mốc lộ trình phát hiện trong video ({ytPreview.chapters.length}):
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {ytPreview.chapters.slice(0, 6).map((ch, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded-md bg-white border border-stone-200 text-[11px] text-stone-700"
                                >
                                  <strong className="text-rose-700">{ch.timestamp}</strong> {ch.label}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="ytFeedUrlInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                        Link Playlist, Trang Kênh (@tenkenh / /channel/UC...) hoặc 1 Video của kênh
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="ytFeedUrlInput"
                          type="text"
                          value={ytFeedUrl}
                          onChange={(e) => setYtFeedUrl(e.target.value)}
                          placeholder="https://www.youtube.com/@... hoặc https://www.youtube.com/playlist?list=..."
                          className="flex-1 px-4 py-2.5 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-rose-500 text-sm text-stone-900"
                        />
                        <button
                          type="button"
                          onClick={() => loadYoutubeFeed()}
                          disabled={ytLoadingPreview}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold transition-colors disabled:opacity-50 shrink-0"
                        >
                          {ytLoadingPreview ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <ListVideo className="w-4 h-4" />
                          )}
                          <span>{ytLoadingPreview ? 'Đang tải...' : 'Tải danh sách video'}</span>
                        </button>
                      </div>
                    </div>

                    {ytFeedVideos.length > 0 && (
                      <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-stone-800">
                            {ytFeedTitle} ({ytFeedVideos.length} video mới nhất)
                          </span>
                          <span className="font-semibold text-rose-700">
                            Đã chọn {ytSelectedUrls.length} / 6 video
                          </span>
                        </div>
                        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                          {ytFeedVideos.map((vid) => {
                            const checked = ytSelectedUrls.includes(vid.url);
                            return (
                              <label
                                key={vid.videoId}
                                className={`flex items-center gap-2.5 p-2 rounded-xl border cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-rose-50/70 border-rose-300'
                                    : 'bg-white border-stone-200 hover:bg-stone-100/70'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleYtFeedVideo(vid.url)}
                                  className="w-4 h-4 accent-rose-600 shrink-0"
                                />
                                <img
                                  src={vid.thumbnailUrl}
                                  alt={vid.title}
                                  className="w-16 h-10 object-cover rounded-lg bg-stone-200 shrink-0"
                                />
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs font-semibold text-stone-900 line-clamp-1">
                                    {vid.title}
                                  </p>
                                  <div className="flex items-center gap-2 text-[10px] text-stone-500">
                                    {vid.publishedAt && (
                                      <span>{new Date(vid.publishedAt).toLocaleDateString('vi-VN')}</span>
                                    )}
                                    {vid.alreadyImported && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                        Đã học
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'BATCH' && (
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="batchTextarea" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider">
                      Danh sách món hoặc Link bài viết (Tối đa 6 mục / lượt, mỗi dòng 1 mục)
                    </label>
                  </div>
                  <textarea
                    id="batchTextarea"
                    rows={5}
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    placeholder={`Ví dụ:\nCá bống kho tiêu miền Trung\nCanh hến nấu chua dọc mùng\nhttps://www.dienmayxanh.com/vao-bep/...`}
                    className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900"
                  />
                </div>

                {/* Preset Quick Fill Sets */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-stone-500 uppercase tracking-wider">
                    Gợi ý bộ món Việt phổ biến (Bấm để điền nhanh):
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {PRESET_BATCH_SETS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setRole(preset.role);
                          setBatchText(preset.items.join('\n'));
                        }}
                        className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold transition-colors"
                      >
                        + {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'TITLE' && (
              <div>
                <label htmlFor="dishTitleInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                  Tên món ăn <span className="text-rose-500">*</span>
                </label>
                <input
                  id="dishTitleInput"
                  type="text"
                  value={dishTitle}
                  onChange={(e) => setDishTitle(e.target.value)}
                  placeholder="Ví dụ: Cá lóc kho tộ miền Tây, Canh cua mồng tơi mướp, Sườn ram mặn ngọt..."
                  className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900"
                />
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="roleSelect" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                  Vai trò trong mâm cơm
                </label>
                <select
                  id="roleSelect"
                  value={role}
                  onChange={(e) => setRole(e.target.value as AiRecipeRole | 'AUTO')}
                  className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900 bg-white"
                >
                  {activeTab === 'YOUTUBE' && (
                    <option value="AUTO">Tự động nhận diện từ Video (Mặn / Nước chấm / Bánh...)</option>
                  )}
                  <option value="MAIN">Món mặn (MAIN)</option>
                  <option value="SOUP">Món canh (SOUP)</option>
                  <option value="SIDE">Món rau / xào (SIDE)</option>
                  <option value="DIPPING_SAUCE">Nước chấm / Muối chấm / Sốt (DIPPING_SAUCE)</option>
                  <option value="ONE_DISH_MEAL">Món ăn một đĩa (ONE_DISH_MEAL)</option>
                  <option value="DESSERT">Tráng miệng / Bánh / Chè (DESSERT)</option>
                  <option value="BEVERAGE">Đồ uống (BEVERAGE)</option>
                </select>
              </div>

              <div>
                <label htmlFor="regionSelect" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                  Vùng miền ẩm thực
                </label>
                <select
                  id="regionSelect"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900 bg-white"
                >
                  <option value="Toàn quốc">Toàn quốc (Phổ biến)</option>
                  <option value="Miền Bắc">Miền Bắc (Thanh đạm, vừa vị)</option>
                  <option value="Miền Trung">Miền Trung (Đậm đà, cay thơm)</option>
                  <option value="Miền Nam">Miền Nam (Ngọt thanh, béo ngậy)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="styleNotesInput" className="block text-xs font-semibold text-stone-700 uppercase tracking-wider mb-1">
                Ghi chú phong cách nấu (Tùy chọn)
              </label>
              <input
                id="styleNotesInput"
                type="text"
                value={styleNotes}
                onChange={(e) => setStyleNotes(e.target.value)}
                placeholder="Ví dụ: Kho bằng nồi đất, ít ngọt, có tóp mỡ, thời gian nấu nhanh..."
                className="w-full px-4 py-3 rounded-2xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-stone-900"
              />
            </div>

            {/* Invariant Note */}
            <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200/80 text-amber-900 text-xs flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Chuẩn hóa tự động:</strong> AI sẽ tự khớp nguyên liệu vào Từ điển Dinh dưỡng của Ăn Gì Mom và lưu ở trạng thái <code>DRAFT</code> để bạn duyệt trước khi xuất bản.
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 text-sm font-semibold transition-colors"
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold shadow-md transition-all disabled:opacity-50"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>
                  {loading
                    ? 'Đang trích xuất & biên soạn...'
                    : activeTab === 'YOUTUBE'
                    ? ytSubMode === 'FEED'
                      ? `Học & Tạo bản nháp (${ytSelectedUrls.length} video)`
                      : ytSubMode === 'UPLOAD'
                      ? 'Phân tích Video bằng Gemini & Soạn công thức'
                      : 'Học lộ trình & Biên soạn từ Video'
                    : activeTab === 'URL'
                    ? 'Trích xuất Công thức từ Nguồn'
                    : activeTab === 'BATCH'
                    ? 'Nạp hàng loạt vào Kho'
                    : 'Tạo bản thảo AI'}
                </span>
              </button>
            </div>
          </form>
        ) : (
          /* Draft Preview Section */
          <div className="space-y-6">
            {ytGeneratedMeta && !ytGeneratedMeta.isCookingVideo && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Cảnh báo nội dung:</strong> AI nhận thấy video này có thể không phải hướng dẫn nấu ăn chi tiết. Vui lòng kiểm tra kỹ nguyên liệu & các bước trước khi lưu.
                </span>
              </div>
            )}

            <div className="bg-stone-50 p-5 rounded-2xl border border-stone-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-semibold text-xs inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Bản nháp AI: {generatedDraft.role}
                  </span>
                  {ytGeneratedMeta && (
                    <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-semibold text-xs inline-flex items-center gap-1.5">
                      <Video className="w-3.5 h-3.5" />
                      {ytGeneratedMeta.channelTitle} · {formatVideoMethodVi(ytGeneratedMeta.extractMethod)}
                    </span>
                  )}
                </div>
                <span className="text-xs text-stone-500 font-medium">
                  {generatedDraft.prepTimeMinutes + generatedDraft.cookTimeMinutes} phút · Khẩu phần {generatedDraft.baseServings} người
                </span>
              </div>
              <h3 className="text-lg font-bold text-stone-900">{generatedDraft.name}</h3>
              <p className="text-sm text-stone-600 italic leading-relaxed">
                &ldquo;{generatedDraft.shortDescription}&rdquo;
              </p>
            </div>

            {/* Ingredients Preview */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-stone-700 uppercase tracking-wider">
                Nguyên liệu định lượng ({generatedDraft.ingredients.length})
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {generatedDraft.ingredients.map((ing, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-stone-900">{ing.name}</span>
                      {ing.preparation && <span className="text-stone-500 ml-1.5">({ing.preparation})</span>}
                    </div>
                    <span className="font-medium text-stone-700 bg-white px-2 py-0.5 rounded border border-stone-200">
                      {ing.amount} {ing.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Steps Preview */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-stone-700 uppercase tracking-wider">
                Các bước thực hiện ({generatedDraft.steps.length})
              </h4>
              <div className="space-y-2 text-xs">
                {generatedDraft.steps.map((st) => (
                  <div key={st.stepNumber} className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-amber-700">
                        Bước {st.stepNumber} · {st.phaseName}
                      </span>
                      {st.timerSeconds > 0 && (
                        <span className="text-stone-500 font-medium">
                          ⏱ {Math.round(st.timerSeconds / 60)} phút
                        </span>
                      )}
                    </div>
                    <p className="text-stone-700">{st.instruction}</p>
                    {st.tipText && (
                      <p className="text-amber-800 text-[11px] bg-amber-50/80 p-1.5 rounded-lg border border-amber-200/50">
                        💡 Mẹo: {st.tipText}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-stone-200">
              <button
                type="button"
                onClick={() => {
                  setGeneratedDraft(null);
                  setYtGeneratedMeta(null);
                }}
                className="px-4 py-2 rounded-xl text-stone-600 hover:bg-stone-100 text-xs font-semibold"
              >
                ← Tạo lại món khác
              </button>

              <div className="flex items-center gap-3">
                {onApplyDraft && (
                  <button
                    type="button"
                    onClick={handleApplyToForm}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-amber-600 text-amber-700 hover:bg-amber-50 text-sm font-semibold transition-all"
                  >
                    <Check className="w-4 h-4" />
                    <span>Điền vào biểu mẫu này</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSaveDirectly}
                  disabled={savingDirectly}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold shadow-md transition-all disabled:opacity-50"
                >
                  {savingDirectly ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                  <span>{savingDirectly ? 'Đang lưu...' : 'Lưu bản nháp & Chỉnh sửa'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
