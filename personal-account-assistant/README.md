# AK Personal Telegram Assistant

A separate Railway worker for the account owner's explicitly authorized Telegram user account. It does not modify the existing Telegram bot.

## AI generation

The worker uses the Google Gen AI JavaScript SDK with the stable Gemini 3.8 Flash model through the Interactions API. Requests use `store: false`, so Telegram message text is not stored as a server-side Gemini interaction.

## Safety defaults

- The assistant starts globally paused.
- No chats are enabled until the owner explicitly adds one.
- Manual approval is the default; auto-send is off unless explicitly enabled for an individual chat.
- Only incoming private messages from enabled chats are processed. Outgoing messages, groups, channels, commands, and all other chats are ignored.
- The first sent response discloses that an assistant is replying on AK's behalf.
- The Telegram session is encrypted at rest with AES-256-GCM on the persistent Railway volume.
- Chat history and corrections are isolated per enabled chat and stored under `/data/state.json`.
- Do not use this system for financial transfers, sensitive commitments, medical/legal advice, or deceptive impersonation.

## Railway configuration

Set the Railway service root directory to `/personal-account-assistant`, attach a persistent volume mounted at `/data`, and set:

- `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`: from https://my.telegram.org/apps
- `GEMINI_API_KEY`: from Google AI Studio
- `ADMIN_TOKEN`: a random secret of at least 32 characters
- `SESSION_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hexadecimal characters
- `DATA_DIR`: `/data`

Generate two separate values locally with `openssl rand -hex 32`. Use one for `ADMIN_TOKEN` and the other for `SESSION_ENCRYPTION_KEY`. Never commit secrets or paste them into chat.

Build command: `npm install`  
Start command: `npm start`  
Health check: `/health`

## Owner dashboard

Open the Railway service's public HTTPS URL. Enter the `ADMIN_TOKEN` from Railway Variables. It is stored only in the current browser tab's session storage.

The dashboard supports Telegram sign-in, allowlisting a contact by username, pausing/resuming, testing Gemini connectivity, reviewing and approving drafts, viewing allowed chats, disabling a chat, clearing its saved context, and saving chat-specific corrections. After connecting Telegram and adding a contact, press **Resume (approval mode)**. Send a new private text message from that contact, then choose **Refresh drafts**. Approval mode deliberately does not send until you choose **Approve and send**. The status panel records the last incoming event, last successful AI generation, and last processing error.

## Telegram sign-in

1. Enter the phone number in international format and choose **Send Telegram login code**.
2. Enter the Telegram login code on the HTTPS dashboard.
3. If Telegram requests 2-step verification, enter the 2FA password only in the HTTPS dashboard.
4. The encrypted session is saved to `/data/telegram-session.enc` and restored on restart.

Never share Telegram login codes, 2FA passwords, the admin token, or encryption key.

## Admin API

All routes except `GET /health` and `GET /` require `x-admin-token`.

- `GET /status`, `GET /chats`, `GET /drafts`
- `POST /setup/send-code`, `POST /setup/verify-code`, `POST /test-ai`
- `POST /chats/allow-username`, `POST /chats/:chatId/allow`
- `POST /chats/:chatId/disable`, `POST /chats/:chatId/correction`
- `DELETE /chats/:chatId/memory`
- `POST /pause`, `POST /resume`
- `POST /drafts/:id/send`, `POST /drafts/:id/discard`

## Local checks

Run `npm test` from this directory. The test suite covers safe initial state, persisted-state normalization, message eligibility, command filtering, and bounded deduplication history.

Keep auto-send disabled until approval-mode behavior has been tested with a trusted contact.
