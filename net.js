/* Crumb Crew online rooms, relayed through a public MQTT server over a secure WebSocket.
   Phones on mobile data often cannot connect to each other directly, but can all reach a server.
   The host's browser runs the game; guests send their moves to it.
   Offers the small "room" interface the game uses: connected(), peers(), onPeers(), presence(). */
(function () {
  "use strict";
  const BROKERS = window.CRUMB_BROKERS || ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
  const ROOT = "crumbcrew/v2/";
  const MAX_GUESTS = 3, SILENT_MS = 30000, JOIN_MS = 25000, MAX_MSG = 24000, GAP_MS = 80;
  const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

  const random = n => Array.from(crypto.getRandomValues(new Uint32Array(n)));
  /* the first letter of a code says which server the room lives on */
  const serverFor = code => (LETTERS.indexOf(code[0]) < LETTERS.length / 2 ? 0 : 1) % BROKERS.length;
  function makeCode(server) {
    const half = LETTERS.length / 2, first = LETTERS[(server % 2) * half + random(1)[0] % half];
    return first + random(4).map(n => LETTERS[n % LETTERS.length]).join("");
  }
  const plain = v => v && typeof v === "object" && !Array.isArray(v);

  function open(role, joinCode, handlers) {
    if (!window.mqtt) { setTimeout(() => handlers.fail("Multiplayer files did not load.")); return null; }
    const host = role === "host";
    const myId = host ? "a-host" : "b-" + random(8).map(n => (n % 36).toString(36)).join("");
    const mine = {}, others = new Map(), seen = new Map(), subs = [];
    let code = joinCode, client = null, list = [], ready = false, closed = false, reached = false;
    let lastPublish = 0, deadline = 0;

    function rebuild(changed) {
      list = [[myId, mine], ...others].map(([id, p]) => ({ peer: id, kind: "viewer", sameTab: id === myId, presence: p }));
      if (changed) subs.forEach(f => f());
    }
    const topic = way => ROOT + code + "/" + way;
    function publish(msg) { if (client && client.connected) client.publish(topic(host ? "down" : "up"), JSON.stringify(msg), { qos: 0 }); }
    function publishState() {
      lastPublish = Date.now();
      publish(host ? { t: "s", all: [[myId, mine], ...others] } : { t: "p", id: myId, p: mine });
    }
    function stop(message) {
      if (closed) return;
      closed = true; ready = false;
      clearInterval(timer); clearTimeout(deadline);
      document.removeEventListener("visibilitychange", wake);
      if (client) client.end();
      if (message) handlers.fail(message);
    }
    function dropGuest(id) { others.delete(id); seen.delete(id); rebuild(true); }

    function onHostMessage(msg) {
      const id = msg.id;
      if (typeof id !== "string" || !/^b-[a-z0-9]{8}$/.test(id)) return;
      if (msg.t === "bye") { if (others.has(id)) dropGuest(id); return; }
      if (msg.t !== "p" || !plain(msg.p)) return;
      if (!others.has(id) && others.size >= MAX_GUESTS) return publish({ t: "full", to: id });
      const isNew = !others.has(id) || !others.get(id).c;
      seen.set(id, Date.now());
      others.set(id, { c: plain(msg.p.c) ? msg.p.c : undefined });
      rebuild(isNew);
      if (isNew) publishState();
    }
    function onGuestMessage(msg) {
      if (msg.t === "full" && msg.to === myId) return stop("That room is full (4 players).");
      if (msg.t === "bye") return stop("The host closed the room.");
      if (msg.t !== "s" || !Array.isArray(msg.all)) return;
      const rows = msg.all.slice(0, 4).filter(r => Array.isArray(r) && plain(r[1]));
      seen.set("a-host", Date.now());
      if (!rows.some(r => r[0] === myId)) return;   /* the host has not seated us yet */
      const before = others.size;
      others.clear();
      for (const [id, p] of rows) if (id !== myId) others.set(String(id), p);
      const first = !ready;
      ready = true; clearTimeout(deadline);
      rebuild(first || before !== others.size);
      if (first) handlers.ready(code);
    }

    function connect(server, triesLeft) {
      if (host) code = makeCode(server);
      const c = window.mqtt.connect(BROKERS[server], {
        clientId: "cc_" + random(3).join("_"), clean: true, keepalive: 30,
        connectTimeout: 8000, reconnectPeriod: 2000
      });
      client = c;
      const giveUp = setTimeout(() => {
        if (closed || reached) return;
        c.end(true);
        if (host && triesLeft > 0) connect((server + 1) % BROKERS.length, triesLeft - 1);
        else stop("Could not reach the multiplayer server. Check your internet and try again.");
      }, 9000);
      c.on("connect", () => {
        if (closed || c !== client) return;
        reached = true; clearTimeout(giveUp);
        c.subscribe(topic(host ? "up" : "down"), { qos: 0 }, err => {
          if (err || closed) return;
          if (host && !ready) { ready = true; clearTimeout(deadline); rebuild(true); handlers.ready(code); }
          else publishState();
        });
      });
      c.on("message", (t, payload) => {
        if (closed || payload.length > MAX_MSG) return;
        let msg; try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
        if (plain(msg)) (host ? onHostMessage : onGuestMessage)(msg);
      });
      c.on("error", () => {});   /* reconnects by itself; the timers above report a real failure */
    }

    /* heartbeats keep a paused game from looking dead */
    const timer = setInterval(() => {
      const now = Date.now();
      if (host) {
        if (!ready) return;
        for (const id of [...others.keys()]) if (now - seen.get(id) > SILENT_MS) dropGuest(id);
        publishState();
      } else if (ready && now - seen.get("a-host") > SILENT_MS) stop("Lost the connection to the host.");
      else if (reached) publishState();
    }, 1000);
    /* phones freeze a page while you are in another app, so allow time to catch up */
    function wake() { if (!document.hidden) for (const id of seen.keys()) seen.set(id, Date.now()); }
    document.addEventListener("visibilitychange", wake);

    if (!host) deadline = setTimeout(() => stop(reached
      ? "Nobody answered in room " + code + ". Check the code, and keep the host's game open."
      : "Could not reach the multiplayer server. Check your internet and try again."), JOIN_MS);

    rebuild(false);
    connect(host ? 0 : serverFor(code), BROKERS.length - 1);
    return {
      role,
      get code() { return code; },
      connected: () => ready && !closed,
      peers: () => list,
      onPeers: f => { subs.push(f); },
      presence(patch) {
        for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
        rebuild(false);
        if (ready && Date.now() - lastPublish >= GAP_MS) publishState();
        return Promise.resolve();
      },
      leave() {
        publish(host ? { t: "bye" } : { t: "bye", id: myId });
        stop();
      }
    };
  }

  window.CrumbNet = {
    host: handlers => open("host", "", handlers),
    join: (code, handlers) => open("guest", code, handlers),
    clean: s => String(s || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5)
  };
})();
