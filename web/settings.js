// Settings page: clean grouped toggles, font size, and Owner-only live membership plan prices.
(() => {
  const $ = id => document.getElementById(id);
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
    remove: k => { try { localStorage.removeItem(k); } catch { /* ignore */ } }
  };

  const notice = $("settingsNotice");
  let noticeTimer = 0;
  let noticeHideTimer = 0;
  const hideNotice = () => {
    if (!notice || notice.hidden) return;
    clearTimeout(noticeTimer);
    clearTimeout(noticeHideTimer);
    notice.classList.add("is-leaving");
    noticeHideTimer = setTimeout(() => {
      notice.hidden = true;
      notice.classList.remove("is-leaving");
    }, 210);
  };
  const scheduleNoticeHide = ms => {
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(hideNotice, ms);
  };
  notice?.addEventListener("mouseenter", () => clearTimeout(noticeTimer));
  notice?.addEventListener("mouseleave", () => {
    if (notice && !notice.hidden && !notice.classList.contains("is-leaving")) {
      scheduleNoticeHide(2400);
    }
  });
  const flash = (msg, isErr) => {
    if (!notice) return;
    clearTimeout(noticeTimer);
    clearTimeout(noticeHideTimer);
    notice.classList.remove("is-leaving");
    notice.classList.toggle("error", !!isErr);
    notice.setAttribute("role", isErr ? "alert" : "status");
    notice.innerHTML = "";

    const ico = document.createElement("span");
    ico.className = "st-notice-ico";
    ico.setAttribute("aria-hidden", "true");
    ico.innerHTML = isErr
      ? '<i class="fa-solid fa-circle-exclamation"></i>'
      : '<i class="fa-solid fa-circle-check"></i>';

    const copy = document.createElement("span");
    copy.className = "st-notice-msg";
    copy.textContent = msg;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "st-notice-close";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    closeBtn.innerHTML = "&times;";
    closeBtn.addEventListener("click", hideNotice);

    notice.append(ico, copy, closeBtn);
    notice.hidden = false;
    notice.style.animation = "none";
    void notice.offsetWidth;
    notice.style.animation = "";
    scheduleNoticeHide(isErr ? 5500 : 4200);
  };

  // ---- Dark Mode toggle ----
  const darkInput = $("prefDark");
  const syncDarkUI = () => {
    if (darkInput) darkInput.checked = document.body.classList.contains("dark");
  };
  syncDarkUI();
  darkInput?.addEventListener("change", () => {
    const wantDark = darkInput.checked;
    if (document.body.classList.contains("dark") !== wantDark) {
      $("themeToggle")?.click();
    } else {
      store.set("theme", wantDark ? "dark" : "light");
      if (!wantDark) store.set("pf-staff-explicit-light", "1");
      else store.remove("pf-staff-explicit-light");
    }
  });
  window.addEventListener("profit:theme-changed", syncDarkUI);

  // ---- Push Notifications toggle ----
  const pushInput = $("prefPush");
  const pushHint = $("prefPushHint");
  const pushTestBtn = $("prefPushTestBtn");
  if (pushInput && window.ProFitAPI?.push) {
    const pushApi = window.ProFitAPI.push;
    const syncPush = async () => {
      if (!pushApi.isSupported()) {
        pushInput.disabled = true;
        if (pushTestBtn) pushTestBtn.hidden = true;
        if (pushHint) pushHint.textContent = "Push notifications require HTTPS (or localhost) and an installed/supported browser.";
        return;
      }
      try {
        const cfg = await pushApi.getConfig();
        if (!cfg || !cfg.enabled) {
          pushInput.disabled = true;
          if (pushTestBtn) pushTestBtn.hidden = true;
          if (pushHint) pushHint.textContent = "Server VAPID keys not set yet (run generate_vapid_keys & migrate).";
          return;
        }
        const sub = await pushApi.getSubscription();
        pushInput.checked = Boolean(sub && cfg.subscribed);
        if (pushTestBtn) pushTestBtn.hidden = !pushInput.checked;
        if (pushApi.permission() === "denied") {
          if (pushHint) pushHint.textContent = "Blocked in browser settings. Allow notifications in site settings.";
        } else {
          if (pushHint) pushHint.textContent = pushInput.checked
            ? "Active on this device (payments, expiry, announcements & schedule updates)."
            : "Receive app alerts on this device even when ProFit is closed";
        }
      } catch { /* ignore offline config lookup */ }
    };
    syncPush();
    window.addEventListener("profit-auth-ready", syncPush);
    pushInput.addEventListener("change", async () => {
      pushInput.disabled = true;
      try {
        if (pushInput.checked) {
          await pushApi.subscribe();
          flash("Push notifications enabled on this device.", false);
        } else {
          await pushApi.unsubscribe();
          flash("Push notifications turned off for this device.", false);
        }
      } catch (err) {
        pushInput.checked = !pushInput.checked;
        flash(err?.message || "Could not update push notifications.", true);
      } finally {
        pushInput.disabled = false;
        syncPush();
      }
    });
    pushTestBtn?.addEventListener("click", async () => {
      pushTestBtn.disabled = true;
      flash("Sending test alert in 3 seconds — minimize or switch out of ProFit now to see it at the top!", false);
      try {
        const res = await pushApi.sendTest(3);
        flash(res?.detail || "Test notification sent!", false);
      } catch (err) {
        flash(err?.message || "Could not send test notification.", true);
      } finally {
        pushTestBtn.disabled = false;
      }
    });
  }

  // ---- Language stays English ----

  // ---- Unread Badge toggle ----
  const badgeInput = $("prefBadge");
  if (badgeInput) {
    badgeInput.checked = store.get("pref-badge") !== "off";
    badgeInput.addEventListener("change", () => {
      const on = badgeInput.checked;
      store.set("pref-badge", on ? "on" : "off");
      document.body.classList.toggle("hide-notif-badge", !on);
    });
  }

  // ---- Font Size selector (functional across all Staff pages) ----
  const FONT_SCALE = { sm: "13.5px", md: "15px", lg: "16.5px" };
  const applyFontSize = size => {
    const key = FONT_SCALE[size] ? size : "md";
    document.documentElement.dataset.fontSize = key;
    document.documentElement.style.fontSize = FONT_SCALE[key];
    store.set("pf-font-size", key);
    document.querySelectorAll("[data-font-size]").forEach(btn => {
      const on = btn.dataset.fontSize === key;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
    });
  };
  applyFontSize(store.get("pf-font-size") || "md");
  document.querySelectorAll("[data-font-size]").forEach(btn => {
    btn.addEventListener("click", () => applyFontSize(btn.dataset.fontSize));
  });

  // ---- Help & Support full-screen menu/detail view (Staff Settings) ----
  const stShell = document.querySelector(".st-shell");
  const helpView = $("stHelpView");
  const helpBack = $("stHelpBack");
  const helpClose = $("stHelpClose");
  const helpTitleText = $("stHelpTitleText");
  const selectHelpPane = (key) => {
    helpView?.querySelectorAll("[data-help-pane]").forEach(p => {
      p.hidden = p.dataset.helpPane !== key;
    });
  };
  const resetHelpDetail = () => {
    helpView?.classList.remove("is-detail");
    if (helpBack) helpBack.hidden = true;
    if (helpTitleText) helpTitleText.textContent = "Help & Support";
  };
  const openHelp = () => {
    resetHelpDetail();
    if (stShell) stShell.hidden = true;
    if (helpView) helpView.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const closeHelp = () => {
    resetHelpDetail();
    if (helpView) helpView.hidden = true;
    if (stShell) stShell.hidden = false;
  };
  $("stHelpBtn")?.addEventListener("click", openHelp);
  helpClose?.addEventListener("click", closeHelp);
  helpBack?.addEventListener("click", resetHelpDetail);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && helpView && !helpView.hidden) {
      if (helpView.classList.contains("is-detail")) resetHelpDetail();
      else closeHelp();
    }
  });
  helpView?.querySelectorAll("[data-help-open]").forEach(btn => {
    btn.addEventListener("click", () => {
      selectHelpPane(btn.dataset.helpOpen);
      helpView.classList.add("is-detail");
      if (helpBack) helpBack.hidden = false;
      if (helpTitleText) helpTitleText.textContent = btn.dataset.helpTitle || "Help & Support";
    });
  });

  // ---- Change password shortcut ----
  $("stChangePwBtn")?.addEventListener("click", () => {
    if (window.PFChangePassword && typeof window.PFChangePassword.open === "function") {
      window.PFChangePassword.open();
    } else if (typeof window.openChangePasswordModal === "function") {
      window.openChangePasswordModal();
    } else {
      document.querySelector("[data-cp-item], [data-change-password]")?.click();
    }
  });

  // ---- Owner-only Subscription Prices & Edit Gym Profile ----
  const pricesToggle = $("stPricesToggle");
  const pricesDrawer = $("planPricesDrawer");
  const pricesForm = $("planPricesForm");
  const saveBtn = $("savePlanPricesBtn");

  const gymToggle = $("stGymToggle");
  const gymDrawer = $("gymProfileDrawer");
  const gymForm = $("gymProfileForm");
  const saveGymBtn = $("saveGymProfileBtn");

  const qrToggle = $("stQrToggle");
  const qrDrawer = $("gcashQrDrawer");
  const qrForm = $("gcashQrForm");
  const qrFile = $("stQrFile");
  const qrPreview = $("stQrPreview");
  const qrSub = $("stQrSub");
  const saveQrBtn = $("saveQrBtn");
  const resetQrBtn = $("resetQrBtn");

  const isOwnerRole = () => {
    const r = String(window.ProFitAuth?.role || window.ProFitAuth?.user?.role || "").toUpperCase();
    if (r) return r === "OWNER" || r === "ADMIN";
    try {
      const raw = sessionStorage.getItem("profit-verified-session")
        || sessionStorage.getItem("profit-demo-session")
        || localStorage.getItem("profit-demo-session");
      const parsed = raw ? JSON.parse(raw) : null;
      const sr = String(parsed?.role || "").toUpperCase();
      return sr === "OWNER" || sr === "ADMIN";
    } catch {
      return false;
    }
  };

  const wireDrawer = (btn, drawer) => {
    if (!btn || !drawer) return;
    btn.addEventListener("click", () => {
      const open = drawer.hidden;
      drawer.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    });
  };
  // Subscription Prices uses the exact same in-page view as Help & Support (keeps sidebar & top bar)
  const openPricesView = () => {
    if (!pricesDrawer) return;
    if (stShell && stShell.parentElement && pricesDrawer.parentElement !== stShell.parentElement) {
      stShell.parentElement.appendChild(pricesDrawer);
    }
    if (helpView) helpView.hidden = true;
    const archView = $("stArchiveView");
    if (archView) archView.hidden = true;
    if (stShell) stShell.hidden = true;
    pricesDrawer.hidden = false;
    pricesToggle?.setAttribute("aria-expanded", "true");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const closePricesView = () => {
    if (!pricesDrawer) return;
    pricesDrawer.hidden = true;
    pricesToggle?.setAttribute("aria-expanded", "false");
    if (stShell) stShell.hidden = false;
  };
  pricesToggle?.addEventListener("click", openPricesView);
  $("stPricesClose")?.addEventListener("click", closePricesView);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && pricesDrawer && !pricesDrawer.hidden) closePricesView();
  });
  wireDrawer(gymToggle, gymDrawer);
  wireDrawer(qrToggle, qrDrawer);

  const revealOwnerControls = () => {
    if (pricesToggle) pricesToggle.hidden = false;
    if (gymToggle) gymToggle.hidden = false;
    if (qrToggle) qrToggle.hidden = false;
  };

  const paintAddonInputs = addons => {
    if (!addons) return;
    const setA = (id, key) => {
      const el = $(id);
      if (el && addons[key] && addons[key].price != null) el.value = String(addons[key].price);
    };
    const setSA = (id, key) => {
      const el = $(id);
      if (el && addons[key]) el.value = addons[key].student_price != null ? String(addons[key].student_price) : "";
    };
    setA("addonRegFee", "registration_fee");
    setA("addonCoachSess", "coaching_session");
    setA("addonCoachMo", "coaching_monthly");
    setA("addonBoxSess", "boxing_session");
    setA("addonBox10", "boxing_10");
    setA("addonTreadmill", "treadmill_monthly");
    setSA("studentAddonRegFee", "registration_fee");
    setSA("studentAddonCoachSess", "coaching_session");
    setSA("studentAddonCoachMo", "coaching_monthly");
    setSA("studentAddonBoxSess", "boxing_session");
    setSA("studentAddonBox10", "boxing_10");
    setSA("studentAddonTreadmill", "treadmill_monthly");
  };

  const paintPlanInputs = plans => {
    if (!plans) return;
    const setVal = (id, key) => {
      const el = $(id);
      if (el && plans[key]) el.value = String(plans[key].price ?? "");
    };
    const setStudentVal = (id, key) => {
      const el = $(id);
      if (el && plans[key]) el.value = plans[key].student_price != null ? String(plans[key].student_price) : "";
    };
    setVal("priceDaily", "daily");
    setVal("priceMonthly", "monthly");
    setVal("priceQuarterly", "quarterly");
    setVal("priceAnnual", "annual");
    setStudentVal("studentPriceDaily", "daily");
    setStudentVal("studentPriceMonthly", "monthly");
    setStudentVal("studentPriceQuarterly", "quarterly");
    setStudentVal("studentPriceAnnual", "annual");
    const sub = $("stPricesSub");
    if (sub && plans.daily && plans.monthly && plans.quarterly && plans.annual) {
      sub.classList.remove("st-skel");
      const fmtP = n => "₱" + Number(n).toLocaleString("en-PH");
      sub.textContent = `Day ${fmtP(plans.daily.price)} · Monthly ${fmtP(plans.monthly.price)} · Quarterly ${fmtP(plans.quarterly.price)} · Annual ${fmtP(plans.annual.price)}`;
    }
    updatePriceSavings();
  };

  const updatePriceSavings = () => {
    const el = $("stPriceSavings");
    if (!el) return;
    const m = parseInt($("priceMonthly")?.value || "0", 10);
    const q = parseInt($("priceQuarterly")?.value || "0", 10);
    const save = 3 * m - q;
    el.textContent = save > 0
      ? `Quarterly saves members ₱${save.toLocaleString("en-PH")} compared with paying monthly. Saving updates prices across all pages.`
      : "Saving updates membership prices across the landing page, enrollment, cashier desk, and payments.";
  };
  ["priceMonthly", "priceQuarterly"].forEach(id => $(id)?.addEventListener("input", updatePriceSavings));

  const broadcastPlanUpdate = plans => {
    if (!plans) return;
    store.set("profit-plan-prices-v1", JSON.stringify(plans));
    if (window.PLANS) {
      ["daily", "monthly", "quarterly", "annual"].forEach(k => {
        if (window.PLANS[k] && plans[k]) window.PLANS[k].price = Number(plans[k].price);
      });
      window.dispatchEvent(new CustomEvent("profit:plans-updated", { detail: window.PLANS }));
    }
  };

  let ownerPlansLoaded = false;
  let pendingQrData = "";
  const paintQrState = (imageData, isCustom) => {
    if (qrPreview) qrPreview.src = imageData || "img/gcash-qr.jpg";
    if (qrSub) qrSub.textContent = isCustom ? "Custom QR photo active" : "Default QR code";
    if (resetQrBtn) resetQrBtn.hidden = !isCustom;
  };

  async function initOwnerQr() {
    if (!isOwnerRole() || !qrToggle) return;
    try {
      const res = await window.ProFitAPI.get("/staff/gcash-qr/", { silent: true });
      if (res) paintQrState(res.image_data || "", !!res.is_custom);
    } catch { /* keep default preview */ }
  }

  qrFile?.addEventListener("change", () => {
    const file = qrFile.files && qrFile.files[0];
    pendingQrData = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      flash("Please pick a PNG, JPG, or WebP QR image.", true);
      qrFile.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      if (result.length > 1_350_000) {
        flash("That QR photo is too large. Please pick an image under 900 KB.", true);
        qrFile.value = "";
        return;
      }
      pendingQrData = result;
      if (qrPreview) qrPreview.src = result;
    };
    reader.onerror = () => flash("Could not read that image file.", true);
    reader.readAsDataURL(file);
  });

  qrForm?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!pendingQrData) {
      flash("Choose a new QR photo first.", true);
      return;
    }
    if (saveQrBtn) {
      saveQrBtn.disabled = true;
      saveQrBtn.textContent = "Saving...";
    }
    try {
      const res = await window.ProFitAPI.patch("/staff/gcash-qr/", { image_data: pendingQrData });
      paintQrState(res?.image_data || pendingQrData, true);
      pendingQrData = "";
      if (qrFile) qrFile.value = "";
      flash("GCash QR photo updated across the portal.", false);
    } catch (err) {
      flash(err?.message || "Could not save the GCash QR photo.", true);
    } finally {
      if (saveQrBtn) {
        saveQrBtn.disabled = false;
        saveQrBtn.textContent = "Save QR photo";
      }
    }
  });

  resetQrBtn?.addEventListener("click", async () => {
    resetQrBtn.disabled = true;
    try {
      await window.ProFitAPI.request("/staff/gcash-qr/", { method: "DELETE" });
      pendingQrData = "";
      if (qrFile) qrFile.value = "";
      paintQrState("", false);
      flash("GCash QR photo reset to the default.", false);
    } catch (err) {
      flash(err?.message || "Could not reset the GCash QR photo.", true);
    } finally {
      resetQrBtn.disabled = false;
    }
  });

  async function initOwnerControls() {
    if (!isOwnerRole()) return;
    revealOwnerControls();
    initOwnerQr();
    if (window.PLANS) paintPlanInputs(window.PLANS);
    if (ownerPlansLoaded) return;
    ownerPlansLoaded = true;
    try {
      const res = await window.ProFitAPI.get("/staff/plans/", { silent: true });
      if (res && res.plans) {
        revealOwnerControls();
        paintPlanInputs(res.plans);
        if (res.addons) paintAddonInputs(res.addons);
        broadcastPlanUpdate(res.plans);
      }
    } catch {
      ownerPlansLoaded = false;
      // Fallback to public read if local DB is not yet migrated or in demo mode
      try {
        const pub = await window.ProFitAPI.get("/plans/", { silent: true });
        if (pub && pub.plans) paintPlanInputs(pub.plans);
      } catch { /* keep cached/default values */ }
    }
  }

  pricesForm?.addEventListener("submit", async e => {
    e.preventDefault();
    const payload = {
      daily: parseInt($("priceDaily")?.value || "", 10),
      monthly: parseInt($("priceMonthly")?.value || "", 10),
      quarterly: parseInt($("priceQuarterly")?.value || "", 10),
      annual: parseInt($("priceAnnual")?.value || "", 10),
    };
    const readOpt = id => {
      const raw = ($(id)?.value || "").trim();
      if (!raw) return null;
      return parseInt(raw, 10);
    };
    const studentPayload = {
      daily: readOpt("studentPriceDaily"),
      monthly: readOpt("studentPriceMonthly"),
      quarterly: readOpt("studentPriceQuarterly"),
      annual: readOpt("studentPriceAnnual"),
    };
    if (Object.values(payload).some(v => !Number.isFinite(v) || v < 1 || v > 500000)) {
      flash("Enter valid whole-peso amounts between 1 and 500,000.", true);
      return;
    }
    const addonsPayload = {
      registration_fee: readOpt("addonRegFee"),
      coaching_session: readOpt("addonCoachSess"),
      coaching_monthly: readOpt("addonCoachMo"),
      boxing_session: readOpt("addonBoxSess"),
      boxing_10: readOpt("addonBox10"),
      treadmill_monthly: readOpt("addonTreadmill"),
    };
    const studentAddonsPayload = {
      registration_fee: readOpt("studentAddonRegFee"),
      coaching_session: readOpt("studentAddonCoachSess"),
      coaching_monthly: readOpt("studentAddonCoachMo"),
      boxing_session: readOpt("studentAddonBoxSess"),
      boxing_10: readOpt("studentAddonBox10"),
      treadmill_monthly: readOpt("studentAddonTreadmill"),
    };
    if (Object.values(studentPayload).some(v => v !== null && (!Number.isFinite(v) || v < 1 || v > 500000))
      || Object.values(studentAddonsPayload).some(v => v !== null && (!Number.isFinite(v) || v < 1 || v > 500000))) {
      flash("Student prices must be blank or whole-peso amounts between 1 and 500,000.", true);
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }
    try {
      const res = await window.ProFitAPI.patch("/staff/plans/", { plans: payload, student_prices: studentPayload, addons: addonsPayload, student_addons: studentAddonsPayload });
      if (res && res.plans) {
        paintPlanInputs(res.plans);
        if (res.addons) {
          paintAddonInputs(res.addons);
          try { localStorage.setItem("profit-addon-prices-v1", JSON.stringify(res.addons)); } catch { /* ignore */ }
        }
        broadcastPlanUpdate(res.plans);
      }
      flash("Subscription prices saved and updated across all pages.", false);
    } catch (err) {
      flash(err?.message || "Could not save subscription prices.", true);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Save subscription prices";
      }
    }
  });

  // ---- Gym Profile form ----
  const DEFAULT_GYM = {
    name: "Functional Fitness Gym",
    tagline: "FUNCTIONAL FITNESS",
    phone: "0906 053 6064",
    address: "Luksuhin - Mangas Rd, Alfonso, 4123 Cavite",
    opens: "07:00",
    closes: "21:00",
  };
  const updateOpenPill = (opens, closes) => {
    const pill = $("stGymOpenPill");
    if (!pill) return;
    const toMins = v => { const [h, m] = String(v || "07:00").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
    const now = new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    const isOpen = cur >= toMins(opens) && cur < toMins(closes);
    pill.textContent = isOpen ? "Open now" : "Closed now";
    pill.classList.toggle("is-closed", !isOpen);
  };
  const loadGymProfile = () => {
    let saved = {};
    try { saved = JSON.parse(store.get("profit-gym-profile") || "null") || {}; } catch { saved = {}; }
    const g = { ...DEFAULT_GYM, ...saved };
    if ($("gymNameInput")) $("gymNameInput").value = g.name || "";
    if ($("gymTaglineInput")) $("gymTaglineInput").value = g.tagline || "";
    if ($("gymPhoneInput")) $("gymPhoneInput").value = g.phone || "";
    if ($("gymAddressInput")) $("gymAddressInput").value = g.address || "";
    if ($("gymOpensInput")) $("gymOpensInput").value = g.opens || "07:00";
    if ($("gymClosesInput")) $("gymClosesInput").value = g.closes || "21:00";
    if ($("stGymSub")) $("stGymSub").textContent = g.name || "Functional Fitness Gym";
    updateOpenPill(g.opens || "07:00", g.closes || "21:00");
  };
  loadGymProfile();

  gymForm?.addEventListener("submit", e => {
    e.preventDefault();
    const name = ($("gymNameInput")?.value || "").trim();
    const tagline = ($("gymTaglineInput")?.value || "").trim() || "FUNCTIONAL FITNESS";
    const phone = ($("gymPhoneInput")?.value || "").trim();
    const address = ($("gymAddressInput")?.value || "").trim();
    const opens = ($("gymOpensInput")?.value || "07:00").trim();
    const closes = ($("gymClosesInput")?.value || "21:00").trim();
    if (!name) {
      flash("Enter a gym name.", true);
      return;
    }
    if (saveGymBtn) {
      saveGymBtn.disabled = true;
      saveGymBtn.textContent = "Saving...";
    }
    try {
      let existing = {};
      try { existing = JSON.parse(store.get("profit-gym-profile") || "null") || {}; } catch { existing = {}; }
      const updated = { ...existing, name, tagline, phone, address, opens, closes };
      store.set("profit-gym-profile", JSON.stringify(updated));
      document.querySelectorAll("[data-gym-name]").forEach(el => { el.textContent = name; });
      if ($("stGymSub")) $("stGymSub").textContent = name;
      updateOpenPill(opens, closes);
      const foot = document.querySelector(".st-foot");
      if (foot) foot.textContent = `ProFit · ${name}`;
      const sideTag = document.querySelector(".sidebar .headertxt small");
      if (sideTag) sideTag.textContent = tagline;
      flash("Gym profile saved.", false);
    } finally {
      if (saveGymBtn) {
        saveGymBtn.disabled = false;
        saveGymBtn.textContent = "Save gym profile";
      }
    }
  });

  // ---- Custom Add-ons & Coaching Rates (ServiceRate CRUD, Owner only) ----
  const csList = $("customServicesList");
  const csForm = $("customServiceForm");
  const escCs = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function loadCustomServices() {
    if (!csList || !isOwnerRole()) return;
    try {
      const res = await window.ProFitAPI.get("/staff/services/?include_archived=1", { silent: true });
      const items = Array.isArray(res?.items) ? res.items : [];
      if (!items.length) {
        csList.innerHTML = `<small style="color:var(--muted,#94a3b8);">No custom add-ons yet. Add one below (e.g. Muay Thai Gear, Locker Fee, Nutrition Plan).</small>`;
        return;
      }
      csList.innerHTML = items.map(s => `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:10px;border:1px solid var(--border,rgba(255,255,255,.1));background:rgba(255,255,255,.02);opacity:${s.is_active ? "1" : ".58"};">
        <div style="min-width:0;">
          <strong style="font-size:13px;">${escCs(s.name)}</strong>
          <small style="display:block;font-size:11.5px;color:var(--muted,#94a3b8);">${escCs(s.category || "Coaching")} · &#8369;${Number(s.price).toLocaleString("en-US")}${s.student_price != null ? ` · Student &#8369;${Number(s.student_price).toLocaleString("en-US")}` : ""}${s.is_active ? "" : " · Archived"}</small>
        </div>
        <button type="button" class="st-ghost-btn" data-cs-toggle="${s.id}" data-cs-restore="${s.is_active ? "0" : "1"}" style="flex:none;width:auto;white-space:nowrap;min-height:32px;padding:0 12px;font-size:12px;">${s.is_active ? "Archive" : "Restore"}</button>
      </div>`).join("");
    } catch {
      if (csList) csList.innerHTML = `<small style="color:var(--muted,#94a3b8);">Custom add-ons unavailable right now.</small>`;
    }
  }

  csList?.addEventListener("click", async e => {
    const btn = e.target.closest("[data-cs-toggle]");
    if (!btn) return;
    btn.disabled = true;
    try {
      await window.ProFitAPI.post(`/staff/services/${btn.dataset.csToggle}/archive/`, { restore: btn.dataset.csRestore === "1" });
      await loadCustomServices();
      flash(btn.dataset.csRestore === "1" ? "Add-on restored." : "Add-on archived.", false);
    } catch (err) {
      flash(err?.message || "Could not update add-on.", true);
      btn.disabled = false;
    }
  });

  csForm?.addEventListener("submit", async e => {
    e.preventDefault();
    const name = ($("csName")?.value || "").trim();
    const category = ($("csCategory")?.value || "Coaching").trim();
    const price = parseInt($("csPrice")?.value || "", 10);
    const rawSt = ($("csStudentPrice")?.value || "").trim();
    const studentPrice = rawSt ? parseInt(rawSt, 10) : null;
    if (!name) return flash("Enter an add-on name.", true);
    if (!Number.isFinite(price) || price < 1 || price > 500000) return flash("Enter a valid price.", true);
    if (studentPrice !== null && (!Number.isFinite(studentPrice) || studentPrice < 1 || studentPrice > 500000)) {
      return flash("Enter a valid student price or leave it blank.", true);
    }
    const addBtn = $("csAddBtn");
    if (addBtn) { addBtn.disabled = true; addBtn.textContent = "Adding..."; }
    try {
      await window.ProFitAPI.post("/staff/services/", { name, category, price, student_price: studentPrice });
      csForm.reset();
      if ($("csCategory")) $("csCategory").value = "Coaching";
      await loadCustomServices();
      flash("Custom add-on added.", false);
    } catch (err) {
      flash(err?.message || "Could not add custom add-on.", true);
    } finally {
      if (addBtn) { addBtn.disabled = false; addBtn.textContent = "+ Add"; }
    }
  });

  if (pricesToggle) pricesToggle.addEventListener("click", loadCustomServices);

  // ---- Sticky section jump-nav scrollspy ----
  const navLinks = [...document.querySelectorAll("#stSideNav a[data-sec]")];
  if (navLinks.length) {
    const sections = navLinks
      .map(a => ({ id: a.dataset.sec, el: $(a.dataset.sec) }))
      .filter(s => s.el);
    let activeId = "";
    let lockUntil = 0;
    let raf = 0;

    const setOn = id => {
      if (!id || activeId === id) return;
      activeId = id;
      navLinks.forEach(a => {
        const on = a.dataset.sec === id;
        a.classList.toggle("on", on);
        if (on) a.setAttribute("aria-current", "location");
        else a.removeAttribute("aria-current");
      });
    };

    const syncActive = () => {
      if (!sections.length || Date.now() < lockUntil) return;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      if (y <= 24) {
        setOn(sections[0].id);
        return;
      }
      if (maxScroll > 24 && y >= maxScroll - 16) {
        setOn(sections[sections.length - 1].id);
        return;
      }
      let current = sections[0].id;
      for (const s of sections) {
        if (s.el.getBoundingClientRect().top <= 140) current = s.id;
      }
      setOn(current);
    };

    const scheduleSync = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        syncActive();
      });
    };

    navLinks.forEach(a => a.addEventListener("click", e => {
      const id = a.dataset.sec;
      const target = $(id);
      if (!target) return;
      e.preventDefault();
      lockUntil = Date.now() + 700;
      setOn(id);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      try { history.replaceState(null, "", "#" + id); } catch { /* ignore */ }
    }));

    window.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", scheduleSync, { passive: true });

    if (location.hash === "#appearance") {
      try { history.replaceState(null, "", location.pathname + location.search); } catch { /* ignore */ }
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    if (sections.length) {
      setOn(sections[0].id);
    }
  }

  initOwnerControls();
  window.addEventListener("profit-auth-ready", initOwnerControls);
})();
