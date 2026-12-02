# AK Develop — Telegram Business Bot

A bilingual (Amharic/English) Telegram bot for the AK Develop portfolio and services business. It is designed for webhook deployment on Vercel and uses Supabase as the shared persistence layer for customers, service catalogue, portfolio projects, orders and order history.

## Included

- `/start`, `/help`, `/pricing`, `/language`, `/myid` and admin-only `/admin` commands.
- Amharic and English customer experience, including a bilingual fixed website-package catalogue with package-to-order selection.
- Website Development and Telegram Bot Development catalogue only (mobile app development is excluded).
- Portfolio cards sourced from Supabase, with cover images, demo links and video links.
- Structured project intake: description, budget, deadline and up to 10 reference files.
- Persistent customer order tracking.
- Admin order inbox with accept, reject, in-progress, complete and quote actions.
- In-bot service visibility and starting-price management, portfolio publishing/hiding and project creation, plus overview reports.
- Gemini-powered AI assistant for general questions, project guidance, company profile and exact website-package pricing (requires `GEMINI_API_KEY`); transient API errors fall back to an alternate free-tier text model. Image generation requires a separately configured paid image model.
- Telegram webhook secret validation and a health endpoint.
- Telegram Bot API button styles: blue (`primary`), green (`success`) and red (`danger`) where the user's Telegram client supports them.

## 1. Create the Supabase schema

Run `supabase/migrations/202612010001_initial_schema.sql` in the Supabase SQL Editor. The bot needs the service-role key at runtime because all database access happens server-side. **Never put `SUPABASE_SERVICE_ROLE_KEY` in website browser code.**

The same tables can support the existing AK Develop website later. Website checkout/order forms should call a server-side API or Supabase Edge Function, not the service-role key from the browser.

## 2. Configure environment variables

Copy `.env.example` to `.env.local` for local development or add these values in Vercel → Project → Settings → Environment Variables:

- `BOT_TOKEN` — BotFather token (secret; never commit it).
- `TELEGRAM_WEBHOOK_SECRET` — random secret of at least 32 characters.
- `ADMIN_TELEGRAM_IDS` — comma-separated Telegram numeric IDs. Start the bot and send `/myid` to obtain an ID.
- `APP_URL` — deployed HTTPS origin, e.g. `https://your-project.vercel.app`.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — Supabase project values.
- Optional `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_IMAGE_MODEL`, `BOT_LOGO_URL`, `SUPPORT_USERNAME`, `WEBSITE_URL`, `CRON_SECRET`.

Keep all keys in environment variables. Do not paste them into source files, GitHub issues, or chat messages.

## 3. Deploy to Vercel

Import this repository into Vercel, select the project root, add the environment variables for Production (and Preview if needed), then deploy. Node.js 20+ is required.

After deployment, run locally with the same production environment values:

```bash
npm install
# Link this folder to the Vercel project, then pull its environment variables:
vercel link
vercel env pull .env.local
npm run set:webhook
```

The script reads `.env.local` and calls Telegram `setWebhook` for `https://YOUR_APP_URL/api/telegram`. Re-run it whenever the public deployment URL or webhook secret changes. Verify `https://YOUR_APP_URL/api/health` returns `ok: true`, `botConfigured: true`, `databaseConfigured: true` and `adminConfigured: true`.

## 4. Activate the admin account

1. Add the administrator's numeric Telegram ID to `ADMIN_TELEGRAM_IDS` in Vercel and redeploy.
2. Open the bot in Telegram and press Start from that admin account.
3. Send `/myid`, then `/admin`.

Telegram bots cannot initiate a private conversation with a person until that person has started the bot. Customers must also press Start before the bot can send order updates.

## 5. Add portfolio projects

Insert rows into `public.portfolio_projects` in Supabase. Set `visible = true` to publish a project. Use publicly accessible HTTPS image and demo URLs. Do not insert confidential customer information.

## 6. Local development

```bash
npm install
cp .env.example .env.local
# Fill the required environment variables in .env.local
npm run dev
```

Use a public HTTPS tunnel or a deployed Vercel Preview URL to receive Telegram webhooks. Do not use polling and a webhook simultaneously.

## Website integration (next phase)

The bot and website should share this Supabase project. The intended flow is:

1. Website creates a project/order request through a trusted server-side endpoint.
2. The endpoint writes to `orders` and `order_events`.
3. A Supabase Database Webhook or Edge Function notifies the Telegram admin chat.
4. The bot reads the same order record, so status and quote changes remain consistent across both channels.

The existing portfolio website should be integrated in its current repository; this project does not create a replacement website.

## Operational notes

- Telegram callback buttons are styled with the API's preset styles only; arbitrary custom hex button colours are not supported by the Bot API.
- Price fields are intentionally blank until the business owner sets real prices. The bot must not invent a rate.
- Order submissions are disabled until Supabase is configured and the migration has been applied.
- An AI key is optional. Without it, the assistant uses a safe, fixed service overview and quote handoff.
