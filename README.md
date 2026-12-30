# Crumb Crew

Tiny blobs, one giant, lots of snacks. A co-op browser game for 1 to 4 players.

## Put it on Vercel
1. Go to https://vercel.com/drop
2. Drop `crumb-crew.zip` (or this folder) onto the page.
3. Name the project and press Deploy. There is no build step.

## Playing together
One person taps **Create a room** and sends the invite link. Friends open it, type a name and tap **Join room**.

## How multiplayer works
The host's browser runs the game. Players connect browser to browser with PeerJS,
using the free public PeerJS server to find each other. No database and no API keys.

- If the host closes the tab, the room ends.
- Some office, school or mobile networks block these connections.
- The free server has no uptime promise. If the game gets busy, run your own PeerServer
  and set `window.CRUMB_PEER = {host, port, path, secure}` before `net.js` loads.
- Scores are saved in each player's own browser.

## Files
`index.html` game, `net.js` rooms, `peerjs.min.js` PeerJS 1.5.5 (MIT licence),
`manifest.webmanifest` and `icon.svg` for adding it to a phone's home screen.
