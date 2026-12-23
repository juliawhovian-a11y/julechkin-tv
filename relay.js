// Запасной канал пульта, когда прямая связь (WebRTC) не поднялась.
// Два транспорта работают параллельно: Firebase Realtime Database (основной) и публичный MQTT (на крайний случай).
// Все сообщения шифруются AES-GCM ключом из QR-кода, поэтому сервер видит только мусор.
(() => {
  const FB_CFG = {
    apiKey: "AIzaSyBz9KllnlQB72n-tQcVDjagM_vG9EooWVk",
    authDomain: "julechkin-tv.firebaseapp.com",
    databaseURL: "https://julechkin-tv-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "julechkin-tv",
    appId: "1:319664640507:web:8a3a38c8fac67ed1bfbb5e"
  };
  const FB_VER = "10.14.1";
  const MAX_AGE = 30000;
  const encode = s => new TextEncoder().encode(s);
  const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16).padStart(2, "0")).join("");
  const b64 = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const loaders = {};
  function script(src, ready) {
    if (ready()) return Promise.resolve();
    if (!loaders[src]) loaders[src] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.onload = resolve;
      s.onerror = () => { delete loaders[src]; reject(new Error("load " + src)); };
      document.head.append(s);
    });
    return loaders[src];
  }
  async function seal(key, aad, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encode(aad) }, key, encode(JSON.stringify(obj)));
    const packet = new Uint8Array(12 + bytes.byteLength);
    packet.set(iv); packet.set(new Uint8Array(bytes), 12);
    return packet;
  }
  async function unseal(key, aad, buf) {
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.subarray(0, 12), additionalData: encode(aad) }, key, buf.subarray(12));
    return JSON.parse(new TextDecoder().decode(data));
  }

  // ---------- транспорт 1: Firebase ----------
  function fbTransport(ctx, onData, onState) {
    const { room, key, host } = ctx;
    const inPath = "remote/" + room + "/" + (host ? "phone" : "screen");
    const outPath = "remote/" + room + "/" + (host ? "screen" : "phone");
    const t = { open: false, send() {}, close() {} };
    let closed = false, ready = false, connected = false, offset = 0, db, inRef, outRef;
    const id = hex(16), seen = new Map();
    let outgoing = 0, write = Promise.resolve(), read = Promise.resolve();
    const update = () => {
      const v = !closed && ready && connected;
      if (v !== t.open) { t.open = v; onState(); }
    };
    t.send = data => {
      if (!t.open) return;
      write = write.then(async () => {
        if (!t.open) return;
        const packet = await seal(key, outPath, { id, n: ++outgoing, data });
        await outRef.push({ c: b64(packet), t: firebase.database.ServerValue.TIMESTAMP });
      }).catch(() => {});
    };
    t.close = () => {
      closed = true;
      try { inRef && inRef.off(); } catch (e) {}
      try { host && db && db.ref("remote/" + room).remove(); } catch (e) {}
      update();
    };
    (async () => {
      try {
        await script("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app-compat.js", () => window.firebase && firebase.initializeApp);
        await script("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-database-compat.js", () => window.firebase && firebase.database);
        if (closed) return;
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(FB_CFG);
        db = firebase.database(app);
        inRef = db.ref(inPath); outRef = db.ref(outPath);
        db.ref(".info/serverTimeOffset").on("value", s => { offset = s.val() || 0; });
        // проверка прав на запись: если правила не опубликованы, молча отказываемся от этого транспорта
        const probe = db.ref("remote/" + room + "/_ok");
        await Promise.race([
          probe.set(1).then(() => probe.remove()),
          new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 7000))
        ]);
        if (closed) return;
        inRef.on("child_added", snap => {
          const v = snap.val();
          snap.ref.remove().catch(() => {});
          if (closed || !v || typeof v.c !== "string" || v.c.length > 20000) return;
          if (typeof v.t === "number" && Date.now() + offset - v.t > MAX_AGE) return;
          read = read.then(async () => {
            const m = await unseal(key, inPath, unb64(v.c));
            if (closed || !Number.isSafeInteger(m.n) || m.n <= (seen.get(m.id) || 0)) return;
            seen.set(m.id, m.n); onData(m.data);
          }).catch(() => {});
        }, () => { ready = false; update(); });
        ready = true;
        db.ref(".info/connected").on("value", s => {
          connected = s.val() === true;
          if (connected && host) db.ref("remote/" + room).onDisconnect().remove().catch(() => {});
          update();
        });
      } catch (e) { ready = false; update(); }
    })();
    return t;
  }

  // ---------- транспорт 2: MQTT ----------
  function mqttTransport(ctx, onData, onState) {
    const { room, key, host } = ctx;
    const root = "julechkin/v1/" + room + "/";
    const input = root + (host ? "phone" : "screen"), output = root + (host ? "screen" : "phone");
    const t = { open: false, send() {}, close() {} };
    let closed = false, subscribed = false, client = null;
    const id = hex(16), seen = new Map();
    let outgoing = 0, write = Promise.resolve(), read = Promise.resolve();
    const update = () => {
      const v = !closed && subscribed && !!client && client.connected;
      if (v !== t.open) { t.open = v; onState(); }
    };
    t.send = data => {
      if (!t.open) return;
      write = write.then(async () => {
        if (!t.open) return;
        const packet = await seal(key, output, { id, n: ++outgoing, data });
        if (t.open) client.publish(output, packet, { qos: 0, retain: false });
      }).catch(() => {});
    };
    t.close = () => { closed = true; try { client && client.end(true); } catch (e) {} update(); };
    script("./vendor/mqtt.min.js", () => window.mqtt).then(() => {
      if (closed) return;
      client = mqtt.connect("wss://broker.emqx.io:8084/mqtt", {
        clientId: "jtv" + id.slice(0, 19), clean: true, keepalive: 25, connectTimeout: 9000,
        reconnectPeriod: 3500, resubscribe: false, queueQoSZero: false
      });
      client.on("connect", () => {
        if (closed) return;
        client.subscribe(input, { qos: 0 }, (err, list) => {
          subscribed = !err && list?.[0]?.qos === 0; update();
        });
      });
      client.on("close", () => { subscribed = false; update(); });
      client.on("error", () => { update(); });
      client.on("message", (topic, buf, packet) => {
        if (closed || topic !== input || packet.retain || buf.length < 28 || buf.length > 16384) return;
        read = read.then(async () => {
          const m = await unseal(key, input, buf);
          if (closed || !Number.isSafeInteger(m.n) || m.n <= (seen.get(m.id) || 0)) return;
          seen.set(m.id, m.n); onData(m.data);
        }).catch(() => {});
      });
    }).catch(() => {});
    return t;
  }

  // ---------- общий канал поверх обоих ----------
  window.jtvRelay = async function (room, keyHex, host, receive, offline) {
    const key = await crypto.subtle.importKey("raw", Uint8Array.from(keyHex.match(/../g), h => parseInt(h, 16)), "AES-GCM", false, ["encrypt", "decrypt"]);
    const ctx = { room, key, host };
    const wid = hex(16), seen = new Map();
    let n = 0, closed = false, wasOpen = false;
    const list = [];
    const channel = {
      client: wid,
      get open() { return !closed && list.some(t => t.open); },
      send(data) {
        if (!channel.open) return;
        const env = { w: wid, wn: ++n, d: data };
        const live = list.filter(t => t.open);
        // шлём по всем открытым каналам сразу; дубликаты отсекаются на приёме
        live.forEach(t => t.send(env));
      },
      close() { closed = true; list.forEach(t => t.close()); }
    };
    const state = () => {
      const now = channel.open;
      if (wasOpen && !now && !closed) offline();
      wasOpen = now;
    };
    const mk = factory => {
      const t = factory(ctx, env => {
        if (closed || !env || typeof env.w !== "string" || !Number.isSafeInteger(env.wn)) return;
        if (env.wn <= (seen.get(env.w) || 0)) return;
        seen.set(env.w, env.wn);
        receive(env.d, channel);
      }, state);
      list.push(t);
    };
    mk(fbTransport);
    mk(mqttTransport);
    // пока ни один канал не поднялся, считаем, что связи нет — вызываем offline один раз через 12 с, если так и не открылись
    setTimeout(() => { if (!closed && !channel.open && !wasOpen) offline(); }, 12000);
    return channel;
  };
})();
