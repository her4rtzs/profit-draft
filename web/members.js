// Members console: browse, applications, member detail and enrollment.
// Reads and writes the shared DB from data.js and always persists with DB.save().
(() => {
  const $ = id => document.getElementById(id);
  const { esc, money, initialsOf, fmt, today, toast, modal, dayDiff, media, parseISO, iso, todayISO, fmtDateTime } = PF;
  const PER_PAGE = 12;
  const PLAN_KEYS = ["daily", "monthly", "quarterly", "annual"].filter(k => Boolean(PLANS[k]));
  const state = { view: matchMedia("(max-width: 768px)").matches ? "cards" : "table", tab: "browse", filter: "all", sort: "name_asc", plan: "", query: "", page: 1, app: "pending", selectedId: null, subtab: "overview", pickerQuery: "", pickerPage: 1 };

  // ---------- Rules ----------
  const left = m => dayDiff(new Date(), m.end);
  const isFrozen = m => !!m.frozenUntil && dayDiff(new Date(), parseISO(m.frozenUntil)) >= 0;
  function statusFor(m) {
    if (m.isActive === false) return { key: "deactivated", label: "Deactivated" };
    if (m.cancelledAt) return { key: "cancelled", label: "Cancelled" };
    if (isFrozen(m)) return { key: "frozen", label: "Frozen" };
    if (String(m.membershipStatus || "").toUpperCase() === "EXPIRED") return { key: "expired", label: "Expired" };
    const d = left(m);
    if (d < 0) return { key: "expired", label: "Expired" };
    if (d <= 7) return { key: "expiring", label: "Expiring soon" };
    return { key: "active", label: "Active" };
  }
  const normalizePlanKey = k => {
    const s = String(k || "").trim().toLowerCase();
    if (!s || s === "none" || s === "null" || s === "undefined") return "unassigned";
    return s;
  };
  const planLabel = k => {
    if (String(k || "").toLowerCase() === "registration_fee") return "Registration Fee";
    const nk = normalizePlanKey(k);
    if (nk === "unassigned") return "Unassigned";
    return PLANS[nk]?.label || k || "Unassigned";
  };
  const expiryText = m => {
    const d = left(m);
    if (d < 0) { const ago = Math.abs(d); return `Expired ${ago} day${ago === 1 ? "" : "s"} ago`; }
    if (String(m.membershipStatus || "").toUpperCase() === "EXPIRED") return "Expired";
    if (d === 0) return "Expires today";
    return `Expires ${fmt(m.end)} · ${d} day${d === 1 ? "" : "s"} left`;
  };
  const endsSub = m => {
    const d = left(m);
    if (d < 0) { const ago = Math.abs(d); return { text: `Expired ${ago} day${ago === 1 ? "" : "s"} ago`, cls: "is-expired" }; }
    if (String(m.membershipStatus || "").toUpperCase() === "EXPIRED") return { text: "Expired", cls: "is-expired" };
    if (d === 0) return { text: "Expires today", cls: "is-expiring" };
    return { text: `${d} day${d === 1 ? "" : "s"} left`, cls: d <= 7 ? "is-expiring" : "" };
  };
  const validFullName = v => {
    const parts = String(v || "").trim().split(/\s+/).filter(Boolean);
    return parts.length >= 2 && /[A-Za-z]/.test(parts[0]) && /[A-Za-z]/.test(parts[parts.length - 1]);
  };
  const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  const validPhone = v => window.ProFitPhone ? window.ProFitPhone.isValid(v) : (!v || /^[0-9+()\-\s]{7,20}$/.test(v));
  const storedPhone = v => window.ProFitPhone ? window.ProFitPhone.toStored(v) : String(v || "").trim();
  const findByEmail = (email, exceptId) => DB.members.find(m => m.email.toLowerCase() === String(email).trim().toLowerCase() && m.id !== exceptId);
  const save = () => DB.save();
  // Everything the front desk does lands in the shared activity bell.
  const notify = input => { try { window.ProFitNotify?.push(input); } catch { /* bell unavailable */ } };

  // Writes go to the Django API first. Only after the server accepts them do we
  // pull fresh data (DB.sync(false)) so every screen shows what the server holds.
  const tempPassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const buf = crypto.getRandomValues(new Uint32Array(12));
    return Array.from(buf, n => chars[n % chars.length]).join("") + "!7";
  };
  const refreshFromServer = async () => {
    if (!(await DB.sync(false))) throw new Error("Saved, but the list could not be refreshed. Reload the page.");
  };
  async function createMember({ name, email, phone = "", address = "", plan, method, referenceNumber = "", start = today(), recordPayment = true, isStudent = false, includeRegFee = false, confirmDuplicatePhone = false }) {
    if (!PLANS[plan]) throw new Error("This plan is no longer available. Choose another plan.");
    const methodCode = METHOD_CODE[method] || "CASH";
    const cleanedRef = String(referenceNumber || "").trim();
    if (recordPayment && methodCode === "GCASH" && !cleanedRef) {
      throw new Error("A GCash reference number is required.");
    }
    const password = tempPassword();
    // With a payment, the payments endpoint starts the membership. Without one,
    // the create call starts it directly so no payment row is invented.
    const body = { name, email, password, phone, address };
    if (confirmDuplicatePhone) body.confirm_duplicate_phone = true;
    if (!recordPayment) { body.plan = plan; body.start_date = iso(start); }
    const created = await ProFitAPI.post("/staff/members/", body);
    if (recordPayment) {
      const payPayload = { member_id: created.id, plan, method: methodCode, is_student: Boolean(isStudent) };
      if (methodCode === "GCASH") payPayload.reference_number = cleanedRef;
      await ProFitAPI.post("/staff/payments/", payPayload);
      if (includeRegFee) {
        const regPayload = { member_id: created.id, plan: "registration_fee", method: methodCode, is_student: Boolean(isStudent) };
        if (methodCode === "GCASH") regPayload.reference_number = cleanedRef;
        await ProFitAPI.post("/staff/payments/", regPayload);
      }
    }
    await refreshFromServer();
    const m = DB.members.find(x => x.serverId === created.id);
    notify({
      type: "member", icon: "fa-user-check", title: "New member enrolled",
      message: `${name} joined the ${PLANS[plan].label} plan. Member ID ${m ? m.id : created.id}.`,
      tag: "member:" + created.id
    });
    return { member: m, password };
  }
  async function renewMember(m, plan, method, referenceNumber = "") {
    if (!m.serverId) throw new Error("Syncing member record—please try again in a moment.");
    const methodCode = METHOD_CODE[method] || "CASH";
    const payload = { member_id: m.serverId, plan, method: methodCode };
    if (methodCode === "GCASH") {
      const cleanedRef = String(referenceNumber || "").trim();
      if (!cleanedRef) throw new Error("A GCash reference number is required.");
      payload.reference_number = cleanedRef;
    }
    const res = await ProFitAPI.post("/staff/payments/", payload);
    await refreshFromServer();
    const fresh = DB.member(m.id) || m;
    const p = res.payment;
    notify({
      type: "payment", icon: "fa-wallet", title: "Payment received",
      message: `${method || "Cash"} payment of ${money(p.amount_centavos / 100)} recorded for ${fresh.name}. Receipt ${p.ref}.`,
      tag: "pay:" + p.ref
    });
    return { payment: { amount: p.amount_centavos / 100 }, end: fresh.end };
  }
  // Shows the post-enroll Enrollment Summary popup with the one-time temporary password.
  function showTempPassword(name, email, password, summary = null) {
    const sumHtml = summary
      ? `<div class="pp-enroll-summary" style="margin:0 0 14px;">
          <div class="pp-enroll-sum-title">Enrollment Summary</div>
          <div class="pp-enroll-sum-grid" style="grid-template-columns:1fr 1fr;">
            <div class="pp-enroll-sum-item"><span>Membership Plan</span><strong>${esc(summary.planLabel)}</strong></div>
            <div class="pp-enroll-sum-item"><span>Duration</span><strong>${esc(summary.duration)}</strong></div>
            <div class="pp-enroll-sum-item"><span>Payment Method</span><strong>${esc(summary.method)}</strong></div>
            <div class="pp-enroll-sum-item is-total"><span>Total Amount</span><strong>${esc(summary.total)}</strong></div>
          </div>
        </div>`
      : "";
    modal({
      title: summary ? "Enrollment Summary" : "Member created",
      confirmText: "Done",
      cancelText: "Close",
      body: `${sumHtml}<p class="pp-muted">${esc(name)} can sign in with <strong>${esc(email)}</strong> and this temporary password. Write it down now; it is not shown again.</p>
        <p style="margin-top:8px"><code style="font-size:1.1rem;user-select:all">${esc(password)}</code></p>`
    });
  }

  // ---------- Shared UI pieces ----------
  const emptyBlock = (icon, title, text) => `<div class="pp-empty"><i class="fa-solid ${icon}" aria-hidden="true"></i><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
  const avatar = (m, cls = "") => {
    const src = window.ProFitAvatar ? window.ProFitAvatar.resolve(m.photo, m.email || m.name || m.id) : "";
    if (m.photoId && !m.photo) {
      return `<span class="pp-avatar ${cls} has-photo" aria-hidden="true">${src ? `<img src="${src}" alt="">` : esc(initialsOf(m.name))}<img data-photo-id="${esc(m.photoId)}" alt="" hidden></span>`;
    }
    if (src) {
      return `<span class="pp-avatar ${cls} has-photo" aria-hidden="true"><img src="${src}" alt=""></span>`;
    }
    return `<span class="pp-avatar ${cls}" aria-hidden="true">${esc(initialsOf(m.name))}</span>`;
  };
  function hydratePhotos() {
    document.querySelectorAll("img[data-photo-id]").forEach(img => {
      media.url(img.dataset.photoId).then(u => { if (u) { img.src = u; img.hidden = false; } }).catch(() => { });
    });
  }
  const setErr = (fieldId, msg) => {
    const el = $(fieldId + "-err");
    if (el) { el.textContent = msg; el.hidden = false; }
    $(fieldId)?.setAttribute("aria-invalid", "true");
  };
  function clearErrors(root) {
    root.querySelectorAll(".pp-err").forEach(e => { e.hidden = true; e.textContent = ""; });
    root.querySelectorAll("[aria-invalid]").forEach(e => e.removeAttribute("aria-invalid"));
  }

  // ---------- Browse ----------
  const memberCard = m => {
    const s = statusFor(m), d = s.key === "expired" ? 0 : Math.max(0, left(m)), total = PLANS[m.plan]?.days || 30;
    const pct = Math.min(100, Math.round((d / total) * 100));
    return `<article class="pp-member" tabindex="0" role="button" data-open="${esc(m.id)}" aria-label="Open ${esc(m.name)}">
      <header>${avatar(m)}<div class="pp-member-title"><h3>${esc(m.name)}</h3><span>${esc(m.id)}</span></div><span class="pp-status ${s.key}">${s.label}</span></header>
      <dl class="pp-kv"><div><dt>Plan</dt><dd>${esc(planLabel(m.plan))}</dd></div><div><dt>Email</dt><dd class="pp-truncate">${esc(m.email)}</dd></div></dl>
      <div class="pp-card-bar">
        <div class="pp-meter" aria-hidden="true"><span style="width:${pct}%"></span></div>
        <button class="pp-icon-btn pp-card-menu-btn" type="button" data-row-menu="${esc(m.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for ${esc(m.name)}" title="More actions"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></button>
      </div>
      <p class="pp-expiry">${esc(expiryText(m))}</p>
    </article>`;
  };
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
  const MENU_ITEMS = m => [
    { act: "profile", icon: "fa-id-card", label: "View full profile" },
    { act: "edit", icon: "fa-pen-to-square", label: "Edit details" },
    { act: "renew", icon: "fa-rotate", label: m.cancelledAt ? "Reactivate with renewal" : "Renew membership" },
    { act: "freeze", icon: isFrozen(m) ? "fa-play" : "fa-snowflake", label: isFrozen(m) ? "Unfreeze membership" : "Freeze membership" },
    { sep: true },
    { act: "cancel", icon: "fa-ban", label: "Cancel membership", danger: true, disabled: !!m.cancelledAt },
    ...(isOwnerRole()
      ? [
        m.isActive === false
          ? { act: "reactivate", icon: "fa-user-check", label: "Reactivate account" }
          : { act: "deactivate", icon: "fa-user-slash", label: "Deactivate account", danger: true }
      ]
      : [])
  ];
  let syncFailed = false;
  const rowHTML = m => {
    const s = statusFor(m);
    const planKey = String(m.plan || "").toLowerCase();
    const rem = endsSub(m);
    return `<tr data-row="${esc(m.id)}" tabindex="0">
      <td><div class="pp-cell-member">${avatar(m, "sm")}<div><strong>${esc(m.name)}</strong><small>${esc(m.id)} · ${esc(m.email)}</small></div></div></td>
      <td><span class="pp-plan-pill plan-${esc(planKey || "unassigned")}">${esc(planLabel(m.plan) || "Unassigned")}</span></td>
      <td><span class="pp-status ${s.key}">${s.label}</span></td>
      <td><div class="pp-ends-cell"><strong class="pp-ends-date">${esc(fmt(m.end))}</strong><small class="pp-ends-sub ${rem.cls}">${esc(rem.text)}</small></div></td>
      <td class="pp-actions-cell"><button class="pp-icon-btn" type="button" data-row-menu="${esc(m.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for ${esc(m.name)}" title="More actions"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></button></td>
    </tr>`;
  };
  function renderBrowse() {
    const q = state.query.trim().toLowerCase();
    const all = [...DB.members].sort((a, b) => {
      if (state.sort === "name_desc") return b.name.localeCompare(a.name);
      if (state.sort === "newest") return (b.joined ? b.joined.getTime() : (b.serverId || 0)) - (a.joined ? a.joined.getTime() : (a.serverId || 0));
      if (state.sort === "expiring") return (a.end ? a.end.getTime() : 0) - (b.end ? b.end.getTime() : 0);
      return a.name.localeCompare(b.name);
    });
    const list = all.filter(m => {
      const k = statusFor(m).key;
      const byStatus = state.filter === "everyone"
        || (state.filter === "all" && k !== "deactivated")
        || (state.filter === "deactivated" && k === "deactivated")
        || (state.filter === "expired" && (k === "expired" || k === "cancelled"))
        || (state.filter === "inactive" && (k === "frozen" || k === "cancelled"))
        || (state.filter !== "all" && state.filter !== "everyone" && k === state.filter);
      const byPlan = !state.plan || normalizePlanKey(m.plan) === normalizePlanKey(state.plan);
      return byStatus && byPlan && (!q || [m.name, m.id, m.email, m.phone].some(v => String(v || "").toLowerCase().includes(q)));
    });
    const activeAccountsCount = all.filter(m => m.isActive !== false).length;
    const deactivatedCount = all.length - activeAccountsCount;
    const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * PER_PAGE;
    const slice = list.slice(start, start + PER_PAGE);
    if ($("browseTotalBadge")) $("browseTotalBadge").textContent = syncFailed && !all.length ? "—" : activeAccountsCount;
    const errBlock = `<div class="pp-empty-state is-error">
      <div class="pp-empty-ico"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></div>
      <h3>Could not load members</h3>
      <p>Unable to retrieve member records right now. Please check your connection and try again.</p>
      <button type="button" class="pp-btn pp-btn-primary" id="memberRetryBtn"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry</button>
    </div>`;
    const empty = (syncFailed && !all.length) ? errBlock : emptyBlock("fa-users", "No members match", q || state.filter !== "all" || state.plan ? "Try another search or clear the filter to see everyone." : "Enroll your first member from the New enrollment tab.");
    $("countBrowse").textContent = activeAccountsCount;
    const activePlanLabel = state.plan ? planLabel(state.plan) : "";
    const planSuffix = state.plan ? ` · Plan: <strong>${esc(activePlanLabel)}</strong> <button type="button" data-clear-plan style="margin-left:6px;background:none;border:0;color:#F59E0B;cursor:pointer;font-size:inherit;text-decoration:underline;padding:0;">Clear</button>` : "";
    const deactivatedSuffix = (state.filter === "all" && deactivatedCount > 0)
      ? ` · <button type="button" data-show-deactivated style="background:none;border:0;color:var(--bm-amber,#F59E0B);cursor:pointer;font-size:inherit;text-decoration:underline;padding:0;">${deactivatedCount} deactivated hidden</button>`
      : "";
    $("memberSummary").innerHTML = list.length
      ? `Showing ${start + 1}–${start + slice.length} of ${list.length} member${list.length === 1 ? "" : "s"}${planSuffix}${deactivatedSuffix}`
      : (state.plan || deactivatedSuffix ? `0 members${planSuffix}${deactivatedSuffix}` : "");
    const table = state.view === "table";
    $("memberTableWrap").hidden = !table;
    $("memberGrid").hidden = table;
    if (table) {
      $("memberTableWrap").innerHTML = slice.length
        ? `<table class="pp-table pp-members-table"><thead><tr><th scope="col">Member</th><th scope="col">Plan</th><th scope="col">Status</th><th scope="col">Ends</th><th scope="col">Actions</th></tr></thead><tbody>${slice.map(rowHTML).join("")}</tbody></table>`
        : empty;
    } else {
      $("memberGrid").innerHTML = slice.length ? slice.map(memberCard).join("") : empty;
    }
    $("memberPager").innerHTML = pages <= 1 ? "" :
      `<button class="pp-btn" type="button" data-page="${state.page - 1}" ${state.page <= 1 ? "disabled" : ""}><i class="fa-solid fa-chevron-left"></i> Previous</button>
       <span class="pp-muted">Page ${state.page} of ${pages}</span>
       <button class="pp-btn" type="button" data-page="${state.page + 1}" ${state.page >= pages ? "disabled" : ""}>Next <i class="fa-solid fa-chevron-right"></i></button>`;
    document.querySelectorAll("#memberStatusMenu .pp-status-opt").forEach(b => {
      const on = b.dataset.filter === state.filter;
      b.classList.toggle("is-selected", on);
      b.setAttribute("aria-selected", String(on));
      if (on) {
        const lbl = $("memberStatusLabel");
        const ico = $("memberStatusIco");
        if (lbl) lbl.textContent = b.dataset.label || b.textContent.trim();
        if (ico) ico.className = `fa-solid ${b.dataset.ico || "fa-users"} pp-st-ico ${b.dataset.cls || "is-all"}`;
      }
    });
    document.querySelectorAll("#memberSortMenu .pp-status-opt").forEach(b => {
      const on = b.dataset.sort === state.sort;
      b.classList.toggle("is-selected", on);
      b.setAttribute("aria-selected", String(on));
      if (on) {
        const lbl = $("memberSortLabel");
        const ico = $("memberSortIco");
        if (lbl) lbl.textContent = b.dataset.label || b.textContent.trim();
        if (ico) ico.className = `fa-solid ${b.dataset.ico || "fa-arrow-up-a-z"} pp-st-ico is-cyan`;
      }
    });
    document.querySelectorAll("[data-view-mode]").forEach(b => {
      const on = b.dataset.viewMode === state.view;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  // ---------- Member actions: freeze, unfreeze, cancel, and the "..." menu ----------
  function freezeDialog(m) {
    if (isFrozen(m)) {
      const remaining = Math.max(0, dayDiff(new Date(), parseISO(m.frozenUntil)));
      return modal({
        title: `Unfreeze ${m.name}'s membership?`,
        confirmText: "Unfreeze now",
        body: `<p class="pp-muted">Access resumes today. The ${remaining} unused day${remaining === 1 ? "" : "s"} come off the end date, so the member keeps only the time they paid for.</p>`,
        onConfirm: () => {
          m.end = addDays(m.end, -remaining);
          m.frozenUntil = null;
          save(); renderAll();
          toast(`${m.name}'s membership is active again.`);
        }
      });
    }
    modal({
      title: `Freeze ${m.name}'s membership`,
      confirmText: "Freeze membership",
      body: `<p class="pp-muted">Check-ins pause while frozen. The end date moves forward by the same number of days, so no paid time is lost.</p>
        <div class="pp-field"><label for="fDays">Freeze for</label><select id="fDays"><option value="7">7 days</option><option value="14" selected>14 days</option><option value="30">30 days</option></select></div>`,
      onConfirm: box => {
        const days = Number(box.querySelector("#fDays").value);
        m.frozenUntil = iso(addDays(today(), days));
        m.end = addDays(m.end, days);
        save(); renderAll();
        toast(`Frozen for ${days} days. Check-ins are paused until then.`);
      }
    });
  }
  function cancelDialog(m) {
    modal({
      title: `Cancel ${m.name}'s membership?`,
      confirmText: "Yes, cancel membership",
      cancelText: "Keep membership",
      danger: true,
      body: `<p class="pp-muted">Access ends today and check-ins stop. Payment history and profile details are kept, and the member can come back anytime by renewing.</p>`,
      onConfirm: () => {
        m.cancelledAt = new Date().toISOString();
        m.frozenUntil = null;
        m.end = today();
        save(); renderAll();
        toast(`${m.name}'s membership is cancelled.`);
      }
    });
  }
  function deactivateDialog(m) {
    modal({
      title: `Deactivate ${m.name}'s account?`,
      confirmText: "Deactivate account",
      cancelText: "Cancel",
      danger: true,
      body: `<p class="pp-muted">This immediately blocks ${esc(m.name)} from signing in. Their payment receipts and attendance history stay intact for the Financial Dashboard, and you can reactivate them anytime.</p>`,
      onConfirm: async () => {
        if (!m.serverId) throw new Error("Syncing member record—please try again in a moment.");
        await ProFitAPI.post(`/staff/members/${m.serverId}/deactivate/`, {});
        await refreshFromServer();
        renderAll();
        toast(`${m.name}'s account has been deactivated.`);
      }
    });
  }
  function reactivateDialog(m) {
    modal({
      title: `Reactivate ${m.name}'s account?`,
      confirmText: "Reactivate account",
      cancelText: "Cancel",
      body: `<p class="pp-muted">This allows ${esc(m.name)} to sign in again using their existing account.</p>`,
      onConfirm: async () => {
        if (!m.serverId) throw new Error("Syncing member record—please try again in a moment.");
        await ProFitAPI.post(`/staff/members/${m.serverId}/reactivate/`, {});
        await refreshFromServer();
        renderAll();
        toast(`${m.name}'s account is active again.`);
      }
    });
  }
  function runMenuAction(act, m) {
    if (act === "profile") return openDetail(m.id, "overview");
    if (act === "edit") return openDetail(m.id, "edit");
    if (act === "renew") return renewalDialog(m);
    if (act === "freeze") return freezeDialog(m);
    if (act === "cancel") return cancelDialog(m);
    if (act === "deactivate") return deactivateDialog(m);
    if (act === "reactivate") return reactivateDialog(m);
  }
  let openMenuEl = null;
  function closeMenu() {
    if (!openMenuEl) return;
    openMenuEl.remove();
    openMenuEl = null;
    document.querySelectorAll('[data-row-menu][aria-expanded="true"]').forEach(b => b.setAttribute("aria-expanded", "false"));
  }
  function showRowMenu(btn, m) {
    closeMenu();
    const el = document.createElement("div");
    el.className = "pp-menu";
    el.setAttribute("role", "menu");
    el.dataset.id = m.id;
    el.innerHTML = MENU_ITEMS(m).map(it => it.sep
      ? '<div class="pp-menu-sep" role="separator"></div>'
      : `<button type="button" role="menuitem" data-act="${it.act}"${it.danger ? ' class="danger"' : ""}${it.disabled ? " disabled" : ""}><i class="fa-solid ${it.icon}" aria-hidden="true"></i> ${esc(it.label)}</button>`).join("");
    document.body.appendChild(el);
    const r = btn.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    const below = r.bottom + 8 + h <= window.innerHeight;
    el.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - h - 8)}px`;
    el.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    btn.setAttribute("aria-expanded", "true");
    openMenuEl = el;
    el.querySelector("button:not([disabled])")?.focus({ preventScroll: true });
  }
  document.addEventListener("click", e => {
    const item = e.target.closest(".pp-menu [data-act]");
    if (item && openMenuEl) {
      const m = DB.member(openMenuEl.dataset.id);
      closeMenu();
      if (m) runMenuAction(item.dataset.act, m);
      return;
    }
    if (!e.target.closest(".pp-menu") && !e.target.closest("[data-row-menu]")) closeMenu();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
  window.addEventListener("resize", closeMenu);
  window.addEventListener("scroll", closeMenu, { passive: true });

  // ---------- Applications ----------
  const appCard = a => {
    const statusMap = { pending: ["pending", "Pending review"], approved: ["active", "Approved"], declined: ["expired", "Declined"] };
    const [cls, label] = statusMap[a.status] || ["pending", a.status];
    const verified = a.paymentVerified === true;
    const pendingActions = a.status === "pending"
      ? `${a.paymentRef && !verified
        ? `<button class="pp-btn" type="button" data-app-action="verify" data-id="${esc(a.id)}"><i class="fa-solid fa-shield-halved"></i> Mark payment verified</button>`
        : ""}
         <button class="pp-btn pp-btn-primary" type="button" data-app-action="approve" data-id="${esc(a.id)}"><i class="fa-solid fa-check"></i> Approve</button>
         <button class="pp-btn pp-btn-danger" type="button" data-app-action="decline" data-id="${esc(a.id)}"><i class="fa-solid fa-xmark"></i> Decline</button>`
      : a.status === "declined"
        ? `<button class="pp-btn" type="button" data-app-action="reconsider" data-id="${esc(a.id)}"><i class="fa-solid fa-rotate-left"></i> Move back to pending</button>`
        : `<span class="pp-muted"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Member record created</span>`;
    const actions = pendingActions;
    const payRow = a.paymentRef
      ? `<div class="pp-verify ${verified ? "is-ok" : ""}">
           <span class="pp-verify-icon"><i class="fa-solid ${verified ? "fa-circle-check" : "fa-receipt"}" aria-hidden="true"></i></span>
           <div class="pp-verify-copy">
             <small>Transaction reference</small>
             <code>${esc(a.paymentRef)}</code>
             <strong>${esc(a.payment || "Payment")} · ${money(a.amount || PLANS[a.plan]?.price || 0)}</strong>
           </div>
           <span class="pp-status ${verified ? "active" : "pending"}">${verified ? "Verified" : "Awaiting verification"}</span>
         </div>`
      : "";
    return `<article class="pp-app">
      <header><span class="pp-avatar" aria-hidden="true">${esc(initialsOf(a.name))}</span>
        <div class="pp-member-title"><h3>${esc(a.name)}</h3><span>${esc(a.email)}${a.phone ? " · " + esc(a.phone) : ""}</span></div>
        ${a.ref ? `<span class="pp-app-ref" title="Tracking code">${esc(a.ref)}</span>` : ""}
        <span class="pp-status ${cls}">${label}</span></header>
      <dl class="pp-kv pp-kv-3">
        <div><dt>Plan</dt><dd>${esc(planLabel(a.plan))} · ${money(PLANS[a.plan]?.price)}</dd></div>
        <div><dt>Preferred payment</dt><dd>${esc(a.payment || "Not set")}</dd></div>
        <div><dt>Submitted</dt><dd>${esc(a.createdAt ? fmtDateTime(a.createdAt) : "Unknown")}</dd></div>
      </dl>
      ${payRow}
      ${a.notes ? `<p class="pp-note-line"><i class="fa-regular fa-comment-dots" aria-hidden="true"></i> ${esc(a.notes)}</p>` : ""}
      <footer class="pp-app-foot">${actions}</footer>
    </article>`;
  };
  function renderApps() {
    if (!$("appList")) return;
    const apps = DB.applications || [];
    const count = k => apps.filter(a => a.status === k).length;
    $("appPendingCount").textContent = count("pending");
    $("appApprovedCount").textContent = count("approved");
    $("appDeclinedCount").textContent = count("declined");
    $("countApps").textContent = count("pending");
    document.querySelectorAll("#appFilters [data-app]").forEach(b => {
      const on = b.dataset.app === state.app;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const list = apps.filter(a => a.status === state.app).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const empty = {
      pending: ["fa-inbox", "No pending applications", "New sign-ups from the member portal appear here."],
      approved: ["fa-circle-check", "No approved applications yet", "Approved applications show here for reference."],
      declined: ["fa-ban", "No declined applications", "Declined applications are kept here with the reason."]
    }[state.app];
    $("appList").innerHTML = list.length ? list.map(appCard).join("") : emptyBlock(empty[0], empty[1], empty[2]);
  }
  function approveApp(app) {
    if (findByEmail(app.email)) return toast("A member with this email already exists.", true);
    modal({
      title: `Approve ${app.name}?`,
      confirmText: "Approve and create membership",
      body: `<p class="pp-muted">This creates a membership starting today on the <strong>${esc(planLabel(app.plan))}</strong> plan. The member can then sign in with their email.</p>
        <label class="pp-check"><input type="checkbox" id="mRecord" checked> Record the first payment of <strong>${money(PLANS[app.plan]?.price)}</strong> (${esc(app.payment || "Cash")})</label>`,
      onConfirm: async box => {
        if (findByEmail(app.email)) throw new Error("A member with this email already exists.");
        const { member: m, password } = await createMember({ name: app.name, email: app.email, phone: app.phone, plan: app.plan, method: app.payment, recordPayment: box.querySelector("#mRecord").checked });
        app.status = "approved";
        app.reviewedAt = new Date().toISOString();
        save();
        state.app = "approved";
        renderAll();
        toast(`${app.name} is now a member (${m ? m.id : "new"}).`);
        notify({
          type: "request", icon: "fa-circle-check", title: "Membership approved",
          message: `${app.name}${app.ref ? ` (${app.ref})` : ""} can now sign in with ${app.email}.`,
          tag: "request:" + app.id
        });
        setTimeout(() => showTempPassword(app.name, app.email, password), 50);
      }
    });
  }
  function declineApp(app) {
    modal({
      title: `Decline ${app.name}'s application?`,
      confirmText: "Decline application",
      danger: true,
      body: `<label class="pp-field"><span>Reason (optional, kept on record)</span><textarea id="dNote" rows="3" maxlength="300" placeholder="e.g. Incomplete details, not yet eligible"></textarea></label>`,
      onConfirm: box => {
        app.status = "declined";
        app.notes = box.querySelector("#dNote").value.trim();
        app.reviewedAt = new Date().toISOString();
        save();
        state.app = "declined";
        renderAll();
        toast(`Application from ${app.name} declined.`);
        notify({
          type: "request", icon: "fa-ban", title: "Application declined",
          message: `${app.name}${app.ref ? ` (${app.ref})` : ""} — ${app.notes || "no reason given"}.`,
          tag: "request:" + app.id
        });
      }
    });
  }
  function reconsiderApp(app) {
    app.status = "pending";
    app.notes = "";
    delete app.reviewedAt;
    save();
    state.app = "pending";
    renderAll();
    toast(`${app.name}'s application is back in pending.`);
  }

  // ---------- Member detail ----------
  function openDetail(id, sub = "overview") {
    state.selectedId = id;
    state.subtab = sub;
    setTab("detail");
  }
  function renderPicker(root) {
    const q = state.pickerQuery.trim().toLowerCase();
    const matches = [...DB.members]
      .filter(m => !q || [m.name, m.id, m.email].some(v => String(v || "").toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const PICKER_PER_PAGE = 8;
    const pages = Math.max(1, Math.ceil(matches.length / PICKER_PER_PAGE));
    state.pickerPage = Math.min(Math.max(1, state.pickerPage), pages);
    const start = (state.pickerPage - 1) * PICKER_PER_PAGE;
    const slice = matches.slice(start, start + PICKER_PER_PAGE);
    const pagerHTML = pages <= 1 ? "" :
      `<nav class="pp-pager" id="pickerPager" aria-label="Find member pages">
        <button class="pp-btn" type="button" data-picker-page="${state.pickerPage - 1}" ${state.pickerPage <= 1 ? "disabled" : ""}><i class="fa-solid fa-chevron-left"></i> Previous</button>
        <span class="pp-muted">Page ${state.pickerPage} of ${pages}</span>
        <button class="pp-btn" type="button" data-picker-page="${state.pickerPage + 1}" ${state.pickerPage >= pages ? "disabled" : ""}>Next <i class="fa-solid fa-chevron-right"></i></button>
      </nav>`;
    root.innerHTML = `<div class="pp-picker">
        <div class="pp-picker-head">
          <span class="pp-browse-ico is-cyan" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></span>
          <div><h2>Find a member</h2><p class="pp-muted">Choose someone to see their profile, payments, and check-ins.</p></div>
        </div>
        <label class="pp-search pp-search-wide"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input id="pickerSearch" type="search" placeholder="Start typing a name, ID, or email" value="${esc(state.pickerQuery)}" aria-label="Find a member"></label>
        <p class="pp-picker-hint">Search by name, ID, or email</p>
        <div class="pp-picker-list">${slice.length ? slice.map(m => `
          <button class="pp-picker-item" type="button" data-open="${esc(m.id)}">${avatar(m, "sm")}
            <span class="pp-picker-text"><strong>${esc(m.name)}</strong><small>${esc(m.id)} · ${esc(planLabel(m.plan) || "Unassigned")}</small></span>
            <span class="pp-status ${statusFor(m).key}">${statusFor(m).label}</span>
            <i class="fa-solid fa-chevron-right pp-picker-chev" aria-hidden="true"></i></button>`).join("")
        : emptyBlock("fa-user-slash", "No matching members", "Try another name or ID.")}</div>
        ${pagerHTML}
      </div>`;
    if (state.pickerQuery) {
      const input = $("pickerSearch");
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
  const TOP_SUBTABS = { overview: "Overview", payments: "Payments", edit: "Edit details" };
  function overviewHTML(m, payments, checkins, total) {
    const rem = endsSub(m);
    const recentPay = payments.slice(0, 4);
    const pk = String(m.plan || "").toLowerCase();
    const pCls = ["daily", "monthly", "quarterly", "annual"].includes(pk) ? pk : "unassigned";
    return `<div class="md-stack">
      <section class="md-card">
        <div class="md-card-head">
          <div class="md-sec-title">
            <span class="md-sec-ico is-gold" aria-hidden="true"><i class="fa-solid fa-id-card"></i></span>
            <h3>Membership information</h3>
          </div>
          <span class="pp-plan-pill plan-${pCls}">${esc(planLabel(m.plan) || "Unassigned")}</span>
        </div>
        <div class="md-cols-3">
          <div><span>PLAN</span><strong>${esc(planLabel(m.plan) || "Unassigned")}</strong></div>
          <div><span>STARTED</span><strong>${m.start ? esc(fmt(m.start)) : "—"}</strong></div>
          <div><span>ENDS</span><strong>${esc(fmt(m.end))}</strong><small class="${rem.cls}">${esc(rem.text)}</small></div>
        </div>
      </section>
      <section class="md-card">
        <div class="md-card-head">
          <div class="md-sec-title">
            <span class="md-sec-ico is-emerald" aria-hidden="true"><i class="fa-solid fa-heart-pulse"></i></span>
            <h3>Emergency contact</h3>
          </div>
        </div>
        ${m.emergencyName || m.emergencyPhone
        ? `<div class="md-cols-2">
              <div><span>CONTACT NAME</span><strong>${esc(m.emergencyName || "—")}</strong></div>
              <div><span>CONTACT NUMBER</span><strong>${esc(m.emergencyPhone || "—")}</strong></div>
            </div>`
        : `<p class="pp-muted" style="margin:0">Not added yet. The member can add this from their portal.</p>`}
      </section>
      <section class="md-card">
        <div class="md-card-head">
          <div class="md-sec-title">
            <span class="md-sec-ico is-sky" aria-hidden="true"><i class="fa-solid fa-receipt"></i></span>
            <h3>Billing</h3>
          </div>
          ${payments.length ? `<button type="button" class="md-link-btn" data-subtab="payments">View all</button>` : ""}
        </div>
        ${recentPay.length
        ? `<div class="pp-table-wrap"><table class="pp-table md-mini-tbl"><thead><tr><th>Date &amp; Time</th><th>Plan</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
              ${recentPay.map(p => {
                const when = p.createdAt ? fmtDateTime(p.createdAt) : fmt(p.date);
                return `<tr><td>${esc(when)}</td><td>${esc(planLabel(p.plan) || "—")}</td><td>${esc(p.method)}</td><td class="num">${money(p.amount)}</td></tr>`;
              }).join("")}
            </tbody></table></div>`
        : `<p class="pp-muted" style="margin:0">No payments recorded yet.</p>`}
      </section>
    </div>`;
  }
  function paymentsHTML(payments, total) {
    return `<section class="pp-card"><div class="pp-card-head"><h3>Payment history</h3><span class="pp-muted">Total paid ${money(total)}</span></div>
      ${payments.length ? `<div class="pp-table-wrap"><table class="pp-table"><thead><tr><th>Reference</th><th>Date &amp; Time</th><th>Plan</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
        ${payments.map(p => {
      const pk = String(p.plan || "").toLowerCase();
      const pCls = ["daily", "monthly", "quarterly", "annual"].includes(pk) ? pk : "unassigned";
      const when = p.createdAt ? fmtDateTime(p.createdAt) : fmt(p.date);
      return `<tr><td>${esc(p.ref)}</td><td>${esc(when)}</td><td><span class="pp-plan-pill plan-${pCls}">${esc(planLabel(p.plan) || "Unassigned")}</span></td><td>${esc(p.method)}</td><td class="num">${money(p.amount)}</td></tr>`;
    }).join("")}
        </tbody></table></div>` : emptyBlock("fa-receipt", "No payments yet", "Record a renewal to add the first payment.")}</section>`;
  }
  function checkinsHTML(checkins) {
    const rows = [...checkins].reverse().slice(0, 30);
    return `<section class="pp-card"><div class="pp-card-head"><h3>Recent check-ins</h3><span class="pp-muted">${checkins.length} total</span></div>
      ${rows.length ? `<ol class="pp-timeline">${rows.map(c => `<li><strong>${esc(fmt(c.date))}</strong><span>${esc(c.time || "")}</span></li>`).join("")}</ol>`
        : emptyBlock("fa-calendar-xmark", "No check-ins yet", "Check-ins from the gym appear here.")}</section>`;
  }
  function editHTML(m) {
    const opt = k => `<option value="${k}" ${k === m.plan ? "selected" : ""}>${esc(PLANS[k].label)}</option>`;
    return `<form class="pp-card" id="editForm" novalidate>
      <div class="pp-form-grid">
        <div class="pp-field"><label for="eeName">Full name</label><input id="eeName" maxlength="80" value="${esc(m.name)}"><small class="pp-err" id="eeName-err" hidden></small></div>
        <div class="pp-field"><label for="eeEmail">Email (sign-in)</label><input id="eeEmail" type="email" maxlength="120" value="${esc(m.email)}" readonly aria-readonly="true" style="opacity:.72;cursor:not-allowed"><small class="pp-muted" style="font-size:11.5px">Sign-in email cannot be changed by staff.</small></div>
        <div class="pp-field"><label for="eePhone">Mobile number</label><input id="eePhone" type="tel" maxlength="20" value="${esc(m.phone)}"><small class="pp-err" id="eePhone-err" hidden></small></div>
        <div class="pp-field"><label for="eePlan">Plan</label><select id="eePlan">${PLAN_KEYS.map(opt).join("")}</select></div>
        <div class="pp-field pp-span-2"><label for="eeAddress">Home address</label><input id="eeAddress" maxlength="160" value="${esc(m.address)}"></div>
        <div class="pp-field"><label for="eeEmgName">Emergency contact name</label><input id="eeEmgName" maxlength="80" value="${esc(m.emergencyName)}"></div>
        <div class="pp-field"><label for="eeEmgPhone">Emergency contact phone</label><input id="eeEmgPhone" type="tel" maxlength="20" value="${esc(m.emergencyPhone)}"><small class="pp-err" id="eeEmgPhone-err" hidden></small></div>
        <div class="pp-field"><label for="eeEnd">Membership ends</label><input id="eeEnd" type="date" value="${iso(m.end)}"><small class="pp-err" id="eeEnd-err" hidden></small></div>
      </div>
      <div class="pp-actions pp-actions-end">
        <button class="pp-btn" type="reset">Discard changes</button>
        <button class="pp-btn pp-btn-primary" type="submit"><i class="fa-solid fa-floppy-disk"></i> Save changes</button>
      </div>
    </form>`;
  }
  function renderDetail() {
    const root = $("detailRoot");
    const m = state.selectedId && DB.member(state.selectedId);
    if (!m) { state.selectedId = null; renderPicker(root); return; }
    const s = statusFor(m);
    const payments = DB.payments.filter(p => p.memberId === m.id).sort((a, b) => b.date - a.date);
    const checkins = DB.checkins.filter(c => c.memberId === m.id).sort((a, b) => a.date - b.date);
    const total = payments.reduce((n, p) => n + p.amount, 0);
    const last = checkins[checkins.length - 1];
    const body = state.subtab === "payments" ? paymentsHTML(payments, total)
      : state.subtab === "checkins" ? checkinsHTML(checkins)
        : state.subtab === "edit" ? editHTML(m)
          : overviewHTML(m, payments, checkins, total);
    root.innerHTML = `
      <div class="md-top-bar">
        <button class="pp-btn" type="button" data-detail-action="back"><i class="fa-solid fa-arrow-left"></i> All members</button>
        <div class="md-top-acts">
          <nav class="pp-subtabs md-subtabs" role="tablist" aria-label="Member sections">
            ${Object.keys(TOP_SUBTABS).map(k => `<button type="button" role="tab" aria-selected="${state.subtab === k}" class="${state.subtab === k ? "active" : ""}" data-subtab="${k}">${TOP_SUBTABS[k]}</button>`).join("")}
          </nav>
        </div>
      </div>
      <div class="md-layout">
        <aside class="md-side">
          <div class="md-side-top">
            <div class="md-ava-box">${avatar(m, "lg")}</div>
            <span class="pp-status ${s.key}">${s.label}</span>
          </div>
          <div class="md-side-stats">
            <div class="md-stat-tile is-gold">
              <span>CHECK-INS</span>
              <strong>${checkins.length}</strong>
            </div>
            <div class="md-stat-tile is-emerald">
              <span>TOTAL PAID</span>
              <strong>${money(total)}</strong>
            </div>
          </div>
          <div class="md-meta-list">
            <div class="md-meta-item">
              <span>MEMBER SINCE</span>
              <strong>${m.start ? esc(fmt(m.start)) : "—"}</strong>
            </div>
            <div class="md-meta-item">
              <span>LAST CHECK-IN</span>
              <strong>${last ? esc(fmt(last.date)) : "None yet"}</strong>
            </div>
            <div class="md-meta-item">
              <span>REGISTRATION FEE</span>
              <strong style="color:${m.registration_fee_paid ? "#22c55e" : "var(--muted,#94a3b8)"}">${m.registration_fee_paid ? "Paid ✓" : "Not paid"}</strong>
            </div>
          </div>
          <button class="pp-btn md-side-btn${state.subtab === "checkins" ? " is-active" : ""}" type="button" data-subtab="${state.subtab === "checkins" ? "overview" : "checkins"}">${state.subtab === "checkins" ? "Back to overview" : "View all check-ins"}</button>
        </aside>
        <div class="md-main">
          <section class="md-card md-id-card">
            <div class="md-id-head">
              <div class="md-id-title">
                <span class="md-kicker">FULL NAME</span>
                <h2>${esc(m.name)}</h2>
              </div>
              <button class="pp-btn pp-btn-primary md-renew-btn" type="button" data-detail-action="renew"><i class="fa-solid fa-rotate"></i> Record renewal</button>
            </div>
            <div class="md-cols-3">
              <div><span>MEMBER ID</span><strong>${esc(m.id)}</strong></div>
              <div><span>HOME ADDRESS</span><strong>${esc(m.address || "Not added")}</strong></div>
              <div><span>CONTACT INFORMATION</span><strong>${esc(m.email)}</strong><small>${esc(m.phone || "No mobile added")}</small></div>
            </div>
          </section>
          <div class="pp-subtab-body">${body}</div>
        </div>
      </div>`;
    window.ProFitPhone?.enhanceAll(root);
  }
  function renewalDialog(m) {
    const base = m.end >= today() ? m.end : today();
    const { box } = modal({
      title: `Record renewal for ${m.name}`,
      confirmText: "Record renewal",
      body: `<div style="display:flex;flex-direction:column;gap:14px;width:100%;">
        <p class="pp-muted" style="margin:0;">Current end date: <strong>${esc(fmt(m.end))}</strong>. The new period starts ${m.end >= today() ? "after it" : "today"}.</p>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;width:100%;">
          <div class="pp-field" style="min-width:0;"><label for="rPlan">Plan</label><select id="rPlan">${PLAN_KEYS.map(k => `<option value="${k}" ${k === m.plan ? "selected" : ""}>${esc(PLANS[k].label)} · ${money(PLANS[k].price)}</option>`).join("")}</select></div>
          <div class="pp-field" style="min-width:0;"><label for="rMethod">Payment method</label><select id="rMethod">${METHODS.map(x => `<option>${esc(x)}</option>`).join("")}</select></div>
        </div>
        <div class="pp-field" id="rGcashWrap" hidden style="width:100%;">
          <label for="rRef">GCash reference number</label>
          <input id="rRef" type="text" inputmode="numeric" maxlength="64" placeholder="10 to 13 digit GCash ref">
        </div>
        <p class="pp-note-line" style="margin:0;display:flex;align-items:center;gap:6px;"><i class="fa-regular fa-calendar-check" aria-hidden="true"></i> <span>New end date: <strong id="rEnd"></strong></span></p>
      </div>`,
      onConfirm: async dlg => {
        const plan = dlg.querySelector("#rPlan").value;
        const method = dlg.querySelector("#rMethod").value;
        const ref = dlg.querySelector("#rRef")?.value || "";
        const { payment, end } = await renewMember(m, plan, method, ref);
        state.subtab = "payments";
        renderAll();
        toast(`Renewal recorded for ${money(payment.amount)}. Valid until ${fmt(end)}.`);
      }
    });
    const update = () => { box.querySelector("#rEnd").textContent = fmt(addDays(base, PLANS[box.querySelector("#rPlan").value].days)); };
    const syncMethod = () => {
      const isGcash = (METHOD_CODE[box.querySelector("#rMethod").value] || "CASH") === "GCASH";
      const wrap = box.querySelector("#rGcashWrap");
      if (wrap) wrap.hidden = !isGcash;
      if (isGcash) box.querySelector("#rRef")?.focus();
    };
    box.querySelector("#rPlan").addEventListener("change", update);
    box.querySelector("#rMethod").addEventListener("change", syncMethod);
    update();
    syncMethod();
  }
  async function saveEdit(form) {
    const m = DB.member(state.selectedId);
    if (!m) return;
    clearErrors(form);
    const v = {
      name: form.eeName.value.trim(), phone: storedPhone(form.eePhone.value),
      address: form.eeAddress.value.trim(), emergencyName: form.eeEmgName.value.trim(),
      emergencyPhone: storedPhone(form.eeEmgPhone.value), end: form.eeEnd.value, plan: form.eePlan.value
    };
    let ok = true;
    if (!validFullName(v.name)) { setErr("eeName", "Enter your first and last name."); ok = false; }
    if (!validPhone(form.eePhone.value)) { setErr("eePhone", "Enter a 10-digit PH mobile number (e.g. 917 123 4567)."); ok = false; }
    if (!validPhone(form.eeEmgPhone.value)) { setErr("eeEmgPhone", "Enter a 10-digit PH mobile number (e.g. 917 123 4567)."); ok = false; }
    if (!v.end) { setErr("eeEnd", "Choose the membership end date."); ok = false; }
    if (!ok) return toast("Please fix the highlighted fields.", true);
    // The server stores name, phone and address only. Say so when other fields were changed.
    const notSaved = [];
    if (v.emergencyName !== (m.emergencyName || "") || v.emergencyPhone !== (m.emergencyPhone || "")) notSaved.push("emergency contact");
    if (v.plan !== m.plan) notSaved.push("plan");
    if (v.end !== iso(m.end)) notSaved.push("end date");
    try {
      await ProFitAPI.patch(`/staff/members/${m.serverId}`, { name: v.name, phone: v.phone, address: v.address });
      await refreshFromServer();
    } catch (err) {
      return toast(err.message || "The details could not be saved.", true);
    }
    renderAll();
    toast(notSaved.length ? `Name, phone and address saved. Not saved yet: ${notSaved.join(", ")}.` : "Member details saved.", !!notSaved.length);
  }

  // ---------- Enrollment ----------
  function fillEnrollDefaults() {
    $("eStart").value = todayISO();
    const first = document.querySelector('input[name="ePlan"]');
    if (first && !document.querySelector('input[name="ePlan"]:checked')) first.checked = true;
    updateEnrollAmount();
  }
  function planEffectivePrice(planObj, isStudent) {
    if (isStudent && planObj && planObj.studentPrice != null && planObj.studentPrice > 0) {
      return planObj.studentPrice;
    }
    return planObj ? planObj.price : 0;
  }
  function regFeeAmount(isStudent) {
    const rf = window.ADDONS && window.ADDONS.registration_fee;
    if (!rf) return 300;
    if (isStudent && rf.studentPrice != null && rf.studentPrice > 0) return rf.studentPrice;
    return rf.price || 300;
  }
  function updateEnrollAmount() {
    const key = document.querySelector('input[name="ePlan"]:checked')?.value || PLAN_KEYS[0];
    const plan = PLANS[key];
    const isStudent = Boolean($("eStudent")?.checked);
    const addReg = Boolean($("eRegFee")?.checked);
    const curReg = regFeeAmount(isStudent);
    const regAmt = addReg ? curReg : 0;
    const regLbl = $("eRegFeeLabel");
    if (regLbl) regLbl.textContent = `Include Registration Fee (${money(curReg)} one-time)`;
    const baseAmt = planEffectivePrice(plan, isStudent);
    const amountText = money(baseAmt + regAmt);
    $("eAmount").value = amountText;
    document.querySelectorAll(".pp-plan-card").forEach(card => {
      const inp = card.querySelector("input");
      card.classList.toggle("selected", inp.checked);
      const priceEl = card.querySelector(".pp-plan-price");
      if (priceEl && inp && PLANS[inp.value]) {
        priceEl.textContent = money(planEffectivePrice(PLANS[inp.value], isStudent));
      }
    });
    const sumPlan = $("sumPlan"), sumDuration = $("sumDuration"), sumMethod = $("sumMethod"), sumTotal = $("sumTotal");
    if (sumPlan) sumPlan.textContent = plan.label + (isStudent ? " (Student)" : "") + (addReg ? " + Reg Fee" : "");
    if (sumDuration) sumDuration.textContent = `${plan.days} day${plan.days === 1 ? "" : "s"}`;
    const recordOn = $("eRecord") ? $("eRecord").checked : true;
    const methodLabel = $("eMethod")?.value || "Cash";
    if (sumMethod) sumMethod.textContent = recordOn ? methodLabel : "Not recorded yet";
    if (sumTotal) sumTotal.textContent = recordOn ? amountText : "₱0";
  }
  function buildEnroll() {
    $("ePlans").innerHTML = PLAN_KEYS.map(k => `
      <label class="pp-plan-card"><input type="radio" name="ePlan" value="${k}">
        <span class="pp-plan-body"><strong>${esc(PLANS[k].label)}</strong><span class="pp-plan-price">${money(PLANS[k].price)}</span><small>${PLANS[k].days} day${PLANS[k].days === 1 ? "" : "s"} of access</small></span></label>`).join("");
    $("eMethod").innerHTML = METHODS.map(x => `<option>${esc(x)}</option>`).join("");
    fillEnrollDefaults();
  }

  // ---------- Rendering and tabs ----------
  const HEADER_CONFIG = {
    browse: {
      icon: "fa-users",
      accent: "is-amber",
      title: "Browse Members",
      subtitle: () => "View and manage all registered gym members.",
      showBadge: true
    },
    detail: {
      icon: "fa-id-badge",
      accent: "is-cyan",
      title: "Member Detail",
      subtitle: () => {
        const m = state.selectedId && DB.member(state.selectedId);
        return m
          ? `Profile, payments, and check-ins for ${m.name}.`
          : "Find a member to view their profile, payments, and check-ins.";
      },
      showBadge: false
    },
    enroll: {
      icon: "fa-user-plus",
      accent: "is-emerald",
      title: "New Enrollment",
      subtitle: () => "Register a new member and record their first payment.",
      showBadge: false
    }
  };
  let headerFadeTimer = 0;
  function updateHeader(animate = false) {
    const cfg = HEADER_CONFIG[state.tab] || HEADER_CONFIG.browse;
    const ico = $("membersHeaderIco");
    const titleEl = $("membersHeaderTitle");
    const subEl = $("membersHeaderSub");
    const copyEl = $("membersHeaderCopy");
    if (ico) {
      ico.className = `pp-browse-ico ${cfg.accent}`;
      ico.innerHTML = `<i class="fa-solid ${cfg.icon}"></i>`;
    }
    if (titleEl) {
      const activeTotal = DB.members.filter(m => m.isActive !== false).length;
      const total = syncFailed && !DB.members.length ? "—" : activeTotal;
      titleEl.innerHTML = cfg.showBadge
        ? `${esc(cfg.title)} <span class="pp-browse-badge" id="browseTotalBadge">${esc(total)}</span>`
        : esc(cfg.title);
    }
    if (subEl) subEl.textContent = cfg.subtitle();
    document.title = `ProFit | Members · ${cfg.title}`;
    if (animate && copyEl) {
      clearTimeout(headerFadeTimer);
      copyEl.classList.remove("is-fading");
      void copyEl.offsetWidth;
      copyEl.classList.add("is-fading");
      headerFadeTimer = setTimeout(() => copyEl.classList.remove("is-fading"), 160);
    }
  }
  function renderAll() {
    renderBrowse();
    renderApps();
    renderDetail();
    updateHeader(false);
    hydratePhotos();
  }
  function setTab(name, { pushHash = true } = {}) {
    const changed = state.tab !== name;
    state.tab = name;
    document.querySelectorAll(".pp-page-tab").forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    document.querySelectorAll("[data-pane]").forEach(p => p.classList.toggle("active", p.dataset.pane === name));
    renderAll();
    if (changed) updateHeader(true);
    if (name === "enroll") $("eName").focus({ preventScroll: true });
    if (pushHash && location.hash.replace(/^#/, "") !== name) {
      history.pushState(null, "", `#${name}`);
    }
  }

  // ---------- Events ----------
  document.querySelectorAll(".pp-page-tab").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));

  // Deep links from the header's quick actions: members.html#enroll, #detail, #browse …
  function tabFromHash() {
    const raw = location.hash.replace(/^#/, "");
    const name = raw && document.querySelector(`.pp-page-tab[data-tab="${raw}"]`) ? raw : "browse";
    setTab(name, { pushHash: false });
  }
  window.addEventListener("hashchange", tabFromHash);
  window.addEventListener("popstate", tabFromHash);

  $("memberSearch").addEventListener("input", e => { state.query = e.target.value; state.page = 1; renderBrowse(); hydratePhotos(); });
  const statusBtn = $("memberStatusBtn");
  const statusMenu = $("memberStatusMenu");
  const sortBtn = $("memberSortBtn");
  const sortMenu = $("memberSortMenu");
  const closeStatusMenu = () => {
    if (statusMenu) statusMenu.hidden = true;
    statusBtn?.setAttribute("aria-expanded", "false");
  };
  const closeSortMenu = () => {
    if (sortMenu) sortMenu.hidden = true;
    sortBtn?.setAttribute("aria-expanded", "false");
  };
  statusBtn?.addEventListener("click", e => {
    e.stopPropagation();
    closeSortMenu();
    if (!statusMenu) return;
    const next = statusMenu.hidden;
    statusMenu.hidden = !next;
    statusBtn.setAttribute("aria-expanded", String(next));
  });
  sortBtn?.addEventListener("click", e => {
    e.stopPropagation();
    closeStatusMenu();
    if (!sortMenu) return;
    const next = sortMenu.hidden;
    sortMenu.hidden = !next;
    sortBtn.setAttribute("aria-expanded", String(next));
  });
  statusMenu?.addEventListener("click", e => {
    const b = e.target.closest("[data-filter]");
    if (!b) return;
    state.filter = b.dataset.filter;
    state.page = 1;
    closeStatusMenu();
    renderBrowse();
    hydratePhotos();
  });
  sortMenu?.addEventListener("click", e => {
    const b = e.target.closest("[data-sort]");
    if (!b) return;
    state.sort = b.dataset.sort;
    state.page = 1;
    closeSortMenu();
    renderBrowse();
    hydratePhotos();
  });
  document.addEventListener("click", e => {
    if (statusMenu && !statusMenu.hidden && !e.target.closest("#memberStatusWrap")) closeStatusMenu();
    if (sortMenu && !sortMenu.hidden && !e.target.closest("#memberSortWrap")) closeSortMenu();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { closeStatusMenu(); closeSortMenu(); }
  });
  const openFrom = e => {
    const el = e.target.closest("[data-open]");
    if (el) openDetail(el.dataset.open);
  };
  $("memberGrid").addEventListener("click", e => {
    const btn = e.target.closest("[data-row-menu]");
    if (btn) {
      e.stopPropagation();
      if (openMenuEl && openMenuEl.dataset.id === btn.dataset.rowMenu) return closeMenu();
      const m = DB.member(btn.dataset.rowMenu);
      if (m) showRowMenu(btn, m);
      return;
    }
    openFrom(e);
  });
  $("memberGrid").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-open]")) { e.preventDefault(); openDetail(e.target.dataset.open); } });
  $("memberPager").addEventListener("click", e => {
    const b = e.target.closest("[data-page]");
    if (!b || b.disabled) return;
    state.page = Number(b.dataset.page);
    renderBrowse();
    hydratePhotos();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.querySelector("#appFilters")?.addEventListener("click", e => {
    const b = e.target.closest("[data-app]");
    if (!b) return;
    state.app = b.dataset.app;
    renderApps();
  });
  $("appList")?.addEventListener("click", e => {
    const b = e.target.closest("[data-app-action]");
    if (!b) return;
    const app = (DB.applications || []).find(a => a.id === b.dataset.id);
    if (!app) return;
    if (b.dataset.appAction === "approve") approveApp(app);
    if (b.dataset.appAction === "decline") declineApp(app);
    if (b.dataset.appAction === "reconsider") reconsiderApp(app);
    if (b.dataset.appAction === "verify") {
      app.paymentVerified = !app.paymentVerified;
      save();
      renderApps();
      if (app.paymentVerified) {
        toast(`Payment verified for ${app.name}.`);
        notify({
          type: "payment", icon: "fa-shield-halved", title: "Payment verified",
          message: `${app.payment || "Payment"} ${app.paymentRef || ""} matched for ${app.name}. Approval unblocked.`,
          tag: "verify:" + app.id
        });
      } else {
        toast(`Payment verification cleared for ${app.name}.`);
      }
    }
  });

  const detailRoot = $("detailRoot");
  detailRoot.addEventListener("click", e => {
    const pg = e.target.closest("[data-picker-page]");
    if (pg && !pg.disabled) {
      state.pickerPage = Number(pg.dataset.pickerPage);
      renderPicker(detailRoot);
      hydratePhotos();
      return;
    }
    const open = e.target.closest("[data-open]");
    if (open) return openDetail(open.dataset.open);
    const sub = e.target.closest("[data-subtab]");
    if (sub) { state.subtab = sub.dataset.subtab; return renderDetail(); }
    const act = e.target.closest("[data-detail-action]");
    if (!act) return;
    const m = DB.member(state.selectedId);
    if (act.dataset.detailAction === "back") { state.selectedId = null; renderDetail(); }
    if (act.dataset.detailAction === "renew" && m) renewalDialog(m);
  });
  detailRoot.addEventListener("input", e => {
    if (e.target.id === "pickerSearch") { state.pickerQuery = e.target.value; state.pickerPage = 1; renderPicker(detailRoot); hydratePhotos(); }
  });
  detailRoot.addEventListener("submit", e => {
    if (e.target.id === "editForm") { e.preventDefault(); saveEdit(e.target); }
  });

  $("enrollForm").addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const name = $("eName").value.trim(), email = $("eEmail").value.trim(), rawPhone = $("ePhone").value.trim(), phone = storedPhone(rawPhone);
    const address = $("eAddress").value.trim(), start = $("eStart").value, method = $("eMethod").value;
    const plan = document.querySelector('input[name="ePlan"]:checked')?.value;
    const record = $("eRecord").checked;
    const isStudent = Boolean($("eStudent")?.checked);
    const includeRegFee = Boolean($("eRegFee")?.checked);
    const ref = ($("eRef")?.value || "").trim();
    const isGcash = (METHOD_CODE[method] || "CASH") === "GCASH";
    let ok = true;
    if (!validFullName(name)) { setErr("eName", "Enter your first and last name."); ok = false; }
    if (!validEmail(email)) { setErr("eEmail", "Enter a valid email address."); ok = false; }
    else if (findByEmail(email)) { setErr("eEmail", "A member with this email already exists."); ok = false; }
    if (!validPhone(rawPhone)) { setErr("ePhone", "Enter a 10-digit PH mobile number (e.g. 917 123 4567)."); ok = false; }
    if (!start) { setErr("eStart", "Choose a start date."); ok = false; }
    if (!plan) { setErr("ePlan", "Choose a plan."); ok = false; }
    if (record && isGcash && !ref) { setErr("eRef", "Enter the 10 to 13 digit GCash reference number."); ok = false; }
    if (!ok) return toast("Please fix the highlighted fields.", true);
    const submitBtn = form.querySelector('button[type="submit"]');
    const runEnroll = async (confirmDuplicatePhone = false) => {
      if (submitBtn) submitBtn.disabled = true;
      try {
        const { member: m, password } = await createMember({
          name,
          email,
          phone,
          address,
          plan,
          method,
          referenceNumber: ref,
          start: parseISO(start),
          recordPayment: record,
          isStudent,
          includeRegFee,
          confirmDuplicatePhone
        });
        const planInfo = PLANS[plan] || PLANS[PLAN_KEYS[0]];
        const totalPesos = planEffectivePrice(planInfo, isStudent) + (includeRegFee ? regFeeAmount(isStudent) : 0);
        const enrollSummary = {
          planLabel: planInfo.label + (isStudent ? " (Student)" : "") + (includeRegFee ? " + Reg Fee" : ""),
          duration: `${planInfo.days} day${planInfo.days === 1 ? "" : "s"}`,
          method: record ? method : "Not recorded yet",
          total: record ? money(totalPesos) : "₱0",
        };
        form.reset();
        fillEnrollDefaults();
        toast(`${name} is enrolled${m ? ` as ${m.id}` : ""}.`);
        if (m) openDetail(m.id);
        showTempPassword(name, email, password, enrollSummary);
      } catch (err) {
        if (!confirmDuplicatePhone && err.status === 409 && err.payload?.code === "duplicate_phone") {
          const matches = Array.isArray(err.payload.matches) ? err.payload.matches : [];
          const listHtml = matches.length
            ? `<ul style="margin:10px 0 0 18px;padding:0;line-height:1.6">${matches.map(item => `<li><strong>${esc(item.name || "Name not set")}</strong> &mdash; ${esc(item.status || "Unknown")}</li>`).join("")}</ul>`
            : "";
          modal({
            title: "Phone number already in use",
            confirmText: "Continue anyway",
            cancelText: "Cancel",
            body: `<p class="pp-muted">This phone number matches an existing member account:</p>${listHtml}<p class="pp-muted" style="margin-top:10px">You can still continue if this is a shared family phone number.</p>`,
            onConfirm: async () => { await runEnroll(true); }
          });
          return;
        }
        toast(err.message || "The member could not be saved.", true);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    };
    await runEnroll(false);
  });
  const syncEnrollMethod = () => {
    const wrap = $("eGcashWrap");
    if (!wrap) return;
    const show = Boolean($("eRecord")?.checked) && (METHOD_CODE[$("eMethod")?.value] || "CASH") === "GCASH";
    wrap.hidden = !show;
  };
  $("enrollForm").addEventListener("change", e => {
    if (e.target.name === "ePlan") updateEnrollAmount();
    if (e.target.id === "eMethod" || e.target.id === "eRecord" || e.target.id === "eStudent" || e.target.id === "eRegFee") { syncEnrollMethod(); updateEnrollAmount(); }
  });
  $("enrollForm").addEventListener("reset", () => setTimeout(() => { fillEnrollDefaults(); syncEnrollMethod(); }, 0));
  syncEnrollMethod();

  // Top bar search opens this page with ?q=... and dashboard donut opens with ?plan=...
  const urlParams = new URLSearchParams(location.search);
  const q = urlParams.get("q");
  if (q) { state.query = q; $("memberSearch").value = q; }
  const planParam = urlParams.get("plan");
  if (planParam) { state.plan = String(planParam).trim().toLowerCase(); }
  $("memberSummary").addEventListener("click", e => {
    if (e.target.closest("[data-show-deactivated]")) {
      state.filter = "deactivated";
      state.page = 1;
      renderBrowse();
      hydratePhotos();
      return;
    }
    if (!e.target.closest("[data-clear-plan]")) return;
    state.plan = "";
    state.page = 1;
    const next = new URL(location.href);
    next.searchParams.delete("plan");
    history.replaceState(null, "", next.pathname + next.search + next.hash);
    renderBrowse();
    hydratePhotos();
  });

  $("memberTableWrap").addEventListener("click", e => {
    const btn = e.target.closest("[data-row-menu]");
    if (btn) {
      e.stopPropagation();
      if (openMenuEl && openMenuEl.dataset.id === btn.dataset.rowMenu) return closeMenu();
      const m = DB.member(btn.dataset.rowMenu);
      if (m) showRowMenu(btn, m);
      return;
    }
    const row = e.target.closest("[data-row]");
    if (row) openDetail(row.dataset.row);
  });
  $("memberTableWrap").addEventListener("keydown", e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-row]")) { e.preventDefault(); openDetail(e.target.dataset.row); }
  });
  document.querySelectorAll("[data-view-mode]").forEach(b => b.addEventListener("click", () => { state.view = b.dataset.viewMode; renderBrowse(); }));
  // A phone gets cards, a desktop gets the table, even if the window is resized after load.
  matchMedia("(max-width: 768px)").addEventListener("change", e => { state.view = e.matches ? "cards" : "table"; renderBrowse(); });
  // Re-render enrollment plan cards and amounts whenever live plan prices refresh from /api/plans/.
  window.addEventListener("profit:plans-updated", () => {
    const selected = document.querySelector('input[name="ePlan"]:checked')?.value;
    buildEnroll();
    if (selected) {
      const match = document.querySelector(`input[name="ePlan"][value="${selected}"]`);
      if (match) match.checked = true;
      updateEnrollAmount();
    }
    renderAll();
  });

  document.addEventListener("click", e => {
    const retry = e.target.closest("#memberRetryBtn");
    if (!retry || retry.disabled) return;
    retry.disabled = true;
    retry.innerHTML = `<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Retrying...`;
    syncFailed = false;
    Promise.resolve(DB.sync ? DB.sync() : null).finally(() => renderAll());
  });
  const afterSync = window.pfAfterSync || (fn => fn());
  document.addEventListener("profit:synced", e => {
    syncFailed = e?.detail?.ok === false;
    afterSync(renderAll);
  });
  buildEnroll();
  if (DB.members && DB.members.length) renderAll();
  else afterSync(renderAll);
  tabFromHash();
})();
