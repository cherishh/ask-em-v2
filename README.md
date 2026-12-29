# ask'em

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/askem/ifbadohfegoobjdfmjcolidcidkffidb) · **English** · [简体中文](README.zh-CN.md)

Ask the same question in **ChatGPT, Claude, Gemini, DeepSeek, and Manus**. Write on any of their websites, pick the other recipients, and press Enter. Each reply stays in its own tab, with the site's original formatting, tools, and media.

ask'em is a Chrome extension. You can send prompts and attachments without running a server. If you want an independent copy of your conversations, you can [set up a private archive](#private-archive) on your own Cloudflare account. Each deployment is designed for one person.

<p align="center">
  <a href="docs/screenshots/liquid-glass-en-light.png"><img src="docs/screenshots/liquid-glass-en-light.png" width="47%" alt="ask'em floating toolbar and popup in Liquid Glass light mode" /></a>
  <a href="docs/screenshots/liquid-glass-en-dark.png"><img src="docs/screenshots/liquid-glass-en-dark.png" width="47%" alt="ask'em floating toolbar and popup in Liquid Glass dark mode" /></a>
</p>

## Send a prompt

1. Open a regular chat on a supported site. Refresh tabs that were open when you installed or reloaded the extension. Keep the old ask'em extension disabled.
2. The floating bar shows the **other** sites. Click an icon to include it in this send. Highlighted sites will receive your prompt. Hover or use Tab to see each control's label. The current chat always receives the message, even if you leave every icon off.
3. Use the double check mark to select all sites or **×** to clear the selection. Send with the site's usual Enter key or Send button. Only the current prompt and verified attachments go to the selected sites. Private follow-ups and other sites' replies stay out of their context.
4. Open **···** to check delivery and archive progress. Click any row with an arrow to switch to that conversation.

**Follow-ups go only to the current tab by default.** Hover over the checked bookmark to preview your last selection, then click to reuse it. In an existing chat you can select only sites already linked to that conversation. Unlinked sites appear dimmed. To include a new site, start a new chat.

Prompts travel as plain text. Lists in the editor keep their structure through numbers, bullets and indentation. Each site controls fonts, colors and spacing.

### Delivery status

| Indicator | What it means |
| --- | --- |
| Moving blue outline | Delivery is in progress. With reduced motion enabled, the outline stays still. |
| Brief green outline | A matching prompt appeared on every selected site. Replies and cloud backups have their own progress. |
| Orange outline | ask'em is waiting or needs you to check a destination. |
| Red outline | Something went wrong. An archive failure alone changes the outline without marking a site. |
| **!** on a site | Sending failed or the destination needs checking. Open **···** for details. |
| Cloud next to **···** | Blue means checking, generating or syncing. A green check confirms loaded content. An amber check means messages are saved with attachment limitations. An amber alert flags an incomplete or empty scan. Red signals a failure. When automatic archiving is off, the cloud is hidden and **···** shows the setting. |

Click the cloud or **···** to see verified turns, newly saved items, pending writes and issues for this chat. Opening an existing chat checks loaded content and fills gaps automatically. One turn may include multiple records and files. An old attachment preview cannot confirm whether the original is in the archive. Scroll up to load earlier messages. **Recheck this chat** checks the page again and retries failed writes for this conversation.

For ChatGPT, ask'em can recover local image uploads when the page still provides the full image bytes and the turn, file name, type, size and dimensions match the chat history. Each attachment is checked separately. An unavailable file leaves the other files and messages intact. Where an attachment card exposes only a readable image preview, ask'em keeps a labeled copy. The original takes priority on export if it becomes available later. Recovery runs only for the archive and never sends a prompt. The archive also saves the visible first frame of an embedded browser preview.

While Gemini is processing your original prompt, **···** lists the sites still waiting for it to be confirmed.

**Delivered** confirms that the prompt appeared in the destination chat. Check the reply to see whether the model could read the files. **Not sent** can leave a draft in the destination tab. If delivery is uncertain, check that tab before sending again. ask'em never automatically resends an uncertain prompt. Cloud retries apply only to archive writes.

- **Manus** uses the current account's task mode and may spend credits. **Select all** includes Manus. If a dialog blocks the composer, open **···**, switch to Manus, and handle the dialog yourself. Delivery resumes if the wait hasn't timed out. After a timeout, check the chat and any draft first.
- **Gemini** may process a send only when a background tab starts rendering again. Text left in the composer can still be sent. Let the page resume and check the conversation before trying again.
- **Claude** and other background tabs may wait until visible to show the conversation. Open **···** and click the destination row to bring that tab forward. ask'em checks again when the message appears. A missing or changed tab can disable the shortcut.

### Recent chats

Open ask'em in the Chrome toolbar to see locally linked conversations. **Recent chats** sorts groups by the most recent confirmed prompt, including a follow-up sent to only one site. Click a site icon to switch to its tab or reopen a linked chat. Before confirmation, ask'em can only focus the original destination tab. Clicking an icon here never resends a message. A blue outline indicates delivery in progress and **!** marks a site that needs attention. For saved groups, refreshing the source page or sending a local follow-up preserves unresolved delivery status.

The **···** menu shows the same group title. ask'em uses the initiating site's title first, then another linked site's title, then the site name and time. Switching chats from a site's sidebar stops the previous group's updates from appearing in the current chat. Leaving before the site confirms your prompt can interrupt delivery. With automatic archiving enabled, reopening any supported chat can recover missing messages.

- **Keep** defaults to 3 groups. Drag the slider to preview a limit from 1 to 99 and release to apply it. Scroll to see more than three rows. The least recently used groups drop off first.
- Lowering the limit, removing a row with **×**, or switching off **Save recent chats** deletes the corresponding local links. Increasing the limit, turning history back on, reopening a chat, or updating a title won't restore them. When you upgrade from an older version, ask'em keeps only the groups that appeared in your previous list.
- Removing a group ends cross-site follow-ups for those chats. In-flight deliveries continue. The original chats and existing backups stay intact. Removing links, changing the list limit and turning off recent chats have no effect on automatic archiving. Titles and recent activity times stay out of diagnostic logs.

### Customize the extension

Open the ask'em popup in Chrome's toolbar to pause the extension or change these settings.

- **New chats** sets default recipients for the first prompt. The initial selection is empty. A one-time selection leaves your defaults unchanged, and upgrades preserve them. Drag the site icons to reorder them, or focus one and press Alt + ← or →. Esc cancels a drag. The order is saved locally and applies to recent chats, the floating bar, and its details menu.
- **Indicator position** applies to all sites. Automatic placement tries below the composer, then above it, then the bottom-right corner. You can also choose above, below, any corner, or your last custom position. Drag anywhere on the bar to place it, release to save, or press Esc to cancel. Custom positions scale with the available window size. Fixed corners and custom positions can overlap page controls. Conflicting per-site positions from older versions reset to automatic. Coordinates stay local and out of logs.
- **Appearance** changes the popup, bar, and details menu together. Liquid Glass is the default. It uses a built-in background and shares refraction and hover effects between the recipient controls and the bar. Classic, Night Flight, Sunday Post, FM Radio, Chatter, Match Point, and Kaleidoscope use simple hover and press feedback.
- **Auto**, **Light**, and **Dark** control the color scheme. In Auto, the bar and details follow the site when possible, then the system. The popup follows the system. Light and Dark apply immediately across all sites and the popup while leaving the sites' own settings alone.
- **Language** is under the globe icon at the bottom left. Choose English, 简体中文, 繁體中文, 한국어, 日本語, or Español. By default ask'em follows Chrome's interface language and falls back to English. The preference stays on this device and affects only the extension.

## Export diagnostic logs

Reproduce the issue, then open ask'em in the Chrome toolbar and click **Export** beside **Diagnostics**. In the downloaded `askem-logs-*.json`, use `entries[].at` for UTC timestamps and the short `trace` ID to follow one delivery across tabs.

| Field or event | What to check |
| --- | --- |
| `editor_wait`, `editor_found` | Whether the new chat is waiting for model controls and whether the site replaced the editor (`editorReplaced`). |
| `submit_intent.files`, `capturedFiles`, `pastedFiles` | Visible previews, candidate files, and pasted candidates. Removing a preview can leave more candidates than visible files. |
| `source_confirmed.files` | Number of files matched to the submitted prompt. |
| `submit_click`, `turn_pending`, `candidate` | A click was triggered, the site is still processing, or a chat address is available to check. |
| `result`, `reconciled` | The initial result for a destination and any later confirmation of that same delivery. |
| `layout` | Floating bar placement. |
| `target_failed` | Check the failure reason, previews, button state, new message count (`count`), match (`turnMatches`), attachment markers (`hasUploads`) and conversation changes (`threadChanged`). |
| `archive_failure` | Archive retries. |

Your Chrome profile keeps the latest 1,000 events. Logs never go to R2. Exports include extension and browser versions, settings, connection and queue status, sites, timestamps, counts, and timings. They omit prompts, replies, file names, file contents, chat URLs, and secrets. Click the trash icon and confirm to clear local logs. Your connection, deliveries, and backups remain intact.

## Install from source

Use Node.js 22.23+, pnpm 12, and Chrome. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build
```

Open `chrome://extensions/`, enable Developer mode, click **Load unpacked**, and select `.output/chrome-mv3`. Chrome loads the extension directly from that directory, so keep it in place. After source changes, rebuild, reload ask'em on the extensions page, and refresh the chat tabs you want to use.

## Private archive

Archiving is off by default. When disconnected, ask'em keeps only the local state needed for delivery and recent chats. It does not queue new messages or files for future backup.

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/cherishh/ask-em-v2/tree/main/worker) · [Deployment guide and archive API](worker/README.md)

1. Enable R2 in your Cloudflare account. Use the deployment link above and configure separate write and read tokens. Alternatively, run `pnpm exec wrangler login` and `pnpm archive:setup` from the repository root to create a dedicated Worker, a private bucket, and both credentials.
2. Open **Cloud archive** in the popup. Enter the server's HTTPS URL and write token, or import the generated `worker/writer.private.json`. Verify the address, click **Test & connect**, and grant access only to that host. Keep the read token and Cloudflare API keys out of the extension.
3. Once enabled, opening a supported conversation automatically checks and saves loaded messages, including single-site chats and older turns. Scrolling can reveal more turns to save. The extension never enumerates the sidebar or opens chats for archiving. Revisiting a tab after switching servers can upload its loaded history to the new server.
4. To save supported Gemini search thumbnails, opt in under **Cloud archive** and allow access to `encrypted-tbn0.gstatic.com`. Requests omit cookies. Unavailable images remain references.
5. The browser stores the write credential. The command line uses a separate `worker/reader.private.json`. Credentials and backups have no additional application-level encryption. If a write fails, ask'em queues it for the current server. Before switching servers, retry until the queue is empty or confirm that you want to discard pending items when disconnecting. Disconnecting leaves existing backups intact. The fixed endpoint, credentials, and unbound pending writes from early test builds do not migrate.

### Upgrade an existing archive

Run `pnpm archive:setup` in the original checkout with your private configuration in place. Reload the extension, open **Cloud archive**, select **Enable automatic archiving** to confirm the expanded scope, then refresh your chat tabs. Existing backups remain in your bucket. The v3 reader only reads v3 records.

### Restore and verify a conversation

The first command lists all archived conversations. The second lists only Gemini chats.

```sh
node worker/restore.mjs
node worker/restore.mjs gemini
```

Copy the desired row's `thread` hash into the command below in place of `THREAD_HASH`. Choose an output directory that doesn't exist yet.

```sh
node worker/restore.mjs gemini THREAD_HASH ./my-export
```

The restore tool uses read-only credentials. Open `index.html` to read the conversation offline, or load `conversation.json` for reconstructed user and assistant messages in plain text or Markdown. Files are in `assets/` and the original records and revisions are in `revisions.json`. The viewer displays artifact source as text to avoid running generated code. Keep the export private.

Each conversation lives under `v3/{provider}/{threadHash}/`. Objects are named by the SHA-256 digest of their bytes. On each visit the extension checks the exact keys it can reconstruct and uploads only missing objects. Capture times live in object metadata so revisiting unchanged content does not produce new copies.

| Directory | Contents |
| --- | --- |
| `turns/` | Question and reply snapshots, native IDs, observed predecessor, text, parts and streaming status. |
| `media/` | Original input file references or assistant output references, linked to the native turn. |
| `assets/` | Original files or captured image bytes, up to 25 MiB each. |

The tool verifies record and file digests, reports known gaps, and exits with code 2 for an incomplete export. It sets `orderUncertain` when fragments cannot be reliably ordered. It cannot detect content that never loaded or recover unavailable original files. Chat links between sites, recipient lists, and delivery results stay local. Restoring an archive does not recreate those links.

## How it works and known limits

### Capture and delivery

- [Provider adapters](src/providers) locate the editor, file input, and Send button and read the conversation. Start here when a site changes. Detection of temporary chats and sign-in state covers known page patterns only. Use regular chats with one stable account per site. Switching accounts, projects, dedicated workspaces, and private modes are unsupported.
- [Prompt capture](src/content/capture.ts) saves the draft, file handles and existing message IDs when you press Enter or click Send. It waits for the composer to clear and exactly one [matching new user message](src/content/evidence.ts) to appear at the end of the conversation. File-only prompts require an attachment marker. Editing the draft or switching conversations while confirmation is pending cancels that attempt. A site can still reject a message after displaying it.
- [File transfer](src/content/files.ts) sends verified files in chunks. Limits are 25 MiB per file and 50 MiB per prompt. Sites can impose lower limits.
- [Claude](src/providers/claude.ts) may rename pasted screenshots. If names don't match, ask'em compares the size and SHA-256 of the local preview on the same attachment card with the captured originals. Only a unique match can be sent. The preview itself is never sent to another site. The archive can retain a readable historical preview with a quality warning.
- [Delivery in the destination tab](src/content/delivery.ts) waits for an editable, empty composer, usable upload controls, matching previews, and the site's Send button. Gemini also needs a selected model because its first editor may be temporary. After clicking Send, ask'em checks for up to 45 seconds, or 120 seconds if Gemini shows a pending message or a new background chat clears the draft before rendering the message. Confirmation requires both a chat URL and a matching new message. ask'em clicks only once and preserves existing drafts. Duplicate names, cloud file references, ambiguous previews, pastes converted to attachments, or unavailable file bytes can cause the whole prompt to be skipped.
- [Late confirmation](src/content/receipt.ts) can recognize a delayed message in the original destination document for up to an hour from dispatch. Reloading that document, changing chats or interacting with its composer ends the check. A candidate chat stays unavailable for follow-ups until confirmed.
- [Background delivery](src/background/delivery.ts) reserves [tasks](src/background/attempts.ts) by group and destination before dispatching in parallel. A single transaction saves the receipt and any new link. Recovery after a worker restart preserves confirmed results. The bar and popup read the latest task per group and destination. Tasks and transfer files normally expire after an hour.

### Background tabs

- [Gemini scheduling](src/providers/gemini-idle.ts) wraps the native `requestIdleCallback` before the page initializes so the site can cache it. While a hidden tab is receiving a delivery and for 60 seconds after confirmation, new idle callbacks without a timeout get a 500 ms timeout. Foreground behavior, explicit timeouts, existing callbacks, and cancellation stay unchanged. The wrapper stops applying on failure or after a five-minute activation limit. Chrome can still delay rendering or freeze the tab.
- [Background message lists](src/entrypoints/background-list.content.ts) handle virtualized lists on DeepSeek and Manus. A hidden tab can miss its first size notification. When a needed list is empty, ask'em reports its current size to observers still waiting for their first notification. Manus also needs a scroll event to render its visible range. The scroll position stays unchanged.

### Reply capture and storage

- [DeepSeek](src/providers/deepseek.ts) matches questions and answers by positive message IDs, excluding temporary negative IDs and reasoning panels. [Manus](src/providers/manus.ts) reads unrendered message bodies using user event IDs within a task. Both depend on data the site loads. Manus saves a file when a file card uniquely matches the task's file list. Full execution traces and external workspaces are outside the archive.
- [History capture](src/entrypoints/history.content.ts) reads selected history responses during normal page loads. If an archived turn contains a Claude artifact card without source, ask'em can request the current conversation to retrieve it. Structured parsing is separate from [page observation](src/content/history.ts). Replies can include text, code, tables, formulas, and citations.
- For images generated by ChatGPT or Gemini, ask'em tries to save the file directly from the page. If the URL has expired, ask'em tries to save the displayed pixels, which may have a lower resolution. Some ChatGPT files require a preview or download on the original site first. Temporary URLs are used only to retrieve the file during capture.
- Some Claude artifact source can be saved. Voice and video sessions, animations, multi-file projects, and external dependencies may be incomplete. Reopening the original chat can recover supported content. Unloaded history, closing a tab during generation, edits, and branches can leave gaps.
- [Archive writes](src/archive/cloud.ts) and the [Worker](worker/index.ts) run independently of delivery. The archive uses conditional object creation, digest verification, and retries with backoff. Each JSON record is limited to 2 MiB. The Worker has no deletion endpoint.

## Development and testing

- `pnpm test` covers conversations, attachments, archive boundaries, and structured data samples from three providers.
- `pnpm typecheck` checks the extension and Worker. Git ignores generated environment types.
- `pnpm exec playwright install chromium` installs the test browser. With OpenSSL available, run `pnpm build && pnpm e2e` to test the built MV3 extension in an isolated Chromium profile against local simulated sites with temporary HTTPS certificates and mock credentials.
- `node worker/check.mjs` uses your real connection files to check remote authentication, checksums, idempotency, and reads. **It writes a fixed test object to the configured bucket.**

See the [verification report in Chinese](VERIFICATION.md) for test results.

## License

Copyright (C) 2026 Tuxi.

The ask'em extension and archive Worker are licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). [Contact the author](mailto:one77r@gmail.com) for a separate commercial license.
