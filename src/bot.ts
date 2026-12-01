import { Bot, webhookCallback } from "grammy";
import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import { config } from "./config.js";
import {
  changeOrderStatus, clearSession, createOrderRecord, createPortfolioProject, databaseReady,
  ensureCustomer, getAdminStats, getCustomerLanguage, getOrder, getService, getSession,
  listAllPortfolio, listAllServices, listCustomerOrders, listPortfolio, listRecentOrders,
  listServices, saveOrderQuote, setCustomerLanguage, setSession, togglePortfolioProject, updateService
} from "./db.js";
import { cancelKeyboard, homeKeyboard, keyboard, languageKeyboard, submitOrderKeyboard } from "./keyboards.js";
import { t, type Language } from "./i18n.js";

export const bot = new Bot(config.botToken);
const ai = config.openAiApiKey ? new OpenAI({ apiKey: config.openAiApiKey }) : null;
const localLanguages = new Map<number, Language>();
const isAdmin = (id:number) => config.adminIds.includes(id);
const safe = (v:unknown) => String(v ?? "").replace(/[<>]/g,"").slice(0,3000);
const serviceDefaults:Record<string,{en:string;am:string;descEn:string;descAm:string}> = {
 website:{en:"Website Development",am:"ድረ-ገጽ ልማት",descEn:"Business websites, landing pages, portfolios, dashboards and full-stack platforms. Responsive design, performance, integrations and secure backend workflows.",descAm:"የንግድ ድረ-ገጾች፣ landing pages፣ portfolios፣ dashboards እና ሙሉ የድረ-ገጽ ሲስተሞች።"},
 bot:{en:"Telegram Bot Development",am:"Telegram Bot ልማት",descEn:"Customer support bots, business automation, order management, admin tools and database-connected workflows.",descAm:"የደንበኛ ድጋፍ ቦቶች፣ የንግድ automation፣ ትዕዛዝ አስተዳደር እና admin tools።"},
 app:{en:"Mobile App Development",am:"የሞባይል App ልማት",descEn:"Android and cross-platform apps, user accounts, API integrations, notifications and modern interfaces.",descAm:"የAndroid እና cross-platform apps፣ የተጠቃሚ መለያዎች፣ API integrations እና notifications።"}
};

async function lang(id:number):Promise<Language>{
 if(databaseReady()){try{const v=await getCustomerLanguage(id);localLanguages.set(id,v);return v;}catch(e){console.error("language lookup",e);}}
 return localLanguages.get(id)??"en";
}
async function registerUser(user:any):Promise<void>{
 if(databaseReady()){try{await ensureCustomer(user);}catch(e){console.error("customer upsert",e);}}
}
async function home(ctx:any,l:Language):Promise<void>{await ctx.reply(t(l,"menu"),{reply_markup:homeKeyboard(l) as any});}
async function adminPanel(ctx:any,l:Language):Promise<void>{
 await ctx.reply(t(l,"adminPanel"),{reply_markup:keyboard(
  [{text:l==="am"?"📥 የትዕዛዝ ሳጥን":"📥 Order inbox",callback_data:"admin:orders",style:"primary"}],
  [{text:l==="am"?"🧩 አገልግሎቶች/ዋጋ":"🧩 Services & prices",callback_data:"admin:services"},{text:l==="am"?"🏆 ፖርትፎሊዮ":"🏆 Portfolio",callback_data:"admin:portfolio"}],
  [{text:l==="am"?"📊 ሪፖርት":"📊 Reports",callback_data:"admin:stats"}],
  [{text:l==="am"?"🏠 ዋና ምናሌ":"🏠 Main menu",callback_data:"menu:home"}]
 ) as any});
}
async function showServices(ctx:any,l:Language):Promise<void>{
 let list:any[]=[];
 if(databaseReady()){try{list=await listServices();}catch(e){console.error("services",e);}}
 else list=Object.entries(serviceDefaults).map(([slug,v],i)=>({slug,title_en:v.en,title_am:v.am,sort_order:i}));
 if(!list.length){await ctx.reply(l==="am"?"አሁን ንቁ አገልግሎት የለም።":"No active services are available right now.");return;}
 const rows: any[] = list.map(s=>[{text:l==="am"?(s.title_am||s.title_en):(s.title_en||s.slug),callback_data:"service:"+s.slug,style:"primary" as const}]);
 rows.push([{text:l==="am"?"🏠 ዋና ምናሌ":"🏠 Main menu",callback_data:"menu:home"}]);
 await ctx.reply(t(l,"services"),{reply_markup:{inline_keyboard:rows} as any,parse_mode:"Markdown"});
}
async function showService(ctx:any,l:Language,slug:string):Promise<void>{
 let s:any=null;
 if(databaseReady()){s=await getService(slug);if(!s){await ctx.reply(t(l,"unknown"));return;}}
 const d=serviceDefaults[slug];if(!s&&!d){await ctx.reply(t(l,"unknown"));return;}
 const title=l==="am"?(s?.title_am??d?.am):(s?.title_en??d?.en);
 const desc=l==="am"?(s?.description_am??d?.descAm):(s?.description_en??d?.descEn);
 const price=s?.starting_price?((l==="am"?"\n\nመነሻ ዋጋ፦ ":"\n\nStarting price: ")+safe(s.starting_price)):(l==="am"?"\n\nዋጋው እንደ ፕሮጀክቱ ዝርዝር ይወሰናል።":"\n\nPricing is tailored to the project scope.");
 await ctx.reply("*"+safe(title)+"*\n\n"+safe(desc)+price,{parse_mode:"Markdown",reply_markup:keyboard(
  [{text:l==="am"?"📝 ትዕዛዝ ይስጡ":"📝 Request a quote",callback_data:"order:"+slug,style:"success"}],
  [{text:l==="am"?"⬅ አገልግሎቶች":"⬅ Services",callback_data:"menu:services"},{text:"🏠 Menu",callback_data:"menu:home"}]
 ) as any});
}
async function notifyAdmins(order:any,user:any):Promise<void>{
 const body=["🆕 NEW ORDER — AK DEVELOP",`Reference: ${order.id}`,`Customer: ${user.first_name??""} ${user.last_name??""}`.trim(),`Telegram ID: ${user.id}`,`Username: ${user.username?"@"+user.username:"not set"}`,`Service: ${order.service_slug}`,`Budget: ${safe(order.budget)}`,`Deadline: ${safe(order.deadline)}`,`Details: ${safe(order.description)}`,`Attachments: ${(order.attachments??[]).length}`].join("\n");
 const actions=keyboard(
  [{text:"✅ Accept",callback_data:`admin:accept:${order.id}`,style:"success"},{text:"💬 Quote",callback_data:`admin:quote:${order.id}`,style:"primary"}],
  [{text:"⚙ In progress",callback_data:`admin:progress:${order.id}`},{text:"❌ Reject",callback_data:`admin:reject:${order.id}`,style:"danger"}]
 );
 for(const id of config.adminIds){try{
  await bot.api.sendMessage(id,body,{reply_markup:actions as any});
  for(const a of (order.attachments??[]) as any[]){if(!a.file_id)continue;const caption=`Order reference ${order.id}`;
   if(a.type==="photo")await bot.api.sendPhoto(id,a.file_id,{caption});
   else if(a.type==="video")await bot.api.sendVideo(id,a.file_id,{caption});
   else if(a.type==="document")await bot.api.sendDocument(id,a.file_id,{caption});
  }
 }catch(e){console.error("admin notification",id,e);}}
}
async function askAi(question:string,l:Language):Promise<string>{
 if(!ai)return t(l,"assistantFallback");
 let catalogue=Object.values(serviceDefaults).map(x=>x.en+": "+x.descEn).join("\n");
 if(databaseReady()){try{const s=await listServices();if(s.length)catalogue=s.map(x=>`${x.title_en}: ${x.description_en}. Starting price: ${x.starting_price??"Quote required"}`).join("\n");}catch(e){console.error("AI catalogue",e);}}
 try{
  const out=await ai.chat.completions.create({model:config.openAiModel,temperature:0.2,max_completion_tokens:320,messages:[
   {role:"system",content:`You are AK Develop's customer assistant. Reply in ${l==="am"?"Amharic":"English"}. Catalogue: ${catalogue}. Priority: website development first, Telegram bot second, mobile app third. Never invent prices, dates, project claims or company facts. If price is missing, invite the user to submit an order for a quote. Be concise and helpful.`},
   {role:"user",content:question.slice(0,1800)}
  ]});
  return out.choices[0]?.message?.content?.trim()||t(l,"assistantFallback");
 }catch(e){console.error("AI request",e);return t(l,"assistantFallback");}
}
async function submitOrder(ctx:any):Promise<void>{
 const l=await lang(ctx.from.id);
 if(!databaseReady())return ctx.reply(t(l,"noDatabase"));
 if(!config.adminIds.length)return ctx.reply("Admin notifications are not configured. Your request has not been submitted.");
 try{
  const session=await getSession(ctx.from.id);
  if(!session||session.state!=="order_attachments")return ctx.reply(t(l,"unknown"));
  const p=session.payload;
  const order=await createOrderRecord({customerId:ctx.from.id,idempotencyKey:String(p.idempotency_key??randomUUID()),serviceSlug:String(p.service_slug??"website"),description:String(p.description??""),budget:String(p.budget??"Not specified"),deadline:String(p.deadline??"Not specified"),attachments:Array.isArray(p.attachments)?p.attachments as any[]:[]});
  await clearSession(ctx.from.id);
  await ctx.reply(t(l,"orderSaved").replace("{id}",order.id));
  await notifyAdmins(order,ctx.from);
 }catch(e){console.error("submit order",e);await ctx.reply(t(l,"orderFailed"));}
}

bot.command("start",async ctx=>{if(!ctx.from)return;await registerUser(ctx.from);const l=await lang(ctx.from.id);await ctx.reply(t(l,"welcome"),{parse_mode:"Markdown"});await home(ctx,l);});
bot.command("help",async ctx=>{if(ctx.from)await ctx.reply(t(await lang(ctx.from.id),"help"));});
bot.command("language",async ctx=>{if(ctx.from)await ctx.reply("Choose your language / ቋንቋ ይምረጡ",{reply_markup:languageKeyboard() as any});});
bot.command("myid",async ctx=>{if(ctx.from)await ctx.reply(`Your Telegram ID: ${ctx.from.id}\nAdmin access: ${isAdmin(ctx.from.id)?"enabled":"not enabled"}`);});
bot.command("admin",async ctx=>{if(!ctx.from)return;const l=await lang(ctx.from.id);if(!isAdmin(ctx.from.id))return ctx.reply(t(l,"adminOnly"));if(!databaseReady())return ctx.reply(t(l,"noDatabase"));await adminPanel(ctx,l);});

bot.callbackQuery("menu:home",async ctx=>{await ctx.answerCallbackQuery();await home(ctx,await lang(ctx.from.id));});
bot.callbackQuery("menu:language",async ctx=>{await ctx.answerCallbackQuery();await ctx.reply("Choose your language / ቋንቋ ይምረጡ",{reply_markup:languageKeyboard() as any});});
bot.callbackQuery(/^lang:(am|en)$/,async ctx=>{const l=ctx.match[1] as Language;localLanguages.set(ctx.from.id,l);if(databaseReady())await setCustomerLanguage(ctx.from.id,l).catch(e=>console.error(e));await ctx.answerCallbackQuery({text:l==="am"?"ቋንቋ ተቀይሯል":"Language updated"});await home(ctx,l);});
bot.callbackQuery("menu:services",async ctx=>{await ctx.answerCallbackQuery();await showServices(ctx,await lang(ctx.from.id));});
bot.callbackQuery(/^service:([a-z0-9_-]+)$/,async ctx=>{await ctx.answerCallbackQuery();await showService(ctx,await lang(ctx.from.id),ctx.match[1]);});
bot.callbackQuery("menu:portfolio",async ctx=>{
 await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);let list:any[]=[];
 if(databaseReady()){try{list=await listPortfolio();}catch(e){console.error(e);}}
 if(!list.length){await ctx.reply(t(l,"portfolio")+"\n\n"+t(l,"noPortfolio"),{reply_markup:keyboard([{text:l==="am"?"📝 ፕሮጀክት ይጠይቁ":"📝 Request a project",callback_data:"menu:order",style:"success"}]) as any});return;}
 await ctx.reply(t(l,"portfolio"),{parse_mode:"Markdown"});
 for(const p of list){const links:any[]=[];if(p.demo_url)links.push([{text:l==="am"?"ዴሞ":"View demo",url:p.demo_url}]);if(p.video_url)links.push([{text:l==="am"?"▶ ቪዲዮ":"▶ Video",url:p.video_url}]);
  const markup=links.length?{inline_keyboard:links}:undefined;const caption=`* ${safe(p.title)} *\n${safe(p.description)}\nCategory: ${safe(p.category)}`;
  if(p.cover_url)await ctx.replyWithPhoto(p.cover_url,{caption,parse_mode:"Markdown",reply_markup:markup as any});else await ctx.reply(caption,{parse_mode:"Markdown",reply_markup:markup as any});
 }
});
bot.callbackQuery("menu:order",async ctx=>{await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);if(!databaseReady())return ctx.reply(t(l,"noDatabase"));await showServices(ctx,l);});
bot.callbackQuery(/^order:([a-z0-9_-]+)$/,async ctx=>{
 await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);if(!databaseReady())return ctx.reply(t(l,"noDatabase"));await registerUser(ctx.from);
 const slug=ctx.match[1];const service=await getService(slug);if(!service)return ctx.reply(t(l,"unknown"));
 await setSession(ctx.from.id,"order_details",{service_slug:slug,attachments:[],idempotency_key:randomUUID()});
 await ctx.reply(t(l,"orderStart"),{reply_markup:cancelKeyboard(l) as any});
});
bot.callbackQuery("menu:track",async ctx=>{
 await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);if(!databaseReady())return ctx.reply(t(l,"noDatabase"));
 try{const list=await listCustomerOrders(ctx.from.id);if(!list.length)return ctx.reply(t(l,"trackEmpty"));
  const rows=list.map(o=>[{text:`${o.service_slug} • ${o.status} • ${new Date(o.created_at).toLocaleDateString()}`,callback_data:`track:${o.id}`}]);
  await ctx.reply(t(l,"trackTitle"),{reply_markup:{inline_keyboard:rows} as any});
 }catch(e){console.error(e);await ctx.reply(t(l,"orderFailed"));}
});
bot.callbackQuery(/^track:([0-9a-f-]{36})$/i,async ctx=>{
 await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);
 try{const o=await getOrder(ctx.match[1],ctx.from.id);if(!o)return ctx.reply(t(l,"notFound"));
  const status:{[k:string]:string}={received:l==="am"?"ተቀብለናል":"Received",accepted:l==="am"?"ተቀባይነት አግኝቷል":"Accepted",in_progress:l==="am"?"በሂደት ላይ":"In progress",quoted:l==="am"?"የዋጋ ጥቅስ ተልኳል":"Quote sent",completed:l==="am"?"ተጠናቋል":"Completed",rejected:l==="am"?"አልተቀበለም":"Rejected"};
  await ctx.reply(`📦 ${o.service_slug}\n${t(l,"status")}: ${status[o.status]??o.status}${o.quote_text?"\n\nQuote: "+safe(o.quote_text):""}\nReference: ${o.id}`);
 }catch(e){console.error(e);await ctx.reply(t(l,"orderFailed"));}
});
bot.callbackQuery("menu:assistant",async ctx=>{await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);if(!databaseReady())return ctx.reply(t(l,"noDatabase"));await setSession(ctx.from.id,"assistant",{});await ctx.reply(t(l,"assistant"),{reply_markup:cancelKeyboard(l) as any});});
bot.callbackQuery("menu:contact",async ctx=>{
 await ctx.answerCallbackQuery();const l=await lang(ctx.from.id);const url=config.supportUsername?`https://t.me/${config.supportUsername}`:config.websiteUrl;
 await ctx.reply(t(l,"contact"),{reply_markup:keyboard(
  ...(url?[[{text:l==="am"?"💬 Support ያነጋግሩ":"💬 Contact support",url,style:"primary" as const}]]:[]),
  [{text:l==="am"?"📝 ትዕዛዝ ይስጡ":"📝 Place an order",callback_data:"menu:order",style:"success"}]
 ) as any});
});
bot.callbackQuery("flow:cancel",async ctx=>{await ctx.answerCallbackQuery();if(databaseReady())await clearSession(ctx.from.id).catch(console.error);await ctx.reply(t(await lang(ctx.from.id),"cancelled"));});
bot.callbackQuery("order:submit",async ctx=>{await ctx.answerCallbackQuery();await submitOrder(ctx);});
bot.callbackQuery("order:skipfiles",async ctx=>{await ctx.answerCallbackQuery();await submitOrder(ctx);});

// ADMIN: orders, service catalogue, portfolio and basic reporting.
bot.callbackQuery("admin:panel",async ctx=>{await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));await adminPanel(ctx,await lang(ctx.from.id));});
bot.callbackQuery("admin:orders",async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 try{const list=await listRecentOrders();if(!list.length)return ctx.reply(t(await lang(ctx.from.id),"adminNoOrders"));
  const rows=list.map(o=>[{text:`${o.service_slug} • ${o.status} • ${String(o.id).slice(0,8)}`,callback_data:`admin:view:${o.id}`}]);
  rows.push([{text:"⬅ Admin panel",callback_data:"admin:panel"}]);await ctx.reply(t(await lang(ctx.from.id),"adminOrderList"),{reply_markup:{inline_keyboard:rows} as any});
 }catch(e){console.error(e);await ctx.reply(t(await lang(ctx.from.id),"orderFailed"));}
});
bot.callbackQuery(/^admin:view:([0-9a-f-]{36})$/i,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const o=await getOrder(ctx.match[1]);if(!o)return ctx.reply(t(await lang(ctx.from.id),"notFound"));
 await ctx.reply(`Order ${o.id}\nCustomer: ${o.customer_telegram_id}\nService: ${o.service_slug}\nStatus: ${o.status}\nBudget: ${safe(o.budget)}\nDeadline: ${safe(o.deadline)}\n\n${safe(o.description)}`,{reply_markup:keyboard(
  [{text:"✅ Accept",callback_data:`admin:accept:${o.id}`,style:"success"},{text:"💬 Quote",callback_data:`admin:quote:${o.id}`,style:"primary"}],
  [{text:"⚙ In progress",callback_data:`admin:progress:${o.id}`},{text:"❌ Reject",callback_data:`admin:reject:${o.id}`,style:"danger"}],
  [{text:"🏁 Complete",callback_data:`admin:complete:${o.id}`},{text:"⬅ Orders",callback_data:"admin:orders"}]
 ) as any});
});
bot.callbackQuery(/^admin:(accept|progress|complete|reject):([0-9a-f-]{36})$/i,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const map:any={accept:"accepted",progress:"in_progress",complete:"completed",reject:"rejected"};
 try{const o=await changeOrderStatus(ctx.match[2],map[ctx.match[1]],ctx.from.id);
  const statusText=map[ctx.match[1]];await bot.api.sendMessage(o.customer_telegram_id,`Your AK Develop order ${o.id} is now: ${statusText.replace("_"," ")}.`).catch(console.error);
  await ctx.reply(`Updated order status: ${statusText}`);
 }catch(e){console.error(e);await ctx.reply(t(await lang(ctx.from.id),"orderFailed"));}
});
bot.callbackQuery(/^admin:quote:([0-9a-f-]{36})$/i,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 await setSession(ctx.from.id,"admin_quote",{order_id:ctx.match[1]});await ctx.reply(t(await lang(ctx.from.id),"quotePrompt"),{reply_markup:cancelKeyboard(await lang(ctx.from.id)) as any});
});
bot.callbackQuery("admin:services",async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const list=await listAllServices();const rows=list.map(s=>[{text:`${s.active?"🟢":"⚪"} ${s.title_en} · ${s.starting_price??"Quote"}`,callback_data:`admin:svc:${s.slug}`}]);
 rows.push([{text:"⬅ Admin panel",callback_data:"admin:panel"}]);await ctx.reply("SERVICES & PRICING — choose a service",{reply_markup:{inline_keyboard:rows} as any});
});
bot.callbackQuery(/^admin:svc:([a-z0-9_-]+)$/,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const list=await listAllServices();const s=list.find(x=>x.slug===ctx.match[1]);if(!s)return ctx.reply(t(await lang(ctx.from.id),"notFound"));
 await ctx.reply(`${s.title_en}\nActive: ${s.active?"Yes":"No"}\nStarting price: ${s.starting_price??"Not set"}`,{reply_markup:keyboard(
  [{text:s.active?"⚪ Hide service":"🟢 Publish service",callback_data:`admin:svc_toggle:${s.slug}`}],
  [{text:"💲 Set starting price",callback_data:`admin:svc_price:${s.slug}`,style:"primary"}],
  [{text:"⬅ Services",callback_data:"admin:services"}]
 ) as any});
});
bot.callbackQuery(/^admin:svc_toggle:([a-z0-9_-]+)$/,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const list=await listAllServices();const s=list.find(x=>x.slug===ctx.match[1]);if(!s)return ctx.reply(t(await lang(ctx.from.id),"notFound"));
 await updateService(s.slug,{active:!s.active});await ctx.reply(`${s.title_en}: ${!s.active?"published":"hidden"}.`);
});
bot.callbackQuery(/^admin:svc_price:([a-z0-9_-]+)$/,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 await setSession(ctx.from.id,"admin_service_price",{slug:ctx.match[1]});await ctx.reply("Send the displayed starting price (include currency), or type NONE to clear it.");
});
bot.callbackQuery("admin:portfolio",async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const list=await listAllPortfolio();const rows=list.map(p=>[{text:`${p.visible?"🟢":"⚪"} ${p.title}`,callback_data:`admin:project_toggle:${p.id}`}]);
 rows.push([{text:"➕ Add project",callback_data:"admin:project_add"}],[{text:"⬅ Admin panel",callback_data:"admin:panel"}]);
 await ctx.reply("PORTFOLIO MANAGER — toggle visibility or add a project",{reply_markup:{inline_keyboard:rows} as any});
});
bot.callbackQuery(/^admin:project_toggle:([0-9a-f-]{36})$/i,async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const list=await listAllPortfolio();const p=list.find(x=>x.id===ctx.match[1]);if(!p)return ctx.reply(t(await lang(ctx.from.id),"notFound"));
 await togglePortfolioProject(p.id,!p.visible);await ctx.reply(`${p.title}: ${!p.visible?"published":"hidden"}.`);
});
bot.callbackQuery("admin:project_add",async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 await setSession(ctx.from.id,"admin_project_create",{});await ctx.reply("Send: Title | Description | Category | Cover URL | Demo URL | Video URL\nUse - for an empty URL.");
});
bot.callbackQuery("admin:stats",async ctx=>{
 await ctx.answerCallbackQuery();if(!isAdmin(ctx.from.id))return ctx.reply(t(await lang(ctx.from.id),"adminOnly"));
 const s=await getAdminStats();await ctx.reply(`📊 AK DEVELOP REPORT\nCustomers: ${s.customers}\nOrders: ${s.orders}\nOpen orders: ${s.openOrders}\nPortfolio projects: ${s.projects}`,{reply_markup:keyboard([{text:"⬅ Admin panel",callback_data:"admin:panel"}]) as any});
});

// Multi-step customer/admin text flows are persisted in Supabase between webhook invocations.
bot.on("message:text",async ctx=>{
 if(!ctx.from)return;const text=ctx.message.text.trim();if(text.startsWith("/"))return;
 if(!databaseReady())return;
 const session=await getSession(ctx.from.id);if(!session||session.state==="idle")return;
 const p=session.payload;const l=await lang(ctx.from.id);
 if(session.state==="order_details"){
  if(text.length<10)return ctx.reply(l==="am"?"እባክዎ ትንሽ ዝርዝር ይጨምሩ።":"Please add a little more project detail.");
  await setSession(ctx.from.id,"order_budget",{...p,description:text.slice(0,3500)});return ctx.reply(t(l,"askBudget"),{reply_markup:cancelKeyboard(l) as any});
 }
 if(session.state==="order_budget"){await setSession(ctx.from.id,"order_deadline",{...p,budget:text.slice(0,120)});return ctx.reply(t(l,"askDeadline"),{reply_markup:cancelKeyboard(l) as any});}
 if(session.state==="order_deadline"){await setSession(ctx.from.id,"order_attachments",{...p,deadline:text.slice(0,120)});return ctx.reply(t(l,"askFiles"),{reply_markup:submitOrderKeyboard(l) as any,parse_mode:"Markdown"});}
 if(session.state==="assistant"){return ctx.reply(await askAi(text,l));}
 if(session.state==="admin_quote"&&isAdmin(ctx.from.id)){
  const order=await saveOrderQuote(String(p.order_id),text.slice(0,1500),ctx.from.id);await clearSession(ctx.from.id);
  await bot.api.sendMessage(order.customer_telegram_id,`💬 AK Develop quote for order ${order.id}:\n\n${text.slice(0,1500)}`).catch(console.error);
  return ctx.reply(t(l,"quoteSaved"));
 }
 if(session.state==="admin_service_price"&&isAdmin(ctx.from.id)){
  const value=text.toUpperCase()==="NONE"?null:text.slice(0,100);await updateService(String(p.slug),{starting_price:value});await clearSession(ctx.from.id);return ctx.reply("Starting price updated.");
 }
 if(session.state==="admin_project_create"&&isAdmin(ctx.from.id)){
  const parts=text.split("|").map(x=>x.trim());if(parts.length<3)return ctx.reply("Please use: Title | Description | Category | Cover URL | Demo URL | Video URL");
  const url=(v?:string)=>v&&v!=="-"&&/^https:\/\//i.test(v)?v:null;
  await createPortfolioProject({title:parts[0].slice(0,120),description:parts[1].slice(0,1000),category:parts[2].slice(0,40),cover_url:url(parts[3]),demo_url:url(parts[4]),video_url:url(parts[5])});
  await clearSession(ctx.from.id);return ctx.reply("Portfolio project published.");
 }
});

async function addAttachment(ctx:any,type:"photo"|"video"|"document",fileId:string):Promise<void>{
 if(!ctx.from||!databaseReady())return;const s=await getSession(ctx.from.id);if(!s||s.state!=="order_attachments")return;
 const attachments=Array.isArray(s.payload.attachments)?s.payload.attachments as any[]:[];
 if(attachments.length>=10)return ctx.reply("Maximum 10 reference files per order.");
 attachments.push({type,file_id:fileId});await setSession(ctx.from.id,"order_attachments",{...s.payload,attachments});
 await ctx.reply(`Attachment saved (${attachments.length}/10). Send more or press Submit order.`);
}
bot.on("message:photo",async ctx=>{const photo=ctx.message.photo.at(-1);if(photo)await addAttachment(ctx,"photo",photo.file_id);});
bot.on("message:video",async ctx=>{await addAttachment(ctx,"video",ctx.message.video.file_id);});
bot.on("message:document",async ctx=>{await addAttachment(ctx,"document",ctx.message.document.file_id);});

bot.catch(error=>{console.error("Telegram bot middleware error",error);});
export const telegramWebhook=webhookCallback(bot,"http");
