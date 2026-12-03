# AK DEVELOP Personal Telegram Assistant

A separate always-on MTProto worker. It does not change the existing grammY/Vercel bot.

## Safety defaults
- No conversations are processed unless their numeric chat IDs are explicitly listed in `ALLOWED_CHAT_IDS`.
- `AUTO_REPLY_ENABLED=false` by default.
- The worker checks that the signed-in Telegram account matches `OWNER_TELEGRAM_ID`.
- Only private one-to-one chats are eligible. Groups, channels, media and non-allowlisted chats are ignored.
- Owner messages are stored only for allowlisted chats and reset the turn to the owner; the assistant stays silent on the owner's turn.
- The assistant identifies itself transparently on its first reply and must not claim to be AK.
- The session string and service-role key are secrets. Never commit them or paste them into chat.

## Deploy on Railway
1. Create a separate Railway service from this repository.
2. Set the service root directory to `/personal-assistant`.
3. Railway uses `railway.json` to build and start the worker.
4. Add environment variables from `.env.example` in Railway Variables.
5. Run `supabase-migration.sql` once in the Supabase SQL Editor.
6. Start with `AUTO_REPLY_ENABLED=false`, verify the logs show the correct account and zero/unapproved chats.
7. Add only explicitly approved one-to-one chat IDs to `ALLOWED_CHAT_IDS`. Turn auto-reply on only after the contacts understand an assistant may respond.

## Create the Telegram session locally
Run `npm install` inside this directory. Create a local `.env.local` from `.env.example`, fill in only `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`, then run `npm run login`. Enter your phone number and the login code in your own terminal. The resulting session string is equivalent to account access: copy it directly into Railway's `TELEGRAM_SESSION` variable, then remove the local copy securely. Never send the code, password or session string to anyone.

## Owner ID and chat IDs
Use Telegram's own account information or a trusted ID utility to obtain your numeric owner ID and the numeric ID of each contact chat. Add only one-to-one conversations whose participants have been informed and agree to the assistant's participation. Do not add groups or channels.

## Required variables
See `.env.example`. Use the same Supabase project only if you want, but keep this worker's tables separate.
