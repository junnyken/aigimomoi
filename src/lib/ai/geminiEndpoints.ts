// Shared Google Gemini / Vertex AI Express endpoint & model helpers
// Prevents retired gemini-1.5-flash fallback masking real errors and supports AQ. Express Mode keys.

export const DEPRECATED_GEMINI_MODELS = new Set<string>([
  'gemini-3.5-flash-lite',
  'gemini-1.5-flash',
  'gemini-1.5-flash-latest',
  'gemini-1.5-flash-8b',
  'gemini-1.5-pro',
  'gemini-1.5-pro-latest',
]);

export interface GeminiGenerateTarget {
  endpoint: string;
  backend: 'vertex-express' | 'ai-studio';
}

export function normalizeGeminiModelName(model?: string | null): string {
  const trimmed = (model || '').trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed) || !/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return 'gemini-2.5-flash';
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
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash',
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

  if (options?.aiStudioOnly) {
    return [aiStudio];
  }
  if (isVertexExpressKey(apiKey)) {
    return [vertexExpress, aiStudio];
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
