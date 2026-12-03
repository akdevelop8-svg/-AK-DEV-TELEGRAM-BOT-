import { createClient } from "@supabase/supabase-js";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";

const required = ["TELEGRAM_API_ID", "TELEGRAM_API_HASH", "TELEGRAM_SESSION", "OWNER_TELEGRAM_ID", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_API_KEY"];
for (const key of required) if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);

const apiId = Number(process.env.TELEGRAM_API_ID);
if (!Number.isInteger(apiId) || apiId <= 0) throw new Error("TELEGRAM_API_ID must be a positive integer.");
const ownerId = String(process.env.OWNER_TELEGRAM_ID);
const allowedChatIds = new Set((process.env.ALLOWED_CHAT_IDS ?? "").split(",").map(x => x.trim()).filter(Boolean));
const autoReplyEnabled = process.env.AUTO_REPLY_ENABLED === "true";
const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const client = new TelegramClient(new StringSession(process.env.TELEGRAM_SESSION!), apiId, process.env.TELEGRAM_API_HASH!, {
  connectionRetries: 10,
  requestRetries: 3,
});
const activeChats = new Set<string>();

type ChatState = { last_speaker: string; intro_sent: boolean };

async function readState(chatId: string): Promise<ChatState> {
  const { data, error } = await supabase.from("personal_assistant_chat_state").select("last_speaker,intro_sent").eq("chat_id", chatId).maybeSingle();
  if (error) throw error;
  return (data as ChatState | null) ?? { last_speaker: "owner", intro_sent: false };
}

async function saveState(chatId: string, state: ChatState): Promise<void> {
  const { error } = await supabase.from("personal_assistant_chat_state").upsert({
    chat_id: chatId,
    last_speaker: state.last_speaker,
    intro_sent: state.intro_sent,
    updated_at: new Date().toISOString(),
  }, { onConflict: "chat_id" });
  if (error) throw error;
}

async function saveMessage(chatId: string, role: "owner" | "contact" | "assistant", body: string): Promise<void> {
  const { error } = await supabase.from("personal_assistant_messages").insert({ chat_id: chatId, role, body: body.slice(0, 6000) });
  if (error) throw error;
}

async function getHistory(chatId: string): Promise<Array<{ role: string; body: string }>> {
  const { data, error } = await supabase.from("personal_assistant_messages")
    .select("role,body").eq("chat_id", chatId).order("created_at", { ascending: false }).limit(18);
  if (error) throw error;
  return (data ?? []).reverse() as Array<{ role: string; body: string }>;
}

async function generateReply(chatId: string, firstReply: boolean): Promise<string> {
  const history = await getHistory(chatId);
  const transcript = history.map(m => `${m.role === "owner" ? "AK" : m.role === "contact" ? "CONTACT" : "ASSISTANT"}: ${m.body}`).join("\n");
  const instruction = [
    "You are the disclosed digital assistant replying on behalf of AK in a Telegram conversation.",
    "Never claim that you are AK or that you personally performed, experienced, promised, or agreed to anything.",
    "Keep the tone natural and concise, matching the language and formality of the conversation.",
    "For casual chats, be warm and conversational. For business chats, be clear and professional.",
    "Use only facts present in the conversation or the approved owner profile. Do not invent personal details, commitments, prices, deadlines, or project status.",
    "If asked to make a commitment, share sensitive information, discuss money, or answer something uncertain, say AK will respond personally instead.",
    "Do not reveal private information from other chats. This request contains only the history of this one allowlisted conversation.",
    "Do not send unsolicited follow-up messages. Return only the reply text.",
    firstReply ? "Begin with a brief transparent note that you are AK's assistant replying on his behalf." : "Do not repeat the assistant introduction unless asked.",
    "AK's approved public context: AK DEVELOP builds websites, Telegram bots, business automation and digital products. Do not assume anything else about AK.",
  ].join("\n");
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(process.env.GEMINI_MODEL || "gemini-2.5-flash")}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: "user", parts: [{ text: `Conversation context:\n${transcript}\n\nWrite the next appropriate response.` }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 350 },
    }),
    signal: AbortSignal.timeout(25000),
  });
  const payload = await response.json() as any;
  if (!response.ok) throw new Error(payload?.error?.message || `Gemini returned HTTP ${response.status}`);
  const answer = payload?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("").trim();
  if (!answer) throw new Error("Gemini returned an empty response.");
  return answer.slice(0, 3500);
}

async function handleMessage(message: any): Promise<void> {
  if (!message?.isPrivate || !message.chatId) return;
  const chatId = String(message.chatId);
  if (!allowedChatIds.has(chatId)) return;

  const body = String(message.message ?? "").trim();
  if (!body || message.media || message.action) return;

  if (message.out) {
    if (String(message.senderId ?? "") !== ownerId) return;
    await saveMessage(chatId, "owner", body);
    await saveState(chatId, { last_speaker: "owner", intro_sent: (await readState(chatId)).intro_sent });
    console.info(`Owner turn recorded for allowlisted chat ${chatId}; assistant stays silent.`);
    return;
  }

  if (String(message.senderId ?? "") === ownerId) return;
  if (!autoReplyEnabled) {
    console.info(`Incoming message received in allowlisted chat ${chatId}; AUTO_REPLY_ENABLED is false, so no reply was sent.`);
    return;
  }
  if (activeChats.has(chatId)) return;
  activeChats.add(chatId);
  try {
    const state = await readState(chatId);
    if (state.last_speaker === "assistant") return;
    await saveMessage(chatId, "contact", body);
    const reply = await generateReply(chatId, !state.intro_sent);
    await client.sendMessage(chatId, { message: reply });
    await saveMessage(chatId, "assistant", reply);
    await saveState(chatId, { last_speaker: "assistant", intro_sent: true });
    console.info(`Assistant replied in allowlisted chat ${chatId}.`);
  } catch (error) {
    console.error("Message handling failed:", error instanceof Error ? error.message : String(error));
  } finally {
    activeChats.delete(chatId);
  }
}

await client.start({ botAuthToken: undefined } as any);
const me = await client.getMe();
if (String(me.id) !== ownerId) {
  await client.disconnect();
  throw new Error("Telegram session owner does not match OWNER_TELEGRAM_ID. Worker stopped for account safety.");
}
console.info(`Personal assistant connected for owner ID ${ownerId}. Allowlisted chats: ${allowedChatIds.size}. Auto-reply: ${autoReplyEnabled ? "ON" : "OFF"}.`);
if (allowedChatIds.size === 0) console.warn("No chats are allowlisted. The assistant will not read or reply to any conversation.");
client.addEventHandler(async (event: any) => {
  try { await handleMessage(event.message); }
  catch (error) { console.error("Telegram event failed:", error instanceof Error ? error.message : String(error)); }
}, new NewMessage({}));
process.once("SIGINT", async () => { await client.disconnect(); process.exit(0); });
process.once("SIGTERM", async () => { await client.disconnect(); process.exit(0); });
