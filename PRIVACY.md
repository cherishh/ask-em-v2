# ask'em privacy policy

December 19, 2026 · Tuxi · [one77r@gmail.com](mailto:one77r@gmail.com)

ask'em lets you send one question to several AI chat websites and optionally keep a copy of those conversations on your own server. You can use the extension without an ask'em account or an archive. The developer does not operate a server that receives your conversations.

## Sending a question

On ChatGPT, Claude, Gemini, DeepSeek and Manus, the extension reads the chat composer, attachment previews, selected or pasted files, chat content, titles and conversation URLs. It observes submission actions, including Enter and send clicks, and inspects relevant chat responses on supported pages to identify messages, check delivery and capture rich replies. It does not track your general browsing history.

Your current site receives your message normally. When you send, the extension also submits your question and supported attachments through your signed-in tabs on the sites selected in the indicator. Check the highlighted destinations before sending, especially if you set defaults. Other sites' replies are not copied into those prompts. Each site processes and retains submissions under its own policies. The extension does not ask for your AI account passwords.

## What stays in your Chrome profile

- To show a one-time note to people upgrading from v1, ask'em checks the previous version and, if needed, whether a v1 storage key exists. It does not read the contents of that key. A local flag records whether the note has been shown.
- Settings, recent conversation links, titles, site and message identifiers, timestamps and delivery status help you resume a conversation. Recent conversations default to three groups. You can change the limit up to 99, remove a group or turn this feature off in the popup.
- Temporary file copies and delivery records are eligible for periodic cleanup after one hour. Removing a recent group ends cross-site linking. Cloud archiving is controlled separately.
- The latest 1,000 diagnostic events include sites, short task identifiers, timing, counts, outcomes and error reasons. Logs exclude message text, file names and contents, chat URLs and secrets. You can clear them or export a file containing the logs, browser and extension versions, settings and connection status. Exports stay on your device unless you share them.

## Optional cloud archive

Archiving is off by default. To enable it, enter a server URL and write token or import a writer configuration, then test and connect. Chrome requests access to the chosen HTTPS origin. Only connect to a server you trust. The extension saves the destination and write token in your Chrome profile and sends the token to that server for authentication. It does not need a read token or a Cloudflare account key.

Existing connections require confirmation before automatic archiving starts. When enabled, ask'em archives supported conversations you open on any single site, including messages already loaded when you visit, even if written before connection. Scrolling can load more history. Reopening a chat after switching servers can send the loaded conversation to the new server. The extension does not enumerate your list of chats to open them for backup.

The archive may contain prompts, answers and revisions, files and file names, rendered images, generated documents, audio and video attachments, published artifact source, links, provider identifiers, conversation URLs and timestamps. Each site’s conversations are stored separately. For eligible turns, the extension may read a generated file from the chat service or its file host, save pixels already displayed in the reply, or request the current Claude conversation to recover a published artifact. New backups omit synchronization groups, recipient lists and delivery results. Earlier backups may still include them. If you enable the separate Gemini search thumbnail option, ask'em requests permission for `encrypted-tbn0.gstatic.com` and can retrieve displayed thumbnails from that host without cookies or a referrer. The extension sends content hashes to your archive to check for missing objects and uploads available content when needed. Transfers use HTTPS. There is no additional application-level encryption of stored credentials or backups.

Pending writes are stored locally for retry until they succeed or you discard them when disconnecting. Disconnecting stops future uploads. The supplied self-hosted archive has no automatic expiry. You control retention and deletion through your storage provider. Removing a recent link, disconnecting or uninstalling does not delete copies on chat sites or in your archive. Uninstalling clears extension storage in that Chrome profile. Delete exported files separately. Disconnect before deleting archived objects if you want to prevent them from being saved again on your next visit.

## Limits on use

ask'em uses this information only to provide and troubleshoot the features described above. It does not sell data, serve ads, send analytics to the developer, or use data for credit decisions. Its use and transfer of user data follow the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data), including the Limited Use requirements.

For privacy questions, contact [Tuxi](mailto:one77r@gmail.com). Please omit credentials and private conversation content.
