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

  const GOAL_KEYWORDS = {
    strength: ["strength", "muscle", "bulk", "hypertrophy", "lift", "barbell", "weight training", "power"],
    hiit: ["hiit", "fat loss", "weight loss", "burn", "lean", "cardio", "slim", "cut", "toning"],
    conditioning: ["conditioning", "endurance", "stamina", "cardio", "running", "marathon", "athletic"],
    boxing: ["boxing", "punch", "combat", "bag", "sparring", "fight"],
    crossfit: ["crossfit", "wod", "olympic", "metcon"],
    functional: ["functional", "core", "posture", "daily", "agility", "balance"],
    flexibility: ["flexibility", "stretch", "yoga", "split"],
    mobility: ["mobility", "rehab", "injury", "recovery", "joint"],
    hirox: ["hirox", "hyrox", "race", "sled"],
  };

  function memberGoalText() {
    try {
      const m = JSON.parse(localStorage.getItem("profit-member-logged-in") || "null");
      const key = "profit-member-tools-v1:" + (m && (m.id || m.email) ? String(m.id || m.email) : "guest");
      const st = JSON.parse(localStorage.getItem(key) || "null");
      const goals = Array.isArray(st?.goals) ? st.goals.filter(g => !g.done).map(g => String(g.text || "")) : [];
      return goals.join(" ").toLowerCase();
    } catch {
      return "";
    }
  }

  function rankOptions(rawOptions) {
    const gText = memberGoalText();
    return (rawOptions || []).map(o => {
      const specText = String(o.specialization || "").toLowerCase();
      let score = 0;
      const reasons = [];
      if (gText && specText) {
        Object.keys(GOAL_KEYWORDS).forEach(k => {
          if (specText.includes(k) && GOAL_KEYWORDS[k].some(kw => gText.includes(kw))) {
            score += 2;
            reasons.push(k.toUpperCase());
          }
        });
      }
      if (!o.is_full) score += 0.5;
      return { ...o, _score: score, _matched: reasons.length > 0 };
    }).sort((a, b) => b._score - a._score);
  }

  let feedbackItems = [];
  let selectedRating = 0;

  function feedbackSectionHtml(t) {
    if (!t) return "";
    const myExisting = feedbackItems.find(f => f.direction === "member_to_trainer");
    const stars = [1, 2, 3, 4, 5].map(n =>
      `<button type="button" data-fb-star="${n}" aria-label="Rate ${n} star${n > 1 ? "s" : ""}" style="background:none;border:none;font-size:26px;line-height:1;cursor:pointer;padding:2px 5px;color:${n <= selectedRating ? "#F5C518" : "rgba(255,255,255,.28)"}">${n <= selectedRating ? "★" : "☆"}</button>`
    ).join("");
    const dedupedItems = [];
    let seenMine = false;
    for (const f of feedbackItems) {
      if (f.direction === "member_to_trainer") {
        if (seenMine) continue;
        seenMine = true;
      }
      dedupedItems.push(f);
    }
    const listHtml = dedupedItems.length
      ? dedupedItems.slice(0, 6).map(f => {
        const isFromMember = f.direction === "member_to_trainer";
        const st = f.rating ? `<span style="color:#F5C518;margin-left:6px">${"★".repeat(f.rating)}${"☆".repeat(5 - f.rating)}</span>` : "";
        const dt = f.created_at ? new Date(f.created_at).toLocaleDateString("en-PH", { month: "short", day: "numeric" }) : "";
        return `<div style="padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:3px;font-size:12px;">
              <strong>${isFromMember ? "Your last rating" : `From ${esc(f.trainer_name || "your trainer")}`}${st}</strong>
              <span style="opacity:.65;">${esc(dt)}</span>
            </div>
            <div style="font-size:13px;opacity:.92;white-space:pre-wrap;">${esc(f.comment)}</div>
          </div>`;
      }).join("")
      : `<p style="margin:0;font-size:12.5px;opacity:.68;">No feedback yet. Share how your training is going.</p>`;
    return `<div class="mt-section" id="trainerFeedbackSection" style="display:grid;gap:12px;">
      <div class="mt-section-head">
        <div>
          <h4>Trainer Feedback</h4>
          <small>Share your experience with ${esc(t.name)} or read notes from your trainer.</small>
        </div>
      </div>
      <form id="trainerFeedbackForm" novalidate style="display:grid;gap:10px;width:100%;">
        <div style="padding:14px;border-radius:12px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.025);display:grid;gap:8px;justify-items:center;text-align:center;">
          <span style="font-size:13px;font-weight:700;">${myExisting ? "Update your rating" : "Rate your trainer"}</span>
          <div style="display:flex;align-items:center;gap:4px;" role="group" aria-label="Star rating">${stars}</div>
          <small id="trainerFbStarHint" style="font-size:12px;opacity:.7;">${selectedRating ? `You selected ${selectedRating} / 5 stars` : "Tap a star to rate your trainer"}</small>
        </div>
        <label for="trainerFbComment" style="font-size:12.5px;font-weight:700;opacity:.9;">Notes for your trainer</label>
        <textarea id="trainerFbComment" rows="3" maxlength="1000" placeholder="What worked well? What could improve in your next session?" style="width:100%;box-sizing:border-box;padding:12px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.14);background:rgba(10,14,23,.55);color:inherit;font:inherit;font-size:13.5px;line-height:1.45;resize:vertical;"></textarea>
        <div style="display:flex;justify-content:flex-end;">
          <button class="mt-btn-primary" id="trainerFbSubmit" type="submit" ${selectedRating < 1 ? "disabled" : ""}>${myExisting ? "Update Feedback" : "Submit Feedback"}</button>
        </div>
      </form>
      <div style="display:grid;gap:8px;padding-top:6px;border-top:1px solid rgba(255,255,255,.08);">
        <span style="font-size:12px;font-weight:700;color:#F5C518;">Feedback History</span>
        ${listHtml}
      </div>
    </div>`;
  }

  function render(d) {
    const t = d.trainer;
    const p = d.pending_request;
    const sessions = Array.isArray(d.sessions) ? d.sessions : [];
    const ranked = rankOptions(d.options || []);
    const options = ranked.map(o => `<option value="${o.id}" ${o.is_full ? "disabled" : ""}>${esc(o.name)}${o.specialization ? " · " + esc(o.specialization) : ""}${o._matched ? " ★ Recommended" : ""}${o.is_full ? " (full)" : ""}</option>`).join("");
    const recList = ranked.filter(o => !o.is_full).slice(0, 3);
    const hasGoalMatch = recList.some(o => o._matched);
    const recHtml = recList.length
      ? `<div class="mt-rec-wrap" style="margin-bottom:12px;">
           <div style="font-size:12px;font-weight:700;margin-bottom:8px;opacity:.85;">${hasGoalMatch ? "Recommended for your health goals" : "Available trainers"}</div>
           <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;">
             ${recList.map(o => `<button type="button" class="mt-rec-card" data-pick-rec="${o.id}" style="text-align:left;padding:10px 12px;border-radius:11px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.04);color:inherit;cursor:pointer;display:grid;gap:3px;">
               <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                 <strong style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(o.name)}</strong>
                 ${o._matched ? `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:999px;background:#F5C518;color:#0B1530;flex:none;">Match</span>` : ""}
               </div>
               <small style="font-size:11.5px;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(o.specialization || "Personal Trainer")}</small>
               ${o.rating_count ? `<small style="font-size:11.5px;color:#F5C518;font-weight:700;">★ ${esc(o.rating_avg)} <span style="opacity:.7;color:inherit;font-weight:500;">(${o.rating_count} review${o.rating_count === 1 ? "" : "s"})</span></small>` : `<small style="font-size:11px;opacity:.55;">No ratings yet</small>`}
               ${Array.isArray(o.recent_reviews) && o.recent_reviews.length ? `<small style="font-size:11px;opacity:.78;font-style:italic;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">“${esc(o.recent_reviews[0].comment)}”</small>` : ""}
             </button>`).join("")}
           </div>
         </div>`
      : "";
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
        const todayShort = new Date().toLocaleDateString("en-US", { timeZone: "Asia/Manila", weekday: "short" });
        const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
        const sessDate = s.session_date || s.date || "";
        const isToday = sessDate ? sessDate === todayIso : day.toLowerCase() === todayShort.toLowerCase();
        const rawSt = String(s.status || "").toLowerCase();
        let stLabel = "Upcoming";
        let stBg = "rgba(34,197,94,.16)";
        let stColor = "#22c55e";
        if (rawSt === "cancelled" || s.is_cancelled || s.cancelled) {
          stLabel = "Cancelled";
          stBg = "rgba(239,68,68,.16)";
          stColor = "#f87171";
        } else if (rawSt === "completed" || (sessDate && sessDate < todayIso)) {
          stLabel = "Completed";
          stBg = "rgba(148,163,184,.16)";
          stColor = "#94a3b8";
        }
        const timeLabel = fmtTime(s.time);
        const subMeta = [s.mins ? `${s.mins} min` : "", s.room || ""].filter(Boolean).join(" · ");
        return `<div class="mt-sched-slot">
                 <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                   <span style="display:inline-flex;align-items:center;gap:6px;">
                     <span class="mt-sched-day">${esc(day)}</span>
                     ${isToday ? '<span style="padding:2px 7px;border-radius:999px;background:#F5C518;color:#0B1530;font-size:10px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;">TODAY</span>' : ""}
                   </span>
                   ${timeLabel ? `<span style="font-size:12px;font-weight:700;opacity:.92;">${esc(timeLabel)}</span>` : ""}
                 </div>
                 <strong class="mt-sched-name">${esc(s.name || "Training Session")}</strong>
                 <small class="mt-sched-time">${esc(subMeta || "At the gym")}</small>
                 <div style="margin-top:4px;">
                   <span style="display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;background:${stBg};color:${stColor};">${stLabel}</span>
                 </div>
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
             ${recHtml}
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

      <div class="mt-meta-grid" style="gap:10px;">
        <div class="mt-meta-cell" style="padding:10px 12px;">
          <span class="mt-meta-k">Phone</span>
          <span class="mt-meta-v">${telHref ? `<a href="${esc(telHref)}">${esc(t.phone)}</a>` : `<span class="mt-muted">Not set</span>`}</span>
        </div>
        <div class="mt-meta-cell" style="padding:10px 12px;">
          <span class="mt-meta-k">Email</span>
          <span class="mt-meta-v">${t.email ? `<a href="mailto:${esc(t.email)}">${esc(t.email)}</a>` : `<span class="mt-muted">Not set</span>`}</span>
        </div>
        <div class="mt-meta-cell" style="padding:10px 12px;">
          <span class="mt-meta-k">Availability</span>
          <span class="mt-meta-v">${esc(t.availability || "Ask front desk")}</span>
        </div>
      </div>` : ""}

      ${scheduleHtml}
      ${feedbackSectionHtml(t)}
      ${requestBlock}
      <p class="ann-msg" id="trainerMsg" role="status" aria-live="polite" style="margin:0;"></p>
    </div>`;
  }

  async function load() {
    const wrap = card.closest("section");
    try {
      const data = await window.ProFitAPI.get("/trainer/me/");
      if (data && data.trainer) {
        try {
          const fb = await window.ProFitAPI.get("/trainer/feedback/");
          feedbackItems = Array.isArray(fb?.items) ? fb.items : [];
        } catch {
          feedbackItems = [];
        }
      } else {
        feedbackItems = [];
      }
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
    if (e.target.matches("#trainerFeedbackForm")) {
      e.preventDefault();
      const comment = (document.getElementById("trainerFbComment")?.value || "").trim();
      if (!selectedRating) { say("Please choose a star rating (1 to 5).", true); return; }
      if (!comment) { say("Please write a short feedback message.", true); return; }
      const btn = e.target.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        await window.ProFitAPI.post("/trainer/feedback/", { rating: selectedRating, comment });
        selectedRating = 0;
        await load();
        say("Thank you! Your feedback was sent.");
      } catch (err) {
        say(err.message || "Could not send feedback.", true);
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }
    if (!e.target.matches("#trainerReq")) return;
    e.preventDefault();
    const isChangeReq = Boolean(document.getElementById("trainerReqCancel"));
    if (isChangeReq && !window.confirm("Send a request to change your assigned trainer? Your current trainer stays assigned until the gym confirms.")) {
      return;
    }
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
    const starBtn = e.target.closest("[data-fb-star]");
    if (starBtn) {
      selectedRating = Number(starBtn.dataset.fbStar) || 0;
      card.querySelectorAll("[data-fb-star]").forEach(b => {
        const n = Number(b.dataset.fbStar);
        const on = n <= selectedRating;
        b.textContent = on ? "★" : "☆";
        b.style.color = on ? "#F5C518" : "rgba(255,255,255,.28)";
      });
      const hint = document.getElementById("trainerFbStarHint");
      if (hint) hint.textContent = selectedRating ? `You selected ${selectedRating} / 5 stars` : "Tap a star to rate your trainer";
      const subBtn = document.getElementById("trainerFbSubmit");
      if (subBtn) subBtn.disabled = selectedRating < 1;
      return;
    }
    if (e.target.closest("[data-pick-rec]")) {
      const btn = e.target.closest("[data-pick-rec]");
      const sel = document.getElementById("trainerPick");
      if (sel) sel.value = btn.dataset.pickRec;
      card.querySelectorAll("[data-pick-rec]").forEach(b => {
        const on = b === btn;
        b.style.borderColor = on ? "#F5C518" : "rgba(255,255,255,.14)";
        b.style.background = on ? "rgba(245,197,24,.12)" : "rgba(255,255,255,.04)";
      });
      return;
    }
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
