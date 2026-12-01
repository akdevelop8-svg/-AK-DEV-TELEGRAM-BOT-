import { Bot, webhookCallback } from "grammy";
import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import { config } from "./config.js";
import {
  changeOrderStatus,
  clearSession,
  createOrderRecord,
  databaseReady,
  ensureCustomer,
  getCustomerLanguage,
  getOrder,
  getService,
  getSession,
  listCustomerOrders,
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

export const bot = new Bot(config.botToken);
const ai = config.openAiApiKey ? new OpenAI({ apiKey: config.openAiApiKey }) : null;
const localLanguages = new Map<number, Language>();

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
  app: {
    en: "Mobile App Development",
    am: "የሞባይል App ልማት",
    descriptionEn: "Android and cross-platform app experiences, user accounts, API integrations, notifications and production-ready interfaces.",
    descriptionAm: "የAndroid እና cross-platform መተግበሪያዎች፣ የተጠቃሚ መለያዎች፣ API integrations እና notifications።",
  },
};

async function languageFor(telegramId: number): Promise<Language> {
  if (databaseReady()) {
    try {
      const language = await getCustomerLanguage(telegramId);
      localLanguages.set(telegramId, language);
      return language;
    } catch (error) {
      console.error("Language lookup failed:", error);
    }
  }
  return localLanguages.get(telegramId) ?? "en";
}

async function touchCustomer(user: { id: number; first_name?: string; last_name?: string; username?: string }): Promise<void> {
  if (!databaseReady()) return;
  try {
    await ensureCustomer(user);
  } catch (error) {
    console.error("Customer upsert failed:", error);
  }
}

async function replyHome(ctx: any, language: Language): Promise<void> {
  await ctx.reply(t(language, "menu"), { reply_markup: homeKeyboard(language) as any });
}

async function showAdminPanel(ctx: any, language: Language): Promise<void> {
  await ctx.reply(t(language, "adminPanel"), {
    reply_markup: keyboard(
      [{ text: language === "am" ? "📥 የቅርብ ትዕዛዞች" : "📥 Recent orders", callback_data: "admin:orders", style: "primary" }],
      [{ text: language === "am" ? "🧩 አገልግሎትና ዋጋ" : "🧩 Services & prices", callback_data: "admin:services" }, { text: language === "am" ? "🏆 ፖርትፎሊዮ" : "🏆 Portfolio", callback_data: "admin:portfolio" }],
      [{ text: language === "am" ? "📊 ሪፖርት" : "📊 Reports", callback_data: "admin:stats" }],
      [{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home" }],
    ) as any,
  });
}

async function notifyAdmins(order: any, customer: any): Promise<void> {
  const text = [
    "🆕 NEW ORDER — AK DEVELOP",
    `Order: ${order.id}`,
    `Customer: ${customer.first_name ?? ""} ${customer.last_name ?? ""}`.trim(),
    `Telegram ID: ${customer.id}`,
    `Username: ${customer.username ? `@${customer.username}` : "not set"}`,
    `Service: ${order.service_slug}`,
    `Budget: ${safeText(order.budget)}`,
    `Deadline: ${safeText(order.deadline)}`,
    `Details: ${safeText(order.description)}`,
    `Attachments: ${(order.attachments ?? []).length}`,
  ].join("\n");
  const actions = keyboard(
    [{ text: "✅ Accept", callback_data: `admin:accept:${order.id}`, style: "success" }, { text: "💬 Send quote", callback_data: `admin:quote:${order.id}`, style: "primary" }],
    [{ text: "⚙ In progress", callback_data: `admin:progress:${order.id}` }, { text: "❌ Reject", callback_data: `admin:reject:${order.id}`, style: "danger" }],
  );
  for (const adminId of config.adminIds) {
    try {
      await bot.api.sendMessage(adminId, text, { reply_markup: actions as any });
      for (const item of (order.attachments ?? []) as Array<Record<string, unknown>>) {
        const fileId = String(item.file_id ?? "");
        if (!fileId) continue;
        const caption = `Reference file for order ${order.id}`;
        if (item.type === "photo") await bot.api.sendPhoto(adminId, fileId, { caption });
        else if (item.type === "video") await bot.api.sendVideo(adminId, fileId, { caption });
        else if (item.type === "document") await bot.api.sendDocument(adminId, fileId, { caption });
      }
    } catch (error) {
      console.error(`Could not notify admin ${adminId}:`, error);
    }
  }
}

async function showServices(ctx: any, language: Language): Promise<void> {
  let services: any[] = [];
  if (databaseReady()) {
    try { services = await listServices(); } catch (error) { console.error("Services read failed:", error); }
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
  const rows = services.map((service) => [{
    text: language === "am" ? service.title_am || service.title_en : service.title_en || service.slug,
    callback_data: `service:${service.slug}`,
    style: "primary" as const,
  }]);
  rows.push([{ text: language === "am" ? "🏠 ዋና ምናሌ" : "🏠 Main menu", callback_data: "menu:home", style: "primary" as const }]);
  await ctx.reply(t(language, "services"), { reply_markup: { inline_keyboard: rows } as any, parse_mode: "Markdown" });
}

async function showService(ctx: any, language: Language, slug: string): Promise<void> {
  let service: any = null;
  if (databaseReady()) {
    try { service = await getService(slug); } catch (error) { console.error("Service lookup failed:", error); }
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
  const price = service?.starting_price
    ? `\n\n${language === "am" ? "መነሻ ዋጋ" : "Starting price"}: ${safeText(service.starting_price)}`
    : `\n\n${language === "am" ? "ዋጋው በፕሮጀክቱ ዝርዝር ላይ ይመሰረታል።" : "Pricing is tailored to your project requirements."}`;
  await ctx.reply(`*${title}*\n\n${description}${price}`, {
    parse_mode: "Markdown",
    reply_markup: keyboard(
      [{ text: language === "am" ? "📝 ለዚህ አገልግሎት ትዕዛዝ" : "📝 Request this service", callback_data: `order:${slug}`, style: "success" }],
      [{ text: language === "am" ? "⬅ አገልግሎቶች" : "⬅ Services", callback_data: "menu:services" }, { text: "🏠 Menu", callback_data: "menu:home" }],
    ) as any,
  });
}

async function answerAssistant(question: string, language: Language): Promise<string> {
  if (!ai) return t(language, "assistantFallback");
  let catalogue = Object.values(serviceFallback).map((s) => `${s.en}: ${s.descriptionEn}`).join("\n");
  if (databaseReady()) {
    try {
      const services = await listServices();
      if (services.length) catalogue = services.map((s) => `${s.title_en}: ${s.description_en}. Starting price: ${s.starting_price ?? "Quote required"}`).join("\n");
    } catch (error) { console.error("AI catalogue lookup failed:", error); }
  }
  try {
    const response = await ai.chat.completions.create({
      model: config.openAiModel,
      temperature: 0.25,
      max_tokens: 350,
      messages: [
        {
          role: "system",
          content: `You are the AK Develop customer assistant. Reply in ${language === "am" ? "Amharic" : "English"}. Use only this catalogue as factual company information: ${catalogue}. The main priorities are website development first, Telegram bot development second, and mobile app development third. Never invent prices, delivery dates, customer counts, or portfolio claims. If exact pricing is not listed, explain that a tailored quote is needed. Be helpful, brief and invite the user to submit a project request when appropriate.`,
        },
        { role: "user", content: question.slice(0, 2000) },
      ],
    });
    return response.choices[0]?.message?.content?.trim() || t(language, "assistantFallback");
  } catch (error) {
    console.error("AI assistant request failed:", error);
    return t(language, "assistantFallback");
  }
}

bot.command("start", async (ctx) => {
  if (!ctx.from) return;
  await touchCustomer(ctx.from!);
  const language = await languageFor(ctx.from!.id);
  await ctx.reply(t(language, "welcome"), { parse_mode: "Markdown" });
  await replyHome(ctx, language);
});

bot.command("help", async (ctx) => {
  if (!ctx.from) return;
  const language = await languageFor(ctx.from!.id);
  await ctx.reply(t(language, "help"));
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
    try { await setCustomerLanguage(ctx.from!.id, language); } catch (error) { console.error("Language save failed:", error); }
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

bot.callbackQuery("menu:portfolio", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  let projects: any[] = [];
  if (databaseReady()) {
    try { projects = await listPortfolio(); } catch (error) { console.error("Portfolio read failed:", error); }
  }
  if (!projects.length) {
    const links = config.websiteUrl ? `\n\n${config.websiteUrl}` : "";
    await ctx.reply(`${t(language, "portfolio")}\n\n${t(language, "noPortfolio")}${links}`, { reply_markup: keyboard([{ text: language === "am" ? "📝 ፕሮጀክት ይጠይቁ" : "📝 Request a project", callback_data: "menu:order", style: "success" }]) as any });
    return;
  }
  await ctx.reply(t(language, "portfolio"), { parse_mode: "Markdown" });
  for (const project of projects) {
    const projectButtons: Array<{ text: string; url: string }> = [];
    if (project.demo_url) projectButtons.push({ text: language === "am" ? "ዴሞ ይመልከቱ" : "View demo", url: project.demo_url });
    if (project.video_url) projectButtons.push({ text: language === "am" ? "▶ ቪዲዮ ይመልከቱ" : "▶ Watch video", url: project.video_url });
    const buttons = projectButtons.length ? keyboard(...projectButtons.map((button) => [button])) : undefined;
    const caption = `*${safeText(project.title)}*\n${safeText(project.description)}\nCategory: ${safeText(project.category)}`;
    if (project.cover_url) {
      await ctx.replyWithPhoto(project.cover_url, { caption, parse_mode: "Markdown", reply_markup: buttons as any });
    } else {
      await ctx.reply(caption, { parse_mode: "Markdown", reply_markup: buttons as any });
    }
  }
});

bot.callbackQuery("menu:order", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  await showServices(ctx, language);
});

bot.callbackQuery(/^order:([a-z0-9_-]+)$/, async (ctx) => {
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
      console.error("Order service validation failed:", error);
      return ctx.reply(t(language, "orderFailed"));
    }
  } else if (!serviceFallback[slug]) {
    return ctx.reply(t(language, "unknown"));
  }
  await setSession(ctx.from!.id, "order_details", { service_slug: slug, attachments: [], idempotency_key: randomUUID() });
  await ctx.reply(t(language, "orderStart"), { reply_markup: cancelKeyboard(language) as any });
});

bot.callbackQuery("menu:track", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "noDatabase"));
  try {
    const orders = await listCustomerOrders(ctx.from!.id);
    if (!orders.length) return ctx.reply(t(language, "trackEmpty"));
    const rows = orders.map((order) => [{
      text: `${order.service_slug} • ${order.status} • ${new Date(order.created_at).toLocaleDateString()}`,
      callback_data: `track:${order.id}`,
    }]);
    await ctx.reply(t(language, "trackTitle"), { reply_markup: { inline_keyboard: rows } as any, parse_mode: "Markdown" });
  } catch (error) {
    console.error("Customer order lookup failed:", error);
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery(/^track:([0-9a-f-]{36})$/i, async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  try {
    const order = await getOrder(ctx.match[1], ctx.from!.id);
    if (!order) return ctx.reply(t(language, "notFound"));
    const statusText = {
      received: language === "am" ? "ተቀብለናል" : "Received",
      accepted: language === "am" ? "ተቀባይነት አግኝቷል" : "Accepted",
      in_progress: language === "am" ? "በሂደት ላይ" : "In progress",
      quoted: language === "am" ? "የዋጋ ጥቅስ ተልኳል" : "Quote sent",
      completed: language === "am" ? "ተጠናቋል" : "Completed",
      rejected: language === "am" ? "አልተቀበለም" : "Not accepted",
    } as Record<string, string>;
    const quote = order.quote_text ? `\n\nQuote: ${safeText(order.quote_text)}` : "";
    await ctx.reply(`📦 ${order.service_slug}\n${t(language, "status")}: ${statusText[order.status] ?? order.status}${quote}\nReference: ${order.id}`);
  } catch (error) {
    console.error("Order detail lookup failed:", error);
    await ctx.reply(t(language, "orderFailed"));
  }
});

bot.callbackQuery("menu:assistant", async (ctx) => {
  await ctx.answerCallbackQuery();
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(language === "am"
    ? "AI ረዳቱን ለማስኬድ የSupabase የsession ማከማቻ ማዋቀር ያስፈልጋል።"
    : "The AI assistant needs Supabase session storage. Configure the database first.");
  await setSession(ctx.from!.id, "assistant", {});
  await ctx.reply(t(language, "assistant"), { reply_markup: cancelKeyboard(language) as any });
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
    try { await clearSession(ctx.from!.id); } catch (error) { console.error(error); }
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
      serviceSlug: String(payload.service_slug ?? "website"),
      description: String(payload.description ?? ""),
      budget: String(payload.budget ?? "Not specified"),
      deadline: String(payload.deadline ?? "Not specified"),
      attachments: Array.isArray(payload.attachments) ? payload.attachments as Array<Record<string, unknown>> : [],
    });
    await clearSession(ctx.from!.id);
    await ctx.reply(t(language, "orderSaved").replace("{id}", order.id));
    await notifyAdmins(order, ctx.from!);
  } catch (error) {
    console.error("Order submission failed:", error);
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
  } catch (error) { console.error(error); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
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
  } catch (error) { console.error(error); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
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
  } catch (error) { console.error(error); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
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
  } catch (error) { console.error(error); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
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
  } catch (error) { console.error(error); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
});

bot.callbackQuery("admin:project_add", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  if (!databaseReady()) return ctx.reply(t(await languageFor(ctx.from!.id), "noDatabase"));
  await setSession(ctx.from!.id, "admin_project_create", {});
  await ctx.reply("Send one line in this exact format:\nTitle | Description | Category | Cover image URL or - | Demo URL or - | Video URL or -");
});

bot.callbackQuery("admin:stats", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx.from!.id)) return ctx.reply(t(await languageFor(ctx.from!.id), "adminOnly"));
  try {
    const stats = await getAdminStats();
    await ctx.reply(`📊 AK DEVELOP REPORT\nCustomers: ${stats.customers}\nTotal orders: ${stats.orders}\nOpen orders: ${stats.openOrders}\nPortfolio projects: ${stats.projects}`);
  } catch (error) { console.error(error); await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed")); }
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
    console.error("Admin order list failed:", error);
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
    console.error("Admin order view failed:", error);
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
    const message = `Your AK Develop order status is now: ${statusMap[action].replace("_", " ")}.\nReference: ${order.id}`;
    await bot.api.sendMessage(order.customer_telegram_id, message);
    await ctx.reply(t(language, "statusUpdated"));
  } catch (error) {
    console.error("Admin status update failed:", error);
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

bot.on("message:text", async (ctx) => {
  if (!ctx.from) return;
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return;
  const language = await languageFor(ctx.from!.id);
  if (!databaseReady()) return ctx.reply(t(language, "unknown"));
  let session;
  try { session = await getSession(ctx.from!.id); } catch (error) {
    console.error("Session read failed:", error);
    return ctx.reply(t(language, "orderFailed"));
  }
  if (!session || session.state === "idle") return ctx.reply(t(language, "unknown"));

  if (session.state === "assistant") {
    const answer = await answerAssistant(text, language);
    return ctx.reply(answer, { reply_markup: cancelKeyboard(language) as any });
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
      console.error("Quote save failed:", error);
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
    } catch (error) { console.error(error); return ctx.reply(t(language, "orderFailed")); }
  }

  if (session.state === "admin_project_create") {
    if (!isAdmin(ctx.from!.id)) return ctx.reply(t(language, "adminOnly"));
    const fields = text.split("|").map((value: string) => value.trim());
    if (fields.length < 6 || !fields[0] || !fields[1] || !fields[2]) {
      return ctx.reply("Format error. Send: Title | Description | Category | Cover image URL or - | Demo URL or - | Video URL or -");
    }
    const isValidUrl = (value: string) => value === "-" || /^https:\/\//i.test(value);
    if (![fields[3], fields[4], fields[5]].every(isValidUrl)) return ctx.reply("Image, demo and video links must be HTTPS URLs, or -.");
    try {
      await createPortfolioProject({ title: fields[0].slice(0, 120), description: fields[1].slice(0, 1000), category: fields[2].slice(0, 40), cover_url: fields[3] === "-" ? null : fields[3], demo_url: fields[4] === "-" ? null : fields[4], video_url: fields[5] === "-" ? null : fields[5] });
      await clearSession(ctx.from!.id);
      return ctx.reply("✅ Project added and published in the portfolio.");
    } catch (error) { console.error(error); return ctx.reply(t(language, "orderFailed")); }
  }

  const payload = { ...session.payload };
  if (session.state === "order_details") {
    payload.description = text.slice(0, 2500);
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
  if (!ctx.from || !databaseReady()) return;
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
    console.error("Attachment handling failed:", error);
    await ctx.reply(t(await languageFor(ctx.from!.id), "orderFailed"));
  }
});

bot.catch((error) => {
  console.error("Telegram update failed:", error.error);
});

export const telegramWebhook = webhookCallback(bot, "http");
