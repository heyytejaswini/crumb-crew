/* Crumb Crew online rooms: browser-to-browser with PeerJS.
   The host's browser runs the game; guests send their moves to it.
   Offers the same small "room" interface the game already uses:
   connected(), peers(), onPeers(), presence(patch). */
(function () {
  "use strict";
  const PREFIX = "crumbcrew-v1-";
  const MAX_GUESTS = 3, SILENT_MS = 15000, MAX_MSG = 8000;
  const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

  function makeCode() {
    const a = new Uint32Array(5);
    crypto.getRandomValues(a);
    return Array.from(a, n => LETTERS[n % LETTERS.length]).join("");
  }
  const plain = v => v && typeof v === "object" && !Array.isArray(v);

  function open(role, code, handlers) {
    if (!window.Peer) { setTimeout(() => handlers.fail("Multiplayer files did not load.")); return null; }
    const mine = {}, others = new Map(), conns = new Map(), seen = new Map(), subs = [];
    let myId = role === "host" ? "a-host" : "b-me", ready = false, closed = false, list = [];
    const peer = role === "host"
      ? new window.Peer(PREFIX + code, window.CRUMB_PEER || {})
      : new window.Peer(window.CRUMB_PEER || {});

    function rebuild(changed) {
      const all = [[myId, mine], ...others];
      list = all.map(([id, p]) => ({ peer: id, kind: "viewer", sameTab: id === myId, presence: p }));
      if (changed) subs.forEach(f => f());
    }
    function stop(message) {
      if (closed) return;
      closed = true; ready = false;
      clearInterval(timer); clearTimeout(deadline);
      try { peer.destroy(); } catch (e) {}
      if (message) handlers.fail(message);
    }
    function send(conn, msg) { try { if (conn.open) conn.send(msg); } catch (e) {} }
    function dropGuest(id) {
      const conn = conns.get(id);
      conns.delete(id); seen.delete(id); others.delete(id);
      try { conn && conn.close(); } catch (e) {}
      rebuild(true);
    }
    function valid(msg) {
      try { return plain(msg) && JSON.stringify(msg).length < MAX_MSG * 4; } catch (e) { return false; }
    }

    if (role === "host") {
      peer.on("open", () => { ready = true; clearTimeout(deadline); rebuild(true); handlers.ready(code); });
      peer.on("connection", conn => {
        const id = "b-" + conn.peer;
        conn.on("open", () => {
          if (conns.size >= MAX_GUESTS) { send(conn, { t: "full" }); setTimeout(() => conn.close(), 500); return; }
          conns.set(id, conn); seen.set(id, Date.now()); others.set(id, {}); rebuild(true);
        });
        conn.on("data", msg => {
          if (!conns.has(id) || !valid(msg)) return;
          seen.set(id, Date.now());
          if (msg.t === "p" && plain(msg.p)) {
            const isNew = !others.get(id).c;
            others.set(id, { c: plain(msg.p.c) ? msg.p.c : undefined });
            rebuild(isNew);
          }
          if (msg.t === "bye") dropGuest(id);
        });
        conn.on("close", () => { if (conns.has(id)) dropGuest(id); });
      });
    } else {
      peer.on("open", () => {
        const conn = peer.connect(PREFIX + code, { serialization: "json" });
        conns.set("host", conn);
        conn.on("open", () => { seen.set("host", Date.now()); send(conn, { t: "p", p: mine }); });
        conn.on("data", msg => {
          if (!plain(msg)) return;
          seen.set("host", Date.now());
          if (msg.t === "full") stop("That room is full (4 players).");
          if (msg.t === "bye") stop("The host closed the room.");
          if (msg.t === "s" && Array.isArray(msg.all) && typeof msg.you === "string") {
            const before = others.size;
            myId = msg.you; others.clear();
            for (const row of msg.all.slice(0, 4)) if (Array.isArray(row) && row[0] !== myId && plain(row[1])) others.set(String(row[0]), row[1]);
            const first = !ready; ready = true; clearTimeout(deadline);
            rebuild(first || before !== others.size);
            if (first) handlers.ready(code);
          }
        });
        conn.on("close", () => stop("Lost the connection to the host."));
      });
    }

    peer.on("error", err => {
      const type = err && err.type;
      if (type === "unavailable-id") return stop("That room code is taken. Try again.");
      if (type === "peer-unavailable") return stop("No room called " + code + ". Check the code.");
      if (!ready) stop("Could not connect. Try another network.");
    });
    peer.on("disconnected", () => { if (!closed && !peer.destroyed) try { peer.reconnect(); } catch (e) {} });

    const deadline = setTimeout(() => stop("Could not connect. Try another network."), 20000);
    /* heartbeats keep a paused or backgrounded game from looking dead */
    const timer = setInterval(() => {
      if (!ready) return;
      const now = Date.now();
      if (role === "host") {
        for (const [id, conn] of conns) {
          if (now - seen.get(id) > SILENT_MS) dropGuest(id); else broadcastTo(id, conn);
        }
      } else {
        if (now - seen.get("host") > SILENT_MS) return stop("Lost the connection to the host.");
        send(conns.get("host"), { t: "p", p: mine });
      }
    }, 1000);
    function broadcastTo(id, conn) { send(conn, { t: "s", you: id, all: [["a-host", mine], ...others] }); }

    rebuild(false);
    return {
      role, code,
      connected: () => ready && !closed,
      peers: () => list,
      onPeers: f => { subs.push(f); },
      presence(patch) {
        for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
        rebuild(false);
        if (ready) {
          if (role === "host") for (const [id, conn] of conns) broadcastTo(id, conn);
          else send(conns.get("host"), { t: "p", p: mine });
        }
        return Promise.resolve();
      },
      leave() {
        for (const conn of conns.values()) send(conn, { t: "bye" });
        setTimeout(() => stop(), 100);
        ready = false;
      }
    };
  }

  window.CrumbNet = {
    host: handlers => open("host", makeCode(), handlers),
    join: (code, handlers) => open("guest", code, handlers),
    clean: s => String(s || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5)
  };
})();
