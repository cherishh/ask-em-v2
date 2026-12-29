# ask'em · Private archive

This directory is a standalone, single-user Cloudflare Worker. The extension writes directly to your deployment. The Worker uses a private R2 binding. No Cloudflare API credentials go into the browser.

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/cherishh/ask-em-v2/tree/main/worker) · [Deployment guide](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

## Deploy from the dashboard

1. Enable R2 on your account. Follow the deployment link, select a new Worker and bucket, and verify the binding is called `ARCHIVE`. Keep the bucket private.
2. Generate two independent tokens. Run `openssl rand -hex 32` twice. Supply the results as Worker secrets `WRITE_TOKEN` and `READ_TOKEN` during setup. If the setup page skips secrets, add them in the Worker settings and deploy. The Worker refuses requests if either secret is missing, too short or identical to the other.
3. In the ask'em popup, open **Cloud archive**. Enter the HTTPS origin of the Worker and the **write** token. Select **Test & connect** and allow just that host. For the CLI, create `reader.private.json` next to `restore.mjs` with the same origin and the **read** token.
4. Open a supported chat. Loaded history and new turns are archived even if you never send to another site. Run `node restore.mjs` to list archived conversations.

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

Redeploy with your existing config and secrets. Reload the updated extension, confirm **Enable automatic archiving** under **Cloud archive**, and refresh chat tabs. The new reader only handles v3. No previous objects are migrated or deleted. Pending v2 uploads can still drain.

```sh
node check.mjs
node restore.mjs
node restore.mjs chatgpt
node restore.mjs chatgpt THREAD_HASH ./new-directory
```

The production check inspects health, exact-key probes and access boundaries without writing data. For a local instance, use `LOCAL_TEST_PORT=8787 node check.mjs` with the fixture tokens of 64 lowercase w and r characters respectively. This also exercises writes and checksum validation. The reader lists v3 conversation hashes and object counts. Supply one hash and a new directory to download only that conversation, verify every referenced object and write `conversation.json`, `revisions.json`, `assets/` and an offline `index.html`. It preserves Markdown and shows artifact source as inert text. It returns exit status 2 for detected gaps. This cannot identify content the browser never observed. Keep exports private. Set `ASKEM_READER` to use an alternate reader file. Delete data in R2 directly. Your own hosting provider may charge usage fees.

## HTTP API

Use a dedicated HTTPS origin on the standard port. Every request has `Authorization: Bearer <token>`. Tokens should have at least 32 random bytes encoded as hex. The browser never follows redirects. Custom services need only the three writer routes for the extension. Implement the reader routes to use the CLI.

| Method | Path | Token | Success |
| --- | --- | --- | --- |
| GET | `/health` | Write | 204 with `X-Archive-Version: 3` |
| HEAD | `/{key}` | Write | 204 for the matching digest, 404 for missing, 409 for conflicting metadata |
| PUT | `/{key}` | Write | 201 created, 204 for identical content |
| GET | `/{key}` | Read | 200 with the original bytes, `X-Content-SHA256` and `X-Captured-At` |
| GET | `/list?prefix=…&cursor=…` | Read | 200 with `{"keys":["…"],"cursor":null}`. Repeat with the next cursor while non-null |

HEAD and PUT include the lowercase digest in `X-Content-SHA256`. The writer can check an exact address only. The client queues available bytes in IndexedDB and issues a PUT only after a 404. Other probe failures go through the same backoff as failed writes. For PUT, verify the digest, store the body unchanged and create objects only if absent. Conflicting content returns 409. This Worker returns 401 for unauthorized requests, 413 for size violations and 422 for checksum errors on new objects. Retry transient errors safely with the same key and body.

Each conversation has its own `v3/{provider}/{threadHash}/` prefix. The provider is one of `chatgpt`, `claude`, `gemini`, `deepseek`, `manus`. The hash is SHA-256 of the provider, a pipe character and the native URL pathname without a trailing slash. Each object is named by the lowercase SHA-256 of the body. JSON objects are UTF-8 with `v: 3`, Content-Type `application/json` and a maximum size of 2 MiB. The first PUT records `X-Captured-At` as object metadata in Unix milliseconds. Changing the observation time alone never produces a second object.

| Relative key | Body |
| --- | --- |
| `turns/{sha256}` | Thread, question and answer snapshot with native turn key, parts, busy flag, source and optional predecessor key |
| `media/{sha256}` | Original input file references or an output reference with native turn key, slot, source and optional dimensions |
| `assets/{sha256}` | Original file or recovered pixels, up to 25 MiB |

Group revisions by native turn key within the same thread. Use the observed predecessor links to order overlapping fragments. The reader reports ambiguous order and known missing replies or attachments. It verifies every referenced asset by SHA-256. Reopen a chat or scroll to reveal missing content to retry capture. Historical user files are stored independently by attachment position. The reader merges these records, prefers a complete original submission and labels a file with `preview: true` as a lower-quality copy in HTML. A preview still counts as a missing original. A previous upload can only be fully repaired if its bytes are available again. Disconnect before deleting objects you want to keep out of the archive.
