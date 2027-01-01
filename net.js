/* Crumb Crew online rooms, relayed through a public MQTT server over a secure WebSocket.
   Phones on mobile data often cannot connect to each other directly, but can all reach a server,
   so every room starts on the relay. Each guest then also tries a direct (WebRTC) link to the host,
   which is much quicker; if that fails or drops, the relay carries on.
   The host's browser runs the game; guests send their moves to it.
   Offers the small "room" interface the game uses: connected(), peers(), onPeers(), presence(). */
(function () {
  "use strict";
  const BROKERS = window.CRUMB_BROKERS || ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
  const ROOT = "crumbcrew/v2/";
  const MAX_GUESTS = 3, SILENT_MS = 30000, JOIN_MS = 25000, MAX_MSG = 24000;
  const GAP_RELAY = 60, GAP_DIRECT = 28, STALE_MS = 3000, RETRY_MS = 12000, MAX_TRIES = 3;
  const ICE = window.CRUMB_ICE || [{ urls: "stun:stun.l.google.com:19302" }];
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
    let lastRelay = 0, lastDirect = 0, deadline = 0, seq = 0, lastPress = 0, tries = 0, nextTry = 0;
    const links = new Map(), lastSeq = new Map(), viaDirect = new Set();

    function rebuild(changed) {
      list = [[myId, mine], ...others].map(([id, p]) => ({ peer: id, kind: "viewer", sameTab: id === myId, presence: p }));
      if (changed) subs.forEach(f => f());
    }
    const topic = way => ROOT + code + "/" + way;
    function publish(msg) { if (client && client.connected) client.publish(topic(host ? "down" : "up"), JSON.stringify(msg), { qos: 0 }); }
    /* direct links: peer id -> { pc, ch, heard } */
    const isOpen = l => !!(l && l.ch && l.ch.readyState === "open");
    const healthy = id => isOpen(links.get(id)) && Date.now() - links.get(id).heard < STALE_MS;
    function sendDirect(id, text) {
      const l = links.get(id);
      if (!isOpen(l) || l.ch.bufferedAmount > 32000) return false;   /* never queue up old news */
      try { l.ch.send(text); return true; } catch (e) { return false; }
    }
    function closeLink(id) {
      const l = links.get(id);
      if (!l) return;
      links.delete(id);
      try { l.pc.close(); } catch (e) {}
    }
    function newLink(id) {
      closeLink(id);
      const l = { pc: new RTCPeerConnection({ iceServers: ICE }), ch: null, heard: 0 };
      links.set(id, l);
      return l;
    }
    function wire(l, id, ch) {
      l.ch = ch;
      ch.onmessage = e => {
        if (closed || links.get(id) !== l || typeof e.data !== "string" || e.data.length > MAX_MSG) return;
        let msg; try { msg = JSON.parse(e.data); } catch (x) { return; }
        if (!plain(msg)) return;
        l.heard = Date.now();
        if (host) { msg.id = id; if (others.has(id)) onHostMessage(msg); } else onGuestMessage(msg);
      };
    }
    /* wait for the network addresses so one message each way is enough */
    function gathered(pc) {
      return new Promise(done => {
        if (pc.iceGatheringState === "complete") return done();
        const t = setTimeout(done, 1500);
        pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); done(); } });
      });
    }
    async function offer() {
      if (!window.RTCPeerConnection || tries >= MAX_TRIES) return;
      tries++; nextTry = Date.now() + RETRY_MS;
      try {
        const l = newLink("a-host");
        wire(l, "a-host", l.pc.createDataChannel("s", { ordered: false, maxRetransmits: 0 }));
        await l.pc.setLocalDescription(await l.pc.createOffer());
        await gathered(l.pc);
        if (!closed && links.get("a-host") === l) publish({ t: "offer", id: myId, sdp: l.pc.localDescription.sdp });
      } catch (e) { closeLink("a-host"); }
    }
    async function answer(id, sdp) {
      if (!window.RTCPeerConnection) return;
      try {
        const l = newLink(id);
        l.pc.ondatachannel = e => wire(l, id, e.channel);
        await l.pc.setRemoteDescription({ type: "offer", sdp });
        await l.pc.setLocalDescription(await l.pc.createAnswer());
        await gathered(l.pc);
        if (!closed && links.get(id) === l) publish({ t: "answer", to: id, sdp: l.pc.localDescription.sdp });
      } catch (e) { closeLink(id); }
    }

    /* force: a heartbeat or a button press, which must not wait its turn */
    function publishState(force) {
      const now = Date.now();
      const relayDue = force || now - lastRelay >= GAP_RELAY, directDue = force || now - lastDirect >= GAP_DIRECT;
      if (host) {
        if (!relayDue && !directDue) return;
        const msg = { t: "s", n: ++seq, all: [[myId, mine], ...others] }, text = JSON.stringify(msg);
        let needRelay = false;
        for (const id of others.keys()) {
          const sent = directDue && sendDirect(id, text);
          if (!viaDirect.has(id) || (directDue && !sent)) needRelay = true;
        }
        if (directDue) lastDirect = now;
        if (force || (needRelay && relayDue)) { lastRelay = now; publish(msg); }
      } else {
        const up = healthy("a-host");
        const msg = { t: "p", id: myId, n: ++seq, d: up ? 1 : 0, p: mine };
        if (directDue && isOpen(links.get("a-host"))) { lastDirect = now; sendDirect("a-host", JSON.stringify(msg)); }
        if (force || (!up && relayDue)) { lastRelay = now; publish(msg); }
      }
    }
    function stop(message) {
      if (closed) return;
      closed = true; ready = false;
      clearInterval(timer); clearTimeout(deadline);
      document.removeEventListener("visibilitychange", wake);
      for (const id of [...links.keys()]) closeLink(id);
      if (client) client.end();
      if (message) handlers.fail(message);
    }
    function dropGuest(id) {
      others.delete(id); seen.delete(id); lastSeq.delete(id); viaDirect.delete(id); closeLink(id);
      rebuild(true);
    }
    /* messages can arrive by both routes, so ignore anything older than what we have */
    function fresh(id, n) {
      if (typeof n !== "number" || n <= (lastSeq.get(id) || 0)) return false;
      lastSeq.set(id, n);
      return true;
    }

    function onHostMessage(msg) {
      const id = msg.id;
      if (typeof id !== "string" || !/^b-[a-z0-9]{8}$/.test(id)) return;
      if (msg.t === "bye") { if (others.has(id)) dropGuest(id); return; }
      if (msg.t === "offer") { if (others.has(id) && typeof msg.sdp === "string") answer(id, msg.sdp); return; }
      if (msg.t !== "p" || !plain(msg.p)) return;
      if (!others.has(id) && others.size >= MAX_GUESTS) return publish({ t: "full", to: id });
      seen.set(id, Date.now());
      if (!fresh(id, msg.n)) return;
      if (msg.d) viaDirect.add(id); else viaDirect.delete(id);
      const isNew = !others.has(id) || !others.get(id).c;
      others.set(id, { c: plain(msg.p.c) ? msg.p.c : undefined });
      rebuild(isNew);
      if (isNew) publishState(true);
    }
    function onGuestMessage(msg) {
      if (msg.t === "full" && msg.to === myId) return stop("That room is full (4 players).");
      if (msg.t === "bye") return stop("The host closed the room.");
      if (msg.t === "answer") {
        const l = links.get("a-host");
        if (msg.to === myId && l && typeof msg.sdp === "string" && !l.pc.currentRemoteDescription)
          l.pc.setRemoteDescription({ type: "answer", sdp: msg.sdp }).catch(() => {});
        return;
      }
      if (msg.t !== "s" || !Array.isArray(msg.all)) return;
      const rows = msg.all.slice(0, 4).filter(r => Array.isArray(r) && plain(r[1]));
      seen.set("a-host", Date.now());
      if (!rows.some(r => r[0] === myId)) return;   /* the host has not seated us yet */
      if (!fresh("a-host", msg.n)) return;
      const who = () => [...others].filter(([, p]) => p.c).map(([id]) => id).sort().join();
      const before = who();
      others.clear();
      for (const [id, p] of rows) if (id !== myId) others.set(String(id), p);
      const first = !ready;
      ready = true; clearTimeout(deadline);
      rebuild(first || before !== who());
      if (first) { handlers.ready(code); offer(); }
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
          else if (!host || ready) publishState(true);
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
        publishState(true);
      } else if (ready && now - seen.get("a-host") > SILENT_MS) stop("Lost the connection to the host.");
      else if (reached) {
        publishState(true);
        if (healthy("a-host")) tries = 0;
        else if (ready && now >= nextTry && !document.hidden) offer();
      }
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
        const press = (!host && mine.c && mine.c.a) || 0, pressed = press !== lastPress;
        lastPress = press;
        if (ready) publishState(pressed);
        return Promise.resolve();
      },
      /* true when every link in use is the quick, direct one */
      direct: () => host ? others.size > 0 && [...others.keys()].every(id => viaDirect.has(id)) : healthy("a-host"),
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
