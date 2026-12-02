import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config, hasDatabase } from "./config.js";

export type SessionState =
  | "idle"
  | "order_details"
  | "order_about"
  | "order_budget"
  | "order_deadline"
  | "order_attachments"
  | "assistant"
  | "admin_quote"
  | "admin_service_price"
  | "admin_project_create"
  | "admin_promo_setup";

export interface BotSession {
  telegram_id: number;
  state: SessionState;
  payload: Record<string, unknown>;
}

let client: SupabaseClient | null = null;
if (hasDatabase) {
  client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { "x-application-name": "ak-dev-telegram-bot" } },
  });
}

const db = (): SupabaseClient => {
  if (!client) throw new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  return client;
};

export const databaseReady = (): boolean => Boolean(client);

export async function ensureCustomer(user: {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}): Promise<void> {
  const supabase = db();
  const { data: existing, error: readError } = await supabase
    .from("bot_customers")
    .select("telegram_id")
    .eq("telegram_id", user.id)
    .maybeSingle();
  if (readError) throw readError;
  const record = {
    telegram_id: user.id,
    first_name: user.first_name ?? "",
    last_name: user.last_name ?? null,
    username: user.username ?? null,
    last_seen_at: new Date().toISOString(),
  };
  const result = existing
    ? await supabase.from("bot_customers").update(record).eq("telegram_id", user.id)
    : await supabase.from("bot_customers").insert(record);
  if (result.error) throw result.error;
}

export async function getCustomerLanguage(telegramId: number): Promise<"am" | "en"> {
  const { data, error } = await db().from("bot_customers").select("language").eq("telegram_id", telegramId).maybeSingle();
  if (error) throw error;
  return data?.language === "am" ? "am" : "en";
}

export async function setCustomerLanguage(telegramId: number, language: "am" | "en"): Promise<void> {
  const { error } = await db().from("bot_customers").update({ language }).eq("telegram_id", telegramId);
  if (error) throw error;
}

export async function getSession(telegramId: number): Promise<BotSession | null> {
  const { data, error } = await db()
    .from("bot_sessions")
    .select("telegram_id,state,payload")
    .eq("telegram_id", telegramId)
    .maybeSingle();
  if (error) throw error;
  return (data as BotSession | null) ?? null;
}

export async function setSession(
  telegramId: number,
  state: SessionState,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await db().from("bot_sessions").upsert({
    telegram_id: telegramId,
    state,
    payload,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function clearSession(telegramId: number): Promise<void> {
  const { error } = await db().from("bot_sessions").upsert({
    telegram_id: telegramId,
    state: "idle",
    payload: {},
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function listServices(): Promise<any[]> {
  const { data, error } = await db()
    .from("services")
    .select("slug,title_en,title_am,description_en,description_am,starting_price,active,sort_order")
    .eq("active", true)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function listAllServices(): Promise<any[]> {
  const { data, error } = await db().from("services").select("*").order("sort_order", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function updateService(slug: string, patch: { active?: boolean; starting_price?: string | null }): Promise<void> {
  const { error } = await db().from("services").update({ ...patch, updated_at: new Date().toISOString() }).eq("slug", slug);
  if (error) throw error;
}

export async function getService(slug: string): Promise<any | null> {
  const { data, error } = await db().from("services").select("*").eq("slug", slug).eq("active", true).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function listPortfolio(): Promise<any[]> {
  const { data, error } = await db()
    .from("portfolio_projects")
    .select("id,title,description,category,cover_url,demo_url,video_url,featured")
    .eq("visible", true)
    .order("featured", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(12);
  if (error) throw error;
  return data ?? [];
}

export async function listAllPortfolio(): Promise<any[]> {
  const { data, error } = await db().from("portfolio_projects")
    .select("id,title,description,category,cover_url,demo_url,video_url,featured,visible,created_at")
    .order("created_at", { ascending: false }).limit(30);
  if (error) throw error;
  return data ?? [];
}

export async function togglePortfolioProject(id: string, visible: boolean): Promise<void> {
  const { error } = await db().from("portfolio_projects")
    .update({ visible, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function createPortfolioProject(input: {
  title: string; description: string; category: string; cover_url?: string | null; demo_url?: string | null; video_url?: string | null;
}): Promise<void> {
  const { error } = await db().from("portfolio_projects").insert({
    ...input, visible: true, featured: false,
  });
  if (error) throw error;
}

export async function getAdminStats(): Promise<{ customers: number; orders: number; openOrders: number; projects: number }> {
  const supabase = db();
  const [customers, orders, openOrders, projects] = await Promise.all([
    supabase.from("bot_customers").select("telegram_id", { count: "exact", head: true }),
    supabase.from("orders").select("id", { count: "exact", head: true }),
    supabase.from("orders").select("id", { count: "exact", head: true }).not("status", "in", "(completed,rejected)"),
    supabase.from("portfolio_projects").select("id", { count: "exact", head: true }),
  ]);
  for (const result of [customers, orders, openOrders, projects]) if (result.error) throw result.error;
  return { customers: customers.count ?? 0, orders: orders.count ?? 0, openOrders: openOrders.count ?? 0, projects: projects.count ?? 0 };
}

export async function createOrderRecord(input: {
  idempotencyKey: string;
  customerId: number;
  projectName: string;
  serviceSlug: string;
  description: string;
  budget: string;
  deadline: string;
  attachments: Array<Record<string, unknown>>;
}): Promise<{ id: string; created_at: string; project_name: string; service_slug: string; description: string; budget: string; deadline: string; attachments: Array<Record<string, unknown>> }> {
  const supabase = db();
  const { data, error } = await supabase
    .from("orders")
    .insert({
      idempotency_key: input.idempotencyKey,
      customer_telegram_id: input.customerId,
      project_name: input.projectName,
      service_slug: input.serviceSlug,
      description: input.description,
      budget: input.budget,
      deadline: input.deadline,
      attachments: input.attachments,
      status: "received",
    })
    .select("id,created_at,project_name,service_slug,description,budget,deadline,attachments")
    .single();
  if (error?.code === "23505") {
    const { data: existing, error: lookupError } = await supabase.from("orders")
      .select("id,created_at,project_name,service_slug,description,budget,deadline,attachments")
      .eq("idempotency_key", input.idempotencyKey).single();
    if (lookupError) throw lookupError;
    return existing;
  }
  if (error) throw error;
  const event = await supabase.from("order_events").insert({
    order_id: data.id,
    actor_telegram_id: input.customerId,
    event_type: "created",
    message: "Order submitted through Telegram bot",
  });
  if (event.error) console.error("Order event insert failed:", event.error.message);
  return data;
}

export async function listCustomerOrders(telegramId: number): Promise<any[]> {
  const { data, error } = await db()
    .from("orders")
    .select("id,service_slug,status,created_at,quote_text,deadline")
    .eq("customer_telegram_id", telegramId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw error;
  return data ?? [];
}

export async function getOrder(id: string, customerId?: number): Promise<any | null> {
  let query = db().from("orders").select("*").eq("id", id);
  if (customerId !== undefined) query = query.eq("customer_telegram_id", customerId);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function listRecentOrders(): Promise<any[]> {
  const { data, error } = await db()
    .from("orders")
    .select("id,customer_telegram_id,service_slug,status,created_at,budget,deadline")
    .order("created_at", { ascending: false })
    .limit(12);
  if (error) throw error;
  return data ?? [];
}

export async function changeOrderStatus(
  id: string,
  status: string,
  actorId: number,
  message?: string,
): Promise<any> {
  const supabase = db();
  const { data, error } = await supabase
    .from("orders")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  const event = await supabase.from("order_events").insert({
    order_id: id,
    actor_telegram_id: actorId,
    event_type: "status_changed",
    message: message ?? `Status changed to ${status}`,
    metadata: { status },
  });
  if (event.error) console.error("Order event insert failed:", event.error.message);
  return data;
}

export async function saveOrderQuote(id: string, quoteText: string, actorId: number): Promise<any> {
  const supabase = db();
  const { data, error } = await supabase
    .from("orders")
    .update({ quote_text: quoteText, status: "quoted", updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  const event = await supabase.from("order_events").insert({
    order_id: id,
    actor_telegram_id: actorId,
    event_type: "quote_sent",
    message: quoteText,
  });
  if (event.error) console.error("Order event insert failed:", event.error.message);
  return data;
}


export async function getPromotionContent(): Promise<{ photo_file_id: string | null; caption: string } | null> {
  const { data, error } = await db().from("bot_promo_content")
    .select("photo_file_id,caption").eq("id", "default").maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function savePromotionContent(photoFileId: string, caption: string): Promise<void> {
  const { error } = await db().from("bot_promo_content").upsert({
    id: "default",
    photo_file_id: photoFileId,
    caption: caption.slice(0, 1000),
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function getGroupPromotion(chatId: number): Promise<any | null> {
  const { data, error } = await db().from("bot_group_promotions")
    .select("*").eq("chat_id", chatId).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function setGroupPromotion(chatId: number, title: string, enabled: boolean): Promise<void> {
  const nextPostAt = enabled ? new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString() : null;
  const { error } = await db().from("bot_group_promotions").upsert({
    chat_id: chatId,
    chat_title: title.slice(0, 250),
    enabled,
    next_post_at: nextPostAt,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function setGroupLeadDetection(chatId: number, title: string, enabled: boolean): Promise<void> {
  const { error } = await db().from("bot_group_promotions").upsert({
    chat_id: chatId,
    chat_title: title.slice(0, 250),
    lead_detection_enabled: enabled,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function isGroupLeadDetectionEnabled(chatId: number): Promise<boolean> {
  const { data, error } = await db().from("bot_group_promotions")
    .select("lead_detection_enabled").eq("chat_id", chatId).maybeSingle();
  if (error) throw error;
  return data?.lead_detection_enabled === true;
}

export async function canReplyToGroupLead(chatId: number): Promise<boolean> {
  const { data, error } = await db().from("bot_group_promotions")
    .select("last_lead_reply_at,lead_detection_enabled").eq("chat_id", chatId).maybeSingle();
  if (error) throw error;
  if (!data?.lead_detection_enabled) return false;
  const last = data.last_lead_reply_at ? new Date(data.last_lead_reply_at).getTime() : 0;
  if (Date.now() - last < 6 * 60 * 60 * 1000) return false;
  const update = await db().from("bot_group_promotions").update({
    last_lead_reply_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("chat_id", chatId);
  if (update.error) throw update.error;
  return true;
}

export async function listDueGroupPromotions(): Promise<Array<{ chat_id: number; chat_title: string | null }>> {
  const { data, error } = await db().from("bot_group_promotions")
    .select("chat_id,chat_title").eq("enabled", true)
    .lte("next_post_at", new Date().toISOString())
    .order("next_post_at", { ascending: true }).limit(50);
  if (error) throw error;
  return data ?? [];
}

export async function markGroupPromotionPosted(chatId: number): Promise<void> {
  const now = Date.now();
  const { error } = await db().from("bot_group_promotions").update({
    last_posted_at: new Date(now).toISOString(),
    next_post_at: new Date(now + 3 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date(now).toISOString(),
  }).eq("chat_id", chatId);
  if (error) throw error;
}
