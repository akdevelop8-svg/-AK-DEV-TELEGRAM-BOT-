import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config, hasDatabase } from "./config.js";

export type SessionState = "idle" | "order_details" | "order_budget" | "order_deadline" | "order_attachments" | "assistant" | "admin_quote" | "admin_service_price" | "admin_project_create";
export interface BotSession { telegram_id: number; state: SessionState; payload: Record<string, unknown>; }

let client: SupabaseClient | null = null;
if (hasDatabase) {
  client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { "x-application-name": "ak-dev-telegram-bot" } }
  });
}
const db = (): SupabaseClient => {
  if (!client) throw new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  return client;
};
export const databaseReady = (): boolean => Boolean(client);

export async function ensureCustomer(user: {id:number;first_name?:string;last_name?:string;username?:string}): Promise<void> {
  const { error } = await db().from("bot_customers").upsert({
    telegram_id:user.id, first_name:user.first_name ?? "", last_name:user.last_name ?? null,
    username:user.username ?? null, last_seen_at:new Date().toISOString()
  }, {onConflict:"telegram_id"});
  if (error) throw error;
}
export async function getCustomerLanguage(id:number):Promise<"am"|"en"> {
  const {data,error}=await db().from("bot_customers").select("language").eq("telegram_id",id).maybeSingle();
  if(error) throw error; return data?.language==="am"?"am":"en";
}
export async function setCustomerLanguage(id:number,language:"am"|"en"):Promise<void> {
  const {error}=await db().from("bot_customers").update({language}).eq("telegram_id",id); if(error)throw error;
}
export async function getSession(id:number):Promise<BotSession|null> {
  const {data,error}=await db().from("bot_sessions").select("telegram_id,state,payload").eq("telegram_id",id).maybeSingle();
  if(error)throw error; return (data as BotSession|null) ?? null;
}
export async function setSession(id:number,state:SessionState,payload:Record<string,unknown>={}):Promise<void> {
  const {error}=await db().from("bot_sessions").upsert({telegram_id:id,state,payload,updated_at:new Date().toISOString()},{onConflict:"telegram_id"});
  if(error)throw error;
}
export async function clearSession(id:number):Promise<void> { await setSession(id,"idle",{}); }

export async function listServices():Promise<any[]> {
 const {data,error}=await db().from("services").select("*").eq("active",true).order("sort_order",{ascending:true});
 if(error)throw error; return data??[];
}
export async function listAllServices():Promise<any[]> {
 const {data,error}=await db().from("services").select("*").order("sort_order",{ascending:true});
 if(error)throw error; return data??[];
}
export async function getService(slug:string):Promise<any|null> {
 const {data,error}=await db().from("services").select("*").eq("slug",slug).eq("active",true).maybeSingle();
 if(error)throw error; return data??null;
}
export async function updateService(slug:string,patch:{active?:boolean;starting_price?:string|null}):Promise<void> {
 const {error}=await db().from("services").update({...patch,updated_at:new Date().toISOString()}).eq("slug",slug);
 if(error)throw error;
}
export async function listPortfolio():Promise<any[]> {
 const {data,error}=await db().from("portfolio_projects").select("*").eq("visible",true)
  .order("featured",{ascending:false}).order("created_at",{ascending:false}).limit(12);
 if(error)throw error; return data??[];
}
export async function listAllPortfolio():Promise<any[]> {
 const {data,error}=await db().from("portfolio_projects").select("*").order("created_at",{ascending:false}).limit(30);
 if(error)throw error; return data??[];
}
export async function togglePortfolioProject(id:string,visible:boolean):Promise<void> {
 const {error}=await db().from("portfolio_projects").update({visible,updated_at:new Date().toISOString()}).eq("id",id);
 if(error)throw error;
}
export async function createPortfolioProject(input:{title:string;description:string;category:string;cover_url?:string|null;demo_url?:string|null;video_url?:string|null}):Promise<void> {
 const {error}=await db().from("portfolio_projects").insert({...input,visible:true,featured:false}); if(error)throw error;
}
export async function getAdminStats():Promise<{customers:number;orders:number;openOrders:number;projects:number}> {
 const s=db();
 const [c,o,open,p]=await Promise.all([
  s.from("bot_customers").select("telegram_id",{count:"exact",head:true}),
  s.from("orders").select("id",{count:"exact",head:true}),
  s.from("orders").select("id",{count:"exact",head:true}).not("status","in","(completed,rejected)"),
  s.from("portfolio_projects").select("id",{count:"exact",head:true})
 ]);
 for(const r of [c,o,open,p])if(r.error)throw r.error;
 return {customers:c.count??0,orders:o.count??0,openOrders:open.count??0,projects:p.count??0};
}
export async function createOrderRecord(input:{idempotencyKey:string;customerId:number;serviceSlug:string;description:string;budget:string;deadline:string;attachments:Array<Record<string,unknown>>}):Promise<{id:string;created_at:string}> {
 const s=db();
 const {data,error}=await s.from("orders").insert({
  idempotency_key:input.idempotencyKey,customer_telegram_id:input.customerId,service_slug:input.serviceSlug,
  description:input.description,budget:input.budget,deadline:input.deadline,attachments:input.attachments,status:"received"
 }).select("id,created_at").single();
 if(error?.code==="23505"){
  const existing=await s.from("orders").select("id,created_at").eq("idempotency_key",input.idempotencyKey).single();
  if(existing.error)throw existing.error; return existing.data;
 }
 if(error)throw error;
 const event=await s.from("order_events").insert({order_id:data.id,actor_telegram_id:input.customerId,event_type:"created",message:"Order submitted through Telegram bot"});
 if(event.error)console.error("Order event insert failed:",event.error.message);
 return data;
}
export async function listCustomerOrders(id:number):Promise<any[]> {
 const {data,error}=await db().from("orders").select("id,service_slug,status,created_at,quote_text,deadline").eq("customer_telegram_id",id).order("created_at",{ascending:false}).limit(10);
 if(error)throw error; return data??[];
}
export async function getOrder(id:string,customerId?:number):Promise<any|null> {
 let q=db().from("orders").select("*").eq("id",id);
 if(customerId!==undefined)q=q.eq("customer_telegram_id",customerId);
 const {data,error}=await q.maybeSingle(); if(error)throw error; return data??null;
}
export async function listRecentOrders():Promise<any[]> {
 const {data,error}=await db().from("orders").select("id,customer_telegram_id,service_slug,status,created_at,budget,deadline").order("created_at",{ascending:false}).limit(12);
 if(error)throw error; return data??[];
}
export async function changeOrderStatus(id:string,status:"accepted"|"in_progress"|"completed"|"rejected",actorId:number):Promise<any> {
 const s=db(); const {data,error}=await s.from("orders").update({status,updated_at:new Date().toISOString()}).eq("id",id).select("*").single();
 if(error)throw error;
 const ev=await s.from("order_events").insert({order_id:id,actor_telegram_id:actorId,event_type:"status_changed",message:`Status changed to ${status}`,metadata:{status}});
 if(ev.error)console.error("Order event insert failed:",ev.error.message); return data;
}
export async function saveOrderQuote(id:string,quoteText:string,actorId:number):Promise<any> {
 const s=db(); const {data,error}=await s.from("orders").update({quote_text:quoteText,status:"quoted",updated_at:new Date().toISOString()}).eq("id",id).select("*").single();
 if(error)throw error;
 const ev=await s.from("order_events").insert({order_id:id,actor_telegram_id:actorId,event_type:"quote_sent",message:quoteText});
 if(ev.error)console.error("Order event insert failed:",ev.error.message); return data;
}
