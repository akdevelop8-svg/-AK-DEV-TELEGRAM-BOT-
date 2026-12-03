# AK Personal Telegram Assistant

A separate Railway worker for the account owner’s explicitly authorized Telegram account. It does not modify the existing Telegram bot.

## Safety defaults

- Global pause is ON at first boot.
- The allowlist starts empty. No chat is read or answered until the owner explicitly adds its numeric chat ID.
- Manual approval is the default. Drafts are never sent automatically unless the owner enables auto-send for that specific chat.
- Only incoming private messages from allowlisted chats are considered. Outgoing messages, groups, channels, and all non-allowlisted chats are ignored.
- The first approved/sent response discloses that an assistant is replying on AK's behalf.
- Session data is AES-256-GCM encrypted at rest on the Railway volume.
- Chat context and corrections are stored only for the relevant allowlisted chat under /data/state.json.
- Do not use this system for sensitive commitments, financial transfers, medical/legal advice, or deceptive impersonation.

## Railway setup

1. Attach a persistent Railway volume to this service at `/data`.
2. Set these service variables in Railway (never commit values to GitHub or paste them into ChatGPT):
   - `TELEGRAM_API_ID`: API ID from my.telegram.org/apps
   - `TELEGRAM_API_HASH`: API Hash from my.telegram.org/apps
   - `GEMINI_API_KEY`: Google AI Studio key
   - `ADMIN_TOKEN`: random secret of at least 32 characters
   - `SESSION_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hexadecimal characters
   - `DATA_DIR`: `/data`
3. Build command: `npm install`
4. Start command: `npm start`
5. Health check: `/health`
6. Keep the service continuously running; do not enable sleep mode.

Generate secrets locally with:
```bash
openssl rand -hex 32
openssl rand -hex 32
```
Use the first value as ADMIN_TOKEN and the second as SESSION_ENCRYPTION_KEY.

## Owner dashboard\n\nOpen the Railway service root URL to use the mobile-friendly owner dashboard. Enter the ADMIN_TOKEN from Railway Variables; it is kept in browser session storage only. The dashboard can connect Telegram, select a contact by username, pause/resume, review and approve drafts, save chat-specific corrections, and disable a chat.\n\n## Telegram account onboarding

All admin routes require the header `x-admin-token: <ADMIN_TOKEN>`. Use HTTPS only.

1. POST `/setup/send-code` with JSON `{"phone":"+251..."}`.
2. POST `/setup/verify-code` with JSON `{"code":"12345"}`. If Telegram 2FA is enabled, submit `{"code":"12345","twoFactorPassword":"..."}` directly to the HTTPS service. Never share login codes or 2FA passwords in chat.
3. The MTProto session is encrypted and saved under `/data/telegram-session.enc`.

## Admin API

- `GET /status`
- `POST /pause` and `POST /resume`
- `POST /chats/:chatId/allow` body `{"autoSend":false}` (manual approval)
- `POST /chats/:chatId/allow` body `{"autoSend":true}` (only after testing and explicit owner choice)
- `POST /chats/:chatId/disable`
- `POST /chats/:chatId/correction` body `{"correction":"..." }`
- `GET /drafts`
- `POST /drafts/:id/send` or `POST /drafts/:id/discard`
- `DELETE /chats/:chatId/memory`

## Limitations / next steps

The initial release provides an authenticated JSON admin API, not a graphical dashboard. Keep the API behind HTTPS and the long random admin token. The owner must obtain each chat ID from a trusted source and add it manually. Do not enumerate dialogs to discover chats. Run test messages in approval mode before enabling auto-send for a chat.
