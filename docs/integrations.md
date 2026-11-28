# Connecting Gemini, Slack and Google Drive

All three are optional. Without them Productlore still works: it uses an offline AI fallback, and you can upload or paste documents. Put keys in `.env`, never in code or shared messages, and restart `npm run dev:all` after changing it.

## 1. Gemini (free AI provider, default)

1. Go to <https://aistudio.google.com/apikey> → **Create API key** (no credit card needed).
2. In `.env`:
   ```
   GEMINI_API_KEY=your-key
   ```
   `LLM_PROVIDER=auto` and `EMBEDDING_PROVIDER=auto` (the defaults) then use Gemini (`gemini-flash-lite-latest` and `gemini-embedding-001`; set GEMINI_MODEL=gemini-flash-latest for the larger model).
3. Restart, then click **Settings → Re-index workspace** so existing content gets Gemini embeddings.

What changes: answers become fluent, and contradiction detection, retro and brief drafting, the `/decision` structuring and signal suggestions all use Gemini. Everything still goes through the same safeguards: sources are fenced as untrusted, output must match a strict JSON schema, every citation must quote a retrieved source word for word, and AI drafts need human approval.

**Fallback:** if Gemini errors, is rate-limited (free-tier quotas are per minute and per day) or is unreachable, that call is answered by the offline extractive provider. Gemini is retried after 60 s, and the answer shows which provider was used.

**Privacy:** on the unpaid tier, Google may use prompts and responses to improve its products, and human reviewers may read them. For confidential workspaces, use a paid key, or turn external AI off per workspace in **Settings → AI**. Turning it off sends nothing to Google and re-indexes with offline embeddings.

## 2. Slack (`/decision`, message shortcut, channel sync)

1. <https://api.slack.com/apps> → **Create New App → From a manifest** → pick your workspace → paste [`slack-app-manifest.yml`](../slack-app-manifest.yml) → Create.
2. **Basic Information → App-Level Tokens → Generate Token and Scopes**: add the scope `connections:write`, then generate. Put the token in `.env`:
   ```
   SLACK_APP_TOKEN=xapp-...
   ```
   This enables **Socket Mode**: the worker holds a WebSocket to Slack, so `/decision` works on localhost without a tunnel. The worker log shows `[slack] Socket Mode connected`.
3. **Install App → Install to Workspace** → copy the **Bot User OAuth Token** (`xoxb-…`).
4. In Productlore, as a workspace admin: **Sources → Connect → Slack** → paste the token → choose channels → **Save & sync**. Productlore joins public channels itself. For private channels, run `/invite @Productlore` in the channel first.
5. Make sure the people who'll log decisions have Productlore accounts with the **same email** as in Slack, and the editor role. That's how Slack users are mapped to Productlore users.

Using it:
- `/decision` opens a form.
- `/decision We chose Postgres over Mongo because we need joins; considered DynamoDB` drafts the record with AI and shows a preview with **Save / Edit / Discard**. Nothing is saved until you click.
- Message ⋯ menu → **Log as decision** does the same with that message, and links the message as evidence.

**Production (HTTP mode, no Socket Mode):** set `socket_mode_enabled: false`, set the command URL to `https://HOST/api/slack/commands` and the interactivity URL to `https://HOST/api/slack/interactions`, and put the app's **Signing Secret** in `SLACK_SIGNING_SECRET`. Productlore checks Slack's signature on every request and rejects requests older than 5 minutes. For a one-click **Add to Slack** button, also set `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`, plus the redirect URL `https://HOST/api/integrations/slack/callback`. Slack requires HTTPS redirect URLs, so this only works on an HTTPS `APP_URL`.

## 3. Google Drive

1. <https://console.cloud.google.com/> → create or select a project → **APIs & Services → Library** → enable **Google Drive API**.
2. **OAuth consent screen**: choose External, fill in the app name, and add yourself (and teammates) as **test users**.
3. **Credentials → Create credentials → OAuth client ID → Web application**, with **Authorized redirect URI** `http://localhost:3100/api/integrations/google/callback` (or `APP_URL` + that path in production).
4. In `.env`:
   ```
   GOOGLE_CLIENT_ID=....apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```
5. Restart. In Productlore: **Sources → Connect → Connect Google Drive** → sign in → pick folders (search, or paste folder links) → **Save & sync**.

Productlore asks for `drive.readonly`. It indexes Google Docs, Slides and Sheets (exported as text) and text, markdown and JSON files in the chosen folders and their subfolders, including shared drives. Later syncs only fetch files modified since the last one. While the consent screen is in *Testing* mode, Google shows an "unverified app" warning; that's expected for your own OAuth client.
