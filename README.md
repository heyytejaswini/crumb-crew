# Crumb Crew 🐜

Tiny blobs, one giant, lots of snacks. A co-op browser game for 1 to 4 players.

## How to play
- Drag on the kitchen (or arrows / WASD) to move. **GRAB** (or Space) to pick up and drop.
- Carry snacks **HOME**. Bigger snacks need two blobs.
- When the giant looks, **freeze**.
- **Endless run** is a high-score mode (Chill, Normal, Chaos). **3 heists** is a short story mode.

## Play with friends
1. Tap **Create a room**.
2. Share the link with WhatsApp, Instagram and more, or copy it.
3. Friends open the link, type a name and tap **Join room**.
4. The host taps **Start**. Bots fill empty seats.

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
Messages are relayed by free public MQTT servers (EMQX, with HiveMQ as a backup).
There is no account or key, but also no uptime or privacy guarantee: only nicknames and
game positions are sent. If the game gets busy, move to your own or a paid server by
setting `window.CRUMB_BROKERS = ["wss://your-server/mqtt"]` before `net.js` loads.
Scores are saved in each player's own browser.
