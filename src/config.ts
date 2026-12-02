const required = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const webhookSecret = required("TELEGRAM_WEBHOOK_SECRET");
if (!/^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret)) {
  throw new Error("TELEGRAM_WEBHOOK_SECRET must be 32–256 characters using only letters, numbers, _ or -.");
}

export const config = {
  botToken: required("BOT_TOKEN"),
  webhookSecret,
  appUrl: process.env.APP_URL?.trim().replace(/\/$/, "") ?? "",
  adminIds: (process.env.ADMIN_TELEGRAM_IDS ?? process.env.ADMIN_TELEGRAM_ID ?? "")
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isSafeInteger(value) && value > 0),
  supabaseUrl: process.env.SUPABASE_URL?.trim() ?? "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() ?? "",
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
  // Image generation is disabled by default because the current image model requires paid-tier access.
  // Set GEMINI_IMAGE_MODEL explicitly only after enabling billing for the Google AI Studio project.
  geminiImageModel: process.env.GEMINI_IMAGE_MODEL?.trim() ?? "",
  botLogoUrl: process.env.BOT_LOGO_URL?.trim() ?? "",
  cronSecret: process.env.CRON_SECRET?.trim() ?? "",
  supportUsername: process.env.SUPPORT_USERNAME?.trim().replace(/^@/, "") || "ak_develop2",
  websiteUrl: process.env.WEBSITE_URL?.trim() || "https://ak-develop-portfolio-rlwp.vercel.app/",
};

export const hasDatabase = Boolean(config.supabaseUrl && config.supabaseServiceRoleKey);
