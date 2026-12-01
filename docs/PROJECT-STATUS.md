# Project status after source import

The full AK Develop Telegram bot source has been imported into this repository.

## Source now present

- Telegram webhook handler and health endpoint in `api/`.
- Bilingual customer and admin bot flows in `src/`.
- Supabase database access layer and initial schema migration in `src/db.ts` and `supabase/migrations/`.
- Webhook registration script in `scripts/set-webhook.ts`.
- Deployment configuration, Node version pin, environment-variable example and website integration notes.
- The existing repository package manifest, CI workflow and portfolio landing page were preserved.

## Required before live activation

1. Create or select a dedicated AK Develop Supabase project and apply `supabase/migrations/202612010001_initial_schema.sql`. Do not apply this migration to the Zentro database.
2. Set the production secrets in the linked Vercel project: `BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_TELEGRAM_IDS`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Keep secret values out of Git.
3. Confirm `APP_URL` points to the deployed Vercel project and register the Telegram webhook.
4. Start the bot from the administrator's Telegram account, send `/myid`, configure the numeric ID, and open `/admin`.
5. Test customer order creation, admin notifications, order status updates and health checks before announcing the bot as live.

## Website integration

The existing AK Develop portfolio website is not replaced or modified by this import. Its order form can be connected to the same Supabase project after the bot is configured and verified.
