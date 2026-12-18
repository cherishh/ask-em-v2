# ask'em · Private archive

This directory is a standalone, single-user Cloudflare Worker. The extension writes directly to your deployment. The Worker uses a private R2 binding. No Cloudflare API credentials go into the browser.

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/cherishh/ask-em-v2/tree/main/worker) · [Deployment guide](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

## Deploy from the dashboard

1. Enable R2 on your account. Follow the deployment link, select a new Worker and bucket, and verify the binding is called `ARCHIVE`. Keep the bucket private.
2. Generate two independent tokens. Run `openssl rand -hex 32` twice. Supply the results as Worker secrets `WRITE_TOKEN` and `READ_TOKEN` during setup. If the setup page skips secrets, add them in the Worker settings and deploy. The Worker refuses requests if either secret is missing, too short or identical to the other.
3. In the ask'em popup, open **Cloud archive**. Enter the HTTPS origin of the Worker and the **write** token. Select **Test & connect** and allow just that host. For the CLI, create `reader.private.json` next to `archive.mjs` with the same origin and the **read** token.
4. Send a new broadcast. Run `node restore.mjs` to list conversations. No earlier conversation history is imported.

## Deploy from the terminal

Use Node 22.23+ and a Cloudflare account with R2 enabled. From the extension repository, run `pnpm install --frozen-lockfile`, `pnpm exec wrangler login`, then `pnpm archive:setup`. To run from just this directory, use the following commands instead.

```sh
npm install
npx wrangler login
npm run setup
```

Setup creates a randomly named private bucket and Worker. Re-running the command from the same directory reuses the local deployment files. Keep these files private, back them up securely, and use a fresh directory to start a separate deployment.

| File | Purpose |
| --- | --- |
| `writer.private.json` | Import in the extension, verify the URL, then click **Test & connect** |
| `reader.private.json` | Read-only access for the CLI |
| `secrets.private.json` | Both tokens, only for redeployments |
| `deployment.private.json` | Wrangler config for this deployment |

Both client files use `{"origin":"https://example.workers.dev","token":"REPLACE_WITH_YOUR_TOKEN"}`. Use a different token for each role. Do not put the reader file or the combined secrets in the extension. If you rotate credentials, first drain the queue, disconnect, update the Worker secrets and local credential files, then reconnect. Files are stored in plain text. Never share them or include them in a bug report.

## Verify and read

Redeploy the Worker with your existing config and secrets before enabling v2 writes. Keep the same bucket. An older Worker rejects the new keys. Retry pending writes after upgrading. Legacy objects remain available via `node archive.mjs [GROUP_ID [--json]]`.

```sh
node check.mjs
node restore.mjs
node restore.mjs chatgpt
node restore.mjs chatgpt THREAD_HASH ./new-directory
```

The check writes one fixed test asset. The reader lists v2 conversation hashes and counts. Supply one hash and a new directory to download only that conversation, verify every referenced object and write `conversation.json`, `revisions.json`, `assets/` and an offline `index.html`. It preserves Markdown and shows artifact source as inert text. It returns exit status 2 for detected gaps. This cannot identify content the browser never observed. Keep exports private. Set `ASKEM_READER` to use an alternate reader file. Delete data in R2 directly. Your own hosting provider may charge usage fees.

## HTTP API

Use a dedicated HTTPS origin on the standard port. Every request has `Authorization: Bearer <token>`. Tokens should have at least 32 random bytes encoded as hex. The browser never follows redirects. Custom services need only the two writer routes for the extension. Implement the reader routes to use the CLI.

| Method | Path | Token | Success |
| --- | --- | --- | --- |
| GET | `/health` | Write | 204 with an empty body |
| PUT | `/{key}` | Write | 201 created, 204 for identical content |
| GET | `/{key}` | Read | 200 with the original bytes and `X-Content-SHA256` |
| GET | `/list?prefix=…&cursor=…` | Read | 200 with `{"keys":["…"],"cursor":null}`. Repeat with the next cursor while non-null |

A PUT includes the lowercase hex digest in `X-Content-SHA256`. Verify it, store the body unchanged and create objects only if absent. Conflicting content returns 409. This Worker returns 401 for unauthorized requests, 413 for size violations and 422 for checksum errors on new objects. Retry transient errors safely with the same key and body.

Each conversation has its own `v2/{provider}/{threadHash}/` prefix. The provider is one of `chatgpt`, `claude`, `gemini`, `deepseek`, `manus`. The hash is SHA-256 of the provider, a pipe character and the native URL pathname without a trailing slash. Each child is named by the lowercase SHA-256 of the body. JSON objects are UTF-8 with `v: 2` and a maximum of 2 MiB. Times are Unix milliseconds.

| Relative key | Body |
| --- | --- |
| `prompts/{sha256}` | Confirmed question, files, turn key and confirmation time |
| `messages/{sha256}` | Assistant snapshot with native turn key, text, parts, source and capture time |
| `media/{sha256}` | Assistant file reference, turn key, slot, source and optional dimensions |
| `assets/{sha256}` | Original file or recovered pixels, up to 25 MiB |

Join prompts and media to messages on the native turn key inside that conversation only. Match file references to assets by SHA-256. Separate immutable media records let image-only responses and late files survive new text snapshots. The reader prefers settled structured text, retains other revisions, and checks the downloaded hashes against both key and response header. The Worker accepts legacy keys for old clients.
