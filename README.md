# Crumb Crew 🐜

Tiny blobs, one giant, lots of snacks. A co-op browser game for 1 to 4 players.

## How to play
- Drag on the kitchen (or arrows / WASD) to move. **GRAB** (or Space) to pick up and drop.
- Carry snacks **HOME**. Bigger snacks need two blobs.
- When the giant looks, **freeze**.
- **Endless run** is a high-score mode (Chill, Normal, Chaos). **3 heists** is a short story mode.

## Play with friends
1. Tap **Create a room**.
2. Tap **Copy & share invite**. The link is copied and your phone's share menu opens.
3. Friends open the link, type a name and tap **Join room**.
4. The host taps **Start**. Bots fill empty seats.

While you're in a room, the **👥** button shows who is playing and how many bots there are.
A pop-up tells you when someone joins or leaves. **Leave room** brings the solo menu back.

The host's game runs the room, so the host should keep it open.

## Phones
The game plays sideways even when the phone is upright, and has its own keyboard so typing
is sideways too. For a bigger view, use your browser's **Add to Home screen**.

## Files
| File | Purpose |
|---|---|
| `index.html` | The game |
| `net.js` | Multiplayer rooms |
| `mqtt.min.js` | MQTT.js 5.18.1 (MIT licence), used by `net.js` |
| `manifest.webmanifest`, `icon.svg` | Home screen name and icon |

## Updating the live site
Vercel deploys automatically when this repository changes.
On GitHub: **Add file → Upload files**, drop the changed files, then **Commit changes**.

## About multiplayer
Every room starts on free public MQTT servers (EMQX, with HiveMQ as a backup). Each guest
then tries a direct WebRTC link to the host, which has much less delay; if the network
blocks it, the game stays on the relay. The room screen says which one you're on.
There is no account or key, but also no uptime or privacy guarantee. The game sends nicknames
and positions, plus the network details (including IP addresses) needed to set up a direct link. If the game gets busy, move to your own or a paid server by
setting `window.CRUMB_BROKERS = ["wss://your-server/mqtt"]` before `net.js` loads.
Scores are saved in each player's own browser.
