import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { config, hasDatabase } from "./config.js";

export type SessionState =
  | "idle"
  | "order_details"
  | "order_about"
  | "order_budget"
  | "order_deadline"
  | "order_attachments"
  | "admin_quote"
  | "admin_service_price"
  | "admin_project_create"
  | "admin_channel_add"
  | "agency_assistant"
  | "agency_review_comment"
  | "admin_customer_search"
  | "admin_reward_amount";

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
    .select("id,title,description,category,cover_url,demo_url,video_url,repository_url,featured")
    .eq("visible", true)
    .order("featured", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function listAllPortfolio(): Promise<any[]> {
  const { data, error } = await db().from("portfolio_projects")
    .select("id,title,description,category,cover_url,demo_url,video_url,repository_url,featured,visible,created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function togglePortfolioProject(id: string, visible: boolean): Promise<void> {
  const { error } = await db().from("portfolio_projects")
    .update({ visible, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function createPortfolioProject(input: {
  title: string; description: string; category: string; cover_url?: string | null; demo_url?: string | null; video_url?: string | null; repository_url?: string | null;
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


export async function getLastBotMessageId(telegramId: number): Promise<number | null> {
  const { data, error } = await db().from("bot_customers")
    .select("last_bot_message_id").eq("telegram_id", telegramId).maybeSingle();
  if (error) throw error;
  return data?.last_bot_message_id == null ? null : Number(data.last_bot_message_id);
}

export async function setLastBotMessageId(telegramId: number, messageId: number | null): Promise<void> {
  const { error } = await db().from("bot_customers")
    .update({ last_bot_message_id: messageId })
    .eq("telegram_id", telegramId);
  if (error) throw error;
}

export interface BotChannel {
  chat_id: number;
  chat_title: string;
  username: string | null;
  enabled: boolean;
  next_post_at: string | null;
  last_published_at: string | null;
  posts_count: number;
  last_topic: string | null;
}

export async function listBotChannels(): Promise<BotChannel[]> {
  const { data, error } = await db().from("bot_channels")
    .select("chat_id,chat_title,username,enabled,next_post_at,last_published_at,posts_count,last_topic")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as BotChannel[];
}

export async function getBotChannel(chatId: number): Promise<BotChannel | null> {
  const { data, error } = await db().from("bot_channels")
    .select("chat_id,chat_title,username,enabled,next_post_at,last_published_at,posts_count,last_topic")
    .eq("chat_id", chatId).maybeSingle();
  if (error) throw error;
  return (data as BotChannel | null) ?? null;
}

export async function listDueBotChannels(): Promise<BotChannel[]> {
  const { data, error } = await db().from("bot_channels")
    .select("chat_id,chat_title,username,enabled,next_post_at,last_published_at,posts_count,last_topic")
    .eq("enabled", true).lte("next_post_at", new Date().toISOString())
    .order("next_post_at", { ascending: true }).limit(20);
  if (error) throw error;
  return (data ?? []) as BotChannel[];
}

export async function addBotChannel(chatId: number, title: string, username: string | null): Promise<void> {
  const current = await getBotChannel(chatId);
  const now = new Date().toISOString();
  if (current) {
    const { error } = await db().from("bot_channels").update({
      chat_title: title.slice(0, 250),
      username,
      enabled: true,
      next_post_at: current.next_post_at ?? now,
      updated_at: now,
    }).eq("chat_id", chatId);
    if (error) throw error;
    return;
  }
  const { error } = await db().from("bot_channels").insert({
    chat_id: chatId,
    chat_title: title.slice(0, 250),
    username,
    enabled: true,
    next_post_at: now,
    posts_count: 0,
    updated_at: now,
  });
  if (error) throw error;
}

export async function setBotChannelEnabled(chatId: number, enabled: boolean): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await db().from("bot_channels").update({
    enabled,
    next_post_at: enabled ? now : null,
    updated_at: now,
  }).eq("chat_id", chatId);
  if (error) throw error;
}

export async function removeBotChannel(chatId: number): Promise<void> {
  const { error } = await db().from("bot_channels").delete().eq("chat_id", chatId);
  if (error) throw error;
}

export async function markBotChannelPublished(
  chatId: number,
  topic: string,
  source: "manual" | "scheduled" = "scheduled",
): Promise<void> {
  const current = await getBotChannel(chatId);
  if (!current) throw new Error("Channel is no longer registered.");
  const now = new Date();
  const updates: Record<string, unknown> = {
    posts_count: (current.posts_count ?? 0) + 1,
    last_topic: topic.slice(0, 180),
    last_published_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  // Manual publishing must not move the independent daily automation schedule.
  // Scheduled posts follow Ethiopia local time: 07:00, 12:00 and 19:00 (UTC+3).
  if (source === "scheduled") {
    const utcSlots = [4, 9, 16]; // 07:00, 12:00, 19:00 Africa/Addis_Ababa
    const next = new Date(now);
    next.setUTCMinutes(0, 0, 0);
    let found = false;
    for (let dayOffset = 0; dayOffset <= 1 && !found; dayOffset += 1) {
      for (const hour of utcSlots) {
        const candidate = new Date(next);
        candidate.setUTCDate(next.getUTCDate() + dayOffset);
        candidate.setUTCHours(hour, 0, 0, 0);
        if (candidate.getTime() > now.getTime()) {
          updates.next_post_at = candidate.toISOString();
          found = true;
          break;
        }
      }
    }
    if (!found) throw new Error("Could not calculate the next channel publishing slot.");
  }

  const { error } = await db().from("bot_channels").update(updates).eq("chat_id", chatId);
  if (error) throw error;
}


export async function listOrderEvents(orderId: string): Promise<any[]> {
  const { data, error } = await db().from("order_events")
    .select("event_type,message,metadata,created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true })
    .limit(30);
  if (error) throw error;
  return data ?? [];
}

export async function ensureReferralCode(telegramId: number): Promise<string> {
  const supabase = db();
  const { data, error } = await supabase.from("bot_customers")
    .select("referral_code").eq("telegram_id", telegramId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Customer profile not found.");
  if (data.referral_code) return String(data.referral_code);
  const candidate = randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
  const { data: updated, error: updateError } = await supabase.from("bot_customers")
    .update({ referral_code: candidate })
    .eq("telegram_id", telegramId)
    .is("referral_code", null)
    .select("referral_code")
    .maybeSingle();
  if (updateError) throw updateError;
  if (updated?.referral_code) return String(updated.referral_code);
  const { data: latest, error: latestError } = await supabase.from("bot_customers")
    .select("referral_code").eq("telegram_id", telegramId).single();
  if (latestError) throw latestError;
  if (!latest?.referral_code) throw new Error("Could not create referral code.");
  return String(latest.referral_code);
}

export async function recordReferral(newCustomerId: number, referralCode: string): Promise<boolean> {
  const supabase = db();
  const code = referralCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6,20}$/.test(code)) return false;
  const { data: referrer, error: referrerError } = await supabase.from("bot_customers")
    .select("telegram_id").eq("referral_code", code).maybeSingle();
  if (referrerError) throw referrerError;
  if (!referrer || Number(referrer.telegram_id) === newCustomerId) return false;
  const { data: customer, error: customerError } = await supabase.from("bot_customers")
    .select("referred_by,created_at").eq("telegram_id", newCustomerId).maybeSingle();
  if (customerError) throw customerError;
  if (!customer || customer.referred_by != null) return false;
  const registeredAt = new Date(customer.created_at).getTime();
  if (!Number.isFinite(registeredAt) || Date.now() - registeredAt > 24 * 60 * 60 * 1000) return false;
  const { data: updated, error: updateError } = await supabase.from("bot_customers")
    .update({ referred_by: Number(referrer.telegram_id) })
    .eq("telegram_id", newCustomerId)
    .is("referred_by", null)
    .select("telegram_id")
    .maybeSingle();
  if (updateError) throw updateError;
  return Boolean(updated);
}

export async function getReferralOverview(telegramId: number): Promise<{
  referralCode: string;
  referralCount: number;
  pendingCount: number;
  approvedCount: number;
  approvedAmount: number;
}> {
  const referralCode = await ensureReferralCode(telegramId);
  const supabase = db();
  const [referrals, rewards] = await Promise.all([
    supabase.from("bot_customers").select("telegram_id", { count: "exact", head: true }).eq("referred_by", telegramId),
    supabase.from("referral_rewards").select("status,amount_etb").eq("referrer_telegram_id", telegramId),
  ]);
  if (referrals.error) throw referrals.error;
  if (rewards.error) throw rewards.error;
  const rewardRows = rewards.data ?? [];
  return {
    referralCode,
    referralCount: referrals.count ?? 0,
    pendingCount: rewardRows.filter((row: any) => row.status === "pending").length,
    approvedCount: rewardRows.filter((row: any) => row.status === "approved").length,
    approvedAmount: rewardRows.filter((row: any) => row.status === "approved")
      .reduce((sum: number, row: any) => sum + Number(row.amount_etb ?? 0), 0),
  };
}

export async function createPendingReferralReward(orderId: string): Promise<boolean> {
  const supabase = db();
  const { data: order, error: orderError } = await supabase.from("orders")
    .select("id,customer_telegram_id,status")
    .eq("id", orderId).maybeSingle();
  if (orderError) throw orderError;
  if (!order || order.status !== "completed") return false;
  const { data: customer, error: customerError } = await supabase.from("bot_customers")
    .select("referred_by").eq("telegram_id", order.customer_telegram_id).maybeSingle();
  if (customerError) throw customerError;
  if (!customer?.referred_by) return false;
  const { error } = await supabase.from("referral_rewards").insert({
    referrer_telegram_id: customer.referred_by,
    referred_telegram_id: order.customer_telegram_id,
    order_id: order.id,
    status: "pending",
  });
  if (error?.code === "23505") return false;
  if (error) throw error;
  return true;
}

export async function listReferralRewards(): Promise<any[]> {
  const { data, error } = await db().from("referral_rewards")
    .select("id,referrer_telegram_id,referred_telegram_id,order_id,status,amount_etb,created_at")
    .order("created_at", { ascending: false }).limit(30);
  if (error) throw error;
  return data ?? [];
}

export async function setReferralRewardStatus(
  rewardId: string,
  status: "approved" | "rejected",
  amountEtb: number | null,
  adminTelegramId: number,
): Promise<any> {
  if (status === "approved" && (!amountEtb || !Number.isFinite(amountEtb) || amountEtb <= 0)) {
    throw new Error("A positive reward amount is required.");
  }
  const { data, error } = await db().from("referral_rewards")
    .update({
      status,
      amount_etb: status === "approved" ? amountEtb : null,
      reviewed_by: adminTelegramId,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", rewardId)
    .eq("status", "pending")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("This reward is no longer pending.");
  return data;
}

export async function getCustomerReview(orderId: string, telegramId: number): Promise<any | null> {
  const { data, error } = await db().from("customer_reviews")
    .select("id,rating,comment,visible,created_at")
    .eq("order_id", orderId)
    .eq("customer_telegram_id", telegramId)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function createCustomerReview(
  orderId: string,
  telegramId: number,
  rating: number,
  comment: string,
): Promise<boolean> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Rating must be between 1 and 5.");
  const supabase = db();
  const { data: order, error: orderError } = await supabase.from("orders")
    .select("id,status").eq("id", orderId)
    .eq("customer_telegram_id", telegramId).maybeSingle();
  if (orderError) throw orderError;
  if (!order || order.status !== "completed") throw new Error("Only a completed order can be reviewed.");
  const { error } = await supabase.from("customer_reviews").insert({
    order_id: orderId,
    customer_telegram_id: telegramId,
    rating,
    comment: comment.trim().slice(0, 700) || null,
  });
  if (error?.code === "23505") return false;
  if (error) throw error;
  return true;
}

export async function listRecentReviews(): Promise<any[]> {
  const { data, error } = await db().from("customer_reviews")
    .select("id,order_id,customer_telegram_id,rating,comment,visible,created_at")
    .order("created_at", { ascending: false }).limit(30);
  if (error) throw error;
  return data ?? [];
}

export async function setCustomerReviewVisibility(reviewId: string, visible: boolean): Promise<void> {
  const { error } = await db().from("customer_reviews")
    .update({ visible }).eq("id", reviewId);
  if (error) throw error;
}

export async function getCustomerSummary(search: string): Promise<any | null> {
  const value = search.trim().replace(/^@/, "");
  const supabase = db();
  let query = supabase.from("bot_customers")
    .select("telegram_id,first_name,last_name,username,language,phone,created_at,last_seen_at,referred_by,referral_code");
  if (/^\d{4,20}$/.test(value)) query = query.eq("telegram_id", Number(value));
  else if (/^[A-Za-z0-9_]{5,32}$/.test(value)) query = query.ilike("username", value);
  else return null;
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const orders = await listCustomerOrders(Number(data.telegram_id));
  return { ...data, orders };
}

export async function getAdvancedAgencyStats(): Promise<{
  customers: number;
  orders: number;
  received: number;
  inProgress: number;
  completed: number;
  reviews: number;
  averageRating: number;
  referrals: number;
  pendingRewards: number;
  approvedRewardsAmount: number;
  activeChannels: number;
  channelPosts: number;
}> {
  const supabase = db();
  const [
    customers, orders, received, inProgress, completed, reviews, referrals,
    pendingRewards, approvedRewards, channels,
  ] = await Promise.all([
    supabase.from("bot_customers").select("telegram_id", { count: "exact", head: true }),
    supabase.from("orders").select("id", { count: "exact", head: true }),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "received"),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "in_progress"),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "completed"),
    supabase.from("customer_reviews").select("rating"),
    supabase.from("bot_customers").select("telegram_id", { count: "exact", head: true }).not("referred_by", "is", null),
    supabase.from("referral_rewards").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("referral_rewards").select("amount_etb").eq("status", "approved"),
    supabase.from("bot_channels").select("enabled,posts_count"),
  ]);
  for (const result of [customers, orders, received, inProgress, completed, reviews, referrals, pendingRewards, approvedRewards, channels]) {
    if (result.error) throw result.error;
  }
  const ratings = (reviews.data ?? []).map((row: any) => Number(row.rating)).filter((value: number) => value >= 1 && value <= 5);
  const channelRows = channels.data ?? [];
  return {
    customers: customers.count ?? 0,
    orders: orders.count ?? 0,
    received: received.count ?? 0,
    inProgress: inProgress.count ?? 0,
    completed: completed.count ?? 0,
    reviews: ratings.length,
    averageRating: ratings.length ? ratings.reduce((sum: number, value: number) => sum + value, 0) / ratings.length : 0,
    referrals: referrals.count ?? 0,
    pendingRewards: pendingRewards.count ?? 0,
    approvedRewardsAmount: (approvedRewards.data ?? []).reduce((sum: number, row: any) => sum + Number(row.amount_etb ?? 0), 0),
    activeChannels: channelRows.filter((row: any) => row.enabled).length,
    channelPosts: channelRows.reduce((sum: number, row: any) => sum + Number(row.posts_count ?? 0), 0),
  };
}


export async function consumeAiGenerationQuota(
  telegramId: number,
  kind: "bot_builds" | "image_generations",
  dailyLimit: number,
): Promise<boolean> {
  const { data, error } = await db().rpc("consume_ai_generation_quota", {
    p_telegram_id: telegramId,
    p_kind: kind,
    p_daily_limit: dailyLimit,
  });
  if (error) throw error;
  return data === true;
}


/** Restores one reserved daily generation when the AI operation fails before delivery. */
export async function releaseAiGenerationQuota(
  telegramId: number,
  kind: "bot_builds" | "image_generations",
): Promise<void> {
  const { error } = await db().rpc("release_ai_generation_quota", {
    p_telegram_id: telegramId,
    p_kind: kind,
  });
  if (error) throw error;
}
