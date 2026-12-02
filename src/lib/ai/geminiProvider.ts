// AG-27: Google Gemini AI Provider Adapter
// Invariants Gate P4: Server-only secrets (GEMINI_API_KEY), caps, strict timeout

import type { AiProvider, AiCompletionOptions, AiCompletionResult } from './types';
import { logger } from '../logger';
import {
  DEFAULT_GEMINI_MODEL,
  normalizeGeminiModelName,
  getGeminiCandidateModels,
  getGeminiGenerateTargets,
  supportsDisableThinking,
  sanitizeGeminiErrorText,
  isFatalGeminiAuthError,
} from './geminiEndpoints';

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini' as const;
  private readonly apiKey: string | undefined;
  private readonly modelName: string;

  constructor(apiKey?: string, modelName?: string) {
    this.apiKey =
      apiKey ||
      process.env.GEMINI_API_KEY ||
      process.env.AI_GEMINI_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    this.modelName = normalizeGeminiModelName(
      modelName || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL
    );
  }

  isAvailable(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async generateCompletion(options: AiCompletionOptions): Promise<AiCompletionResult> {
    if (!this.isAvailable()) {
      throw new Error('GEMINI_API_KEY is not configured or empty');
    }

    const apiKey = (this.apiKey || '').trim();
    const maxTokens = Math.min(options.maxTokens || 2500, 4096);
    const timeoutMs = Math.min(options.timeoutMs || 15000, 20000);

    const candidateModels = getGeminiCandidateModels(this.modelName, {
      includeFallbacks: !options.disableModelFallback,
    });

    const primaryModelErrors: string[] = [];
    const fallbackErrors: string[] = [];

    for (const model of candidateModels) {
      const targets = getGeminiGenerateTargets(apiKey, model);
      const supportsThinkingConfig = supportsDisableThinking(model);

      const requestBody: Record<string, unknown> = {
        contents: [
          {
            role: 'user',
            parts: [{ text: options.prompt }],
          },
        ],
        generationConfig: {
          temperature: options.temperature ?? 0.3,
          maxOutputTokens: maxTokens,
          ...(supportsThinkingConfig ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      };

      if (options.systemInstruction) {
        requestBody.systemInstruction = {
          parts: [{ text: options.systemInstruction }],
        };
      }

      let allTargetsAuthFailed = true;

      for (const target of targets) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetch(target.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify(requestBody),
            signal: controller.signal,
          });

          if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            const fatalAuth = isFatalGeminiAuthError(response.status, errorText);
            const includeBackendTag =
              target.backend === 'vertex-express' || (fatalAuth && targets.length > 1);
            const tag = includeBackendTag ? `${model} @ ${target.backend}` : model;
            const errMsg = `Gemini API error [${response.status}] (${tag}): ${sanitizeGeminiErrorText(errorText.slice(0, 220))}`;
            if (model === candidateModels[0]) {
              primaryModelErrors.push(errMsg);
            } else {
              fallbackErrors.push(errMsg);
            }
            if (!fatalAuth) {
              allTargetsAuthFailed = false;
              break;
            }
            continue;
          }

          const data = await response.json();
          const candidate = data.candidates?.[0];
          const parts: Array<{ thought?: boolean; text?: string }> = candidate?.content?.parts || [];
          const text =
            parts
              .filter((p) => !p.thought && typeof p.text === 'string')
              .map((p) => p.text)
              .join('\n') ||
            parts[0]?.text ||
            '';

          const promptTokens =
            data.usageMetadata?.promptTokenCount || Math.ceil(options.prompt.length / 4);
          const completionTokens =
            data.usageMetadata?.candidatesTokenCount || Math.ceil(text.length / 4);

          return {
            text,
            provider: 'gemini',
            model,
            tokensUsed: {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens,
            },
            isFallback: model !== candidateModels[0],
          };
        } catch (err: unknown) {
          allTargetsAuthFailed = false;
          const isAbort = (err as Error)?.name === 'AbortError';
          const tag = target.backend === 'vertex-express' ? `${model} @ ${target.backend}` : model;
          const rawMsg = isAbort
            ? `Gemini API (${tag}) timed out after ${timeoutMs}ms`
            : sanitizeGeminiErrorText((err as Error)?.message || String(err));
          if (model === candidateModels[0]) {
            primaryModelErrors.push(rawMsg);
          } else {
            fallbackErrors.push(rawMsg);
          }
          if (isAbort) {
            break;
          }
        } finally {
          clearTimeout(timeoutId);
        }
      }

      if (allTargetsAuthFailed) {
        break;
      }
    }

    const finalMsg =
      primaryModelErrors.join(' | ') ||
      fallbackErrors[0] ||
      'Gemini Provider completion failed';
    logger.warn('Gemini Provider completion failed, will trigger fallback', { error: finalMsg });
    throw new Error(finalMsg);
  }
}
