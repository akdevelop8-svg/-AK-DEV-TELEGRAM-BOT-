import { Bot, InputFile, webhookCallback } from "grammy";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { generateGeminiText } from "./gemini.js";
import {
  changeOrderStatus,
  clearSession,
  getLastBotMessageId,
  setLastBotMessageId,
  listBotChannels,
  addBotChannel,
  setBotChannelEnabled,
  removeBotChannel,
  markBotChannelPublished,
  createOrderRecord,
  createPendingReferralReward,
  databaseReady,
  ensureCustomer,
  getCustomerLanguage,
  getOrder,
  getService,
  getSession,
  listPortfolio,
  listAllPortfolio,
  listAllServices,
  listRecentOrders,
  listServices,
  getAdminStats,
  togglePortfolioProject,
  updateService,
  createPortfolioProject,
  saveOrderQuote,
  setCustomerLanguage,
  setSession,
} from "./db.js";
import { cancelKeyboard, homeKeyboard, keyboard, languageKeyboard, submitOrderKeyboard } from "./keyboards.js";
import { t, type Language } from "./i18n.js";
import { formatWebsitePricing, getWebsitePackage, websitePackages } from "./pricing.js";
import { generateAssistantImage, generateLocalImageFallback, registerAgencyFeatures } from "./agency.js";

export const bot = new Bot(config.botToken);
const localLanguages = new Map<number, Language>();
const PORTFOLIO_SHOWCASE_URL = "https://ak-develop-portfolio-two.vercel.app/";
const portfolioShowcaseLink = '<b><u><a href="' + PORTFOLIO_SHOWCASE_URL + '">AK_DEV3.COM</a></u></b>';

// Keep the public command menu short. /admin remains callable only by configured admins,
// but is deliberately omitted from every public command list.
const publicCommands = [
  { command: "start", description: "Open the AK DEVELOP menu" },
  { command: "help", description: "Help and frequently asked questions" },
  { command: "order", description: "Start a new project order" },
  { command: "portfolio", description: "Explore our work" },
  { command: "services", description: "Browse our services" },
  { command: "pricing", description: "View website packages and pricing" },
  { command: "website", description: "Website development service" },
  { command: "telegrambot", description: "Telegram bot development service" },
  { command: "assistant", description: "Chat with the AI assistant" },
  { command: "image", description: "Ask the AI assistant to create an image" },
  { command: "language", description: "Change your language" },
  { command: "contact", description: "Contact AK DEVELOP" },
  { command: "support", description: "Get customer support" },
  { command: "referrals", description: "Referral information" },
  { command: "cancel", description: "Cancel the current step" },
  { command: "faq", description: "Frequently asked questions" },
  { command: "about", description: "About AK DEVELOP" },
  { command: "packages", description: "View available packages" },
  { command: "quote", description: "Request a project quote" },
  { command: "estimate", description: "Estimate a project" },
  { command: "reviews", description: "Customer review information" },
  { command: "updates", description: "View portfolio updates" },
  { command: "home", description: "Return to the main menu" },
  { command: "myid", description: "Show your Telegram ID" },
  { command: "status", description: "View your order status" },
];
void Promise.all([
  bot.api.setMyCommands(publicCommands, { scope: { type: "default" } }),
  bot.api.setMyCommands(publicCommands, { scope: { type: "all_private_chats" } }),
]).catch((error) => console.error("Could not sync public Telegram commands:", safeErrorText(error)));

// Keep private chats tidy. Text replies remove the prior bot response; callback
// navigation edits the clicked bot message in place whenever Telegram allows it.
bot.use(async (ctx: any, next: () => Promise<void>) => {
  if (typeof ctx.answerCallbackQuery === "function") {
    const originalAnswer = ctx.answerCallbackQuery.bind(ctx);
    ctx.answerCallbackQuery = async (...args: any[]) => {
      try { return await originalAnswer(...args); }
      catch (error) {
        console.warn("Telegram callback acknowledgement failed; continuing update:", safeErrorText(error));
        return false;
      }
    };
  }
  const userId = ctx.from?.id;
  const chatId = ctx.chat?.id;
  if (ctx.chat && ctx.chat.type !== "private") return;
  if (!userId || !chatId || !databaseReady()) return next();

  let previousMessageId: number | null = null;
  try { previousMessageId = await getLastBotMessageId(userId); }
  catch (error) { console.error("Could not read previous bot message:", safeErrorText(error)); }

  const isCallback = Boolean(ctx.callbackQuery);
  const callbackMessage = isCallback ? ctx.callbackQuery?.message : null;
  if (previousMessageId && !isCallback) {
    try { await bot.api.deleteMessage(chatId, previousMessageId); }
    catch (error) { console.warn("Previous bot message was already unavailable:", safeErrorText(error)); }
    try { await setLastBotMessageId(userId, null); }
    catch (error) { console.error("Could not clear previous bot message id:", safeErrorText(error)); }
    previousMessageId = null;
  }

  const normalizeButtonStyles = (options: any): any => {
    if (!options?.reply_markup?.inline_keyboard) return options;
    return {
      ...options,
      reply_markup: {
        ...options.reply_markup,
        inline_keyboard: options.reply_markup.inline_keyboard.map((row: any[]) =>
          row.map((button: any) => ({ ...button, style: button.style ?? "primary" })),
        ),
      },
    };
  };

  const remember = async (sent: any): Promise<any> => {
    if (!sent?.message_id) return sent;
    if (previousMessageId && isCallback && previousMessageId !== sent.message_id) {
      try { await bot.api.deleteMessage(chatId, previousMessageId); }
      catch (error) { console.warn("Previous bot message could not be deleted:", safeErrorText(error)); }
    }
    try { await setLastBotMessageId(userId, sent.message_id); }
    catch (error) { console.error("Could not save latest bot message id:", safeErrorText(error)); }
    previousMessageId = sent.message_id;
    return sent;
  };

  const originalReply = ctx.reply.bind(ctx);
  ctx.reply = async (...args: any[]) => {
    if (args.length > 1) args[1] = normalizeButtonStyles(args[1]);

    if (callbackMessage && typeof args[0] === "string") {
      const options = {
        ...(args[1] ?? {}),
        // Clear stale buttons whenever the new screen does not define its own keyboard.
        reply_markup: args[1]?.reply_markup ?? { inline_keyboard: [] },
      };
      let edited = false;
      try {
        if (callbackMessage.photo?.length || callbackMessage.caption !== undefined) {
          await ctx.api.editMessageCaption(chatId, callbackMessage.message_id, {
            ...options,
            caption: args[0],
          });
        } else {
          await ctx.api.editMessageText(chatId, callbackMessage.message_id, {
            ...options,
            text: args[0],
          });
        }
        edited = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/message is not modified/i.test(message)) edited = true;
        else console.warn("Could not edit the clicked bot message; sending a replacement:", safeErrorText(error));
      }

      if (edited) {
        if (previousMessageId && previousMessageId !== callbackMessage.message_id) {
          try { await bot.api.deleteMessage(chatId, previousMessageId); }
          catch (error) { console.warn("Older bot reply could not be deleted:", safeErrorText(error)); }
        }
        try { await setLastBotMessageId(userId, callbackMessage.message_id); }
        catch (error) { console.error("Could not save edited bot message id:", safeErrorText(error)); }
        previousMessageId = callbackMessage.message_id;
        return callbackMessage;
      }
    }

    return remember(await originalReply(...args));
  };

  if (typeof ctx.replyWithPhoto === "function") {
    const originalReplyWithPhoto = ctx.replyWithPhoto.bind(ctx);
    ctx.replyWithPhoto = async (...args: any[]) => {
      if (args.length > 1) args[1] = normalizeButtonStyles(args[1]);
      return remember(await originalReplyWithPhoto(...args));
    };
  }
  if (typeof ctx.replyWithDocument === "function") {
    const originalReplyWithDocument = ctx.replyWithDocument.bind(ctx);
    ctx.replyWithDocument = async (...args: any[]) => {
      if (args.length > 1) args[1] = normalizeButtonStyles(args[1]);
      return remember(await originalReplyWithDocument(...args));
    };
  }
  await next();
});

registerAgencyFeatures(bot);

function safeErrorText(error: unknown): string {
  const flatten = (value: unknown, depth = 0): unknown => {
    if (depth > 3) return "[nested]";
    if (value instanceof Error) {
      const out: Record<string, unknown> = { name: value.name, message: value.message };
      for (const key of Object.getOwnPropertyNames(value)) {
        if (key === "stack") continue;
        try { out[key] = (value as any)[key]; } catch { /* ignore */ }
      }
      return out;
    }
    if (Array.isArray(value)) return value.slice(0, 8).map((item) => flatten(item, depth + 1));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value as Record<string, unknown>).slice(0, 24)) {
        try { out[key] = flatten((value as Record<string, unknown>)[key], depth + 1); } catch { /* ignore */ }
      }
      return out;
    }
    return value;
  };
  let raw = error instanceof Error ? error.message : String(error ?? "Unknown error");
  if (!raw || raw === "[object Object]") {
    try { raw = JSON.stringify(flatten(error)) || "Unknown error"; }
    catch { raw = "Unknown error (details could not be serialized)"; }
  }
  return raw.replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[REDACTED]")
    .replace(/(?:x-goog-api-key|authorization|api[_-]?key|token)\s*[:=]\s*[^\s,;]+/gi, "secret=[REDACTED]")
    .slice(0, 900);
}
const isAdmin = (telegramId: number): boolean => config.adminIds.includes(telegramId);
const safeText = (value: unknown): string => String(value ?? "").replace(/[<>]/g, "").slice(0, 3500);
const serviceFallback: Record<string, { en: string; am: string; descriptionEn: string; descriptionAm: string }> = {
  website: {
    en: "Website Development",
    am: "ድረ-ገጽ ልማት",
    descriptionEn: "Business websites, landing pages, portfolios, dashboards and full-stack web platforms. We focus on responsive design, performance, security and a clear customer journey.",
    descriptionAm: "የንግድ ድረ-ገጾች፣ Landing pages፣ ፖርትፎሊዮዎች፣ dashboards እና ሙሉ የድረ-ገጽ ሲስተሞች።",
  },
  bot: {
    en: "Telegram Bot Development",
    am: "Telegram Bot ልማት",
    descriptionEn: "Business automation bots, customer support flows, order management, admin tools, payments integrations and database-connected workflows.",
    descriptionAm: "የንግድ አውቶሜሽን ቦቶች፣ customer support፣ ትዕዛዝ አስተዳደር፣ admin tools እና ከዳታቤዝ ጋር የተገናኙ ሂደቶች።",
  },
};

async function languageFor(telegramId: number): Promise<Language> {
  if (databaseReady()) {
    try {
      const language = await getCustomerLanguage(telegramId);
      localLanguages.set(telegramId, language);
      return language;
    } catch (error) {
      console.error("Language lookup failed:", safeErrorText(error));
    }
  }
  return localLanguages.get(telegramId) ?? "en";
}

async function touchCustomer(user: { id: number; first_name?: string; last_name?: string; username?: string }): Promise<void> {
  if (!databaseReady()) return;
  try {
    await ensureCustomer(user);
  } catch (error) {
    console.error("Customer upsert failed:", safeErrorText(error));
  }
}


export interface GeneratedChannelPost {
  text: string;
  topic: string;
  image?: Buffer;
  imageMimeType?: string;
  imageIsVector?: boolean;
  promotional?: boolean;
  codePost?: boolean;
}

async function generateChannelPostText(prompt: string, systemInstruction: string, useSearchGrounding = false): Promise<string> {
  return generateGeminiText({
    apiKey: config.geminiApiKey,
    preferredModel: config.geminiModel,
    prompt,
    systemInstruction,
    maxOutputTokens: 700,
    timeoutMs: 5000,
    totalTimeoutMs: 15000,
    ...(useSearchGrounding ? { tools: [{ google_search: {} }] } : {}),
  });
}

function escapeTelegramHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatTelegramPost(value: string): string {
  const limit = 980;
  let output = "";
  const appendEscaped = (raw: string, budget: number): { value: string; complete: boolean } => {
    const tokens = escapeTelegramHtml(raw).match(/&(?:amp|lt|gt);|[\s\S]/g) ?? [];
    let result = "";
    for (const token of tokens) {
      if (result.length + token.length > budget) return { value: result, complete: false };
      result += token;
    }
    return { value: result, complete: true };
  };
  const fence = /```(?:[a-zA-Z0-9_+-]+)?\s*([\s\S]*?)```/g;
  let cursor = 0;
  for (const match of value.matchAll(fence)) {
    const index = match.index ?? 0;
    const normal = value.slice(cursor, index);
    const normalPart = appendEscaped(normal, limit - output.length);
    output += normalPart.value;
    if (!normalPart.complete || output.length >= limit) return output.trim();
    const open = "<pre><code>";
    const close = "</code></pre>";
    const available = limit - output.length - open.length - close.length;
    if (available <= 0) return output.trim();
    const codePart = appendEscaped(String(match[1] ?? "").trim(), available);
    output += open + codePart.value + close;
    cursor = index + match[0].length;
    if (!codePart.complete) return output.trim();
  }
  if (cursor < value.length && output.length < limit) {
    output += appendEscaped(value.slice(cursor), limit - output.length).value;
  }
  return output.trim();
}
function buildOfflineChannelPost(postType: number, postsCount: number): string {
  const round = Math.floor(postsCount / 3) % 3;
  if (postType === 0) {
    const posts = [
      "🚀 DIGITAL GROWTH WITH AK DEVELOP\n\nA strong digital presence begins with a clear, useful experience. AK DEVELOP builds responsive websites, web applications and Telegram bots that help businesses connect with customers.\n\nHave an idea? Contact @ak_develop2 to discuss your project.",
      "✨ TURN YOUR IDEA INTO A WORKING PRODUCT\n\nFrom business websites to practical Telegram automation, AK DEVELOP focuses on clean design, useful features and reliable user journeys.\n\nProject enquiries: @ak_develop2",
      "🌐 YOUR BUSINESS DESERVES A CLEAR ONLINE HOME\n\nAK DEVELOP creates websites, web apps and Telegram bot experiences with clear navigation and useful features.\n\nContact @ak_develop2 to discuss your project."
    ];
    return posts[round];
  }
  if (postType === 1) {
    const posts = [
      "💡 PRACTICAL WEB INSIGHT\n\nA useful website should make its main action obvious. Give visitors a clear headline, simple navigation, readable content and one strong next step. Test the layout on a phone before polishing desktop details.",
      "🛡️ PRACTICAL SECURITY TIP\n\nUse unique passwords, keep dependencies updated, validate input on the server and never place private API keys in browser code. Small security habits make a real difference.",
      "⚡ PERFORMANCE TIP\n\nCompress images, avoid loading scripts a page does not need and keep layouts simple. Faster pages are easier to use, especially on mobile networks."
    ];
    return posts[round];
  }
  const fence = String.fromCharCode(96).repeat(3);
  const snippets = [
    ["🧑‍💻 CODING TIP: RESPONSIVE CSS", "A flexible grid adapts to different screens:", "css", ".cards {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));\n  gap: 1rem;\n}"],
    ["🧑‍💻 CODING TIP: SAFE INPUT", "Validate and limit user input before using it:", "javascript", "function cleanName(value) {\n  return String(value ?? \"\").trim().slice(0, 80);\n}"],
    ["🧑‍💻 CODING TIP: SEMANTIC HTML", "Use semantic elements to describe page structure:", "html", "<main>\n  <h1>Welcome</h1>\n  <p>Build something useful.</p>\n</main>"]
  ];
  const item = snippets[round];
  return item[0] + "\n\n" + item[1] + "\n\n" + fence + item[2] + "\n" + item[3] + "\n" + fence;
}
function isUsableChannelPost(value: string): boolean {
  const normalized = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ").trim();
  const words = normalized.match(/[A-Za-z]{2,}/g) ?? [];
  const letters = normalized.match(/[A-Za-z]/g) ?? [];
  const visible = normalized.replace(/\s/g, "");
  if (normalized.length < 80 || words.length < 10 || letters.length < 40) return false;
  if (letters.length / Math.max(visible.length, 1) < 0.3) return false;
  if (/(.)\1{8,}/i.test(normalized) || /\\[sS]{5,}/.test(normalized)) return false;
  return true;
}

export async function generateChannelPost(postsCount: number, lastTopic: string | null): Promise<GeneratedChannelPost> {
  const postType = postsCount % 3; // 0 = promotion, 1 = technology news, 2 = code
  const promotional = postType === 0;
  const technologyNews = postType === 1;
  const codePostSlot = postType === 2;
  const systemInstruction = [
    "You are the editorial writer for AK DEVELOP's official Telegram channel.",
    "Write a ready-to-publish Telegram channel post in English only. Never use Amharic or any other language.",
    "Use a confident, helpful technology brand voice with tasteful emojis, short paragraphs and clear headings.",
    "Keep the post under 900 characters so it fits a Telegram photo caption.",
    "Never invent client names, testimonials, results, prices, statistics, dates, breaking news or unsupported facts.",
    "For coding posts, include a short, syntactically correct code example inside triple-backtick fenced code, with a language label, then explain it briefly.",
    "Do not add fake citations or claim that code was tested unless it actually was.",
    promotional
      ? "POST CATEGORY: AK DEVELOP PROMOTION. Naturally showcase AK DEVELOP's website development and Telegram bot development services. Invite readers to contact @ak_develop2 for a project quote. Do not invent prices or guarantees."
      : technologyNews
        ? "POST CATEGORY: EVERGREEN TECHNOLOGY INSIGHT. Give a practical web, software, AI-literacy or digital-security tip. Do not present it as breaking news and do not invent current events."
        : "POST CATEGORY: CODING. Teach one practical programming concept with a short, syntactically correct fenced code example, a language label and a clear explanation. Do not write a promotion or general technology news.",
  ].join(" ");
  const prompt = [
    promotional ? "Create an engaging AK DEVELOP promotional channel post in English."
      : technologyNews ? "Create a practical evergreen technology insight post in English."
      : "Create a practical coding tutorial post in English with a short fenced code snippet.",
    lastTopic ? `Avoid repeating this recent topic: ${lastTopic}.` : "Choose a clear, useful topic.",
    codePostSlot ? "Include one short fenced code block with a language label. Return only the final post."
      : "Do not include code snippets in this post. Return only the final post.",
  ].join("\n");
  let text = "";
  try {
    const generatedText = await generateChannelPostText(prompt, systemInstruction, false);
    if (!isUsableChannelPost(generatedText)) {
      console.warn("Channel text generator returned malformed content; using built-in channel content.");
      throw new Error("CHANNEL_TEXT_VALIDATION_FAILED");
    }
    text = generatedText.trim().slice(0, 900);
  } catch (error) {
    console.warn("Channel text AI unavailable; using built-in channel content:", safeErrorText(error));
    text = buildOfflineChannelPost(postType, postsCount).slice(0, 900);
  }
  const topic = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.replace(/^[:#*`🎯📌✨🚀💡🧠🛠️📣\s]+/, "").slice(0, 180) || "AK DEVELOP technology post";
  let codePost = /\x60\x60\x60[\s\S]*?\x60\x60\x60/.test(text);
  if (codePostSlot && !codePost) {
    const fallbackSnippet = ["\x60\x60\x60javascript", 'const message = "Build something useful";', "console.log(message);", "\x60\x60\x60"].join("\n");
    text = (text.slice(0, Math.max(0, 900 - fallbackSnippet.length - 3)).trim() + "\n\n" + fallbackSnippet).slice(0, 900);
    codePost = true;
  }

  // Every channel post receives a native raster image matched to its actual content.
  const imagePrompt = [
    "Create a polished 16:9 editorial image for an AK DEVELOP technology Telegram channel post.",
    "The visual must directly match the topic and message below; do not produce a generic abstract technology background.",
    "For promotional posts, use a premium modern software studio aesthetic with subtle blue, white and gold accents. Do not invent or imitate a logo, brand mark, or readable text.",
    "For technology news, illustrate the actual named technology or concept without inventing brand logos or fake UI.",
    "For coding tutorials, create a clear educational scene that visually represents the programming concept. Do not render fake code or gibberish text.",
    "Use a clear focal subject, balanced composition, realistic lighting or refined illustration as appropriate, and no watermark.",
    "Post category: " + (promotional ? "AK DEVELOP promotion" : technologyNews ? "technology news" : "coding tutorial"),
    "Post headline: " + topic,
    "Post content: " + text.slice(0, 800),
  ].join("\n");
  let generated: { buffer: Buffer; mimeType: string; isVectorFallback?: boolean };
  try {
    generated = await generateAssistantImage(imagePrompt, "16:9");
  } catch (error) {
    console.warn("Channel image AI unavailable; using local artwork:", safeErrorText(error));
    generated = await generateLocalImageFallback(imagePrompt, "16:9");
  }
  return {
    text,
    topic,
    image: generated.buffer,
    imageMimeType: generated.mimeType,
    imageIsVector: Boolean(generated.isVectorFallback),
    promotional,
    codePost: codePostSlot,
  };
}
export async function sendGeneratedChannelPost(chatId: number, post: GeneratedChannelPost): Promise<void> {
  const caption = formatTelegramPost((post.imageIsVector ? "🎨 Vector artwork\n\n" : "") + post.text);
  const mimeType = String(post.imageMimeType ?? "");
  if (post.image && ["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
    const filename = mimeType === "image/jpeg" ? "ak-develop-channel.jpg" : mimeType === "image/webp" ? "ak-develop-channel.webp" : "ak-develop-channel.png";
    try {
      await bot.api.sendPhoto(chatId, new InputFile(post.image, filename), { caption, parse_mode: "HTML" });
      return;
    } catch (error) {
      console.warn("Channel image could not be sent; falling back to a text post:", safeErrorText(error));
    }
  }
  // Text-only delivery guarantees the post can still publish when Telegram rejects the image.
  await bot.api.sendMessage(chatId, caption || escapeTelegramHtml(post.text).slice(0, 3500), { parse_mode: "HTML" });
}
/** Verifies the currently configured bot can actually publish to this channel. */
export async function assertBotCanPostToChannel(chatId: number, username?: string | null): Promise<void> {
  const me = await bot.api.getMe();
  const botLabel = me.username ? "@" + me.username : "the configured AK DEVELOP bot";
  let chat: any;
  try {
    const chatRef = username ? "@" + username.replace(/^@/, "") : chatId;
    chat = await bot.api.getChat(chatRef);
  } catch {
    throw new Error("CHANNEL_ACCESS_MISSING: Add " + botLabel + " to the channel as an administrator with Post Messages permission.");
  }
  if (chat.type !== "channel" || Number(chat.id) !== Number(chatId)) {
    throw new Error("CHANNEL_ID_MISMATCH: The saved channel no longer matches its public username. Remove and re-add the channel in Admin → Channel publishing.");
  }
  try {
    const membership = await bot.api.getChatMember(chatId, me.id);
    if (membership.status !== "administrator" || !("can_post_messages" in membership) || !membership.can_post_messages) {
      throw new Error("CHANNEL_POST_PERMISSION_MISSING: Give " + botLabel + " administrator access with Post Messages permission.");
    }
  } catch (error) {
    const message = safeErrorText(error);
    if (message.startsWith("CHANNEL_POST_PERMISSION_MISSING")) throw error;
    throw new Error("CHANNEL_ACCESS_MISSING: Telegram cannot find the configured bot in this channel. Add " + botLabel + " as an administrator with Post Messages permission, then retry.");
  }
}

async function replyHome(ctx: any, language: Language): Promise<void> {
  const message = t(language, "menu") + "\n\n🌐 FULL PORTFOLIO: " + portfolioShowcaseLink;
  await ctx.reply(message, { parse_mode: "HTML", reply_markup: homeKeyboard(language) as any });
}

async function showAdminPanel(ctx: any, language: Language): Promise<void> {
  await ctx.reply(t(language, "adminPanel"), {
    reply_markup: keyboard(
      [{ text: language === "am" ? "📥 የቅርብ ትዕዛዞች" : "📥 Recent orders", callback_data: "admin:orders", style: "primary" }],
      [{ text: language === "am" ? "🧩 አገልግሎትና ዋጋ" : "🧩 Services & prices", callback_data: "admin:services" }, { text: language === "am" ? "🏆 ፖርትፎሊዮ" : "🏆 Portfolio", callback_data: "admin:portfolio" }],
      [{ text: language === "am" ? "📊 የኤጀንሲ ዳሽቦርድ" : "📊 Agency dashboard", callback_data: "admin:dashboard", style: "success" }],
      [{ text: language === "am" ? "🔎 ደንበኛ ፈልግ" : "🔎 Find customer", callback_data: "admin:customer_search" }],
      [{ text: language === "am" ? "⭐ የደንበኛ ግምገማ" : "⭐ Customer reviews", callback_data: "admin:reviews" }, { text: language === "am" ? "🎁 ሪፈራል" : "🎁 Referral rewards", callback_data: "admin:referrals" }],
      [{ text: language === "am" ? "📊 ሪፖርት" : "📊 Reports", callback_data: "admin:stats" }],
      [{ text: language === "am" ? "📣 የቻናል ፖስት አስተዳደር" : "📣 Channel publishing", callback_data: "admin:channels" }],
      [{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home" }],
    ) as any,
  });
}

async function notifyAdmins(order: any, customer: any): Promise<boolean> {
  const message = [
    "🆕 NEW ORDER — AK DEVELOP",
    "Order: " + order.id,
    ("Customer: " + (customer.first_name ?? "") + " " + (customer.last_name ?? "")).trim(),
    "Telegram ID: " + customer.id,
    "Username: " + (customer.username ? "@" + customer.username : "not set"),
    "Service: " + order.service_slug,
    "Project: " + safeText(order.project_name),
    "Budget: " + safeText(order.budget),
    "Deadline: " + safeText(order.deadline),
    "Details: " + safeText(order.description),
    "Attachments: " + (order.attachments ?? []).length,
  ].join("\n");
  const actions = keyboard(
    [{ text: "✅ Accept", callback_data: "admin:accept:" + order.id, style: "success" }, { text: "💬 Send quote", callback_data: "admin:quote:" + order.id, style: "primary" }],
    [{ text: "⚙ In progress", callback_data: "admin:progress:" + order.id }, { text: "❌ Reject", callback_data: "admin:reject:" + order.id, style: "danger" }],
  );
  let delivered = 0;
  for (const adminId of config.adminIds) {
    try {
      await bot.api.sendMessage(adminId, message, { reply_markup: actions as any });
      delivered += 1;
      for (const item of (order.attachments ?? []) as Array<Record<string, unknown>>) {
        const fileId = String(item.file_id ?? "");
        if (!fileId) continue;
        const caption = "Reference file for order " + order.id;
        if (item.type === "photo") await bot.api.sendPhoto(adminId, fileId, { caption });
        else if (item.type === "video") await bot.api.sendVideo(adminId, fileId, { caption });
        else if (item.type === "document") await bot.api.sendDocument(adminId, fileId, { caption });
      }
    } catch (error) {
      console.error("Could not notify admin " + adminId + ":", safeErrorText(error));
    }
  }
  return delivered > 0;
}

async function showServices(ctx: any, language: Language): Promise<void> {
  let services: any[] = [];
  if (databaseReady()) {
    try { services = await listServices(); } catch (error) { console.error("Services read failed:", safeErrorText(error)); }
  }
  if (!services.length && !databaseReady()) {
    services = Object.entries(serviceFallback).map(([slug, item], index) => ({
      slug,
      title_en: item.en,
      title_am: item.am,
      description_en: item.descriptionEn,
      description_am: item.descriptionAm,
      sort_order: index,
    }));
  }
  if (!services.length) {
    await ctx.reply(language === "am" ? "አሁን ላይ ንቁ አገልግሎት የለም። እባክዎ ቆይተው ይሞክሩ።" : "There are no active services at the moment. Please check back later.", {
      reply_markup: keyboard([{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home" }]) as any,
    });
    return;
  }
  const visibleChoices = services.filter((service) => service.slug === "website" || service.slug === "bot");
  const rows = visibleChoices.map((service) => [{
    text: service.slug === "website" ? "🌐 WEBSITE DEVELOPMENT" : "🤖 TELEGRAM BOT DEVELOPMENT",
    callback_data: `service:${service.slug}`,
    style: "primary" as const,
  }]);
  if (!rows.length) return ctx.reply(language === "am" ? "አገልግሎቶች ለጊዜው ዝግ ናቸው።" : "Services are temporarily unavailable.");
  rows.push([{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home", style: "primary" as const }]);
  await ctx.reply(t(language, "services"), { reply_markup: { inline_keyboard: rows } as any, parse_mode: "Markdown" });
}

async function showService(ctx: any, language: Language, slug: string): Promise<void> {
  let service: any = null;
  if (databaseReady()) {
    try { service = await getService(slug); } catch (error) { console.error("Service lookup failed:", safeErrorText(error)); }
    if (!service) return ctx.reply(t(language, "unknown"));
  }
  const fallback = serviceFallback[slug];
  if (!service && !fallback) {
    await ctx.reply(t(language, "unknown"));
    return;
  }
  const title = language === "am" ? (service?.title_am || fallback?.am || slug) : (service?.title_en || fallback?.en || slug);
  const description = language === "am"
    ? (service?.description_am || fallback?.descriptionAm || "")
    : (service?.description_en || fallback?.descriptionEn || "");
  const price = slug === "website"
    ? `\n\n${language === "am" ? "የቋሚ የድረ-ገጽ ፓኬጆች ዋጋ ከ5,500 እስከ 20,000 ETB ነው። ዝርዝሩን ከPricing ይመልከቱ።" : "Fixed website packages range from 5,500 to 20,000 ETB. Open Pricing for the full inclusions."}`
    : service?.starting_price
      ? `\n\n${language === "am" ? "መነሻ ዋጋ" : "Starting price"}: ${safeText(service.starting_price)}`
      : `\n\n${language === "am" ? "ዋጋው በፕሮጀክቱ ዝርዝር ላይ ይመሰረታል።" : "Pricing is tailored to your project requirements."}`;
  await ctx.reply(`*${title}*\n\n${description}${price}`, {
    parse_mode: "Markdown",
    reply_markup: keyboard(
      [{ text: language === "am" ? "📝 ለዚህ አገልግሎት ትዕዛዝ" : "📝 Request this service", callback_data: `order:${slug}`, style: "success" }],
      ...(slug === "website" ? [[{ text: language === "am" ? "💰 የዋጋ ፓኬጆች" : "💰 View website packages", callback_data: "menu:pricing", style: "primary" as const }]] : []),
      [{ text: language === "am" ? "⬅ አገልግሎቶች" : "⬅ Services", callback_data: "menu:services" }, { text: "🏠 Menu", callback_data: "menu:home" }],
    ) as any,
  });
}

bot.command("start", async (ctx) => {
  if (!ctx.from) return;
  await touchCustomer(ctx.from);
  const language = await languageFor(ctx.from.id);
  const logoUrl = config.botLogoUrl || (config.appUrl ? `${config.appUrl}/ak-develop-logo.png` : "");
  const menu = homeKeyboard(language) as any;
  if (logoUrl) {
    try {
      await ctx.replyWithPhoto(logoUrl, {
        caption: t(language, "welcome"),
        parse_mode: "HTML",
        reply_markup: menu,
      });
      return;
    } catch (error) {
      console.error("Bot logo delivery failed:", safeErrorText(error));
    }
  }
  await ctx.reply(t(language, "welcome"), { parse_mode: "HTML", reply_markup: menu });
});

async function sendWebsitePricing(ctx: any, language: Language): Promise<void> {
  const rows = websitePackages.map((item) => [{
    text: `${item.id === "pro" ? (language === "am" ? "⭐ PRO • ታዋቂ" : "⭐ PRO • POPULAR") : item.name} • ${item.price.toLocaleString("en-US")} ETB`,
    callback_data: `package:${item.id}`,
    style: item.id === "pro" ? ("success" as const) : ("primary" as const),
  }]);
  rows.push([{
    text: language === "am" ? "🤖 TELEGRAM BOT • ዋጋ ጠይቅ" : "🤖 TELEGRAM BOT • Request a quote",
    callback_data: "order:bot",
    style: "success",
  }]);
  rows.push([{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home", style: "primary" }]);
  const botNote = language === "am"
    ? "\\n\\n🤖 *Telegram Bot Development*\\nዋጋው በሚፈለጉት ባህሪያትና በፕሮጀክቱ ውስብስብነት ይወሰናል። ትክክለኛ ዋጋ ለማግኘት ORDER ይጫኑ።"
    : "\\n\\n🤖 *Telegram Bot Development*\\nPricing is based on the features and complexity required. Choose ORDER to request a tailored quote.";
  await ctx.reply(formatWebsitePricing(language) + botNote, { reply_markup: { inline_keyboard: rows } as any, parse_mode: "Markdown" });
}

bot.command("pricing", async (ctx) => {
  if (!ctx.from) return;
  await sendWebsitePricing(ctx, await languageFor(ctx.from.id));
});

bot.command("help", async (ctx) => {
  if (!ctx.from) return;
  const language = await languageFor(ctx.from!.id);
  await ctx.reply(t(language, "help"));
});

const commandShortcut = async (ctx: any, label: string, callbackData: string): Promise<void> => {
  await ctx.reply(label, { reply_markup: keyboard([{ text: "➡ Open", callback_data: callbackData, style: "success" }]) as any });
};

bot.command("order", async (ctx) => commandShortcut(ctx, "📝 Start a new AK DEVELOP project order.", "menu:order"));
bot.command("portfolio", async (ctx) => commandShortcut(ctx, "🏆 Explore selected AK DEVELOP projects.", "menu:portfolio"));
bot.command("services", async (ctx) => showServices(ctx, await languageFor(ctx.from!.id)));
bot.command("website", async (ctx) => showService(ctx, await languageFor(ctx.from!.id), "website"));
bot.command("telegrambot", async (ctx) => showService(ctx, await languageFor(ctx.from!.id), "bot"));
bot.command("assistant", async (ctx) => commandShortcut(ctx, "🤖 Start a conversation with AK DEVELOP AI Assistant.", "menu:assistant"));
bot.command("image", async (ctx) => commandShortcut(ctx, "🎨 Ask the AI assistant to create an image or visual explanation.", "menu:assistant"));
bot.command("contact", async (ctx) => commandShortcut(ctx, "📞 Contact AK DEVELOP.", "menu:contact"));
bot.command("support", async (ctx) => commandShortcut(ctx, "💬 Open AK DEVELOP support.", "menu:contact"));
bot.command("referrals", async (ctx) => commandShortcut(ctx, "🎁 Open your referral dashboard.", "menu:referrals"));
bot.command("faq", async (ctx) => ctx.reply(t(await languageFor(ctx.from!.id), "help")));
bot.command("about", async (ctx) => ctx.reply("<b>✨ AK DEVELOP™</b>\\n<b>WE BUILD. WE IMPROVE. WE GROW.</b>\\n<code>WEB • APPS • TELEGRAM AUTOMATION</code>\\n\\n🌐 FULL PORTFOLIO: " + portfolioShowcaseLink, { parse_mode: "HTML" }));
bot.command("packages", async (ctx) => sendWebsitePricing(ctx, await languageFor(ctx.from!.id)));
bot.command("quote", async (ctx) => commandShortcut(ctx, "🧾 Tell us about your project to request a tailored quote.", "menu:order"));
bot.command("estimate", async (ctx) => commandShortcut(ctx, "🧮 Choose a website package or request a custom bot estimate.", "menu:estimate"));
bot.command("reviews", async (ctx) => ctx.reply("⭐ Customer reviews are collected after an order is marked completed. Start or track a project from the main menu.", { reply_markup: keyboard([{ text: "📦 My project status", callback_data: "menu:orders" }]) as any }));
bot.command("updates", async (ctx) => commandShortcut(ctx, "🚀 Explore our latest portfolio updates.", "menu:portfolio"));
bot.command("home", async (ctx) => replyHome(ctx, await languageFor(ctx.from!.id)));
bot.command("status", async (ctx) => commandShortcut(ctx, "📦 Open your project order status.", "menu:orders"));
bot.command("cancel", async (ctx) => {
  if (databaseReady() && ctx.from) {
    try { await clearSession(ctx.from.id); } catch (error) { console.error("Cancel command failed:", safeErrorText(error)); }
  }
  await ctx.reply(t(await languageFor(ctx.from!.id), "cancelled"));
});

bot.command("language", async (ctx) => {
  if (!ctx.from) return;
  await ctx.reply("Choose your language / ቋንቋ ይምረጡ", { reply_markup: languageKeyboard() as any });
});

bot.command("myid", async (ctx) => {
  if (!ctx.from) return;
  await ctx.reply(`Your Telegram ID: ${ctx.from!.id}\n${isAdmin(ctx.from!.id) ? "Admin access: enabled" : "Admin access: not enabled"}`);
});

bot.command("admin", async (ctx) => {
  if (!ctx.from) return;
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  return showAdminPanel(ctx, language);
});

bot.callbackQuery("menu:home", async (ctx) => {
  await ctx.answerCallbackQuery();
  await replyHome(ctx, await languageFor(ctx.from!.id));
});

bot.callbackQuery("menu:language", async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.reply("Choose your language / ቋንቋ ይምረጡ", { reply_markup: languageKeyboard() as any });
});

bot.callbackQuery(/^lang:(am|en)$/, async (ctx) => {
  const language = ctx.match[1] as Language;
  localLanguages.set(ctx.from!.id, language);
  if (databaseReady()) {
    try { await setCustomerLanguage(ctx.from!.id, language); } catch (error) { console.error("Language save failed:", safeErrorText(error)); }
  }
  await ctx.answerCallbackQuery({ text: language === "am" ? "ቋንቋ ተቀይሯል" : "Language updated" });
  await replyHome(ctx, language);
});

bot.callbackQuery("menu:services", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showServices(ctx, await languageFor(ctx.from!.id));
});

bot.callbackQuery(/^service:([a-z0-9_-]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await showService(ctx, await languageFor(ctx.from!.id), ctx.match[1]);
});

bot.callbackQuery("menu:pricing", async (ctx) => {
  await ctx.answerCallbackQuery();
  await sendWebsitePricing(ctx, await languageFor(ctx.from!.id));
});

bot.callbackQuery("menu:portfolio", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  let projects: any[] = [];
  if (databaseReady()) {
    try { projects = await listPortfolio(); }
    catch (error) {
      console.error("Portfolio read failed:", safeErrorText(error));
      return ctx.reply(language === "am" ? "ፖርትፎሊዮውን መጫን አልተቻለም። እባክዎ እንደገና ይሞክሩ።" : "The portfolio could not be loaded. Please try again.");
    }
  }
  const priority = ["AK DEVELOP — Official Website", "Coca-Cola Platform", "Zentro"];
  const rank = (project: any) => { const i = priority.indexOf(String(project.title ?? "")); return i < 0 ? priority.length : i; };
  projects.sort((a, b) => rank(a) - rank(b) || Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
  if (!projects.length) {
    const emptyText = language === "am"
      ? "<b>🏆 AK DEVELOP • ፖርትፎሊዮ</b>\n\nእስካሁን ይፋዊ ፕሮጀክት አልተጨመረም።\n\n🌐 ሙሉ ፖርትፎሊዮ: " + portfolioShowcaseLink
      : "<b>🏆 AK DEVELOP • PORTFOLIO</b>\n\nNo public projects have been added yet.\n\n🌐 Full portfolio: " + portfolioShowcaseLink;
    return ctx.reply(emptyText, { parse_mode: "HTML", reply_markup: keyboard([{ text: "📝 ORDER", callback_data: "menu:order", style: "success" }]) as any });
  }
  const blocks = projects.map((project, index) => {
    const title = escapeTelegramHtml(safeText(project.title).slice(0, 110));
    const category = escapeTelegramHtml(safeText(project.category).slice(0, 60));
    const description = escapeTelegramHtml(safeText(project.description).replace(/\s+/g, " ").slice(0, 220));
    return "<b>" + (index + 1) + ". " + (project.featured ? "⭐ " : "🚀 ") + title + "</b>" +
      (category ? "\n<code>" + category + "</code>" : "") + (description ? "\n" + description : "");
  });
  const rows: any[][] = [];
  for (const project of projects) {
    const links: any[] = [];
    if (project.demo_url) {
      const websiteName = safeText(project.title).replace(/\s+/g, " ").trim().slice(0, 55) || "Website";
      links.push({ text: "🌐 " + websiteName, url: String(project.demo_url) });
    }
    if (project.video_url) links.push({ text: "🎬 Video", url: String(project.video_url) });
    if (project.repository_url) links.push({ text: "💻 Source", url: String(project.repository_url) });
    if (links.length) rows.push(links);
  }
  rows.push([{ text: language === "am" ? "📝 ፕሮጀክት ይዘዙ" : "📝 Start a project", callback_data: "menu:order", style: "success" }]);
  rows.push([{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home" }]);
  const heading = language === "am"
    ? "<b>🏆 AK DEVELOP • ሁሉም ፕሮጀክቶች</b>\n<code>" + projects.length + " PROJECTS • COMPLETE SHOWCASE</code>\n\nየድረ-ገጾቹ ስም በቁልፎቹ ላይ ተቀምጧል።"
    : "<b>🏆 AK DEVELOP • ALL PROJECTS</b>\n<code>" + projects.length + " PROJECTS • COMPLETE SHOWCASE</code>\n\nWebsite names are used as the link labels below.";
  const text = heading + "\n\n" + blocks.join("\n\n") + "\n\n🌐 FULL PORTFOLIO: " + portfolioShowcaseLink;
  await ctx.reply(text, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } as any });
});
bot.callbackQuery("menu:order", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  await showServices(ctx, language);
});

bot.callbackQuery(/^package:(basic|growth|pro|premium|elite)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  const selected = getWebsitePackage(ctx.match[1]);
  if (!selected) return ctx.reply(t(language, "unknown"));
  await touchCustomer(ctx.from!);
  try {
    const activeService = await getService("website");
    if (!activeService) return ctx.reply(t(language, "unknown"));
    await setSession(ctx.from!.id, "order_details", {
      service_slug: "website",
      package_id: selected.id,
      package_name: selected.name,
      package_price: selected.price,
      budget: `${selected.name} package — ${selected.price.toLocaleString("en-US")} ETB`,
      attachments: [],
      idempotency_key: randomUUID(),
    });
    const selectedText = language === "am"
      ? `✅ ${selected.name} ፓኬጅን መርጠዋል — ${selected.price.toLocaleString("en-US")} ETB.\n`
      : `✅ You selected the ${selected.name} package — ${selected.price.toLocaleString("en-US")} ETB.\n`;
    await ctx.reply(selectedText + t(language, "orderStart"), { reply_markup: cancelKeyboard(language) as any });
  } catch (error) {
    console.error("Website package selection failed:", safeErrorText(error));
    return ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^order:(website|bot)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  await touchCustomer(ctx.from!);
  const slug = ctx.match[1];
  if (databaseReady()) {
    try {
      const activeService = await getService(slug);
      if (!activeService) return ctx.reply(t(language, "unknown"));
    } catch (error) {
      console.error("Order service validation failed:", safeErrorText(error));
      return ctx.reply(t(language, "orderFailed"));
    }
  } else if (!serviceFallback[slug]) {
    return ctx.reply(t(language, "unknown"));
  }
  await setSession(ctx.from!.id, "order_details", { service_slug: slug, attachments: [], idempotency_key: randomUUID() });
  await ctx.reply(t(language, "orderStart"), { reply_markup: cancelKeyboard(language) as any });
});

bot.callbackQuery("menu:contact", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  const support = config.supportUsername
    ? `https://t.me/${config.supportUsername}`
    : config.websiteUrl;
  await ctx.reply(t(language, "contact"), {
    reply_markup: keyboard(
      ...(support ? [[{ text: language === "am" ? "💬 Support ያነጋግሩ" : "💬 Contact support", url: support, style: "primary" as const }]] : []),
      [{ text: language === "am" ? "📝 ትዕዛዝ ይስጡ" : "📝 Place an order", callback_data: "menu:order", style: "success" }],
    ) as any,
  });
});

bot.callbackQuery("flow:cancel", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (databaseReady()) {
    try { await clearSession(ctx.from!.id); } catch (error) { console.error(safeErrorText(error)); }
  }
  await ctx.reply(t(await languageFor(ctx.from!.id), "cancelled"));
});

bot.callbackQuery("order:skipfiles", async (ctx) => {
  await ctx.answerCallbackQuery();
  await submitOrder(ctx);
});
bot.callbackQuery("order:submit", async (ctx) => {
  await ctx.answerCallbackQuery();
  await submitOrder(ctx);
});

async function submitOrder(ctx: any): Promise<void> {
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  if (config.adminIds.length === 0) return ctx.reply("The bot administrator is not configured yet. Your request was not submitted.");
  try {
    const session = await getSession(ctx.from!.id);
    if (!session || session.state !== "order_attachments") return ctx.reply(t(language, "unknown"));
    const payload = session.payload;
    const order = await createOrderRecord({
      customerId: ctx.from!.id,
      idempotencyKey: String(payload.idempotency_key ?? randomUUID()),
      projectName: String(payload.project_name ?? "Untitled project"),
      serviceSlug: String(payload.service_slug ?? "website"),
      description: [payload.package_id ? `Selected website package: ${String(payload.package_name ?? payload.package_id)} — ${String(payload.package_price ?? "")} ETB.` : "", String(payload.description ?? "")].filter(Boolean).join("\n\n"),
      budget: String(payload.budget ?? "Not specified"),
      deadline: String(payload.deadline ?? "Not specified"),
      attachments: Array.isArray(payload.attachments) ? payload.attachments as Array<Record<string, unknown>> : [],
    });
    const adminNotified = await notifyAdmins(order, ctx.from!);
    await clearSession(ctx.from!.id);
    const confirmationKey = adminNotified ? "orderSaved" : "orderSavedPendingAdmin";
    await ctx.reply(t(language, confirmationKey).replace("{id}", order.id), {
      reply_markup: keyboard(
        [{ text: language === "am" ? "📦 ትዕዛዞቼን እይ" : "📦 Track my order", callback_data: "menu:orders", style: "success" }],
        [{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home", style: "primary" }],
      ) as any,
    });
  } catch (error) {
    console.error("Order submission failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
}

bot.callbackQuery("admin:services", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  try {
    const services = await listAllServices();
    const rows = services.map((service) => [{
      text: `${service.active ? "🟢" : "⚪"} ${service.title_en} • ${service.starting_price ?? "Quote"}`,
      callback_data: `admin:svc:${service.slug}`,
    }]);
    rows.push([{ text: "⬅ Admin panel", callback_data: "admin:panel" }]);
    await ctx.reply("🧩 SERVICES & PRICING\nSelect a service to manage visibility or its displayed starting price.", { reply_markup: { inline_keyboard: rows } as any });
  } catch (error) { console.error(safeErrorText(error)); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery(/^admin:svc:([a-z0-9_-]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  const slug = ctx.match[1];
  try {
    const services = await listAllServices();
    const service = services.find((item) => item.slug === slug);
    if (!service) return ctx.reply(t(await languageFor(ctx.from!.id), "notFound"));
    await ctx.reply(`${service.title_en}\nActive: ${service.active ? "Yes" : "No"}\nDisplayed starting price: ${service.starting_price ?? "Not set"}`, {
      reply_markup: keyboard(
        [{ text: service.active ? "⚪ Hide service" : "🟢 Publish service", callback_data: `admin:svc_toggle:${slug}` }],
        [{ text: "💲 Set starting price", callback_data: `admin:svc_price:${slug}`, style: "primary" }],
        [{ text: "⬅ Services", callback_data: "admin:services" }],
      ) as any,
    });
  } catch (error) { console.error(safeErrorText(error)); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery(/^admin:svc_toggle:([a-z0-9_-]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  try {
    const services = await listAllServices();
    const service = services.find((item) => item.slug === ctx.match[1]);
    if (!service) return ctx.reply(t(await languageFor(ctx.from!.id), "notFound"));
    await updateService(service.slug, { active: !service.active });
    await ctx.reply(`Updated ${service.title_en}: ${!service.active ? "visible" : "hidden"}.`);
  } catch (error) { console.error(safeErrorText(error)); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery(/^admin:svc_price:([a-z0-9_-]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(await languageFor(ctx.from!.id), "noDatabase"));
  await setSession(ctx.from!.id, "admin_service_price", { service_slug: ctx.match[1] });
  await ctx.reply("Send the starting-price label exactly as customers should see it (include currency). Send `-` to clear it.");
});

bot.callbackQuery("admin:portfolio", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  try {
    const projects = await listAllPortfolio();
    const rows = projects.map((project) => [{
      text: `${project.visible ? "🟢" : "⚪"} ${String(project.title).slice(0, 35)}`,
      callback_data: `admin:project_toggle:${project.id}`,
    }]);
    rows.unshift([{ text: "➕ Add project", callback_data: "admin:project_add" }]);
    rows.push([{ text: "⬅ Admin panel", callback_data: "admin:panel" }]);
    await ctx.reply("🏆 PORTFOLIO MANAGER\nTap a project to publish or hide it.", { reply_markup: { inline_keyboard: rows } as any });
  } catch (error) { console.error(safeErrorText(error)); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery(/^admin:project_toggle:([0-9a-f-]{36})$/i, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  try {
    const projects = await listAllPortfolio();
    const project = projects.find((item) => item.id === ctx.match[1]);
    if (!project) return ctx.reply(t(await languageFor(ctx.from!.id), "notFound"));
    await togglePortfolioProject(project.id, !project.visible);
    await ctx.reply(`${project.title}: ${!project.visible ? "published" : "hidden"}.`);
  } catch (error) { console.error(safeErrorText(error)); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery("admin:project_add", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(await languageFor(ctx.from!.id), "noDatabase"));
  try { await setSession(ctx.from!.id, "admin_project_create", { step: "title" }); }
  catch (error) { console.error("Portfolio wizard start failed:", safeErrorText(error)); return ctx.reply("Could not start the portfolio wizard. Please try again."); }
  await ctx.reply("➕ ADD PORTFOLIO PROJECT\n\nStep 1/6 — Send the project / website name.", {
    reply_markup: keyboard([{ text: "✖ Cancel", callback_data: "flow:cancel" }]) as any,
  });
});

bot.callbackQuery("admin:channels", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  try {
    const channels = await listBotChannels();
    const rows: Array<Array<{ text: string; callback_data: string; style?: "primary" | "success" | "danger" }>> = [
      [{ text: "➕ Add an authorized channel", callback_data: "admin:channel_add" }],
    ];
    for (const channel of channels) {
      const id = String(channel.chat_id);
      rows.push([{ text: `${channel.enabled ? "🟢 ACTIVE" : "⏸ PAUSED"} • ${String(channel.chat_title).slice(0, 38)}`, callback_data: `admin:channel_toggle:${id}` }]);
      rows.push([
        { text: "🚀 Publish now", callback_data: `admin:channel_post_now:${id}` },
        { text: "🗑 Remove", callback_data: `admin:channel_remove:${id}` },
      ]);
    }
    rows.push([{ text: "⬅ Admin panel", callback_data: "admin:panel" }]);
    const note = channels.length
      ? "The bot publishes 3 scheduled posts per day: one AK DEVELOP promotion, one practical technology insight and one coding tip. Built-in content and local artwork are used when AI quotas are exhausted."
      : "No channels are registered. Add your channel after giving the bot administrator permission to Post Messages.";
    await ctx.reply(`📣 CHANNEL PUBLISHING\n\n${note}`, { reply_markup: { inline_keyboard: rows } as any });
  } catch (error) {
    console.error("Channel manager read failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery("admin:channel_add", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  await setSession(ctx.from!.id, "admin_channel_add", {});
  await ctx.reply("📣 Send your channel username (for example @akdevelop) or its numeric channel ID. The bot first checks that it is an administrator with Post Messages permission.");
});

bot.callbackQuery(/^admin:channel_toggle:(-100\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  try {
    const channels = await listBotChannels();
    const channel = channels.find((item) => String(item.chat_id) === ctx.match[1]);
    if (!channel) return ctx.reply(t(language, "notFound"));
    await setBotChannelEnabled(channel.chat_id, !channel.enabled);
    await ctx.reply(`${channel.chat_title}: ${!channel.enabled ? "automatic posts enabled" : "automatic posts paused"}.`);
  } catch (error) {
    console.error("Channel toggle failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^admin:channel_remove:(-100\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  try {
    await removeBotChannel(Number(ctx.match[1]));
    await ctx.reply("✅ Channel removed. The bot will no longer publish there.");
  } catch (error) {
    console.error("Channel removal failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^admin:channel_post_now:(-100\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  const channelId = Number(ctx.match[1]);
  let channel: any = null;
  let post: GeneratedChannelPost | null = null;
  try {
    channel = (await listBotChannels()).find((item) => item.chat_id === channelId);
    if (!channel) return ctx.reply(t(language, "notFound"));
    await assertBotCanPostToChannel(channelId, channel.username);
    post = await generateChannelPost(channel.posts_count, channel.last_topic);
    await sendGeneratedChannelPost(channelId, post);
  } catch (error) {
    const detail = safeErrorText(error).replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]");
    console.error("Manual channel publishing failed:", detail);
    const lower = detail.toLowerCase();
    const friendly = detail.startsWith("CHANNEL_ACCESS_MISSING") || detail.startsWith("CHANNEL_POST_PERMISSION_MISSING") || detail.startsWith("CHANNEL_ID_MISMATCH")
      ? detail
      : /chat not found|bot is not a member|not enough rights|post_messages|administrator rights/.test(lower)
        ? "The bot does not have permission to post in this channel. Check that it is an administrator with Post Messages permission."
        : /cant parse entities|cannot parse entities|caption is too long|parse_mode/.test(lower)
          ? "Telegram rejected the post formatting. The formatting error has been recorded."
          : /429|too many requests|retry after/.test(lower)
            ? "Telegram rate-limited the bot. Please retry after a short pause."
            : /gemini|quota|rate.limit/.test(lower)
              ? "The AI provider is temporarily unavailable. Please retry; the channel has not received a new post."
              : detail || "An unknown error occurred. Check the Vercel runtime log for diagnostic details.";
    return ctx.reply("⚠️ <b>PUBLISH FAILED</b>\n\nReason: " + escapeTelegramHtml(friendly), { parse_mode: "HTML" });
  }
  // If delivery succeeded but the tracking write fails, do not report a false publish failure.
  try {
    if (post) await markBotChannelPublished(channelId, post.topic, "manual");
  } catch (trackingError) {
    console.error("Channel post was sent but publish tracking could not be updated:", safeErrorText(trackingError));
    return ctx.reply("✅ Post published to " + safeText(channel.chat_title) + ".\n⚠️ The channel counter could not be updated; please check the channel manager.");
  }
  return ctx.reply("✅ Post successfully published to " + safeText(channel.chat_title) + ".");
});
bot.callbackQuery("admin:stats", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  try {
    const stats = await getAdminStats();
    await ctx.reply(`📊 AK DEVELOP REPORT\nCustomers: ${stats.customers}\nTotal orders: ${stats.orders}\nOpen orders: ${stats.openOrders}\nPortfolio projects: ${stats.projects}`);
  } catch (error) { console.error(safeErrorText(error)); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery("admin:panel", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(await languageFor(ctx.from!.id), "noDatabase"));
  await showAdminPanel(ctx, await languageFor(ctx.from!.id));
});

bot.callbackQuery("admin:orders", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  try {
    const orders = await listRecentOrders();
    if (!orders.length) return ctx.reply(t(language, "adminNoOrders"));
    const rows = orders.map((order) => [{
      text: `${order.service_slug} • ${order.status} • ${String(order.id).slice(0, 8)}`,
      callback_data: `admin:view:${order.id}`,
    }]);
    await ctx.reply(t(language, "adminOrderList"), { reply_markup: { inline_keyboard: rows } as any, parse_mode: "Markdown" });
  } catch (error) {
    console.error("Admin order list failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^admin:view:([0-9a-f-]{36})$/i, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  try {
    const order = await getOrder(ctx.match[1]);
    if (!order) return ctx.reply(t(language, "notFound"));
    const text = [
      "ORDER REVIEW",
      `ID: ${order.id}`,
      `Customer ID: ${order.customer_telegram_id}`,
      `Service: ${order.service_slug}`,
      `Project: ${safeText(order.project_name)}`,
      `Status: ${order.status}`,
      `Budget: ${safeText(order.budget)}`,
      `Deadline: ${safeText(order.deadline)}`,
      `Description: ${safeText(order.description)}`,
      `Attachments: ${(order.attachments ?? []).length}`,
      order.quote_text ? `Quote: ${safeText(order.quote_text)}` : "",
    ].filter(Boolean).join("\n");
    const actions = keyboard(
      [{ text: "✅ Accept", callback_data: `admin:accept:${order.id}`, style: "success" }, { text: "💬 Quote", callback_data: `admin:quote:${order.id}`, style: "primary" }],
      [{ text: "⚙ In progress", callback_data: `admin:progress:${order.id}` }, { text: "🏁 Complete", callback_data: `admin:complete:${order.id}` }],
      [{ text: "❌ Reject", callback_data: `admin:reject:${order.id}`, style: "danger" }],
    );
    await ctx.reply(text, { reply_markup: actions as any });
  } catch (error) {
    console.error("Admin order view failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^admin:(accept|progress|complete|reject):([0-9a-f-]{36})$/i, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  const action = ctx.match[1];
  const id = ctx.match[2];
  const statusMap: Record<string, string> = { accept: "accepted", progress: "in_progress", complete: "completed", reject: "rejected" };
  try {
    const order = await changeOrderStatus(id, statusMap[action], ctx.from!.id);
    const completed = statusMap[action] === "completed";
    if (completed) {
      try { await createPendingReferralReward(order.id); }
      catch (rewardError) { console.error("Could not create pending referral reward:", safeErrorText(rewardError)); }
    }
    const message = `Your AK Develop order status is now: ${statusMap[action].replace("_", " ")}.\nReference: ${order.id}`;
    await bot.api.sendMessage(order.customer_telegram_id, message, completed ? {
      reply_markup: {
        inline_keyboard: [[{ text: "⭐ Rate your project", callback_data: `review:start:${order.id}` }]],
      },
    } : undefined);
    await ctx.reply(t(language, "statusUpdated"));
  } catch (error) {
    console.error("Admin status update failed:", safeErrorText(error));
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^admin:quote:([0-9a-f-]{36})$/i, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  await setSession(ctx.from!.id, "admin_quote", { order_id: ctx.match[1] });
  await ctx.reply(t(language, "quotePrompt"), { reply_markup: cancelKeyboard(language) as any });
});

bot.on("message:photo", async (ctx, next) => {
  if (!ctx.from || ctx.chat.type !== "private" || !isAdmin(ctx.from.id) || !databaseReady()) return next();
  try {
    const session = await getSession(ctx.from.id);
    if (session?.state === "admin_project_create" && String(session.payload.step ?? "") === "cover") {
      await setSession(ctx.from.id, "admin_project_create", { ...session.payload, cover_url: null, step: "demo" });
      await ctx.reply("Portfolio images are no longer requested. Step 4/6 — Send the live website URL, or - to skip.");
      return;
    }
  } catch (error) { console.error("Legacy portfolio image-step migration failed:", safeErrorText(error)); }
  return next();
});
bot.on("message:text", async (ctx) => {
  if (!ctx.from) return;
  const text = ctx.message.text.trim();
  if (ctx.chat.type !== "private" || text.startsWith("/")) return;
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "unknown"));
  let session;
  try { session = await getSession(ctx.from!.id); } catch (error) {
    console.error("Session read failed:", safeErrorText(error));
    return ctx.reply(t(language, "orderFailed"));
  }
  if (!session || session.state === "idle") return ctx.reply(t(language, "unknown"));

  if (session.state === "admin_channel_add") {
    if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
    const target = text.trim().split(/\s+/)[0];
    if (!target || (!/^@[A-Za-z0-9_]{5,}$/.test(target) && !/^-100\d+$/.test(target))) {
      return ctx.reply("Please send a public channel username such as @akdevelop, or a numeric -100... channel ID.");
    }
    try {
      const chatRef: string | number = target.startsWith("@") ? target : Number(target);
      const channel = await bot.api.getChat(chatRef);
      if (channel.type !== "channel") return ctx.reply("That destination is not a Telegram channel. Send a channel username or channel ID.");
      const me = await bot.api.getMe();
      const membership = await bot.api.getChatMember(channel.id, me.id);
      if (membership.status !== "administrator" || !("can_post_messages" in membership) || !membership.can_post_messages) {
        return ctx.reply("⚠️ Add @" + me.username + " as a channel administrator with Post Messages permission, then send the channel again.");
      }
      await addBotChannel(channel.id, channel.title, "username" in channel ? channel.username ?? null : null);
      await clearSession(ctx.from!.id);
      return ctx.reply(`✅ ${safeText(channel.title)} is authorized. The bot can now publish 3 AI-created posts per day: one morning, one midday and one evening. Use the Channel publishing panel to pause, remove or publish now.`);
    } catch (error) {
      console.error("Channel registration failed:", safeErrorText(error));
      return ctx.reply("⚠️ Could not register that channel. Check its username and make sure the bot has Post Messages permission.");
    }
  }

  if (session.state === "admin_quote") {
    if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
    const orderId = String(session.payload.order_id ?? "");
    try {
      const order = await saveOrderQuote(orderId, text.slice(0, 3000), ctx.from!.id);
      await clearSession(ctx.from!.id);
      await bot.api.sendMessage(order.customer_telegram_id, `💬 AK Develop sent a quote for your order:\n\n${text.slice(0, 3000)}\n\nReference: ${order.id}`);
      return ctx.reply(t(language, "quoteSaved"));
    } catch (error) {
      console.error("Quote save failed:", safeErrorText(error));
      return ctx.reply(t(language, "orderFailed"));
    }
  }

  if (session.state === "admin_service_price") {
    if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
    const slug = String(session.payload.service_slug ?? "");
    try {
      await updateService(slug, { starting_price: text === "-" ? null : text.slice(0, 100) });
      await clearSession(ctx.from!.id);
      return ctx.reply(`Starting price updated for ${slug}.`);
    } catch (error) { console.error(safeErrorText(error)); return ctx.reply(t(language, "orderFailed")); }
  }

  if (session.state === "admin_project_create") {
    if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
    const payload = { ...session.payload };
    const step = String(payload.step ?? "title");
    const skip = text.trim() === "-" || /^skip$/i.test(text.trim());
    const isHttpsUrl = (value: string) => {
      try { return new URL(value).protocol === "https:"; }
      catch { return false; }
    };

    if (step === "title") {
      if (text.length < 2 || text.length > 120) return ctx.reply("Please send a project title (2–120 characters).");
      payload.title = text.slice(0, 120);
      payload.step = "description";
      await setSession(ctx.from!.id, "admin_project_create", payload);
      return ctx.reply("Step 2/6 — Send a clear project description.");
    }
    if (step === "description") {
      if (text.length < 10 || text.length > 1000) return ctx.reply("Please send a description between 10 and 1,000 characters.");
      payload.description = text.slice(0, 1000);
      payload.step = "category";
      await setSession(ctx.from!.id, "admin_project_create", payload);
      return ctx.reply("Step 3/6 — Send the category, for example Website, Web App, Telegram Bot or UI/UX.");
    }
    if (step === "category") {
      if (text.length < 2 || text.length > 50) return ctx.reply("Please send a category (2–50 characters).");
      payload.category = text.slice(0, 50);
      payload.step = "demo";
      await setSession(ctx.from!.id, "admin_project_create", payload);
      return ctx.reply("Step 4/6 — Send the live website URL, or - if this project has no public website.");
    }
    if (step === "cover") {
      // Upgrade old sessions without asking for or retaining a portfolio image.
      payload.cover_url = null;
      if (!skip && !isHttpsUrl(text)) return ctx.reply("A portfolio image is no longer needed. Send the live website URL, or - to skip.");
      payload.demo_url = skip ? null : text;
      payload.step = "video";
      await setSession(ctx.from!.id, "admin_project_create", payload);
      return ctx.reply("Step 5/6 — Send a project video URL, or - to skip.");
    }
    if (step === "demo") {
      if (!skip && !isHttpsUrl(text)) return ctx.reply("Please send a valid HTTPS demo URL or - to skip.");
      payload.demo_url = skip ? null : text;
      payload.step = "video";
      await setSession(ctx.from!.id, "admin_project_create", payload);
      return ctx.reply("Step 5/6 — Send a project video URL, or - to skip.");
    }
    if (step === "video") {
      if (!skip && !isHttpsUrl(text)) return ctx.reply("Please send a valid HTTPS video URL or - to skip.");
      payload.video_url = skip ? null : text;
      payload.step = "repository";
      await setSession(ctx.from!.id, "admin_project_create", payload);
      return ctx.reply("Step 6/6 — Send the GitHub repository URL, or - to skip.");
    }
    if (step === "repository") {
      if (!skip && !isHttpsUrl(text)) return ctx.reply("Please send a valid HTTPS repository URL or - to skip.");
      payload.repository_url = skip ? null : text;
      try {
        await createPortfolioProject({
          title: String(payload.title),
          description: String(payload.description),
          category: String(payload.category),
          cover_url: payload.cover_url ? String(payload.cover_url) : null,
          demo_url: payload.demo_url ? String(payload.demo_url) : null,
          video_url: payload.video_url ? String(payload.video_url) : null,
          repository_url: payload.repository_url ? String(payload.repository_url) : null,
        });
        await clearSession(ctx.from!.id);
        return ctx.reply("✅ Project added and published. Open /portfolio to verify its card, demo and links.");
      } catch (error) {
        console.error("Portfolio project creation failed:", safeErrorText(error));
        return ctx.reply(t(language, "orderFailed"));
      }
    }
    await clearSession(ctx.from!.id);
    return ctx.reply("The portfolio wizard was reset. Open Admin → Portfolio → Add project to start again.");
  }

  const payload = { ...session.payload };
  if (session.state === "order_details") {
    payload.project_name = text.slice(0, 160);
    await setSession(ctx.from!.id, "order_about", payload);
    return ctx.reply(t(language, "askAboutProject"), { reply_markup: cancelKeyboard(language) as any });
  }
  if (session.state === "order_about") {
    payload.description = text.slice(0, 2500);
    if (payload.package_id) {
      await setSession(ctx.from!.id, "order_deadline", payload);
      return ctx.reply(language === "am"
        ? "✅ የተመረጠው ፓኬጅ ዋጋ በትዕዛዙ ላይ ተመዝግቧል። ፕሮጀክቱ መቼ ያስፈልግዎታል?"
        : "✅ Your selected package and its price are saved with the request. When do you need the project?",
        { reply_markup: cancelKeyboard(language) as any });
    }
    await setSession(ctx.from!.id, "order_budget", payload);
    return ctx.reply(t(language, "askBudget"), { reply_markup: cancelKeyboard(language) as any });
  }
  if (session.state === "order_budget") {
    payload.budget = text.slice(0, 200);
    await setSession(ctx.from!.id, "order_deadline", payload);
    return ctx.reply(t(language, "askDeadline"), { reply_markup: cancelKeyboard(language) as any });
  }
  if (session.state === "order_deadline") {
    payload.deadline = text.slice(0, 200);
    await setSession(ctx.from!.id, "order_attachments", payload);
    return ctx.reply(t(language, "askFiles"), { reply_markup: submitOrderKeyboard(language) as any });
  }
  if (session.state === "order_attachments") {
    return ctx.reply(t(language, "askFiles"), { reply_markup: submitOrderKeyboard(language) as any });
  }
  return ctx.reply(t(language, "unknown"));
});

bot.on(["message:photo", "message:video", "message:document"], async (ctx) => {
  if (!ctx.from || ctx.chat.type !== "private" || !databaseReady()) return;
  try {
    const session = await getSession(ctx.from!.id);
    if (!session || session.state !== "order_attachments") return;
    const message = ctx.message;
    let attachment: Record<string, unknown> | null = null;
    if ("photo" in message && message.photo?.length) {
      const photo = message.photo[message.photo.length - 1];
      attachment = { type: "photo", file_id: photo.file_id, file_unique_id: photo.file_unique_id };
    } else if ("video" in message && message.video) {
      attachment = { type: "video", file_id: message.video.file_id, file_unique_id: message.video.file_unique_id, file_name: message.video.file_name ?? null };
    } else if ("document" in message && message.document) {
      attachment = { type: "document", file_id: message.document.file_id, file_unique_id: message.document.file_unique_id, file_name: message.document.file_name ?? null, mime_type: message.document.mime_type ?? null };
    }
    if (!attachment) return;
    const payload = { ...session.payload };
    const list = Array.isArray(payload.attachments) ? payload.attachments as Array<Record<string, unknown>> : [];
    if (list.length >= 10) return ctx.reply("Attachment limit reached (10). Press Submit order.", { reply_markup: submitOrderKeyboard(await languageFor(ctx.from!.id)) as any });
    payload.attachments = [...list, attachment];
    await setSession(ctx.from!.id, "order_attachments", payload);
    await ctx.reply(`Attachment added (${(payload.attachments as unknown[]).length}/10). Send another or submit your order.`, { reply_markup: submitOrderKeyboard(await languageFor(ctx.from!.id)) as any });
  } catch (error) {
    console.error("Attachment handling failed:", safeErrorText(error));
    await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed"));
  }
});

bot.catch((error) => {
  console.error("Telegram update failed:", safeErrorText(error.error));
});

export const telegramWebhook = webhookCallback(bot, "http", { timeoutMilliseconds: 50000 });
