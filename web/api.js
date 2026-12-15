/* Shared API client with safe per-user offline read cache & auto-refresh on reconnect.
   Same-origin "/api" by default, so session and CSRF cookies work without CORS.
   - Online: always fetches live data and saves a per-user snapshot of GET responses.
   - Offline: GET requests return the signed-in user's saved snapshot; write actions
     (POST/PATCH/DELETE) stay blocked with a clear reconnect message.
   - Logout / 401 / 403: immediately wipes all cached API snapshots and SW HTML pages. */
(() => {
  const raw = (window.PROFIT_CONFIG?.API_BASE_URL || "").trim();
  const baseUrl = new URL((raw || "/api").replace(/\/?$/, "/"), location.origin);
  if (location.protocol === "https:" && baseUrl.protocol !== "https:") {
    throw new Error("Secure pages require an HTTPS API endpoint.");
  }
  const apiUrl = path => {
    const [pathname, search] = String(path || "").replace(/^\/+/, "").split("?");
    const cleanPath = pathname.replace(/\/?$/, "/");
    return new URL(search !== undefined ? `${cleanPath}?${search}` : cleanPath, baseUrl).href;
  };
  const normalizeCachePath = path => {
    const [pathname, search] = String(path || "").replace(/^\/+/, "").split("?");
    const cleanPath = pathname.replace(/\/+$/, "").toLowerCase();
    return search !== undefined && search !== "" ? `${cleanPath}?${search}` : cleanPath;
  };
  const csrfToken = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || "";

  // ---- Service Worker registration (secure contexts: HTTPS + localhost/127.0.0.1 for Web Push) ----
  function isLocalHttpHost() {
    return (
      location.protocol !== "https:" &&
      (location.hostname === "localhost" ||
        location.hostname === "127.0.0.1" ||
        location.hostname === "[::1]")
    );
  }
  function clearLocalDevCaches() {
    try {
      if (typeof caches !== "undefined" && caches.keys) {
        caches.keys().then(keys => {
          keys.filter(k => k.startsWith("profit-")).forEach(k => caches.delete(k).catch(() => {}));
        }).catch(() => {});
      }
    } catch (_) {}
  }
  function registerServiceWorker() {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (window.__pfSwRegistered) return;
    window.__pfSwRegistered = true;
    if (isLocalHttpHost()) {
      clearLocalDevCaches();
    }
    if (!window.isSecureContext && location.protocol !== "https:") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
  }
  if (typeof window !== "undefined") {
    if (document.readyState === "complete") registerServiceWorker();
    else window.addEventListener("load", registerServiceWorker, { once: true });
  }

  // ---- Per-user offline GET cache ----
  const CACHE_PREFIX = "pf-api-cache:v1:";
  const OFFLINE_USER_KEY = "profit-offline-user";
  const MAX_CACHE_ENTRIES = 60;
  const PUBLIC_GET_PATHS = new Set(["plans"]);
  const NEVER_CACHE_PREFIXES = ["auth/csrf", "auth/google", "auth/verify", "auth/reset", "auth/forgot", "auth/resend"];

  function readActiveUserScope() {
    try {
      const u =
        (window.ProFitAuth && (typeof window.ProFitAuth.getUser === "function" ? window.ProFitAuth.getUser() : window.ProFitAuth.user)) ||
        JSON.parse(sessionStorage.getItem("profit-verified-session") || "null") ||
        JSON.parse(localStorage.getItem(OFFLINE_USER_KEY) || "null");
      if (u && (u.id || u.email || u.username)) {
        return String(u.id || u.email || u.username).toLowerCase();
      }
    } catch (_) {}
    return "";
  }

  function isCacheableGet(normPath) {
    if (!normPath) return false;
    for (const pfx of NEVER_CACHE_PREFIXES) {
      if (normPath === pfx || normPath.startsWith(pfx + "?") || normPath.startsWith(pfx + "/")) return false;
    }
    return true;
  }

  function cacheKeyFor(normPath) {
    const base = normPath.split("?")[0];
    if (PUBLIC_GET_PATHS.has(base)) return `${CACHE_PREFIX}public:${normPath}`;
    const scope = readActiveUserScope();
    if (!scope) return null;
    return `${CACHE_PREFIX}${scope}:${normPath}`;
  }

  function pruneOldestCacheEntries(targetCount) {
    try {
      const rows = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(CACHE_PREFIX)) continue;
        let ts = 0;
        try { ts = JSON.parse(localStorage.getItem(k) || "{}").savedAt || 0; } catch (_) {}
        rows.push({ k, ts });
      }
      if (rows.length <= targetCount) return;
      rows.sort((a, b) => a.ts - b.ts);
      const removeCount = rows.length - targetCount;
      for (let i = 0; i < removeCount; i++) {
        localStorage.removeItem(rows[i].k);
      }
    } catch (_) {}
  }

  function saveGetCache(normPath, data) {
    if (!isCacheableGet(normPath)) return;
    if (normPath === "auth/session" && data && data.user) {
      try {
        localStorage.setItem(OFFLINE_USER_KEY, JSON.stringify({
          id: data.user.id,
          name: data.user.name || "",
          first_name: data.user.first_name || "",
          last_name: data.user.last_name || "",
          email: data.user.email || "",
          role: data.user.role || "",
          photo: data.user.photo || "",
          onboarding_completed: data.user.onboarding_completed
        }));
      } catch (_) {}
    }
    const key = cacheKeyFor(normPath);
    if (!key) return;
    const record = JSON.stringify({ data, savedAt: Date.now() });
    if (record.length > 260_000) return; // skip huge blobs to keep quota healthy
    try {
      localStorage.setItem(key, record);
      pruneOldestCacheEntries(MAX_CACHE_ENTRIES);
    } catch (_) {
      pruneOldestCacheEntries(20);
      try { localStorage.setItem(key, record); } catch (__) {}
    }
  }

  function readGetCache(normPath) {
    if (!isCacheableGet(normPath)) return null;
    const key = cacheKeyFor(normPath);
    if (!key) return null;
    try {
      const rawItem = localStorage.getItem(key);
      if (!rawItem) return null;
      const parsed = JSON.parse(rawItem);
      if (parsed && Object.prototype.hasOwnProperty.call(parsed, "data")) {
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function formatSavedAgo(ts) {
    if (!ts) return "earlier";
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 60) return "just now";
    const mins = Math.floor(sec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }

  function formatUpdatedTime(ts) {
    if (!ts) return "earlier";
    try {
      return new Date(ts).toLocaleString("en-PH", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit"
      });
    } catch (_) {
      return formatSavedAgo(ts);
    }
  }

  function clearDraftsStorage() {
    try {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("pf-draft:v1:") || k.startsWith("profit-last-route"))) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(k => localStorage.removeItem(k));
    } catch (_) {}
  }

  // ---- Language preference helper ("en" | "tl") ----
  const LANG_KEY = "profit-lang";
  function normalizeLang(raw) {
    const v = String(raw || "").trim().toLowerCase();
    return (v === "tl" || v === "fil" || v === "tagalog" || v === "taglish") ? "tl" : "en";
  }
  function getStoredLang() {
    try {
      const explicit = localStorage.getItem(LANG_KEY);
      if (explicit) return normalizeLang(explicit);
      const sess = JSON.parse(sessionStorage.getItem("profit-verified-session") || "null") ||
        JSON.parse(localStorage.getItem(OFFLINE_USER_KEY) || "null");
      if (sess && sess.onboarding && sess.onboarding.language) {
        return normalizeLang(sess.onboarding.language);
      }
    } catch (_) {}
    return "en";
  }
  async function setStoredLang(lang, { syncServer = true } = {}) {
    const norm = normalizeLang(lang);
    try { localStorage.setItem(LANG_KEY, norm); } catch (_) {}
    try {
      const rawSess = sessionStorage.getItem("profit-verified-session");
      if (rawSess) {
        const parsed = JSON.parse(rawSess);
        if (parsed) {
          parsed.onboarding = { ...(parsed.onboarding || {}), language: norm };
          sessionStorage.setItem("profit-verified-session", JSON.stringify(parsed));
        }
      }
      const rawOff = localStorage.getItem(OFFLINE_USER_KEY);
      if (rawOff) {
        const parsedOff = JSON.parse(rawOff);
        if (parsedOff) {
          parsedOff.onboarding = { ...(parsedOff.onboarding || {}), language: norm };
          localStorage.setItem(OFFLINE_USER_KEY, JSON.stringify(parsedOff));
        }
      }
    } catch (_) {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("profit-lang-changed", { detail: { language: norm } }));
    }
    if (syncServer && typeof navigator !== "undefined" && navigator.onLine !== false && readActiveUserScope()) {
      try {
        await rawRequest("/push/preference/", {
          method: "POST",
          body: JSON.stringify({ language: norm }),
          silent: true,
          skipQueue: true
        });
      } catch (_) {}
    }
    return norm;
  }

  // ---- IndexedDB offline write queue ----
  const QUEUE_DB_NAME = "profit_offline_v1";
  const QUEUE_STORE = "queue";
  let queueSyncInFlight = null;

  function openQueueDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(QUEUE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(QUEUE_STORE)) {
          const store = db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
          store.createIndex("scope", "scope", { unique: false });
          store.createIndex("createdAt", "createdAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
    });
  }

  async function queuePut(item) {
    const scope = item.scope || readActiveUserScope() || "guest";
    const rec = {
      id: item.id || ("q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7)),
      scope,
      kind: item.kind || "activity",
      method: (item.method || "POST").toUpperCase(),
      path: item.path || "",
      body: item.body || {},
      localId: item.localId || "",
      summary: item.summary || "Offline change",
      createdAt: item.createdAt || Date.now()
    };
    const db = await openQueueDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, "readwrite");
      tx.objectStore(QUEUE_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("profit-queue-changed", { detail: { action: "enqueue", item: rec } }));
    }
    return rec;
  }

  async function queueList(kindFilter = "") {
    const scope = readActiveUserScope() || "guest";
    try {
      const db = await openQueueDb();
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction(QUEUE_STORE, "readonly");
        const req = tx.objectStore(QUEUE_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return rows
        .filter(r => r && r.scope === scope && (!kindFilter || r.kind === kindFilter))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    } catch (_) {
      return [];
    }
  }

  async function queueRemove(id) {
    if (!id) return;
    try {
      const db = await openQueueDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(QUEUE_STORE, "readwrite");
        tx.objectStore(QUEUE_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("profit-queue-changed", { detail: { action: "remove", id } }));
      }
    } catch (_) {}
  }

  async function queueClearScope(scopeOverride = "") {
    const scope = scopeOverride || readActiveUserScope();
    if (!scope) return;
    try {
      const db = await openQueueDb();
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction(QUEUE_STORE, "readonly");
        const req = tx.objectStore(QUEUE_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      const toDel = rows.filter(r => r && r.scope === scope).map(r => r.id);
      if (toDel.length) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(QUEUE_STORE, "readwrite");
          const store = tx.objectStore(QUEUE_STORE);
          toDel.forEach(id => store.delete(id));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
      db.close();
    } catch (_) {}
  }

  async function syncQueue() {
    if (queueSyncInFlight) return queueSyncInFlight;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return { synced: 0, remaining: 0 };
    if (!readActiveUserScope()) return { synced: 0, remaining: 0 };

    queueSyncInFlight = (async () => {
      const items = await queueList();
      if (!items.length) return { synced: 0, remaining: 0 };
      const syncedItems = [];
      for (const item of items) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) break;
        try {
          if (item.kind === "checkin" && item.path) {
            await rawRequest(item.path, {
              method: item.method || "POST",
              body: JSON.stringify(item.body || {}),
              silent: true,
              skipQueue: true
            });
            try {
              localStorage.setItem("profit-last-checkin-ts", String(Date.now()));
              if (window.BroadcastChannel) {
                const bc = new BroadcastChannel("profit-attendance-sync");
                bc.postMessage({ type: "checkin", path: item.path, ts: Date.now() });
                bc.close();
              }
            } catch (_) {}
          } else if (item.kind === "weight") {
            const role = String(
              (window.ProFitAuth && (window.ProFitAuth.role || window.ProFitAuth.user?.role)) ||
              JSON.parse(localStorage.getItem(OFFLINE_USER_KEY) || "{}")?.role ||
              ""
            ).toUpperCase();
            if (role === "MEMBER" && item.body && item.body.kg != null) {
              const cur = (window.__pfMemberMe && window.__pfMemberMe.user && window.__pfMemberMe.user.onboarding) || {};
              await rawRequest("/member/me/", {
                method: "PATCH",
                body: JSON.stringify({ onboarding: { ...cur, weight_kg: String(item.body.kg) } }),
                silent: true,
                skipQueue: true
              }).catch(err => {
                if (err && err.status && err.status >= 400 && err.status < 500) return;
                throw err;
              });
            }
          }
          await queueRemove(item.id);
          syncedItems.push(item);
        } catch (err) {
          if (err && err.status && err.status >= 400 && err.status < 500) {
            await queueRemove(item.id);
            syncedItems.push({ ...item, dropped: true, reason: err.message || "Validation error" });
          } else {
            break;
          }
        }
      }
      const remaining = (await queueList()).length;
      if (syncedItems.length && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("profit-queue-synced", {
          detail: { synced: syncedItems.length, items: syncedItems, remaining }
        }));
      }
      return { synced: syncedItems.length, remaining };
    })();

    try {
      return await queueSyncInFlight;
    } finally {
      queueSyncInFlight = null;
    }
  }

  function isQueueableCheckinRequest(method, normPath) {
    if (method !== "POST") return false;
    const base = String(normPath || "").split("?")[0];
    return (
      base === "member/check-in" ||
      base === "staff/attendance/check-in" ||
      base === "trainer/attendance/check-in"
    );
  }

  function buildDraftKey(formKey) {
    const scope = readActiveUserScope() || "guest";
    return `pf-draft:v1:${scope}:${formKey}`;
  }

  const drafts = {
    save(formKey, data) {
      if (!formKey) return;
      try {
        localStorage.setItem(buildDraftKey(formKey), JSON.stringify({ data, savedAt: Date.now() }));
      } catch (_) {}
    },
    load(formKey) {
      if (!formKey) return null;
      try {
        const parsed = JSON.parse(localStorage.getItem(buildDraftKey(formKey)) || "null");
        return parsed && parsed.data ? parsed.data : null;
      } catch (_) {
        return null;
      }
    },
    clear(formKey) {
      if (!formKey) return;
      try { localStorage.removeItem(buildDraftKey(formKey)); } catch (_) {}
    }
  };

  async function clearOfflineData() {
    const activeScope = readActiveUserScope();
    try {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
      }
      toRemove.forEach(k => localStorage.removeItem(k));
      clearDraftsStorage();
      localStorage.removeItem(OFFLINE_USER_KEY);
      localStorage.removeItem("profit-session-refreshed-at");
      localStorage.removeItem("profit-push-prompt-dismissed");
      sessionStorage.removeItem("profit-verified-session");
      try {
        sessionStorage.removeItem("pf-notif-cache-v1");
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith("pf-notif-cache-v2:")) sessionStorage.removeItem(k);
        }
      } catch (_) {}
    } catch (_) {}
    await queueClearScope(activeScope);
    try {
      if (typeof caches !== "undefined" && caches.delete) {
        await caches.delete("profit-pages-v1");
      }
    } catch (_) {}
    try {
      if (typeof navigator !== "undefined" && navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: "CLEAR_PRIVATE_CACHES" });
      }
    } catch (_) {}
  }

  async function ensureCsrf() {
    if (!csrfToken()) await fetch(apiUrl("auth/csrf"), { credentials: "include", cache: "no-store" });
    return csrfToken();
  }

  // Global slow-connection, offline & recovery banner
  let slowInFlight = 0;
  let wasOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  let servedCachedOffline = false;
  let bannerDismissed = false;
  let recoverTimer = 0;
  let netBanner = null;
  let globalStyleAdded = false;

  function ensureGlobalStyles() {
    if (globalStyleAdded || !document.head) return;
    if (document.getElementById("pfApiGlobalStyles")) {
      globalStyleAdded = true;
      return;
    }
    globalStyleAdded = true;
    const st = document.createElement("style");
    st.id = "pfApiGlobalStyles";
    st.textContent =
      `#pfNetBanner{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99998;display:flex;align-items:center;gap:10px;max-width:min(540px,calc(100vw - 24px));padding:10px 14px;border-radius:12px;background:#1e293b;color:#f8fafc;border:1px solid rgba(232,185,58,.55);box-shadow:0 10px 28px rgba(0,0,0,.32);font:600 13px/1.35 "Plus Jakarta Sans",Inter,system-ui,sans-serif}` +
      `#pfNetBanner[hidden]{display:none!important}` +
      `#pfNetBanner.is-offline{background:#7f1d1d;border-color:#f87171}` +
      `#pfNetBanner.is-ok{background:#14532d;border-color:#4ade80}` +
      `#pfNetBanner .pf-net-copy{flex:1 1 auto;min-width:0}` +
      `#pfNetBanner .pf-net-copy small{display:block;font-weight:500;opacity:.9;font-size:12px}` +
      `#pfNetBanner .pf-net-action{border:0;background:rgba(255,255,255,.2);color:inherit;height:28px;padding:0 11px;border-radius:999px;cursor:pointer;font:700 12px/1 inherit;flex:none}` +
      `#pfNetBanner .pf-net-action[hidden]{display:none!important}` +
      `#pfNetBanner #pfNetClose{border:0;background:rgba(255,255,255,.14);color:inherit;width:26px;height:26px;border-radius:50%;cursor:pointer;display:grid;place-items:center;flex:none;font-size:13px}` +
      `.pf-sync-badge{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.02em;background:rgba(245,197,24,.16);color:#facc15;border:1px solid rgba(245,197,24,.45);white-space:nowrap;vertical-align:middle}` +
      `.pf-sync-badge i{font-size:10px}` +
      `@keyframes pfPushSlideIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}` +
      `#pfPushPrompt{position:fixed;right:20px;bottom:20px;z-index:99997;width:min(380px,calc(100vw - 32px));box-sizing:border-box;display:flex;flex-direction:column;gap:14px;padding:16px;border-radius:16px;background:var(--pf-surface,var(--card,#0F1A33));color:var(--pf-text,var(--text,#F4F6FB));border:1px solid var(--pf-border,var(--border,#1F2F55));box-shadow:0 18px 42px rgba(2,6,23,.45),0 0 0 1px rgba(245,197,24,.22);font:500 13px/1.45 "Plus Jakarta Sans",Inter,system-ui,sans-serif;animation:pfPushSlideIn .22s cubic-bezier(.22,.61,.36,1)}` +
      `html[data-theme="light"] #pfPushPrompt,body.pf-staff:not(.dark) #pfPushPrompt,body.member-home:not(.dark) #pfPushPrompt{box-shadow:0 16px 36px rgba(15,27,51,.14),0 0 0 1px rgba(245,197,24,.35)}` +
      `#pfPushPrompt[hidden]{display:none!important}` +
      `#pfPushPrompt .pf-push-top{display:flex;align-items:flex-start;gap:12px}` +
      `#pfPushPrompt .pf-push-ico{width:40px;height:40px;border-radius:12px;flex:none;display:grid;place-items:center;background:var(--pf-st-expiring-bg,rgba(245,197,24,.15));color:var(--pf-st-expiring-fg,#F5C518);border:1px solid var(--pf-st-expiring-bd,rgba(245,197,24,.32));font-size:16px}` +
      `#pfPushPrompt .pf-push-copy{flex:1 1 auto;min-width:0}` +
      `#pfPushPrompt .pf-push-copy strong{display:block;font-size:14px;font-weight:700;line-height:1.3;color:var(--pf-text,var(--text,#F4F6FB));margin:0 0 3px}` +
      `#pfPushPrompt .pf-push-copy span{display:block;font-size:12.5px;line-height:1.45;color:var(--pf-muted,var(--muted,#9FB0D6))}` +
      `#pfPushPrompt .pf-push-copy span.is-error{color:#f87171}` +
      `#pfPushPrompt button.pf-push-close{flex:none;width:30px;height:30px;min-height:30px;padding:0;margin:-4px -4px 0 0;border:0;border-radius:8px;background:transparent;color:var(--pf-muted,var(--muted,#9FB0D6));display:grid;place-items:center;font-size:18px;line-height:1;cursor:pointer;box-shadow:none;transform:none;filter:none;transition:background var(--pf-state-ease,150ms ease),color var(--pf-state-ease,150ms ease)}` +
      `#pfPushPrompt button.pf-push-close:hover{background:var(--pf-state-hover-neutral,rgba(255,255,255,.08));color:var(--pf-text,var(--text,#F4F6FB));filter:none}` +
      `#pfPushPrompt .pf-push-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}` +
      `#pfPushPrompt .pf-push-actions button{min-height:40px;padding:0 16px;border-radius:10px;font:700 13px/1 "Plus Jakarta Sans",Inter,system-ui,sans-serif;cursor:pointer;border:1px solid transparent;box-shadow:none;transform:none;filter:none;transition:background var(--pf-state-ease,150ms ease),border-color var(--pf-state-ease,150ms ease),color var(--pf-state-ease,150ms ease)}` +
      `#pfPushPrompt button.pf-push-later{background:transparent;color:var(--pf-muted,var(--muted,#9FB0D6));border-color:var(--pf-border,var(--border,rgba(148,163,184,.35)))}` +
      `#pfPushPrompt button.pf-push-later:hover{background:var(--pf-state-hover-neutral,rgba(255,255,255,.06));color:var(--pf-text,var(--text,#F4F6FB));filter:none}` +
      `#pfPushPrompt button.pf-push-later:active{background:var(--pf-state-pressed-bg,rgba(255,255,255,.11));transform:none}` +
      `#pfPushPrompt button.pf-push-yes{background:var(--pf-state-gold,#F5C518);color:var(--pf-state-gold-ink,#0B1530);border-color:transparent}` +
      `#pfPushPrompt button.pf-push-yes:hover:not(:disabled){background:var(--pf-state-gold-hover,#FAD03C);filter:none}` +
      `#pfPushPrompt button.pf-push-yes:active:not(:disabled){background:var(--pf-state-gold-pressed,#8A6A00);color:#fff;transform:none}` +
      `#pfPushPrompt button:focus-visible{outline:2px solid var(--pf-state-focus-ring,#F5C518);outline-offset:2px}` +
      `#pfPushPrompt button:disabled{opacity:var(--pf-state-disabled-opacity,.48);cursor:not-allowed;pointer-events:none}` +
      `@media (max-width:768px){#pfPushPrompt{left:12px;right:12px;width:auto;max-width:none;bottom:calc(82px + env(safe-area-inset-bottom,0px))}#pfPushPrompt .pf-push-actions button{flex:1 1 0;min-height:42px}}` +
      `@media (prefers-reduced-motion:reduce){#pfPushPrompt{animation:none}}`;
    document.head.appendChild(st);
  }

  function ensureNetBanner() {
    if (!document.body) return null;
    ensureGlobalStyles();
    if (!netBanner) {
      netBanner = document.createElement("div");
      netBanner.id = "pfNetBanner";
      netBanner.setAttribute("role", "status");
      netBanner.setAttribute("aria-live", "polite");
      netBanner.hidden = true;
      netBanner.innerHTML = `<i class="fa-solid fa-wifi" aria-hidden="true"></i><div class="pf-net-copy"><strong id="pfNetTitle"></strong><small id="pfNetSub"></small></div><button type="button" class="pf-net-action" id="pfNetRefresh" hidden>Refresh now</button><button type="button" id="pfNetClose" aria-label="Dismiss network notice">&times;</button>`;
      document.body.appendChild(netBanner);
      netBanner.querySelector("#pfNetClose")?.addEventListener("click", () => {
        bannerDismissed = true;
        if (netBanner) netBanner.hidden = true;
      });
      netBanner.querySelector("#pfNetRefresh")?.addEventListener("click", () => {
        location.reload();
      });
    }
    return netBanner;
  }

  function isWeakConnection() {
    const c = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
    if (!c) return false;
    return c.effectiveType === "slow-2g" || c.effectiveType === "2g"
      || (Number(c.rtt) >= 1200)
      || (Number(c.downlink) > 0 && Number(c.downlink) < 0.6);
  }

  function showNetBanner(kind, title, sub, autoHideMs, showRefreshBtn = false) {
    if (kind === "slow" && bannerDismissed) return;
    const el = ensureNetBanner();
    if (!el) return;
    clearTimeout(recoverTimer);
    el.className = kind === "offline" ? "is-offline" : kind === "ok" ? "is-ok" : "is-slow";
    const icon = el.querySelector("i");
    if (icon) {
      icon.className = kind === "ok" ? "fa-solid fa-circle-check"
        : kind === "offline" ? "fa-solid fa-triangle-exclamation"
        : "fa-solid fa-wifi";
    }
    const tEl = el.querySelector("#pfNetTitle");
    const sEl = el.querySelector("#pfNetSub");
    const rEl = el.querySelector("#pfNetRefresh");
    if (tEl) tEl.textContent = title;
    if (sEl) sEl.textContent = sub || "";
    if (rEl) rEl.hidden = !showRefreshBtn;
    el.hidden = false;
    if (autoHideMs > 0) {
      recoverTimer = setTimeout(() => { if (netBanner) netBanner.hidden = true; }, autoHideMs);
    }
  }

  function hideNetBanner(onlyIfKind) {
    if (!netBanner || netBanner.hidden) return;
    if (onlyIfKind === "slow" && !netBanner.classList.contains("is-slow")) return;
    netBanner.hidden = true;
  }

  function userIsEditingForm() {
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/i.test(active.tagName) && !active.readOnly && !active.disabled) {
      return true;
    }
    return Boolean(document.querySelector("dialog[open], .modal-backdrop.open, .modal-back"));
  }

  function refreshConnectionHint() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      wasOffline = true;
      bannerDismissed = false;
      showNetBanner("offline", "Offline, last updated earlier", "Showing saved data. Changes queued offline will sync when connected.", 0);
      return;
    }
    if (slowInFlight > 0 || isWeakConnection()) {
      showNetBanner("slow", "Slow connection detected", "Requests are taking longer than usual. Please wait a moment.", 0);
    } else {
      hideNetBanner("slow");
    }
  }

  if (typeof window !== "undefined") {
    window.addEventListener("offline", () => {
      wasOffline = true;
      bannerDismissed = false;
      showNetBanner("offline", "Offline, last updated earlier", "Showing saved data. Changes queued offline will sync when connected.", 0);
    });
    window.addEventListener("online", () => {
      bannerDismissed = false;
      const hadOffline = wasOffline || servedCachedOffline;
      wasOffline = false;
      servedCachedOffline = false;
      syncQueue().then(res => {
        if (hadOffline) {
          window.dispatchEvent(new CustomEvent("profit-back-online"));
          if (res && res.synced > 0) {
            showNetBanner("ok", "Back online", `Synced ${res.synced} pending item${res.synced === 1 ? "" : "s"}.`, 3500, false);
          } else if (userIsEditingForm()) {
            showNetBanner("ok", "Back online", "Tap Refresh now to load the latest updates.", 0, true);
          } else {
            showNetBanner("ok", "Back online", "Updating to the latest data...", 2500, false);
            setTimeout(() => {
              if (navigator.onLine !== false && !userIsEditingForm()) {
                location.reload();
              }
            }, 900);
          }
        } else {
          refreshConnectionHint();
        }
      });
    });
    const conn = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
    if (conn && typeof conn.addEventListener === "function") {
      conn.addEventListener("change", () => {
        bannerDismissed = false;
        refreshConnectionHint();
      });
    }
    const bootSync = () => {
      refreshConnectionHint();
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        setTimeout(() => { syncQueue().catch(() => {}); }, 900);
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootSync);
    } else {
      bootSync();
    }
  }

  // A thin gold bar at the top of the page while any request is in flight.
  let busyCount = 0, bar = null, hideTimer = 0;
  function busy(delta) {
    busyCount = Math.max(0, busyCount + delta);
    if (!document.body) return;
    if (!bar) { bar = document.createElement("div"); bar.id = "pfProgress"; bar.setAttribute("aria-hidden", "true"); document.body.appendChild(bar); }
    clearTimeout(hideTimer);
    if (busyCount > 0) bar.className = "on";
    else { bar.className = "done"; hideTimer = setTimeout(() => { bar.className = ""; }, 350); }
  }

  async function request(path, options = {}) {
    const silent = !!options.silent;
    if (!silent) busy(1);
    try { return await rawRequest(path, options); } finally { if (!silent) busy(-1); }
  }

  async function rawRequest(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const normPath = normalizeCachePath(path);
    const isLogoutCall = method === "POST" && (normPath === "auth/logout" || normPath.startsWith("auth/logout?"));
    const silent = !!options.silent;

    if (isLogoutCall) {
      await clearOfflineData();
    }

    // Fast-path when browser already knows it is offline
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      wasOffline = true;
      if (method === "GET") {
        const cached = readGetCache(normPath);
        if (cached) {
          servedCachedOffline = true;
          if (!silent) {
            showNetBanner(
              "offline",
              `Offline, last updated ${formatUpdatedTime(cached.savedAt)}`,
              "Data will update automatically once your internet returns.",
              0
            );
          }
          return cached.data;
        }
        const offGetErr = new Error("You're offline and this data hasn't been saved yet. Reconnect to load it.");
        offGetErr.offline = true;
        throw offGetErr;
      }
      if (!options.skipQueue && isQueueableCheckinRequest(method, normPath)) {
        let bodyObj = {};
        try { bodyObj = options.body ? JSON.parse(options.body) : {}; } catch (_) {}
        const rec = await queuePut({
          kind: "checkin",
          method: "POST",
          path: "/" + normPath,
          body: bodyObj,
          summary: bodyObj.member_id ? `Check-in member #${bodyObj.member_id}` : bodyObj.qr_code ? "QR Check-in" : "Today's check-in"
        });
        showNetBanner("offline", "Pending sync", "Check-in saved offline and will sync automatically when online.", 5000);
        return { queued: true, pending_sync: true, queue_id: rec.id, status: "pending_sync", detail: "Saved offline. Pending sync when online." };
      }
      if (!isLogoutCall) {
        showNetBanner("offline", "You're offline", "Reconnect to the internet to save changes.", 5000);
        const offWriteErr = new Error("You're offline. Reconnect to the internet to save changes.");
        offWriteErr.offline = true;
        throw offWriteErr;
      }
    }

    const headers = new Headers(options.headers || {});
    headers.set("Accept", "application/json");
    if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (method !== "GET" && method !== "HEAD") {
      try {
        const token = await ensureCsrf();
        if (token) headers.set("X-CSRFToken", token);
      } catch (csrfErr) {
        if (!isLogoutCall) {
          showNetBanner("offline", "You're offline", "Reconnect to the internet to save changes.", 5000);
          const err = new Error("You're offline. Reconnect to the internet to save changes.");
          err.offline = true;
          throw err;
        }
        throw csrfErr;
      }
    }
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs || 12000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let markedSlow = false;
    const slowTimer = !silent ? setTimeout(() => {
      markedSlow = true;
      slowInFlight += 1;
      showNetBanner("slow", "Slow connection", "This is taking longer than usual. Please hold on...", 0);
    }, 3500) : 0;
    let response;
    try {
      response = await fetch(apiUrl(path), { ...options, method, headers, credentials: "include", cache: "no-store", signal: options.signal || controller.signal });
    } catch (err) {
      clearTimeout(timer);
      clearTimeout(slowTimer);
      if (markedSlow) slowInFlight = Math.max(0, slowInFlight - 1);
      if (method === "GET") {
        const cached = readGetCache(normPath);
        if (cached) {
          wasOffline = true;
          servedCachedOffline = true;
          if (!silent) {
            showNetBanner(
              "offline",
              `Offline, last updated ${formatUpdatedTime(cached.savedAt)}`,
              "Could not reach the server. Data will update automatically when connection returns.",
              0
            );
          }
          return cached.data;
        }
      }
      if (!options.skipQueue && isQueueableCheckinRequest(method, normPath) && !(err && err.name === "AbortError")) {
        let bodyObj = {};
        try { bodyObj = options.body ? JSON.parse(options.body) : {}; } catch (_) {}
        const rec = await queuePut({
          kind: "checkin",
          method: "POST",
          path: "/" + normPath,
          body: bodyObj,
          summary: bodyObj.member_id ? `Check-in member #${bodyObj.member_id}` : bodyObj.qr_code ? "QR Check-in" : "Today's check-in"
        });
        showNetBanner("offline", "Pending sync", "Check-in saved offline and will sync automatically when online.", 5000);
        return { queued: true, pending_sync: true, queue_id: rec.id, status: "pending_sync", detail: "Saved offline. Pending sync when online." };
      }
      if (err && err.name === "AbortError") {
        showNetBanner("offline", "Connection timed out", "The server took too long to respond. Check your internet and try again.", 6000);
        const timeoutErr = new Error("Request timed out. Please try again.");
        timeoutErr.status = 408;
        throw timeoutErr;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        showNetBanner("offline", "You're offline", "Reconnect to the internet to save changes.", 0);
      } else {
        showNetBanner("offline", "Connection problem", "Could not reach the server. Check your internet connection.", 6000);
      }
      throw err;
    }
    clearTimeout(timer);
    clearTimeout(slowTimer);
    if (markedSlow) {
      slowInFlight = Math.max(0, slowInFlight - 1);
      if (slowInFlight === 0 && !isWeakConnection()) hideNetBanner("slow");
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && normPath === "auth/session") {
        await clearOfflineData();
      }
      let msg = payload.detail || payload.message;
      if (!msg && payload && typeof payload === "object") {
        const firstVal = Object.values(payload)[0];
        if (Array.isArray(firstVal) && firstVal[0]) msg = String(firstVal[0]);
        else if (typeof firstVal === "string") msg = firstVal;
      }
      const error = new Error(response.status === 401 ? "Your session has expired. Please sign in again."
        : response.status === 403 ? (msg || "You do not have permission to perform this action.")
        : (msg || `Request failed (${response.status}).`));
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    if (method === "GET") {
      saveGetCache(normPath, payload);
    }
    if (method === "POST" && /check-in/i.test(path)) {
      try {
        localStorage.setItem("profit-last-checkin-ts", String(Date.now()));
        if (window.BroadcastChannel) {
          const bc = new BroadcastChannel("profit-attendance-sync");
          bc.postMessage({ type: "checkin", path, ts: Date.now() });
          bc.close();
        }
      } catch (_) {}
    }
    return payload;
  }

  const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
  const GMAIL_TYPO_DOMAINS = new Set([
    "gmai.com", "gmial.com", "gamil.com", "gmail.co", "gmail.con",
    "gmail.ph", "gmal.com", "gmail.net", "gmail.org", "gmail.c", "googlemai.com"
  ]);
  const DISPOSABLE_DOMAINS = new Set([
    "mailinator.com", "tempmail.com", "temp-mail.org", "10minutemail.com",
    "guerrillamail.com", "yopmail.com", "trashmail.com", "fakeinbox.com",
    "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc",
    "throwawaymail.com", "fake.com", "invalid.com"
  ]);
  const FAKE_GMAIL_USERNAMES = new Set([
    "test", "testing", "tester", "example", "sample", "fake", "fakemail",
    "admin", "user", "username", "member", "nobody", "noemail", "noreply",
    "none", "null", "qwerty", "asdfgh", "zxcvbn", "abcdef", "abcdefg",
    "abcdefgh", "password", "demo"
  ]);

  function validateRealEmail(email) {
    const norm = String(email || "").trim().toLowerCase();
    if (!norm || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(norm)) {
      return "Enter a valid email address.";
    }
    const at = norm.lastIndexOf("@");
    const local = norm.slice(0, at);
    const domain = norm.slice(at + 1);
    if (GMAIL_TYPO_DOMAINS.has(domain)) {
      return "Enter a valid Gmail address ending in @gmail.com.";
    }
    if (DISPOSABLE_DOMAINS.has(domain)) {
      return "Please use a real, permanent email address.";
    }
    if (GMAIL_DOMAINS.has(domain)) {
      const base = local.split("+")[0];
      if (base.length < 6 || base.length > 30) {
        return "Enter a real Gmail address (username must be 6 to 30 characters).";
      }
      if (!/^[a-z0-9]+(?:\.[a-z0-9]+)*$/.test(base)) {
        return "Enter a valid Gmail address (letters, numbers, and single dots only).";
      }
      if (!/[a-z]/.test(base)) {
        return "Enter a real Gmail address (cannot be numbers only).";
      }
      const dotless = base.replace(/\./g, "");
      if (FAKE_GMAIL_USERNAMES.has(base) || FAKE_GMAIL_USERNAMES.has(dotless)) {
        return "Please use a real, personal Gmail address.";
      }
    }
    return "";
  }

  // ---- Web Push helper ----
  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const output = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) {
      output[i] = rawData.charCodeAt(i);
    }
    return output;
  }

  async function waitForServiceWorkerReady() {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      if (reg) return reg;
      return await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(res => setTimeout(() => res(null), 2500))
      ]);
    } catch (_) {
      return null;
    }
  }

  const pushApi = {
    isSupported() {
      return typeof window !== "undefined" &&
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window;
    },
    permission() {
      return typeof Notification !== "undefined" ? Notification.permission : "denied";
    },
    async getSubscription() {
      if (!pushApi.isSupported()) return null;
      const reg = await waitForServiceWorkerReady();
      if (!reg || !reg.pushManager) return null;
      try { return await reg.pushManager.getSubscription(); } catch (_) { return null; }
    },
    async getEndpoint() {
      const sub = await pushApi.getSubscription();
      return sub ? sub.endpoint : "";
    },
    async getConfig() {
      const endpoint = await pushApi.getEndpoint();
      const q = endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : "";
      const cfg = await request(`/push/config/${q}`, { silent: true });
      if (cfg && cfg.language) {
        try { localStorage.setItem(LANG_KEY, normalizeLang(cfg.language)); } catch (_) {}
      }
      return cfg;
    },
    async subscribe() {
      if (!pushApi.isSupported()) {
        throw new Error("Push notifications are not supported in this browser.");
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new Error("Reconnect to the internet to enable notifications.");
      }
      const cfg = await request("/push/config/", { silent: true });
      if (!cfg || !cfg.enabled || !cfg.public_key) {
        throw new Error("Push notifications are not configured on this server yet.");
      }
      const perm = Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
      if (perm !== "granted") {
        throw new Error("Notification permission was denied in your browser.");
      }
      const reg = await waitForServiceWorkerReady();
      if (!reg || !reg.pushManager) {
        throw new Error("Install ProFit over HTTPS to receive push notifications on this device.");
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.public_key)
        });
      }
      const jsonSub = typeof sub.toJSON === "function" ? sub.toJSON() : sub;
      await rawRequest("/push/subscribe/", {
        method: "POST",
        body: JSON.stringify({ subscription: jsonSub, language: getStoredLang() }),
        silent: true,
        skipQueue: true
      });
      try { localStorage.setItem("profit-push-prompt-dismissed", "1"); } catch (_) {}
      window.dispatchEvent(new CustomEvent("profit-push-changed", { detail: { subscribed: true } }));
      return { subscribed: true, endpoint: sub.endpoint };
    },
    async unsubscribe({ serverOnly = false } = {}) {
      let endpoint = "";
      try {
        const sub = await pushApi.getSubscription();
        if (sub) {
          endpoint = sub.endpoint || "";
          if (!serverOnly) await sub.unsubscribe().catch(() => {});
        }
      } catch (_) {}
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try {
          await rawRequest("/push/unsubscribe/", {
            method: "POST",
            body: JSON.stringify({ endpoint }),
            silent: true,
            skipQueue: true
          });
        } catch (_) {}
      }
      window.dispatchEvent(new CustomEvent("profit-push-changed", { detail: { subscribed: false } }));
      return { subscribed: false, endpoint };
    },
    async sendTest(delaySeconds = 3) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new Error("Reconnect to the internet to test push notifications.");
      }
      return await rawRequest("/push/test/", {
        method: "POST",
        body: JSON.stringify({ delay: Math.max(0, Math.min(4, Number(delaySeconds) || 0)), language: getStoredLang() }),
        silent: false,
        skipQueue: true
      });
    },
    async maybePromptAfterLogin() {
      if (!pushApi.isSupported()) return;
      if (Notification.permission !== "default") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      try {
        if (localStorage.getItem("profit-push-prompt-dismissed") === "1") return;
      } catch (_) {}
      const p = (location.pathname || "").toLowerCase();
      if (/^(\/|\/welcome(\.html)?|\/login(\.html)?|\/join(\.html)?|\/forgot(\.html)?|\/faq(\.html)?|\/terms(\.html)?|\/privacy(\.html)?|\/onboarding(\.html)?)$/.test(p)) {
        return;
      }
      let cfg;
      try { cfg = await pushApi.getConfig(); } catch (_) { return; }
      if (!cfg || !cfg.enabled || cfg.subscribed) return;
      if (document.getElementById("pfPushPrompt") || !document.body) return;
      ensureGlobalStyles();

      const isTl = getStoredLang() === "tl";
      const box = document.createElement("aside");
      box.id = "pfPushPrompt";
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-label", "Enable ProFit notifications");
      box.innerHTML =
        `<div class="pf-push-top">` +
        `<span class="pf-push-ico" aria-hidden="true"><i class="fa-solid fa-bell"></i></span>` +
        `<div class="pf-push-copy"><strong>${isTl ? "I-on ang ProFit notifications?" : "Turn on ProFit notifications?"}</strong>` +
        `<span>${isTl ? "Makakuha ng alerts para sa membership, bayad, schedule, at announcements." : "Get alerts for membership expiry, payments, announcements, and schedule changes."}</span></div>` +
        `<button type="button" class="pf-push-close" aria-label="${isTl ? "Isara" : "Dismiss"}">&times;</button>` +
        `</div>` +
        `<div class="pf-push-actions">` +
        `<button type="button" class="pf-push-later">${isTl ? "Mamaya na" : "Not now"}</button>` +
        `<button type="button" class="pf-push-yes">${isTl ? "I-enable" : "Allow alerts"}</button>` +
        `</div>`;
      document.body.appendChild(box);
      const dismissPrompt = () => {
        try { localStorage.setItem("profit-push-prompt-dismissed", "1"); } catch (_) {}
        box.remove();
      };
      box.querySelector(".pf-push-later").addEventListener("click", dismissPrompt);
      box.querySelector(".pf-push-close").addEventListener("click", dismissPrompt);
      const yesBtn = box.querySelector(".pf-push-yes");
      yesBtn.addEventListener("click", async () => {
        yesBtn.disabled = true;
        yesBtn.textContent = isTl ? "Sinisave..." : "Enabling...";
        const copy = box.querySelector(".pf-push-copy span");
        if (copy) copy.classList.remove("is-error");
        try {
          await pushApi.subscribe();
          box.remove();
        } catch (err) {
          yesBtn.disabled = false;
          yesBtn.textContent = isTl ? "Subukan uli" : "Try again";
          if (copy && err && err.message) {
            copy.textContent = err.message;
            copy.classList.add("is-error");
          }
        }
      });
    }
  };

  window.ProFitAPI = {
    request, busy, validateRealEmail, clearOfflineData, registerServiceWorker,
    syncQueue,
    queue: {
      enqueue: queuePut,
      list: queueList,
      remove: queueRemove,
      clearScope: queueClearScope,
      sync: syncQueue
    },
    drafts,
    lang: {
      get: getStoredLang,
      set: setStoredLang,
      normalize: normalizeLang
    },
    push: pushApi,
    isOffline: () => typeof navigator !== "undefined" && navigator.onLine === false,
    get: (path, options) => request(path, options),
    post: (path, data, options) => request(path, { ...options, method: "POST", body: JSON.stringify(data || {}) }),
    patch: (path, data, options) => request(path, { ...options, method: "PATCH", body: JSON.stringify(data || {}) }),
    del: (path, options) => request(path, { ...options, method: "DELETE" }),
    delete: (path, options) => request(path, { ...options, method: "DELETE" })
  };
})();

/* Installability: register the app-shell worker and hint phone users who open
   the site inside an in-app browser (the green browser bar cannot be hidden
   by page CSS). */
(function () {
  var standaloneQuery = window.matchMedia("(display-mode: standalone)");
  function isStandalone() {
    return standaloneQuery.matches || window.navigator.standalone === true;
  }

  function showHint() {
    if (isStandalone() || !window.matchMedia("(max-width: 768px)").matches) return;
    try {
      if (localStorage.getItem("profit-pwa-hint-dismissed") === "1") return;
    } catch (_) {}

    var style = document.createElement("style");
    style.textContent =
      '.pf-pwa-hint{position:fixed;left:12px;right:12px;bottom:76px;z-index:9998;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:12px;background:var(--card,#111827);border:1px solid var(--border,#334155);color:var(--text,#f8fafc);font:500 12px/1.35 Inter,system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)}' +
      '.pf-pwa-hint button{flex:none;min-height:32px;padding:0 12px;border-radius:9px;border:1px solid var(--border,#334155);background:transparent;color:inherit;font:inherit;cursor:pointer}';
    document.head.appendChild(style);

    var hint = document.createElement("div");
    hint.className = "pf-pwa-hint";
    hint.setAttribute("role", "status");
    hint.innerHTML =
      "<span>For full screen: browser menu → Add to Home screen.</span>" +
      '<button type="button" aria-label="Dismiss">Got it</button>';
    document.body.appendChild(hint);
    hint.querySelector("button").addEventListener("click", function () {
      hint.remove();
      try {
        localStorage.setItem("profit-pwa-hint-dismissed", "1");
      } catch (_) {}
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", showHint);
  } else {
    showHint();
  }
})();

(function () {
  async function loadLiveGcashQr() {
    const imgs = document.querySelectorAll(".pf-gcash-qr-thumb img, .pf-gcash-qr-modal-img");
    if (!imgs.length || !window.ProFitAPI) return;
    try {
      const res = await window.ProFitAPI.get("/gcash-qr/", { silent: true });
      if (!res || !res.image_data) return;
      imgs.forEach(img => { img.src = res.image_data; });
      document.querySelectorAll('a[download="profit-gcash-qr.jpg"]').forEach(a => {
        a.href = res.image_data;
      });
    } catch { /* keep bundled default QR */ }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", loadLiveGcashQr);
  } else {
    loadLiveGcashQr();
  }
})();

// Standard +63 | 9XX XXX XXXX phone input helper shared across all forms.
(function () {
  if (typeof window === "undefined") return;
  const formatLocal = raw => {
    let d = String(raw || "").replace(/\D/g, "");
    if (d.startsWith("63")) d = d.slice(2);
    if (d.startsWith("0")) d = d.slice(1);
    d = d.slice(0, 10);
    if (d.length <= 3) return d;
    if (d.length <= 6) return d.slice(0, 3) + " " + d.slice(3);
    return d.slice(0, 3) + " " + d.slice(3, 6) + " " + d.slice(6);
  };
  const digitsOf = raw => formatLocal(raw).replace(/\D/g, "");
  const toStored = raw => {
    const d = digitsOf(raw);
    return d ? ("+63" + d) : "";
  };
  const isValid = (raw, required = false) => {
    const d = digitsOf(raw);
    if (!d) return !required;
    return d.length === 10;
  };
  const enhance = input => {
    if (!input) return input;
    if (!input.closest(".pf-phone-wrap") && !input.closest(".jn-phone-wrap")) {
      const wrap = document.createElement("div");
      wrap.className = "pf-phone-wrap";
      const prefix = document.createElement("span");
      prefix.className = "pf-phone-prefix";
      prefix.setAttribute("aria-hidden", "true");
      prefix.textContent = "+63";
      input.parentNode.insertBefore(wrap, input);
      wrap.append(prefix, input);
    }
    input.type = "tel";
    input.inputMode = "numeric";
    input.maxLength = 12;
    input.placeholder = "9XX XXX XXXX";
    if (input.value) input.value = formatLocal(input.value);
    if (!input.dataset.pfPhoneBound) {
      input.dataset.pfPhoneBound = "1";
      input.addEventListener("input", () => {
        const raw = input.value;
        const caret = input.selectionStart ?? raw.length;
        const before = raw.slice(0, caret).replace(/\D/g, "").length;
        const formatted = formatLocal(raw);
        if (formatted !== raw) input.value = formatted;
        if (document.activeElement === input && typeof input.setSelectionRange === "function") {
          let pos = 0;
          let seen = 0;
          while (pos < formatted.length && seen < before) {
            if (/\d/.test(formatted[pos])) seen++;
            pos++;
          }
          input.setSelectionRange(pos, pos);
        }
      });
    }
    return input;
  };
  const enhanceAll = (root = document) => {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("#ePhone, #eePhone, #eeEmgPhone, #pfPhone, #pfEmgPhone, #profilePhone, #trPhone, #inpPhone, #obPhone, #obEmgPhone, #gymPhoneInput").forEach(enhance);
  };
  window.ProFitPhone = { formatLocal, digitsOf, toStored, isValid, enhance, enhanceAll };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => enhanceAll(document));
  } else {
    enhanceAll(document);
  }
})();
