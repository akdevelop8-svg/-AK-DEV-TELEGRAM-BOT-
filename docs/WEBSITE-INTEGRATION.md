# Existing AK Develop website integration contract

This bot is intentionally a separate service from the existing portfolio website. Integrate the existing site in its current repository; do not rebuild or replace it.

## Shared tables

- `services`: live catalogue and service visibility.
- `portfolio_projects`: public work samples, demo links and cover images.
- `bot_customers`: Telegram user records (website customers may be linked later through a separate authenticated identity field).
- `orders`: unified customer project requests and current status.
- `order_events`: audit trail for submissions, admin decisions and quotes.

## Required website write path

The browser must call a protected server endpoint or Supabase Edge Function. That trusted endpoint should validate the user/input, write the `orders` row, write an `order_events` row, then notify each configured Telegram admin ID. Never ship the Supabase service-role key or BotFather token to the browser.

## Telegram notification limitation

A Telegram bot cannot start a private conversation with a user who has never pressed Start. Website users should be offered a deep link to the bot (for example `https://t.me/YOUR_BOT_USERNAME?start=website`) and asked to start it to receive order status notifications. Do not promise private Telegram notifications before that happens.

## Cross-channel consistency

Both channels should update the same `orders.status` and `orders.quote_text` values. Append each meaningful change to `order_events`. Use a server-side idempotency key for website submissions to prevent duplicate orders on retries.
