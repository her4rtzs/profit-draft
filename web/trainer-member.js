// Member: see my trainer, trainer contact & schedule, ask for one or change it, and cancel a pending request.
(() => {
  const card = document.getElementById("trainerCard");
  if (!card) return;
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtTime = t => {
    if (!t) return "";
    const parts = String(t).split(":");
    const h = parseInt(parts[0], 10);
    const m = parts[1] || "00";
    if (!Number.isFinite(h)) return String(t);
    const suf = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${m} ${suf}`;
  };

  function render(d) {
    const t = d.trainer;
    const p = d.pending_request;
    const sessions = Array.isArray(d.sessions) ? d.sessions : [];
    const options = (d.options || []).map(o => `<option value="${o.id}" ${o.is_full ? "disabled" : ""}>${esc(o.name)}${o.specialization ? " · " + esc(o.specialization) : ""}${o.is_full ? " (full)" : ""}</option>`).join("");
    const telHref = t && t.phone ? `tel:${String(t.phone).replace(/[^+\d]/g, "")}` : "";
    const contactHref = telHref || (t && t.email ? `mailto:${t.email}` : "");
    const contactLabel = telHref ? "Call trainer" : "Email trainer";
    const avaSrc = t && window.ProFitAvatar ? window.ProFitAvatar.resolve(t.photo, t.email || t.name) : "";
    const initials = t && t.name ? t.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase() : "PT";

    const scheduleHtml = t && sessions.length
      ? `<div class="mt-section">
           <div class="mt-section-head">
             <div>
               <h4>Training schedule</h4>
               <small>Weekly sessions with ${esc(t.name)}</small>
             </div>
             <button type="button" class="mt-btn-ghost" data-mt-goto-schedule>View full schedule</button>
           </div>
           <div class="mt-sched-grid">
             ${sessions.slice(0, 4).map(s => {
               const day = s.day ? String(s.day).slice(0, 3) : "Day";
               const timeLabel = fmtTime(s.time);
               const meta = [timeLabel, s.mins ? `${s.mins} min` : "", s.room || ""].filter(Boolean).join(" · ");
               return `<div class="mt-sched-slot">
                 <span class="mt-sched-day">${esc(day)}</span>
                 <strong class="mt-sched-name">${esc(s.name || "Training Session")}</strong>
                 <small class="mt-sched-time">${esc(meta || "At the gym")}</small>
               </div>`;
             }).join("")}
           </div>
         </div>`
      : "";

    const requestBlock = p
      ? `<div class="mt-section mt-pending-row">
           <span class="pf-status-badge is-expiring">Change request pending${p.trainer_name ? ` · ${esc(p.trainer_name)}` : ""}</span>
           <button class="mt-btn-ghost" type="button" data-cancel="${p.id}">Cancel request</button>
         </div>`
      : `<div class="mt-section mt-req-drawer" id="trainerReqDrawer" ${t ? "hidden" : ""}>
           <form class="ann-form" id="trainerReq" novalidate>
             <div class="ann-field"><label for="trainerPick">${t ? "Request a different trainer" : "Choose a trainer"}</label>
               <select id="trainerPick"><option value="">Any available trainer</option>${options}</select></div>
             <div class="ann-field"><label for="trainerNote">Note (optional)</label><input id="trainerNote" maxlength="500" placeholder="Goals, schedule, anything the trainer should know"></div>
             <div class="mt-btn-row">
               <button class="mt-btn-primary" type="submit">${t ? "Submit request" : "Request a trainer"}</button>
               ${t ? `<button class="mt-btn-ghost" type="button" id="trainerReqCancel">Cancel</button>` : ""}
             </div>
           </form>
         </div>`;

    card.innerHTML = `<div class="mt-shell">
      <div class="mt-head">
        <div>
          <h3>My trainer</h3>
          <p>${t ? "Your assigned personal trainer and contact details." : "Request a trainer and the gym owner will confirm your match."}</p>
        </div>
        ${t ? `<div class="mt-btn-row">
          ${!p ? `<button type="button" class="mt-btn-ghost" id="trainerReqToggle">Request change</button>` : ""}
          ${contactHref ? `<a class="mt-btn-primary" href="${esc(contactHref)}">${esc(contactLabel)}</a>` : ""}
        </div>` : ""}
      </div>

      ${t ? `<div class="mt-profile">
        <div class="mt-ava">
          ${avaSrc ? `<img src="${avaSrc}" alt="${esc(t.name)}">` : `<span>${esc(initials)}</span>`}
        </div>
        <div class="mt-id">
          <div class="mt-id-row">
            <h4>${esc(t.name)}</h4>
            <span class="pf-status-badge ${t.on_leave ? "is-expired" : "is-active"}">${t.on_leave ? "On leave" : "Assigned"}</span>
          </div>
          <p class="mt-spec">${esc(t.specialization || "Personal Trainer")}</p>
          ${t.bio ? `<p class="mt-bio">${esc(t.bio)}</p>` : ""}
        </div>
      </div>

      <div class="mt-meta-grid">
        <div class="mt-meta-cell">
          <span class="mt-meta-k">Contact number</span>
          <span class="mt-meta-v">${telHref ? `<a href="${esc(telHref)}">${esc(t.phone)}</a>` : `<span class="mt-muted">Not provided yet</span>`}</span>
        </div>
        <div class="mt-meta-cell">
          <span class="mt-meta-k">Email address</span>
          <span class="mt-meta-v">${t.email ? `<a href="mailto:${esc(t.email)}">${esc(t.email)}</a>` : `<span class="mt-muted">Not provided</span>`}</span>
        </div>
        <div class="mt-meta-cell">
          <span class="mt-meta-k">Availability</span>
          <span class="mt-meta-v">${esc(t.availability || "Ask at the front desk")}</span>
        </div>
      </div>` : ""}

      ${scheduleHtml}
      ${requestBlock}
      <p class="ann-msg" id="trainerMsg" role="status" aria-live="polite" style="margin:0;"></p>
    </div>`;
  }

  async function load() {
    const wrap = card.closest("section");
    try {
      const data = await window.ProFitAPI.get("/trainer/me/");
      if (wrap) wrap.hidden = false;
      render(data);
    } catch (err) {
      const isAuthErr = err?.status === 401 || err?.status === 403 || /authentication credentials/i.test(String(err?.message || ""));
      if (isAuthErr) {
        if (wrap) wrap.hidden = true;
        card.innerHTML = "";
        return;
      }
      card.innerHTML = `<div class="mt-shell"><p class="ann-msg">${esc(err.message || "Trainer details are not available right now.")}</p></div>`;
    }
  }

  const say = (text, err = false) => {
    const el = document.getElementById("trainerMsg");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("err", err);
  };

  card.addEventListener("submit", async e => {
    if (!e.target.matches("#trainerReq")) return;
    e.preventDefault();
    const pick = document.getElementById("trainerPick").value;
    const body = { note: document.getElementById("trainerNote").value.trim() };
    if (pick) body.trainer_id = Number(pick);
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      await window.ProFitAPI.post("/trainer-requests/", body);
      await load();
      say("Request sent. The gym will confirm your trainer.");
    } catch (err) {
      say(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  card.addEventListener("click", async e => {
    if (e.target.closest("#trainerReqToggle")) {
      const drawer = document.getElementById("trainerReqDrawer");
      if (drawer) drawer.hidden = !drawer.hidden;
      return;
    }
    if (e.target.closest("#trainerReqCancel")) {
      const drawer = document.getElementById("trainerReqDrawer");
      if (drawer) drawer.hidden = true;
      return;
    }
    if (e.target.closest("[data-mt-goto-schedule]")) {
      document.querySelector('.member-sidebar .nav-link[data-tab="schedule"]')?.click();
      return;
    }
    const b = e.target.closest("[data-cancel]");
    if (!b) return;
    b.disabled = true;
    try {
      await window.ProFitAPI.post(`/trainer-requests/${b.dataset.cancel}/cancel/`, {});
      await load();
      say("Request cancelled.");
    } catch (err) {
      say(err.message, true);
    } finally {
      b.disabled = false;
    }
  });

  load();
})();
