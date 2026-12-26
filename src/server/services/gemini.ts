import { GoogleGenAI } from '@google/genai';

const MODEL_NAME = 'gemini-3.5-flash-lite';
const REQUEST_TIMEOUT_MS = 15000;

export type GeminiErrorCode =
  | 'GEMINI_MISSING_KEY'
  | 'GEMINI_RATE_LIMITED'
  | 'GEMINI_AUTH_ERROR'
  | 'GEMINI_TIMEOUT'
  | 'GEMINI_EMPTY_RESPONSE'
  | 'GEMINI_UPSTREAM_ERROR';

export class GeminiServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: GeminiErrorCode;

  constructor(statusCode: number, code: GeminiErrorCode, message: string) {
    super(message);
    this.name = 'GeminiServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

let cachedClient: { key: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey) {
    throw new GeminiServiceError(
      503,
      'GEMINI_MISSING_KEY',
      'The Match Assistant is unavailable because the AI service key is not configured on the server.',
    );
  }

  if (!cachedClient || cachedClient.key !== apiKey) {
    cachedClient = {
      key: apiKey,
      client: new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' },
          timeout: REQUEST_TIMEOUT_MS,
        },
      }),
    };
  }

  return cachedClient.client;
}

function classifyUpstreamError(error: unknown): GeminiServiceError {
  if (error instanceof GeminiServiceError) {
    return error;
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;

  if (/abort|timeout/i.test(rawMessage)) {
    return new GeminiServiceError(
      504,
      'GEMINI_TIMEOUT',
      'The Match Assistant timed out waiting for an AI response. Please retry.',
    );
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return new GeminiServiceError(
      429,
      'GEMINI_RATE_LIMITED',
      'The AI service is temporarily rate limited. Please wait briefly and try again.',
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|invalid api key/i.test(rawMessage)
  ) {
    return new GeminiServiceError(
      502,
      'GEMINI_AUTH_ERROR',
      'The server AI service credentials were rejected. Check GEMINI_API_KEY in Settings -> Secrets.',
    );
  }

  return new GeminiServiceError(
    502,
    'GEMINI_UPSTREAM_ERROR',
    'Unable to generate a match answer right now. Please try again.',
  );
}

function isRetryable(error: unknown): boolean {
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const message = error instanceof Error ? error.message : '';
  return /ECONNRESET|ETIMEDOUT|fetch failed|UNAVAILABLE/i.test(message);
}

export interface GeminiAnswerRequest {
  systemInstruction: string;
  prompt: string;
}

export type GeminiAnswerGenerator = (req: GeminiAnswerRequest) => Promise<string>;

export async function generateGeminiAnswer(req: GeminiAnswerRequest): Promise<string> {
  const client = getGeminiClient();

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const timeoutController = new AbortController();
      const timeoutHandle = setTimeout(() => {
        timeoutController.abort();
      }, REQUEST_TIMEOUT_MS);

      try {
        const interaction = await client.interactions.create(
          {
            model: MODEL_NAME,
            input: req.prompt,
            system_instruction: req.systemInstruction,
            generation_config: {
              thinking_level: 'minimal',
            },
            store: false,
          },
          { signal: timeoutController.signal, timeout: REQUEST_TIMEOUT_MS },
        );

        const text = interaction.output_text?.trim();
        if (!text) {
          throw new GeminiServiceError(
            502,
            'GEMINI_EMPTY_RESPONSE',
            'The Match Assistant returned an empty response. Please retry.',
          );
        }
        return text;
      } finally {
        clearTimeout(timeoutHandle);
      }
    } catch (error) {
      lastError = error;
      if (attempt === 0 && isRetryable(error)) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
      break;
    }
  }

  throw classifyUpstreamError(lastError);
}
