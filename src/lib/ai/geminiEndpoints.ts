// Shared Google Gemini / Vertex AI Express endpoint & model helpers
// Prevents retired model fallback masking real errors, migrates retired 1.5/2.0/2.5 defaults
// to active Gemini 3.5 / 3.8 models, and prioritizes AI Studio before Vertex Express fallback.

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const DEPRECATED_GEMINI_MODEL_MAP: Record<string, string> = {
  'gemini-1.5-flash': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash-latest': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash-8b': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-1.5-pro': 'gemini-3.8-flash',
  'gemini-1.5-pro-latest': 'gemini-3.8-flash',
  'gemini-2.5-pro': 'gemini-3.8-flash',
};

export interface GeminiGenerateTarget {
  endpoint: string;
  backend: 'vertex-express' | 'ai-studio';
}

export function normalizeGeminiModelName(model?: string | null): string {
  const trimmed = (model || '').trim();
  if (!trimmed || !/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return DEFAULT_GEMINI_MODEL;
  }
  if (Object.prototype.hasOwnProperty.call(DEPRECATED_GEMINI_MODEL_MAP, trimmed)) {
    return DEPRECATED_GEMINI_MODEL_MAP[trimmed];
  }
  return trimmed;
}

export function getGeminiCandidateModels(
  configuredModel?: string | null,
  options?: { includeFallbacks?: boolean; envModel?: string }
): string[] {
  const primary = normalizeGeminiModelName(configuredModel || options?.envModel);
  if (options?.includeFallbacks === false) {
    return [primary];
  }

  return Array.from(
    new Set(
      [
        primary,
        options?.envModel ? normalizeGeminiModelName(options.envModel) : '',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
        'gemini-2.5-flash-lite',
      ].filter(Boolean)
    )
  );
}

export function supportsDisableThinking(model: string): boolean {
  return model.startsWith('gemini-2.5-flash') && !model.includes('lite');
}

export function isVertexExpressKey(apiKey: string): boolean {
  return apiKey.trim().startsWith('AQ.');
}

export function getGeminiGenerateTargets(
  apiKey: string,
  model: string,
  options?: { aiStudioOnly?: boolean }
): GeminiGenerateTarget[] {
  const safeModel = normalizeGeminiModelName(model);
  const aiStudio: GeminiGenerateTarget = {
    endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent`,
    backend: 'ai-studio',
  };
  const vertexExpress: GeminiGenerateTarget = {
    endpoint: `https://aiplatform.googleapis.com/v1/publishers/google/models/${safeModel}:generateContent`,
    backend: 'vertex-express',
  };

  if (!options?.aiStudioOnly && isVertexExpressKey(apiKey)) {
    return [aiStudio, vertexExpress];
  }
  return [aiStudio];
}

export function sanitizeGeminiErrorText(msg: string): string {
  return (msg || 'Unknown error')
    .replace(/key=[^&\s"']+/gi, 'key=***')
    .replace(/\b(AIza[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z._-]{10,})\b/g, '***');
}

export function isFatalGeminiAuthError(status: number, bodyText: string): boolean {
  return (
    status === 401 ||
    status === 403 ||
    bodyText.includes('API_KEY_INVALID') ||
    bodyText.includes('API key not valid') ||
    bodyText.includes('API key expired') ||
    bodyText.includes('leaked')
  );
}
