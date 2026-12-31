# Feurio Control 1.0.2 for Android

This release connects one administrator’s phone to one Feurio Studios Discord server. The APK includes the English interface. You can use **Explore offline demo** before deploying anything. Demo messages stay on the phone and are discarded on exit.

## Updating an existing installation

Install the new APK over version 1.0.1 or 1.0.0. The APKs use the same application ID and signing certificate. If you already paired this phone and the bot retained its database, the unexpired session should be reusable. Version 1.0.2 checks ongoing administrator access. Removing that access revokes the session and cancels pending mobile posts.

Use the existing Render service, not the separate paid example blueprint in the bot folder. The mobile app is configured for the new service hostname. Changing hosts requires rebuilding the app.

## 1. Protect the running bot

Before deploying, back up the current SQLite database and the working Git revision. If you have newer code on GitHub, merge the changes instead of overwriting your newer files. Keep your existing DISCORD_TOKEN, GUILD_ID and DB_PATH. Never put a token in the APK, repository or mobile pairing screen.

A redeploy can erase local data on an ephemeral Render filesystem. A persistent disk with a correctly migrated database is needed to retain tickets, giveaways, scheduled posts and the paired session across replacements. Do not change DB_PATH to an empty location and expect previous settings to appear there. Run a single bot process.

## 2. Configure Discord first

1. Visit https://discord.com/developers/applications and select the existing Feurio application.
2. Under **Bot → Privileged Gateway Intents**, enable **Server Members Intent** and **Message Content Intent**. Save changes. Leave Presence Intent off. 
3. In Discord, enable **Developer Mode** under Advanced. Open your own profile and use **Copy User ID**. This must be the human administrator who will control the phone. Do not use the server ID or the bot ID.
4. Use the existing installation with the bot and applications.commands scopes. The bot needs View Channel, Read Message History and Send Messages in the channels you want to use. Allow Attach Files and Embed Links where needed, Pin Messages for pinning, Manage Server for AutoMod, and Manage Channels and Manage Roles for the existing ticket system. Avoid granting the bot Administrator.
5. Only pair an administrator trusted to see everything the bot can read, including private ticket channels. The app follows the bot’s channel access. Keep that scope narrow.

## 3. Update your existing GitHub and Render deployment

The complete release archive contains a complete copy of the bot under **X bot/discord-control-bot**. Merge the following files into the matching paths of the existing AutoMod or Feurio Control 1.0.0 project. The root of the bot-only ZIP contains package.json. If using that ZIP, extract its contents directly inside your existing bot directory, avoiding an extra nested folder.

- src/index.js
- src/http.js
- src/bot.js
- src/discord/gateway.js
- src/mobile.js
- test/mobile.test.js and test/transport.test.js
- package.json and package-lock.json
- README.md and .env.example (documentation only)

Leave the Android folder outside the Render root. Do not upload the APK, signing key, .env or live database to GitHub. The original commands, assets and services remain in the source archive. No new npm packages are needed.

Use the same Render Web Service and existing host **https://feurio-control.onrender.com**. The app and server use this exact origin. A different hostname requires changing the origin in android/shell.py, android/app.js, android/layout.html and src/mobile.js, and rebuilding.

| Render setting | Value |
| --- | --- |
| Branch | main or your existing production branch |
| Root Directory | X bot/discord-control-bot if that is where package.json lives. If package.json is at the repo root, leave blank. |
| Build Command | npm ci --omit=dev && npm test |
| Start Command | npm start |
| Health Check Path | /healthz |
| Node version | 24.14 or newer within Node 24 |
| MOBILE_OWNER_ID | Your Discord administrator user ID, digits only |
| DISCORD_TOKEN and GUILD_ID | Keep existing values |
| DB_PATH | Keep the existing database location |

Set MOBILE_OWNER_ID in Render Environment after enabling the Discord intents. Deploy the updated commit. The mobile routes and command stay disabled without this variable. Wait for **Configured guild available** and **Server commands registered** in the logs. An OK response at /healthz alone only confirms that HTTP is running.

## 4. Pair the phone

1. Install Feurio-Control-1.0.2.apk on Android 8 or newer with an up-to-date Android System WebView. If Android requests permission for the file manager to install this APK, restore the previous setting after installation.
2. In the configured Discord server, type **/mobile pair** with the administrator account. The reply is private. Never share the code.
3. Enter the 12-character code in Feurio Control within two minutes and tap **Connect to Feurio**. There are five attempts per code. Each code works once. Pairing a new phone replaces the previous session.
4. Open **Channels**, choose a private test channel, send a short message and verify it appears under the bot’s name. Reply from Discord and check the app. No live messages have been sent as part of the build.

The session expires after seven days. On a lost device, run **/mobile revoke** in Discord. Revocation or disconnecting the phone also cancels pending scheduled posts. To turn off mobile access entirely, revoke first, remove MOBILE_OWNER_ID and redeploy.

## 5. Controls

- **Home** shows connection, server members, open tickets, active draws, uptime and memory.
- **Channels** lists visible text and announcement channels. Search, favorite, load earlier messages and search loaded history. Tap the three dots to reply, pin or unpin. Ordinary Feurio posts can be edited or deleted. The paperclip attaches one file up to 8 MB. Search only covers the messages already loaded.
- **Create** previews text, a rich embed and an optional attachment. Everyone and here mentions are suppressed unless explicitly enabled. Scheduled posts support text and embeds without attachments or mass mentions. Times use the phone’s local time zone. A sleeping or offline worker can delay posts. Jobs over an hour late expire. Check Discord before retrying an uncertain delivery.
- **Support** opens ticket chats and supports claim, release, resolve, close and reopen. Use the existing Discord setup command to configure the ticket category. A closed ticket channel is retained.
- **Control** manages presence rotation, welcome DMs, default announcement destination, giveaways and scheduled posts. AutoMod is read-only. The existing server continues to run its automatic rules.

## 6. Troubleshooting

- **No /mobile command** — Confirm the updated bot is deployed, MOBILE_OWNER_ID is set, the account has Administrator, the configured guild is correct and commands registered.
- **Gateway code 4014** — Check both privileged intents before restarting. Disable mobile mode if the required intent is unavailable.
- **Mobile API unavailable** — Check the exact host, the mobile update and the Render logs. A cold start may take time. Never enter a bot token to troubleshoot.
- **No chat history** — Check Read Message History, View Channel and Message Content. Only standard text and announcement channels are listed, including accessible ticket channels.
- **Lost pairing after redeploy** — Check database persistence and pair again. A seven-day session can also expire normally.

## 7. Build and verification

The app is a small Android WebView host with a packaged HTML/CSS/JavaScript interface and an Android file picker. The complete release includes a Python DEX builder, Android manifest and Windows PowerShell build script. To rebuild in an empty build directory, run android/build.ps1 with -Sdk pointing to Android SDK (platform android-37.0, build-tools 36.0.0), -JavaBin pointing to a Java bin folder with java.exe and keytool.exe, and -Python pointing to Python 3. The build creates a local signing key if missing. Keep the key and password private. A different signing key requires uninstalling the prior APK before installing a new build. The original key is not included in this archive.

Run node --test from the bot folder under Node 24. The original tests and mobile API tests were run locally. The packaged DEX and APK signatures were checked. Browser demo testing does not verify a physical Android phone, the live Render connection or actual Discord delivery.

This release does not include background push, fingerprint lock, member ban or role management, automatic deployment, remote restarts or full Discord client parity. The API uses private pairing through the existing Discord bot instead of a separate OAuth login. The APK has no bot token.

