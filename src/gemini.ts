export type GeminiTextOptions = {
  apiKey: string;
  preferredModel: string;
  prompt: string;
  systemInstruction: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  totalTimeoutMs?: number;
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
  const perModelTimeoutMs = options.timeoutMs ?? 6500;
  // A hard wall-clock budget prevents a Telegram webhook from spending its full
  // execution window on repeated model timeouts. Each model is tried once.
  const deadline = Date.now() + (options.totalTimeoutMs ?? 25000);
  let lastError: Error = new Error("GEMINI_UNAVAILABLE: no model returned an answer");

  for (const model of models) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 1000) break;
    const requestTimeoutMs = Math.max(1000, Math.min(perModelTimeoutMs, remainingMs));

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
          signal: AbortSignal.timeout(requestTimeoutMs),
        },
      );

      const raw = await response.text();
      let data: GenerateContentResponse;
      try {
        data = JSON.parse(raw) as GenerateContentResponse;
      } catch {
        lastError = new Error("GEMINI_INVALID_RESPONSE: response was not JSON");
        continue;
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
        console.warn("Gemini model failed; trying the next fallback", { model, error: lastError.message });
        continue;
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
      console.warn("Gemini returned no text; trying the next fallback", { model, reason });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === "GEMINI_API_KEY_REJECTED") throw error;
      lastError = error instanceof Error ? error : new Error(message);
      console.warn("Gemini request failed; trying the next fallback", { model, error: lastError.message });
    }
  }

  throw lastError;
}
