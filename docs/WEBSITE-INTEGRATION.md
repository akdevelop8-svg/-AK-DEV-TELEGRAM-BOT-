# Existing website integration plan

The current AK Develop portfolio website is not replaced or duplicated. It stays in its own repository:
https://github.com/akdevelop8-svg/AK-DEVELOP-PORTFOLIO.

The Telegram bot is being built in:
https://github.com/akdevelop8-svg/-AK-DEV-TELEGRAM-BOT-.

## Shared data
Use the same Supabase project for the website server and the Telegram bot. The bot's migration creates:
- `services`: service catalogue and displayed starting prices.
- `portfolio_projects`: public case studies, media and demo links.
- `orders`: customer requests and current status.
- `order_events`: audit trail for order changes.
- `bot_customers` and `bot_sessions`: Telegram identity, language and multi-step conversation progress.

The Supabase service-role key must stay in Vercel server-side environment variables. Never put it in website browser code.

## Website -> Telegram notifications
The website should submit orders to a trusted server-side endpoint (Vercel Function or Supabase Edge Function). That endpoint validates input, inserts into `orders` and `order_events`, and calls Telegram Bot API to notify the configured admin chat IDs. It must not trust a customer-supplied Telegram ID as authorization.

## Bot -> website
Bot orders are written to the same `orders` table. The website admin area can read the order list from its own authenticated server API. Quote and status changes should be reflected by reading the shared order row and event history.

## Customer linking
Provide a Telegram deep link such as `https://t.me/<BOT_USERNAME>?start=website` in the website support/contact area. A customer must press Start before Telegram can deliver bot messages. Do not expose private phone numbers or administrative identifiers.

## Integration acceptance checks
1. A website order creates one row in `orders` and one event in `order_events`.
2. A Telegram order creates the same shape of records.
3. Admin changes status or quote from either channel; both channels display the latest shared state.
4. A bot user can only see their own orders; website admin access is enforced server-side.
5. No Supabase service-role key or Telegram bot token appears in the browser bundle or Git history.
