# AK Develop — Telegram Business Bot

A polished Amharic/English Telegram bot for AK Develop. It runs as a Telegram webhook on Vercel and uses Supabase for customers, portfolio projects, sessions, orders and order history.

## Customer experience

- `/start` sends the AK Develop logo, a bilingual welcome and a simple four-button menu: **ORDER**, **OUR JOB**, **PRICE**, **CONTACT**.
- **ORDER** lets a customer choose Website Development or Telegram Bot Development, then collects the project name, requirements, budget (for custom work), delivery timeframe and optional reference files. The completed request is saved in Supabase and sent to the configured admin.
- **OUR JOB** shows the visible portfolio projects together in one compact message with project details and demo links.
- **PRICE** displays the five website packages: BASIC 5,500 ETB; GROWTH 8,500 ETB; PRO 11,500 ETB; PREMIUM 15,000 ETB; ELITE 20,000 ETB. Telegram bot development is quoted from the requested features and scope.
- **CONTACT** shows the business Telegram, email and phone details.
- `/language` remains available for changing between Amharic and English.

## Admin tools

- `/admin` opens the private admin panel for orders, services, portfolio and reports.
- `/channel_content` saves a channel post as plain text or a photo with caption.
- `/channel_post @YourChannel` publishes the saved post to the specified channel.

**Channel permission:** Add the bot as an administrator in your own channel and enable **Post Messages**. The bot does not join or post to groups, search group chats, or send automatic group promotions.

## Supabase setup

Run the SQL migrations in `supabase/migrations/` in filename order. The bot uses the Supabase service-role key server-side only. Never place `SUPABASE_SERVICE_ROLE_KEY` in browser code or a public client bundle.

## Environment variables

Copy `.env.example` to `.env.local` for local development, or add the same values in Vercel → Project → Settings → Environment Variables.

- `BOT_TOKEN` — Telegram BotFather token.
- `TELEGRAM_WEBHOOK_SECRET` — 32–256 character secret registered with Telegram as the webhook secret token.
- `ADMIN_TELEGRAM_IDS` — comma-separated numeric Telegram IDs allowed to use admin commands.
- `APP_URL` — public Vercel origin.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — bot Supabase project values.
- Optional: `BOT_LOGO_URL`, `SUPPORT_USERNAME`, `WEBSITE_URL`.

Keep credentials in environment variables. Never commit them or paste them into chat.

## Deploy and register the webhook

The project is configured for Vercel. After deploying, set the Telegram webhook to:

`https://YOUR_APP_URL/api/telegram`

Use `npm run set:webhook` with a correctly populated local `.env.local` when changing the public deployment URL or webhook secret. Verify `/api/health` reports the bot, database and admin configuration as ready.

## Local development

```bash
npm install
cp .env.example .env.local
# Add the required values to .env.local
npm run dev
```

Use a public HTTPS endpoint for Telegram webhooks. Do not use polling and a webhook simultaneously.
