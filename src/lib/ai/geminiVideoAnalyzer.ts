// Gemini Multimodal Video & Audio Analyzer
// Cho phép AI trực tiếp XEM khung hình, ĐỌC chữ nổi trên video (OCR) và NGHE giọng nói tiếng Việt
// để bóc tách chính xác nguyên liệu, định lượng và lộ trình từng bước nấu theo thời gian thực.

import { getEffectiveAiConfig } from './configStore';
import {
  getGeminiCandidateModels,
  getGeminiGenerateTargets,
  isVertexExpressKey,
  sanitizeGeminiErrorText,
  isFatalGeminiAuthError,
} from './geminiEndpoints';
import {
  normalizeAiRecipeRole,
  type AiRecipeRole,
} from './recipeDraftGenerator';
import { logger } from '../logger';

export const MAX_VIDEO_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB tối đa
export const INLINE_MEDIA_MAX_BYTES = 12 * 1024 * 1024; // <= 12 MB gửi inline base64 nhanh gọn

export interface ValidatedMediaInfo {
  mimeType: string;
  mediaKind: 'video' | 'audio';
}

export interface GeminiMediaAnalysisResult {
  text: string;
  model: string;
  isCookingVideo: boolean;
  suggestedRole?: AiRecipeRole;
}

/**
 * Kiểm tra magic bytes thật của tệp video/âm thanh, không tin tưởng hoàn toàn phần mở rộng hay header client.
 */
export function detectAndValidateMediaMime(
  buffer: Buffer,
  declaredMime?: string,
  filename?: string
): ValidatedMediaInfo {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('Tệp video/âm thanh bị rỗng.');
  }
  if (buffer.byteLength > MAX_VIDEO_UPLOAD_BYTES) {
    throw new Error('Dung lượng tệp vượt quá giới hạn 100 MB cho phép.');
  }

  const headAscii = buffer.subarray(0, Math.min(32, buffer.byteLength)).toString('ascii').trim().toLowerCase();
  if (
    headAscii.startsWith('<!doctype') ||
    headAscii.startsWith('<html') ||
    headAscii.startsWith('{') ||
    headAscii.startsWith('<?xml')
  ) {
    throw new Error('Dữ liệu nhận được là trang web/HTML chứ không phải tệp video hoặc âm thanh.');
  }

  const ext = (filename || '').trim().toLowerCase();
  const decl = (declaredMime || '').trim().toLowerCase().split(';')[0];

  // 1. ISO BMFF container (MP4 / M4A / QuickTime MOV): 'ftyp' ở byte 4..8
  if (buffer.byteLength >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'M4A ' || brand === 'M4B ' || ext.endsWith('.m4a') || decl === 'audio/mp4') {
      return { mimeType: 'audio/mp4', mediaKind: 'audio' };
    }
    if (brand === 'qt  ' || ext.endsWith('.mov') || decl === 'video/quicktime') {
      return { mimeType: 'video/quicktime', mediaKind: 'video' };
    }
    return { mimeType: 'video/mp4', mediaKind: 'video' };
  }

  // 2. WebM / Matroska EBML header: 1A 45 DF A3
  if (
    buffer.byteLength >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    if (ext.endsWith('.weba') || decl === 'audio/webm') {
      return { mimeType: 'audio/webm', mediaKind: 'audio' };
    }
    return { mimeType: 'video/webm', mediaKind: 'video' };
  }

  // 3. WAV: RIFF....WAVE
  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return { mimeType: 'audio/wav', mediaKind: 'audio' };
  }

  // 4. OGG: OggS
  if (buffer.byteLength >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { mimeType: 'audio/ogg', mediaKind: 'audio' };
  }

  // 5. MP3: ID3 tag hoặc MPEG frame sync (0xFF 0xE0+)
  if (
    buffer.byteLength >= 64 &&
    (buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0))
  ) {
    return { mimeType: 'audio/mpeg', mediaKind: 'audio' };
  }

  throw new Error(
    'Định dạng tệp chưa được hỗ trợ. Vui lòng chọn video (MP4, MOV, WebM) hoặc âm thanh (MP3, M4A, WAV, OGG).'
  );
}

function buildMultimodalExtractionPrompt(options?: {
  titleHint?: string;
  platformHint?: string;
}): string {
  const ctxHint = [
    options?.platformHint ? `Nguồn: ${options.platformHint}` : '',
    options?.titleHint ? `Tiêu đề / mô tả ban đầu: "${options.titleHint}"` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  return `Bạn là Chuyên gia Phân tích Video Ẩm Thực cho Bếp Việt Ăn Gì Mom.
Hãy XEM KỸ TỪNG KHUNG HÌNH (đọc toàn bộ chữ chạy / text chìm hiển thị trên màn hình) đồng thời NGHE TOÀN BỘ LỜI NÓI TIẾNG VIỆT trong đoạn video/âm thanh này${ctxHint ? ` (${ctxHint})` : ''}.

Trình bày kết quả phân tích đúng cấu trúc sau:
LOAI_VIDEO: NAU_AN (hoặc KHONG_PHAI_NAU_AN nếu đây là vlog ăn quán, review không có hướng dẫn làm món)
VAI_TRO: [chọn đúng 1 mã trong: MAIN | SOUP | SIDE | DIPPING_SAUCE | ONE_DISH_MEAL | DESSERT | BEVERAGE]
TEN_MON: [tên món ăn / thức chấm / bánh / thức uống chuẩn xác nhất]
CHU_HIEN_TREN_MAN_HINH:
- Liệt kê nguyên văn các con số định lượng, nguyên liệu, mẹo hay ghi chú thời gian bảo quản hiện bằng chữ trên màn hình (ví dụ: "50g ớt hiểm", "10g tiêu", "sữa đặc", "để nghỉ 10 phút", "bảo quản 1-2 tháng"...).
NGUYEN_LIEU_VA_DINH_LUONG:
- Liệt kê ĐẦY ĐỦ từng nguyên liệu và gia vị nghe được hoặc nhìn thấy trên video. Con số nào người làm món đọc/ghi rõ thì giữ chính xác tuyệt đối; thành phần nào không nêu số gam cụ thể thì ghi rõ ước lượng thực tế theo kích thước thấy trong tô/nồi.
LO_TRINH_CHE_BIEN_THEO_THOI_GIAN:
- Ghi rõ từng giai đoạn ĐÚNG THEO TRÌNH TỰ THỜI GIAN từ đầu đến cuối video kèm mốc [mm:ss]: thao tác sơ chế, thứ tự cho nguyên liệu/gia vị, mức lửa (lớn/vừa/nhỏ), thời gian nấu/xay/hấp/ủ, dấu hiệu nhận biết bằng mắt, và bí quyết đầu bếp giải thích lý do (ví dụ cho lá chanh vào khi nào để không mất tinh dầu, cách vớt bọt hay chống đọng nước nắp nồi hấp).`;
}

async function uploadBufferToGeminiFileApi(params: {
  buffer: Buffer;
  mimeType: string;
  apiKey: string;
  displayName?: string;
}): Promise<{ fileName: string; fileUri: string }> {
  const apiKey = params.apiKey.trim();
  const startUrl = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
  const startController = new AbortController();
  const startTimer = setTimeout(() => startController.abort(), 20_000);

  let uploadUrl = '';
  try {
    const startRes = await fetch(startUrl, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(params.buffer.byteLength),
        'X-Goog-Upload-Header-Content-Type': params.mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        file: {
          display_name: (params.displayName || 'angimom-cooking-media').slice(0, 80),
        },
      }),
      redirect: 'error',
      signal: startController.signal,
    });

    if (!startRes.ok) {
      const errText = await startRes.text().catch(() => '');
      if (
        (startRes.status === 401 || startRes.status === 403 || startRes.status === 404) &&
        isVertexExpressKey(apiKey)
      ) {
        throw new Error(
          'Khóa Vertex AI Express (AQ....) chỉ hỗ trợ gửi trực tiếp video/âm thanh ≤ 12 MB (không dùng File API 12–100 MB của Google AI Studio). Hãy nén tệp dưới 12 MB hoặc dùng khóa Google AI Studio (AIzaSy...) cho tệp 12–100 MB.'
        );
      }
      throw new Error(
        `Không thể khởi tạo phiên tải video lên Gemini [${startRes.status}]: ${sanitizeGeminiErrorText(errText.slice(0, 180))}`
      );
    }

    uploadUrl = startRes.headers.get('x-goog-upload-url') || '';
    if (!uploadUrl.startsWith('https://generativelanguage.googleapis.com/')) {
      throw new Error('Máy chủ Gemini không trả về URL tải tệp hợp lệ.');
    }
  } finally {
    clearTimeout(startTimer);
  }

  const uploadController = new AbortController();
  const uploadTimer = setTimeout(() => uploadController.abort(), 90_000);

  let fileName = '';
  let fileUri = '';
  let fileState = '';

  try {
    const uploadRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Length': String(params.buffer.byteLength),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: new Uint8Array(
        params.buffer.buffer as ArrayBuffer,
        params.buffer.byteOffset,
        params.buffer.byteLength
      ),
      redirect: 'error',
      signal: uploadController.signal,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => '');
      throw new Error(
        `Tải video lên Gemini thất bại [${uploadRes.status}]: ${sanitizeGeminiErrorText(errText.slice(0, 180))}`
      );
    }

    const uploadedJson = (await uploadRes.json()) as {
      file?: { name?: string; uri?: string; state?: string };
    };
    fileName = uploadedJson.file?.name || '';
    fileUri = uploadedJson.file?.uri || '';
    fileState = uploadedJson.file?.state || '';

    if (!/^files\/[a-zA-Z0-9_-]+$/.test(fileName) || !fileUri) {
      throw new Error('Gemini File API không trả về mã tệp hợp lệ.');
    }
  } finally {
    clearTimeout(uploadTimer);
  }

  // Chờ Gemini xử lý video sang trạng thái ACTIVE (tối đa 50s)
  if (fileState !== 'ACTIVE') {
    for (let attempt = 0; attempt < 25; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      const statusController = new AbortController();
      const statusTimer = setTimeout(() => statusController.abort(), 8000);
      try {
        const checkRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/${fileName}`,
          {
            headers: { 'x-goog-api-key': apiKey },
            redirect: 'error',
            signal: statusController.signal,
          }
        );
        if (checkRes.ok) {
          const checkJson = (await checkRes.json()) as { state?: string; uri?: string };
          if (checkJson.uri) fileUri = checkJson.uri;
          if (checkJson.state === 'ACTIVE') {
            fileState = 'ACTIVE';
            break;
          }
          if (checkJson.state === 'FAILED') {
            throw new Error('Gemini không thể giải mã luồng video này.');
          }
        }
      } finally {
        clearTimeout(statusTimer);
      }
    }
  }

  if (fileState !== 'ACTIVE') {
    await deleteGeminiUploadedFile(fileName, apiKey).catch(() => {});
    throw new Error('Video xử lý quá thời gian chờ trên Gemini. Bạn có thể cắt ngắn bớt video hoặc dùng tệp âm thanh nhẹ hơn.');
  }

  return { fileName, fileUri };
}

async function deleteGeminiUploadedFile(fileName: string, apiKey: string): Promise<void> {
  if (!/^files\/[a-zA-Z0-9_-]+$/.test(fileName)) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}`, {
      method: 'DELETE',
      headers: { 'x-goog-api-key': apiKey.trim() },
      redirect: 'error',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gửi tệp Video hoặc Âm thanh (<= 100 MB) vào Gemini AI để xem hình, đọc chữ chìm & nghe tiếng Việt.
 */
export async function analyzeMediaBufferWithGemini(params: {
  buffer: Buffer;
  mimeType: string;
  titleHint?: string;
  platformHint?: string;
}): Promise<GeminiMediaAnalysisResult> {
  const aiConfig = await getEffectiveAiConfig();
  const apiKey = (aiConfig.gemini.apiKey || '').trim();
  if (!apiKey) {
    throw new Error(
      'Chưa cấu hình Google Gemini API Key trong /editor/ai-settings để AI xem video, đọc chữ nổi và nghe lời nói.'
    );
  }

  const candidateModels = getGeminiCandidateModels(aiConfig.gemini.model);

  const promptText = buildMultimodalExtractionPrompt({
    titleHint: params.titleHint,
    platformHint: params.platformHint,
  });

  const useInline = params.buffer.byteLength <= INLINE_MEDIA_MAX_BYTES;
  let uploadedFile: { fileName: string; fileUri: string } | null = null;
  let primaryModelError: Error | null = null;
  let lastError: Error | null = null;

  try {
    if (!useInline) {
      uploadedFile = await uploadBufferToGeminiFileApi({
        buffer: params.buffer,
        mimeType: params.mimeType,
        apiKey,
        displayName: params.titleHint,
      });
    }

    const mediaPart = useInline
      ? {
          inlineData: {
            mimeType: params.mimeType,
            data: params.buffer.toString('base64'),
          },
        }
      : {
          fileData: {
            mimeType: params.mimeType,
            fileUri: uploadedFile!.fileUri,
          },
        };

    for (const model of candidateModels) {
      const targets = getGeminiGenerateTargets(apiKey, model, { aiStudioOnly: !useInline });
      let allTargetsAuthFailed = true;
      let timedOut = false;

      for (const target of targets) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 75_000);
        const tag = targets.length > 1 ? `${model} @ ${target.backend}` : model;

        try {
          const res = await fetch(target.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [mediaPart, { text: promptText }],
                },
              ],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 3200,
              },
            }),
            redirect: 'error',
            signal: controller.signal,
          });

          if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            const fatalAuth = isFatalGeminiAuthError(res.status, errBody);
            const includeBackendTag =
              target.backend === 'vertex-express' || (fatalAuth && targets.length > 1);
            const resolvedTag = includeBackendTag ? `${model} @ ${target.backend}` : model;
            const errObj = new Error(
              `Gemini API [${res.status}] (${resolvedTag}): ${sanitizeGeminiErrorText(errBody.slice(0, 180))}`
            );
            if (model === candidateModels[0] && !primaryModelError) {
              primaryModelError = errObj;
            }
            lastError = errObj;
            if (!fatalAuth) {
              allTargetsAuthFailed = false;
              break;
            }
            continue;
          }

          allTargetsAuthFailed = false;

          const data = await res.json();
          const parts: Array<{ thought?: boolean; text?: string }> =
            data?.candidates?.[0]?.content?.parts || [];
          const text = parts
            .filter((p) => !p.thought && typeof p.text === 'string')
            .map((p) => p.text)
            .join('\n')
            .trim();

          if (text.length >= 60) {
            const isCookingVideo = !/LOAI_VIDEO\s*:\s*KHONG_PHAI_NAU_AN/i.test(text);
            const roleMatch = text.match(
              /VAI_TRO\s*:\s*(MAIN|SOUP|SIDE|DIPPING_SAUCE|ONE_DISH_MEAL|DESSERT|BEVERAGE)/i
            );
            const suggestedRole = roleMatch
              ? normalizeAiRecipeRole(roleMatch[1].toUpperCase(), 'MAIN')
              : undefined;

            return {
              text,
              model,
              isCookingVideo,
              suggestedRole,
            };
          }
          break;
        } catch (err) {
          allTargetsAuthFailed = false;
          const isTimeout = err instanceof Error && err.name === 'AbortError';
          const msg = sanitizeGeminiErrorText(
            isTimeout
              ? `Gemini (${tag}) phân tích video vượt quá 75 giây`
              : err instanceof Error
              ? err.message
              : 'Gemini request failed'
          );
          const errObj = new Error(msg);
          if (model === candidateModels[0] && !primaryModelError) {
            primaryModelError = errObj;
          }
          lastError = errObj;
          logger.warn('Gemini multimodal media analysis failed', { model, backend: target.backend, error: msg });
          if (isTimeout) {
            timedOut = true;
            break;
          }
        } finally {
          clearTimeout(timer);
        }
      }

      if (timedOut || allTargetsAuthFailed) {
        break;
      }
    }

    throw primaryModelError || lastError || new Error('Gemini chưa thể phân tích nội dung video/âm thanh này.');
  } finally {
    if (uploadedFile) {
      await deleteGeminiUploadedFile(uploadedFile.fileName, apiKey).catch(() => {});
    }
  }
}
