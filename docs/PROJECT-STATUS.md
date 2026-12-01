# Project status after source import

The full AK Develop Telegram bot source has been imported into this repository.

## Source now present

- Telegram webhook handler and health endpoint in `api/`.
- Bilingual customer and admin bot flows in `src/`.
- Supabase database access layer and initial schema migration in `src/db.ts` and `supabase/migrations/`.
- Webhook registration script in `scripts/set-webhook.ts`.
- Deployment configuration, Node version pin, environment-variable example and website integration notes.
- The existing repository package manifest, CI workflow and portfolio landing page were preserved.

## Provisioning completed — 1 December 2026

- A dedicated Supabase project `ak-develop-telegram-bot` was created in `eu-central-1` on the Free plan (creation quote: $0/month).
- The initial migration `supabase/migrations/202612010001_initial_schema.sql` was applied successfully.
- Verified six tables: `bot_customers`, `services`, `portfolio_projects`, `bot_sessions`, `orders` and `order_events`. RLS is enabled on all six.
- Verified three active services: Website Development, Telegram Bot Development and Mobile App Development. Prices intentionally remain unset until the owner supplies them.
- Supabase security, performance and health checks returned no findings.
- The existing Vercel project `ak-dev-telegram-bot` is linked to this GitHub repository. `APP_URL`, `TELEGRAM_WEBHOOK_SECRET` and `SUPABASE_URL` are configured in its environments.
- GitHub CI type-check and dependency audit passed on the source import commits. The later order-notification patch is undergoing CI validation.

## Remaining before live Telegram activation

1. Add `SUPABASE_SERVICE_ROLE_KEY` to Vercel as a server-only encrypted/sensitive environment variable. Get the server-side secret key from Supabase Project Settings → API Keys. Never put it in browser code or Git.
2. Add the BotFather `BOT_TOKEN` as a server-only sensitive Vercel environment variable. Do not send it in chat or commit it.
3. Add the administrator's numeric Telegram ID to `ADMIN_TELEGRAM_IDS`. After the bot token is set and the deployment works, the administrator must open the bot and send `/myid`.
4. Redeploy Production, register the webhook using `npm run set:webhook` with the required values in a local `.env.local`, and verify `/api/health`.
5. Run a real Telegram E2E test: customer order → Supabase record → admin notification → admin status/quote update → customer receives update and can track the order.

The Telegram bot is deployed as a Vercel project, but it must not be described as live until the required credentials are configured and the Telegram E2E test passes.

## Website integration

The existing AK Develop portfolio website is not replaced or modified by this import. Its order form can be connected to the same Supabase project after the bot is configured and verified.
