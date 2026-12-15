/* Owner Settings — Full-Screen In-Page Archive & Deactivated View (matches Help & Support) */
(function () {
  "use strict";

  const navLink = document.getElementById("stArchiveNav");
  const card = document.getElementById("archive");
  const openBtn = document.getElementById("stOpenArchiveBtn");
  const shell = document.querySelector(".st-shell");
  const view = document.getElementById("stArchiveView");
  const backBtn = document.getElementById("stArchBack");
  const closeBtn = document.getElementById("stArchClose");
  const titleEl = document.getElementById("stArchTitleText");
  const menuEl = document.getElementById("stArchMenu");
  const detailEl = document.getElementById("stArchDetail");
  const listEl = document.getElementById("stArchList");
  const msgEl = document.getElementById("stArchMsg");

  if (!view || !menuEl || !detailEl || !listEl) return;

  let activeCat = "";
  const data = { announcements: [], members: [], trainers: [], cashiers: [] };

  function esc(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function arrOf(res) {
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.results)) return res.results;
    if (res && Array.isArray(res.items)) return res.items;
    return [];
  }

  function say(text, isErr) {
    if (!msgEl) return;
    msgEl.textContent = text || "";
    msgEl.hidden = !text;
    msgEl.classList.toggle("is-err", Boolean(isErr));
  }

  function updateCounts() {
    const subs = {
      announcements: `${data.announcements.length} archived notice${data.announcements.length === 1 ? "" : "s"}`,
      members: `${data.members.length} deactivated member account${data.members.length === 1 ? "" : "s"}`,
      trainers: `${data.trainers.length} deactivated trainer account${data.trainers.length === 1 ? "" : "s"}`,
      cashiers: `${data.cashiers.length} deactivated cashier account${data.cashiers.length === 1 ? "" : "s"}`,
    };
    Object.keys(subs).forEach(k => {
      const el = document.getElementById(`stArchSub-${k}`);
      if (el) el.textContent = subs[k];
    });
  }

  function renderCategory() {
    const items = data[activeCat] || [];
    if (!items.length) {
      const labels = {
        announcements: "No archived announcements.",
        members: "No deactivated members.",
        trainers: "No deactivated trainers.",
        cashiers: "No deactivated cashiers.",
      };
      listEl.innerHTML = `<div class="st-arch-empty">${esc(labels[activeCat] || "Nothing archived here.")}</div>`;
      return;
    }

    listEl.innerHTML = items.map(it => {
      if (activeCat === "announcements") {
        const dt = it.event_date ? `Event: ${it.event_date}` : "Archived notice";
        return `<div class="st-arch-row">
          <div class="st-arch-copy">
            <strong>${esc(it.title || "Untitled announcement")}</strong>
            <small>${esc(dt)} · ${esc(it.audience || "everyone")}</small>
          </div>
          <button type="button" class="st-arch-btn" data-arch-act="restore-ann" data-arch-id="${esc(it.id)}">Restore</button>
        </div>`;
      }
      if (activeCat === "members") {
        const name = it.full_name || `${it.first_name || ""} ${it.last_name || ""}`.trim() || it.email || "Member";
        return `<div class="st-arch-row">
          <div class="st-arch-copy">
            <strong>${esc(name)}</strong>
            <small>${esc(it.email || it.member_id || "Deactivated member")}</small>
          </div>
          <button type="button" class="st-arch-btn" data-arch-act="reactivate-member" data-arch-id="${esc(it.id)}">Reactivate</button>
        </div>`;
      }
      if (activeCat === "trainers") {
        return `<div class="st-arch-row">
          <div class="st-arch-copy">
            <strong>${esc(it.name || it.email || "Trainer")}</strong>
            <small>${esc(it.specialization || it.email || "Deactivated trainer")}</small>
          </div>
          <button type="button" class="st-arch-btn" data-arch-act="reactivate-trainer" data-arch-id="${esc(it.id)}">Reactivate</button>
        </div>`;
      }
      return `<div class="st-arch-row">
        <div class="st-arch-copy">
          <strong>${esc(it.name || it.full_name || it.email || "Cashier")}</strong>
          <small>${esc(it.email || "Deactivated cashier")}</small>
        </div>
        <a class="st-arch-btn" href="/cashiers">Manage</a>
      </div>`;
    }).join("");
  }

  async function loadAll() {
    try {
      const api = window.ProFitAPI;
      const [anns, mems, trs, csh] = await Promise.allSettled([
        api.get("/staff/announcements/"),
        api.get("/staff/members/"),
        api.get("/staff/trainers/"),
        api.get("/staff/cashiers/"),
      ]);
      data.announcements = anns.status === "fulfilled"
        ? arrOf(anns.value).filter(x => String(x.status || "").toLowerCase() === "archived")
        : [];
      data.members = mems.status === "fulfilled"
        ? arrOf(mems.value).filter(x => x.is_active === false || x.account_active === false)
        : [];
      data.trainers = trs.status === "fulfilled"
        ? arrOf(trs.value).filter(x => x.invite_status === "DEACTIVATED" || x.account_active === false)
        : [];
      data.cashiers = csh.status === "fulfilled"
        ? arrOf(csh.value).filter(x => String(x.status_key || "").toLowerCase() === "deactivated" || x.is_active === false)
        : [];
      updateCounts();
      if (activeCat) renderCategory();
    } catch (_) {
      if (activeCat) listEl.innerHTML = `<div class="st-arch-empty">Could not load archive right now.</div>`;
    }
  }

  function showArchiveMenu() {
    activeCat = "";
    say("");
    if (shell) shell.hidden = true;
    const helpView = document.getElementById("stHelpView");
    if (helpView) helpView.hidden = true;
    view.hidden = false;
    menuEl.hidden = false;
    detailEl.hidden = true;
    if (backBtn) backBtn.hidden = true;
    if (titleEl) titleEl.textContent = "Archive & Deactivated";
    loadAll();
  }

  function closeArchiveView() {
    if (activeCat) {
      showArchiveMenu();
      return;
    }
    say("");
    view.hidden = true;
    if (shell) shell.hidden = false;
  }

  openBtn?.addEventListener("click", showArchiveMenu);
  closeBtn?.addEventListener("click", closeArchiveView);

  menuEl.addEventListener("click", e => {
    const btn = e.target.closest("[data-arch-open]");
    if (!btn) return;
    activeCat = btn.dataset.archOpen;
    say("");
    menuEl.hidden = true;
    detailEl.hidden = false;
    if (backBtn) backBtn.hidden = false;
    if (titleEl) titleEl.textContent = btn.dataset.archTitle || "Archive";
    renderCategory();
  });

  listEl.addEventListener("click", async e => {
    const btn = e.target.closest("[data-arch-act]");
    if (!btn) return;
    const act = btn.dataset.archAct;
    const id = btn.dataset.archId;
    btn.disabled = true;
    say("");
    try {
      const api = window.ProFitAPI;
      if (act === "restore-ann") {
        await api.patch(`/staff/announcements/${id}/`, { status: "draft" });
        say("Announcement restored as a draft.");
      } else if (act === "reactivate-member") {
        await api.post(`/staff/members/${id}/reactivate/`, {});
        say("Member account reactivated.");
      } else if (act === "reactivate-trainer") {
        await api.patch(`/staff/trainers/${id}/`, {
          account_active: true,
          status: "active",
          is_active: true,
        });
        say("Trainer account reactivated.");
      }
      await loadAll();
    } catch (err) {
      say(err.message || "Could not update record.", true);
      btn.disabled = false;
    }
  });

  async function resolveRole() {
    const r0 = String(window.ProFitAuth?.role || window.ProFitAuth?.user?.role || "").toUpperCase();
    if (r0) return r0;
    try {
      const me = await window.ProFitAPI.get("/auth/me/");
      return String(me?.role || "").toUpperCase();
    } catch (_) {
      return "";
    }
  }

  async function init() {
    try {
      const role = await resolveRole();
      if (!["OWNER", "ADMIN"].includes(role)) return;
      if (navLink) navLink.hidden = false;
      if (card) card.hidden = false;
    } catch (_) {
      /* Non-owner — keep Archive hidden in Settings. */
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
