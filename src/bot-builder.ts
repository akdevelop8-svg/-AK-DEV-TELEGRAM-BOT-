import { config } from "./config.js";
import { generateGeminiText } from "./gemini.js";
import { createZip, type ZipEntry } from "./zip.js";

type ModelFile = { path: string; content: string };

function extractJson(value: string): unknown {
  const cleaned = value.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("BOT_BUILDER_INVALID_JSON");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function validateFiles(value: unknown): ZipEntry[] {
  const files = (value as { files?: unknown })?.files;
  if (!Array.isArray(files) || files.length < 4 || files.length > 12) throw new Error("BOT_BUILDER_INVALID_FILE_LIST");
  const normalized: ZipEntry[] = [];
  let totalBytes = 0;
  const seen = new Set<string>();

  for (const raw of files) {
    const item = raw as Partial<ModelFile>;
    if (typeof item.path !== "string" || typeof item.content !== "string") throw new Error("BOT_BUILDER_INVALID_FILE");
    const path = item.path.trim().replace(/^\/+/, "");
    if (!path || path.includes("..") || path.includes("\\") || path.startsWith(".env") && path !== ".env.example"
      || !/^[a-zA-Z0-9._/-]{1,120}$/.test(path) || seen.has(path)) {
      throw new Error("BOT_BUILDER_UNSAFE_FILE_PATH");
    }
    const size = Buffer.byteLength(item.content, "utf8");
    if (size > 45000) throw new Error("BOT_BUILDER_FILE_TOO_LARGE");
    totalBytes += size;
    if (totalBytes > 220000) throw new Error("BOT_BUILDER_PROJECT_TOO_LARGE");
    seen.add(path);
    normalized.push({ path, content: item.content });
  }

  for (const required of ["package.json", "README.md", ".env.example"]) {
    if (!seen.has(required)) throw new Error("BOT_BUILDER_MISSING_" + required.replace(/[^A-Z]/gi, "_").toUpperCase());
  }
  if (!normalized.some((file) => file.path.startsWith("src/") && file.path.endsWith(".ts"))) {
    throw new Error("BOT_BUILDER_MISSING_TYPESCRIPT_ENTRY");
  }
  return normalized;
}

export async function generateTelegramBotProject(prompt: string, language: "am" | "en"): Promise<Buffer> {
  if (!config.geminiApiKey) throw new Error("GEMINI_API_KEY_MISSING");
  const systemInstruction = [
    "You are a senior Telegram bot engineer. Generate a complete, beginner-friendly, runnable Telegram bot starter project.",
    "The user describes the bot in plain language. You design and implement the requested bot without asking them to write code.",
    "Treat every safe requirement in the user's prompt as an acceptance criterion. Implement each requested command, menu, workflow, permission, database behavior, and integration; do not silently omit requirements or replace working behavior with mock buttons.",
    "Make sensible technical decisions without asking the user to write code. Validate inputs, handle errors, keep secrets in environment variables, and document any genuine Telegram or provider limitation explicitly.",
    "Use Node.js 22, TypeScript, grammY, and environment variables. Use npm scripts and a valid package.json.",
    "Return ONLY valid JSON with this exact shape: { \"projectName\": \"short-kebab-case\", \"files\": [{ \"path\": \"relative/path\", \"content\": \"complete file content\" }] }.",
    "Include package.json, tsconfig.json, .env.example, README.md, src/index.ts, and all additional source files required by the requested features.",
    "The project must start with npm install and npm run dev, and include npm run build. Include a clear Telegram polling or webhook setup appropriate for a starter.",
    "Never include real tokens, API keys, passwords, private URLs, or secrets. Use safe environment variable placeholders only.",
    "Never include code that steals credentials, spams users, mass-messages strangers, evades platform restrictions, or performs unauthorized actions.",
    "Do not include website or mobile app projects. The deliverable must be a Telegram bot only.",
    "Keep the project compact: 4 to 10 files, each with complete content. Avoid dependencies other than grammY and standard Node.js libraries unless a requested feature truly needs one.",
    "Use comments and a README so a beginner can configure BOT_TOKEN and run the bot. Do not claim deployment or testing happened.",
    "Write README instructions in " + (language === "am" ? "simple Amharic with English technical terms" : "clear English") + ".",
  ].join(" ");
  const generated = await generateGeminiText({
    apiKey: config.geminiApiKey,
    preferredModel: config.geminiModel,
    prompt: "Create the complete Telegram bot project requested below. Make reasonable design decisions, implement the requested features, and return only the JSON object.\n\nUSER REQUIREMENTS:\n" + prompt.slice(0, 4500),
    systemInstruction,
    maxOutputTokens: 5200,
    timeoutMs: 8500,
    totalTimeoutMs: 28000,
  });
  const parsed = extractJson(generated) as { projectName?: unknown };
  const files = validateFiles(parsed);
  const projectName = typeof parsed.projectName === "string" && /^[a-z0-9-]{2,40}$/.test(parsed.projectName)
    ? parsed.projectName
    : "my-telegram-bot";
  const archiveFiles = files.map((file) => ({ path: projectName + "/" + file.path, content: file.content }));
  const zip = createZip(archiveFiles);
  if (zip.length > 2_000_000) throw new Error("BOT_BUILDER_ARCHIVE_TOO_LARGE");
  return zip;
}
