/* UI route guard. Demo mode is clearly marked and never represents a server-authenticated session. */
(() => {
  const cfg = window.PROFIT_CONFIG || {};
  const rawSlug = (location.pathname.split("/").pop() || "index").replace(/\.html$/i, "");
  const file = `/${rawSlug.toLowerCase()}`;
  const path = location.pathname.toLowerCase();
  const isTrainerSection = path.includes("/trainer/") || file === "/trainer-portal";
  const isStaffSection = path.includes("/staff/");
  const ownerOnlyPages = new Set([
    "/index",
    "/reports",
    "/subscriptions",
    "/transactions",
    "/trainers",
    "/cashiers",
    "/announcements"
  ]);
  const cashierPages = new Set([
    "/cashier",
    "/payments",
    "/members",
    "/attendance",
    "/settings",
    "/profile"
  ]);
  const adminPages = new Set([...ownerOnlyPages, ...cashierPages]);
  const memberPages = new Set(["/member-home", "/claim"]);
  const dashboardPage = file === "/dashboard";
  const onboardingPage = file === "/onboarding";
  const loginPage = file === "/login";
  const loginTarget = "/login";

  async function performLogout() {
    let pushEndpoint = "";
    if (window.ProFitAPI && window.ProFitAPI.push && typeof window.ProFitAPI.push.unsubscribe === "function") {
      try {
        const res = await window.ProFitAPI.push.unsubscribe();
        pushEndpoint = (res && res.endpoint) || "";
      } catch (e) { }
    }
    try {
      localStorage.removeItem("pp-accent");
      localStorage.removeItem("profit-member-demo-checkins");
      localStorage.removeItem("profit-demo-session");
      localStorage.removeItem("profit-account-v1");
      localStorage.removeItem("profit-offline-user");
      localStorage.removeItem("profit-last-route-v1");
      sessionStorage.removeItem("profit-demo-session");
      sessionStorage.removeItem("profit-verified-session");
      sessionStorage.removeItem("pf-auth-just-logged-in");
      sessionStorage.removeItem("pf-portal-visited");
      sessionStorage.setItem("profit-logged-out", "1");
    } catch (e) { }
    if (window.ProFitAPI && typeof window.ProFitAPI.clearOfflineData === "function") {
      try { await window.ProFitAPI.clearOfflineData(); } catch (e) { }
    }
    if (window.ProFitAPI) {
      try {
        await window.ProFitAPI.post("/auth/logout", { push_endpoint: pushEndpoint });
      } catch (e) {
        /* ignore offline/demo errors so client logout always succeeds */
      }
    }
    location.replace(loginTarget);
  }

  function confirmLogoutDialog() {
    return new Promise(resolve => {
      if (typeof HTMLDialogElement !== "function") {
        resolve(window.confirm("Are you sure you want to log out?"));
        return;
      }
      let dlg = document.getElementById("pfLogoutConfirm");
      if (!dlg) {
        const st = document.createElement("style");
        st.textContent = `
          #pfLogoutConfirm{position:fixed;inset:0;margin:auto;padding:0;width:min(380px,calc(100vw - 24px));height:fit-content;max-height:calc(100dvh - 32px);border-radius:16px;border:1px solid rgba(255,255,255,.14);background:#111320;color:#f6efdc;box-shadow:0 24px 60px rgba(0,0,0,.55);font-family:Inter,system-ui,sans-serif}
          #pfLogoutConfirm::backdrop{background:rgba(5,8,14,.65);backdrop-filter:blur(3px)}
          #pfLogoutConfirm .pf-lo-box{padding:22px;display:grid;gap:12px}
          #pfLogoutConfirm h3{margin:0;font:700 18px/1.2 "Plus Jakarta Sans",Inter,sans-serif}
          #pfLogoutConfirm p{margin:0;font-size:14px;color:#9a9788;line-height:1.5}
          #pfLogoutConfirm .pf-lo-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:6px}
          #pfLogoutConfirm button{height:40px;padding:0 18px;border-radius:999px;font:600 13.5px/1 "Plus Jakarta Sans",Inter,sans-serif;cursor:pointer}
          #pfLogoutConfirm .pf-lo-cancel{border:1px solid rgba(255,255,255,.18);background:transparent;color:#f6efdc}
          #pfLogoutConfirm .pf-lo-ok{border:0;background:#e8b93a;color:#1a1407;font-weight:700}
        `;
        document.head.appendChild(st);
        dlg = document.createElement("dialog");
        dlg.id = "pfLogoutConfirm";
        dlg.setAttribute("aria-labelledby", "pfLogoutTitle");
        dlg.innerHTML = `<div class="pf-lo-box">
          <h3 id="pfLogoutTitle">Log out of ProFit?</h3>
          <p>Are you sure you want to log out? You will be redirected to the sign-in page.</p>
          <div class="pf-lo-actions">
            <button type="button" class="pf-lo-cancel" data-lo-cancel>Cancel</button>
            <button type="button" class="pf-lo-ok" data-lo-confirm>Log out</button>
          </div>
        </div>`;
        document.body.appendChild(dlg);
      }
      const finish = ok => {
        dlg.removeEventListener("cancel", onCancel);
        dlg.removeEventListener("click", onBackdrop);
        if (dlg.open) dlg.close();
        resolve(ok);
      };
      const onCancel = e => { e.preventDefault(); finish(false); };
      const onBackdrop = e => { if (e.target === dlg) finish(false); };
      dlg.querySelector("[data-lo-cancel]").onclick = () => finish(false);
      dlg.querySelector("[data-lo-confirm]").onclick = () => finish(true);
      dlg.addEventListener("cancel", onCancel);
      dlg.addEventListener("click", onBackdrop);
      dlg.showModal();
    });
  }

  let logoutBound = false;
  function bindLogoutOnce() {
    if (logoutBound) return;
    logoutBound = true;
    document.addEventListener("click", async event => {
      const button = event.target.closest("[data-logout]");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      const menu = document.getElementById("accountMenu");
      if (menu) menu.classList.remove("is-open");
      const confirmed = await confirmLogoutDialog();
      if (!confirmed) return;
      button.disabled = true;
      try {
        if (window.ProFitAuth && typeof window.ProFitAuth.logout === "function") {
          await window.ProFitAuth.logout();
        } else {
          await performLogout();
        }
      } catch (error) {
        button.disabled = false;
        alert(error.message || "Unable to sign out. Please retry.");
      }
    }, true);
  }

  bindLogoutOnce();

  let storedUser = (() => {
    try {
      return JSON.parse(
        sessionStorage.getItem("profit-verified-session") ||
        localStorage.getItem("profit-offline-user") ||
        localStorage.getItem("profit-demo-session") ||
        sessionStorage.getItem("profit-demo-session") ||
        "null"
      );
    } catch {
      return null;
    }
  })();

  const explicitlyLoggedOut = (() => {
    try {
      return sessionStorage.getItem("profit-logged-out") === "1";
    } catch {
      return false;
    }
  })();

  const isDemoForced = Boolean(
    (cfg.DEMO_MODE && !cfg.API_BASE_URL) ||
    location.protocol === "file:" ||
    location.search.includes("demo=1")
  );

  if (
    !storedUser &&
    !loginPage &&
    !explicitlyLoggedOut &&
    !location.search.includes("reason=session") &&
    isDemoForced
  ) {
    storedUser = {
      name: isTrainerSection ? "Coach Mika" : "Administrator",
      role: isTrainerSection ? "TRAINER" : "ADMIN",
      demo: true
    };
    try {
      localStorage.setItem("profit-demo-session", JSON.stringify(storedUser));
    } catch { }
  }

  if (isDemoForced) {
    const user = storedUser;
    if (!loginPage && (adminPages.has(file) || memberPages.has(file) || isTrainerSection) && !user) {
      location.replace(file === "/index" ? "/" : `${loginTarget}?reason=session`);
      return;
    }
    const active = user;
    if (active) {
      window.ProFitAuth = {
        user: active,
        role: active.role,
        getUser: () => active,
        logout: performLogout
      };
    }
    document.addEventListener("DOMContentLoaded", () => {
      if (active) {
        document.querySelectorAll("[data-user-name]").forEach(el => {
          el.textContent = active.name || "Account";
        });
      }
      document.documentElement.classList.remove("auth-checking");
    });
    return;
  }

  const isAdmin = (adminPages.has(file) || isStaffSection) && !isTrainerSection;
  const isMember = memberPages.has(file);
  const isTrainer = isTrainerSection;
  if (!loginPage && !onboardingPage && !dashboardPage && !isAdmin && !isMember && !isTrainer) return;

  const isCashierRole = r => String(r || "").toUpperCase() === "CASHIER";
  const isOwnerRole = r => ["ADMIN", "OWNER"].includes(String(r || "").toUpperCase());
  const isStaffRole = r => isOwnerRole(r) || isCashierRole(r);
  const homeForRole = () => "/dashboard";
  const LAST_ROUTE_KEY = "profit-last-route-v1";
  const EXCLUDE_ROUTE_RE = /^\/(?:$|welcome|login|join|forgot|faq|terms|privacy|onboarding|claim|offline)(?:\.html)?(?:[?#]|$)/i;

  const normalizeRouteForSave = (explicitUrl) => {
    try {
      const target = explicitUrl ? new URL(explicitUrl, location.origin) : location;
      let p = (target.pathname || "/").replace(/\.html$/i, "");
      if (!p) p = "/";
      if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
      if (p === "/index" || p === "/cashier" || p === "/member-home" || p === "/trainer/index" || p === "/trainer-portal") {
        p = "/dashboard";
      }
      const route = `${p}${target.search || ""}${target.hash || ""}`;
      if (EXCLUDE_ROUTE_RE.test(route)) return "";
      return route;
    } catch (_) {
      return "";
    }
  };

  const roleAllowsRoute = (role, route) => {
    const r = String(role || "").toUpperCase();
    const pathOnly = String(route || "").split(/[?#]/)[0].toLowerCase();
    if (!pathOnly || !pathOnly.startsWith("/") || EXCLUDE_ROUTE_RE.test(pathOnly)) return false;
    if (pathOnly === "/dashboard" || pathOnly === "/profile") return true;
    if (pathOnly.startsWith("/trainer/")) return r === "TRAINER";
    if (/^\/(reports|trainers|cashiers|announcements)$/.test(pathOnly)) return isOwnerRole(r);
    if (/^\/(payments|members|attendance|settings|notifications)$/.test(pathOnly)) return isStaffRole(r);
    if (/^\/(finance|membership)\//.test(pathOnly)) return isStaffRole(r);
    return false;
  };

  const saveLastRouteForUser = (user, explicitUrl) => {
    const route = normalizeRouteForSave(explicitUrl);
    if (!route || !user) return;
    const role = String(user.role || "").toUpperCase();
    if (!roleAllowsRoute(role, route)) return;
    const scope = String(user.id || user.email || user.username || role || "").toLowerCase();
    try {
      localStorage.setItem(LAST_ROUTE_KEY, JSON.stringify({ scope, role, route, savedAt: Date.now() }));
    } catch (_) {}
  };

  const getSavedResumeRoute = (user) => {
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_ROUTE_KEY) || "null");
      if (!saved || !saved.route) return "";
      const role = String((user && user.role) || saved.role || "").toUpperCase();
      const scope = String((user && (user.id || user.email || user.username)) || "").toLowerCase();
      if (scope && saved.scope && saved.scope !== scope) return "";
      if (!roleAllowsRoute(role, saved.route)) return "";
      return saved.route;
    } catch (_) {
      return "";
    }
  };

  const installRouteTracker = (user) => {
    saveLastRouteForUser(user);
    try { sessionStorage.setItem("pf-portal-visited", "1"); } catch (_) {}
    if (window.__pfRouteTrackerInstalled) return;
    window.__pfRouteTrackerInstalled = true;
    const activeUser = () => (window.ProFitAuth && window.ProFitAuth.user) || user;
    window.addEventListener("hashchange", () => saveLastRouteForUser(activeUser()));
    window.addEventListener("popstate", () => saveLastRouteForUser(activeUser()));
    window.addEventListener("pagehide", () => saveLastRouteForUser(activeUser()));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveLastRouteForUser(activeUser());
    });
    const wrapHistory = (fnName) => {
      const orig = history[fnName];
      if (typeof orig !== "function") return;
      history[fnName] = function (stateObj, title, url) {
        const res = orig.apply(this, arguments);
        saveLastRouteForUser(activeUser(), url);
        return res;
      };
    };
    wrapHistory("replaceState");
    wrapHistory("pushState");
  };

  const maybeRestoreSavedRoute = (user) => {
    try {
      if (sessionStorage.getItem("pf-portal-visited") === "1") return false;
      const onBareDash = normalizeRouteForSave() === "/dashboard" && !location.hash && !location.search;
      if (!onBareDash) return false;
      const ref = document.referrer || "";
      let isAppEntry = !ref;
      if (ref) {
        try {
          const u = new URL(ref);
          const rp = u.pathname.toLowerCase();
          if (u.origin !== location.origin || /^\/(?:$|welcome|login|join|forgot)(?:\.html)?$/i.test(rp)) {
            isAppEntry = true;
          }
        } catch (_) {}
      }
      if (!isAppEntry) return false;
      const dest = getSavedResumeRoute(user);
      if (dest && dest !== "/dashboard") {
        sessionStorage.setItem("pf-portal-visited", "1");
        location.replace(dest);
        return true;
      }
    } catch (_) {}
    return false;
  };

  const maybeRefreshSessionCookie = () => {
    if (!window.ProFitAPI || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    try {
      const last = Number(localStorage.getItem("profit-session-refreshed-at") || 0);
      const sixHours = 6 * 60 * 60 * 1000;
      if (Date.now() - last < sixHours) return;
      window.ProFitAPI.request("/auth/refresh/", {
        method: "POST",
        body: "{}",
        silent: true,
        skipQueue: true
      }).then(res => {
        try {
          localStorage.setItem("profit-session-refreshed-at", String(Date.now()));
          if (res && res.user) {
            sessionStorage.setItem("profit-verified-session", JSON.stringify(res.user));
            localStorage.setItem("profit-offline-user", JSON.stringify(res.user));
          }
        } catch (_) {}
      }).catch(() => {});
    } catch (_) {}
  };

  if (!storedUser && !loginPage) {
    document.documentElement.classList.add("auth-pending");
  }

  if (storedUser && !loginPage) {
    window.ProFitAuth = {
      user: storedUser,
      role: storedUser.role,
      getUser: () => storedUser,
      logout: performLogout
    };
  }

  document.addEventListener("DOMContentLoaded", async () => {
    try {
      const payload = await window.ProFitAPI.get("/auth/session");
      const user = payload.user;
      const role = String(user?.role || "").toUpperCase();
      if (!user || (!isStaffRole(role) && role !== "MEMBER" && role !== "TRAINER")) {
        throw new Error("No active session.");
      }
      try {
        sessionStorage.removeItem("profit-logged-out");
        sessionStorage.setItem("profit-verified-session", JSON.stringify(user));
      } catch { }
      if (loginPage) {
        if (user.requires_first_login_gate) {
          document.documentElement.classList.remove("auth-checking", "auth-pending");
          window.ProFitAuth = {
            user,
            role,
            getUser: () => user,
            logout: performLogout
          };
          window.dispatchEvent(new CustomEvent("profit-auth-ready", { detail: { user, role } }));
          return;
        }
        if ((role === "MEMBER" || role === "CASHIER" || role === "TRAINER") && user.onboarding_completed === false) {
          location.replace("/onboarding");
          return;
        }
        location.replace(getSavedResumeRoute(user) || homeForRole(role));
        return;
      }
      if (onboardingPage && isOwnerRole(role)) {
        location.replace("/dashboard");
        return;
      }
      const portalAttr = String(document.body?.dataset?.portal || "").toLowerCase();
      const pageAttr = String(document.body?.dataset?.page || "").toLowerCase();
      const pageIsTrainer = isTrainer || portalAttr === "trainer";
      const pageIsCashierDash = file === "/cashier" || pageAttr === "cashier";
      const pageIsMemberDash = isMember || pageAttr === "member-home" || Boolean(document.body?.classList?.contains("member-home"));
      const pageIsOwnerDash = file === "/index" || (dashboardPage && !pageIsTrainer && !pageIsCashierDash && !pageIsMemberDash);
      const pageIsOwnerOnly = !pageIsTrainer && (pageIsOwnerDash || ownerOnlyPages.has(file));
      const pageIsStaffShared = !pageIsTrainer && !pageIsMemberDash && !pageIsCashierDash && !pageIsOwnerOnly && isAdmin;

      const redirectHomeSafely = () => {
        const dest = homeForRole(role);
        if (location.pathname.toLowerCase() === dest.toLowerCase()) {
          document.documentElement.classList.remove("auth-checking", "auth-pending");
          return;
        }
        location.replace(dest);
      };

      if (pageIsTrainer && role !== "TRAINER") {
        redirectHomeSafely();
        return;
      }
      if (pageIsMemberDash && role !== "MEMBER") {
        redirectHomeSafely();
        return;
      }
      if (pageIsCashierDash && !isCashierRole(role)) {
        redirectHomeSafely();
        return;
      }
      if (pageIsOwnerOnly && !isOwnerRole(role)) {
        redirectHomeSafely();
        return;
      }
      if (pageIsStaffShared && !isStaffRole(role)) {
        redirectHomeSafely();
        return;
      }
      if (user.must_change_password && pageIsTrainer && file !== "/settings") {
        location.replace("/trainer/settings?force_password_change=1");
        return;
      }
      if (maybeRestoreSavedRoute(user)) {
        return;
      }
      installRouteTracker(user);
      maybeRefreshSessionCookie();
      document.documentElement.classList.remove("auth-checking", "auth-pending");
      window.ProFitAuth = {
        user,
        role,
        getUser: () => user,
        logout: performLogout
      };
      document.querySelectorAll("[data-user-name]").forEach(el => {
        const displayName = (user.name || "").trim();
        if (displayName) {
          el.textContent = displayName;
        } else {
          el.innerHTML = `<a href="${isTrainer ? "/trainer/profile" : "/profile"}" style="color:inherit;text-decoration:underline">Name not set</a>`;
        }
      });
      window.dispatchEvent(new CustomEvent("profit-auth-ready", { detail: { user, role } }));
      setTimeout(() => {
        if (window.ProFitAPI && window.ProFitAPI.push && typeof window.ProFitAPI.push.maybePromptAfterLogin === "function") {
          window.ProFitAPI.push.maybePromptAfterLogin();
        }
      }, 1400);
    } catch (error) {
      const isAuthFailure = error && (error.status === 401 || error.status === 403);
      if (isAuthFailure) {
        try {
          sessionStorage.removeItem("profit-verified-session");
          localStorage.removeItem("profit-offline-user");
          localStorage.removeItem("profit-demo-session");
          sessionStorage.removeItem("profit-demo-session");
        } catch { }
        if (window.ProFitAPI && typeof window.ProFitAPI.clearOfflineData === "function") {
          try { await window.ProFitAPI.clearOfflineData(); } catch { }
        }
      }
      if (storedUser && !isAuthFailure) {
        if (maybeRestoreSavedRoute(storedUser)) {
          return;
        }
        installRouteTracker(storedUser);
        document.documentElement.classList.remove("auth-checking", "auth-pending");
        window.ProFitAuth = {
          user: storedUser,
          role: storedUser.role,
          getUser: () => storedUser,
          logout: performLogout
        };
        document.querySelectorAll("[data-user-name]").forEach(el => {
          el.textContent = storedUser.name || "Account";
        });
        window.dispatchEvent(new CustomEvent("profit-auth-ready", { detail: { user: storedUser, role: storedUser.role, offline: true } }));
        return;
      }
      if (loginPage) document.documentElement.classList.remove("auth-checking", "auth-pending");
      else location.replace(`${loginTarget}?reason=session`);
      window.dispatchEvent(new CustomEvent("profit-auth-error", { detail: error }));
    }
  });
})();
