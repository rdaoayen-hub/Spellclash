# SpellClash — Two-Player Typing Battle Prototype

A playable browser-based prototype following the group's original purple SpellClash UI mockup. It works **on the same Wi-Fi** and **online** when hosted on a Node.js service.

## Features
- Solo Practice mode with a 60-second challenge, difficulty selection and typing statistics
- Two-player Quick Match or private room code
- Real-time typing battle in two browsers, synchronized HP and win/loss results
- Difficulty tiers: harder words cause more damage
- Automatic casting when a word is complete; only the correct next letter enters the typing box
- Bonus damage for consecutive words without a wrong key; rejected keys immediately reset combos
- Result screen with accuracy, words per minute, and longest combo
- Both players can accept a rematch
- No database or extra npm dependencies required

## Requirements
- Node.js 18 or newer
- Two browser tabs/devices with network access to the same server

## Run locally on a single computer
1. Unzip the project.
2. Open a terminal in `SpellClash_Prototype_C`.
3. Run `npm start` (or `node server.js`).
4. Open `http://localhost:3000` in **two separate browser windows**.
5. In both windows enter different names and click **Quick Match**, or create and join a **Private Room** using its code.

**Important:** The two windows should not share the same browser `localStorage` session. For local testing, use one normal window and one incognito window, or two different browser profiles. On different devices this is automatic.

## Run on classroom Wi-Fi (two computers)
1. Run the server on one computer using `npm start`.
2. Find that computer's local IPv4 address (`ipconfig` on Windows, `ip addr` on Linux, or network settings).
3. On both computers, open `http://SERVER-IP:3000` (example: `http://192.168.1.10:3000`). **Do not use `localhost` on the second computer.**
4. Allow incoming TCP port `3000` through the host computer's firewall if prompted. Both computers must be on the same network, and the Wi-Fi must permit device-to-device traffic.
5. Click Quick Match on both devices, or use a private room code.

## Run online (same code)
1. Upload this folder to a Git repository or a Node.js hosting service that supports long-lived HTTP connections (Server-Sent Events).
2. Set **Start Command** to `npm start` and use Node.js 18+.
3. The service should set the `PORT` environment variable automatically. The server listens on `0.0.0.0`.
4. Once the host gives you an HTTPS URL, share it with both players. They can use Quick Match or a private room.
5. Ensure both players reach **the same running server instance**. Multiple replicas without shared state will not work.

**Hosting is not included**. Free hosting may sleep, disconnect long-lived connections, or limit usage; read the provider's current conditions. For a reliable class demo, use local Wi-Fi as the fallback.

## How gameplay works
- Type the displayed word. The spell casts automatically when the final correct letter is entered; Enter is not required.
- Only the correct next letter is accepted. A wrong key is rejected, produces a brief border glow/message, and immediately resets the combo. Correct letters stay in place.
- Backspace and Delete do nothing inside the gameplay field. Name and room-code editing still works normally. Held-key repeat, paste, cut, and drop cannot fill a word.
- Successful words do 3, 5, or 7 HP damage by difficulty tier. Every 3 consecutive words completed without a wrong key adds +1 bonus damage, capped at +3 (starting at a combo of 4). This deliberately makes duels longer and gives players more time to react.
- Finishing a word after a rejected key deals its normal base damage and leaves the combo at 0. The next word without a mistake starts a new combo at 1.
- Typing accuracy is accepted letters divided by all attempted letters (accepted letters plus rejected keys), including input in an unfinished word. WPM uses completed-word characters divided by five and elapsed minutes.
- Both players start at 100 HP; the first to drain the opponent to 0 wins.
- If one player disconnects for more than 30 seconds during a match, the other wins.
- Rematch requires agreement by both players.

## Prototype limitations
- Match state is held **in server memory**. Restarting the server resets sessions, rooms, and matches.
- This is a classroom prototype, not production security: it does not include login, accounts, persistence, anti-cheat, or large-scale matchmaking.
- The game validates words on the server, but input timing and accessibility are not designed as a tournament anti-cheat system.
- The sound effects from the design documents are not required for the prototype.
- A simple HTTP + Server-Sent Events transport is used instead of Socket.IO, allowing the project to start without downloading npm packages.

## Developer checks
Run `npm test` to verify automatic casting, rejected-key controls, practice lifecycle, multiplayer matching, cumulative input validation, HP synchronization, duplicate and late reports, winner detection, and rematches.

## Folder layout
- `server.js` — Node.js server and game logic
- `public/index.html` — interface screens
- `public/styles.css` — design styling
- `public/app.js` — browser interactions and live updates
- `public/typing.js` — shared letter-by-letter controls and error feedback
- `public/practice.js` — solo practice and scoring
- `tests/` — automated game-flow tests

## Troubleshooting
- **Can't connect from another computer:** Ensure the host is running, both devices are on the same network, and port 3000 isn't blocked by a firewall or campus Wi-Fi isolation.
- **Two tabs are acting like one player:** Use different browser profiles or two devices.
- **Waiting for opponent:** The other player must select Quick Match or enter your private room code.
- **Refresh during a match:** The browser will attempt to reconnect using its existing session token.
- **Online connection doesn't stay open:** Choose a Node host supporting Server-Sent Events and long-lived HTTP; review reverse-proxy buffering/timeouts.

## Solo Practice mode
From the main menu, choose **Practice**. Select Easy, Medium, Hard, or Mixed and click **Start Practice**. After the countdown, type each shown word; it casts automatically when complete. The challenge lasts **60 seconds** and measures correct words, mistakes, accuracy, WPM, score, and longest combo. Words without wrong keys build a combo and earn bonus points. Rejected keys reset the combo; finishing that word earns base points only. Accuracy counts rejected keys even though they never appear in the box. Use **Practice Again** to restart or **Back to Menu** to return to multiplayer.

Practice is local to the browser and does not need another player or communicate with the match server. The existing Quick Match and Private Room modes are unchanged.

## Monday testing edition — what's improved (v1.2)
- **Spell effects:** particle bursts, hit shakes, floating damage and combo milestone celebrations.
- **Sound effects:** browser-generated spell, miss, hit, match-start and win/loss cues. Use **Sound on/off** in the top bar. No music or external audio files required.
- **Fair start:** both players see a server-controlled approximately 3-second countdown before typing is allowed. Rematches start with a new countdown.
- **One shared word bank:** `public/words.json` with **162 unique words** across three tiers, used in both Practice and multiplayer. Each player avoids their last 8 words when possible. You can edit this JSON file to change words, tiers and damage (restart server after editing for multiplayer).
- **Onboarding:** How to Play walkthrough on the main menu; visual hint when a typed character does not match.
- **Personal best and achievements:** local highest Practice score and fun end-of-round titles. Scores are stored only in that browser and may disappear if its data is cleared.
- **Feedback:** testers can click **Rate your experience** after multiplayer or practice and download their response as a text file. The survey DOES NOT automatically send ratings to your team; ask testers to share their saved files.

### Important for Monday's test
1. **Use this updated ZIP, not the earlier prototype ZIP.** Extract it to a NEW folder to avoid mixing versions.
2. Install Node.js 18+, then double-click `START_WINDOWS.bat`. Keep the black server window open. If port 3000 is already being used by the old prototype, close the old server first.
3. Browse to `http://localhost:3000`. For two computers use the host computer's LAN address; for remote testers the server must first be deployed publicly.
4. Give every player their own browser profile/device; incognito is useful if testing two players on one computer.
5. Try Practice first, then Quick Match or Private Room, and collect feedback downloads at the end.
6. Use a **stable local network as backup** for the instructor demo. Online hosting is not set up or guaranteed by this ZIP.

**Known limitations:** The words are selected from a mixed tier pool rather than dynamically matching players' skill, internet latency still affects perceived responsiveness, disconnect grace is 30 seconds, and there is no persistent online leaderboard or database. This is a playable school prototype, not a production game.

## Automatic typing update
The current controls apply to both Practice and multiplayer. Practice personal best starts fresh for these rules; the previous score is retained separately in browser storage. Online input reports carry a match ID and unique word ID so duplicates and late replies cannot cast twice or reset a later word. Refresh both players' pages after deployment to load matching controls.
