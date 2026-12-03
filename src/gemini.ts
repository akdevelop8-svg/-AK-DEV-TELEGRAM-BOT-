export type GeminiTextOptions = {
  apiKey: string;
  preferredModel: string;
  prompt: string;
  systemInstruction: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  tools?: Array<Record<string, unknown>>;
};

type GenerateContentResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string; code?: number };
};

const FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
];

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function safeDetail(value: string): string {
  return value.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]").slice(0, 240);
}

function readText(data: GenerateContentResponse): string {
  return (data.candidates ?? [])
    .flatMap((candidate) => candidate.content?.parts ?? [])
    .map((part) => typeof part.text === "string" ? part.text.trim() : "")
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

/**
 * Tries the configured Gemini model first, then independent stable Flash-Lite
 * models. A 503 from one model must never prevent the next model being tried.
 * Retries only the preferred model once to keep the whole webhook within its
 * execution budget; fallback models are attempted once each.
 */
export async function generateGeminiText(options: GeminiTextOptions): Promise<string> {
  if (!options.apiKey) throw new Error("GEMINI_API_KEY_MISSING");

  const models = [...new Set([options.preferredModel, ...FALLBACK_MODELS].filter(Boolean))];
  const timeoutMs = options.timeoutMs ?? 6500;
  let lastError: Error = new Error("GEMINI_UNAVAILABLE: no model returned an answer");

  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex];
    const attempts = modelIndex === 0 ? 2 : 1;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": options.apiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: options.systemInstruction }] },
              contents: [{ role: "user", parts: [{ text: options.prompt }] }],
              generationConfig: { maxOutputTokens: options.maxOutputTokens ?? 1800 },
              ...(options.tools?.length ? { tools: options.tools } : {}),
            }),
            signal: AbortSignal.timeout(timeoutMs),
          },
        );

        const raw = await response.text();
        let data: GenerateContentResponse;
        try {
          data = JSON.parse(raw) as GenerateContentResponse;
        } catch {
          lastError = new Error("GEMINI_INVALID_RESPONSE: response was not JSON");
          break;
        }

        if (!response.ok) {
          const detail = safeDetail(String(data.error?.message ?? ""));
          if (response.status === 401 || response.status === 403) {
            throw new Error("GEMINI_API_KEY_REJECTED");
          }
          if (response.status === 429) {
            lastError = new Error("GEMINI_RATE_LIMIT: " + detail);
          } else if (response.status >= 500) {
            lastError = new Error(`GEMINI_UNAVAILABLE: HTTP ${response.status} on ${model}${detail ? " — " + detail : ""}`);
          } else if (response.status === 400 || response.status === 404) {
            lastError = new Error(`GEMINI_MODEL_OR_REQUEST_ERROR: HTTP ${response.status} on ${model}${detail ? " — " + detail : ""}`);
          } else {
            lastError = new Error(`GEMINI_HTTP_${response.status}: ${detail}`);
          }

          const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
          if (retryable && attempt + 1 < attempts) {
            await delay(900);
            continue;
          }
          break;
        }

        const answer = readText(data);
        if (answer) {
          console.info("Gemini text generation succeeded", { model });
          return answer;
        }

        const reason = data.promptFeedback?.blockReason
          || data.candidates?.[0]?.finishReason
          || "no text candidate";
        lastError = new Error("GEMINI_EMPTY_MODEL_OUTPUT: " + String(reason).slice(0, 100));
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message === "GEMINI_API_KEY_REJECTED") throw error;
        lastError = error instanceof Error ? error : new Error(message);
        const retryable = /timeout|timed out|abort|ECONNRESET|fetch failed|network|GEMINI_UNAVAILABLE|GEMINI_RATE_LIMIT/i.test(message);
        if (retryable && attempt + 1 < attempts) {
          await delay(900);
          continue;
        }
        break;
      }
    }

    if (lastError.message === "GEMINI_API_KEY_REJECTED") throw lastError;
    if (modelIndex + 1 < models.length) {
      console.warn("Gemini model failed; moving to fallback", { model, error: lastError.message });
    }
  }

  throw lastError;
}
