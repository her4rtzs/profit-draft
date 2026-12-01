// Staff trainers: KPIs, directory search/filter/grid-list, modals, assignments, and member requests.
(() => {
  const list = document.getElementById("trList");
  if (!list) return;

  const msg = document.getElementById("trMsg");
  const modalMsg = document.getElementById("trModalMsg");
  const api = window.ProFitAPI;
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const initials = n => (String(n || "?").trim().split(/\s+/).map(w => w[0] || "").join("").slice(0, 2).toUpperCase()) || "TR";

  const say = (text, err = false) => {
    if (!msg) return;
    msg.textContent = text;
    msg.classList.toggle("err", err);
    if (text) setTimeout(() => { if (msg.textContent === text) msg.textContent = ""; }, 5000);
  };
  const sayModal = (text, err = false) => {
    if (!modalMsg) return;
    modalMsg.textContent = text;
    modalMsg.classList.toggle("err", err);
  };

  let trainers = [];
  let trainersState = "loading"; // "loading" | "ready" | "error"
  let trainersPromise = null;
  let members = [];
  let membersLoading = true;
  let membersError = false;
  let membersPromise = null;
  let requests = [];
  let viewMode = "grid";
  let statusFilter = "all";
  let specFilter = "all";

  const ACCENTS = ["gold", "cyan", "violet", "emerald"];
  const opt = (value, label, extra = "") => `<option value="${esc(value)}" ${extra}>${esc(label)}</option>`;

  function fmtReqDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) +
      " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }

  const SKEL_HTML = `<div class="pf-skel-block tr-skel-card" aria-hidden="true"><span class="pf-sk"></span><span class="pf-sk"></span><span class="pf-sk"></span></div>`.repeat(3);

  function updateKPIs() {
    const elTotal = document.getElementById("kpiTotalTrainers");
    const elAvail = document.getElementById("kpiAvailableTrainers");
    const elAssign = document.getElementById("kpiOnAssignment");
    const elUsage = document.getElementById("kpiCapacityUsage");

    if (trainersState !== "ready") {
      if (elTotal) elTotal.textContent = "—";
      if (elAvail) elAvail.textContent = "—";
      if (elAssign) elAssign.textContent = "—";
      if (elUsage) elUsage.textContent = "—";
      return;
    }

    const total = trainers.length;
    const available = trainers.filter(t => isAssignableTrainer(t) && !t.is_full).length;
    const onAssign = trainers.filter(t => Number(t.load || 0) > 0).length;
    const activeTrainers = trainers.filter(isAssignableTrainer);
    const totalLoad = activeTrainers.reduce((s, t) => s + Number(t.load || 0), 0);
    const totalCap = activeTrainers.reduce((s, t) => s + Number(t.max_members || 0), 0);
    const usagePct = totalCap > 0 ? Math.min(100, Math.round((totalLoad / totalCap) * 100)) : 0;

    if (elTotal) elTotal.textContent = String(total);
    if (elAvail) elAvail.textContent = String(available);
    if (elAssign) elAssign.textContent = String(onAssign);
    if (elUsage) elUsage.textContent = `${usagePct}%`;
  }

  function resolvedTrainerStatus(t) {
    if (t.on_leave || t.status === "on_leave") return "on_leave";
    if (t.status === "inactive" || !t.is_active) return "inactive";
    return "active";
  }

  function trainerStatus(t) {
    if (t.invite_status === "INVITE_PENDING") return { key: "pending", label: "Invite Pending", cls: "is-pending" };
    if (t.invite_status === "INVITE_EXPIRED") return { key: "inactive", label: "Invite Expired", cls: "is-inactive" };
    if (t.invite_status === "DEACTIVATED" || t.account_active === false) return { key: "inactive", label: "Deactivated", cls: "is-deactivated" };
    const stKey = resolvedTrainerStatus(t);
    if (stKey === "on_leave") return { key: "on_leave", label: "On Leave", cls: "is-leave" };
    if (stKey === "inactive") return { key: "inactive", label: "Inactive", cls: "is-inactive" };
    if (t.is_full) return { key: "full", label: "Full", cls: "is-full" };
    return { key: "active", label: "Active", cls: "is-active" };
  }

  function isAssignableTrainer(t) {
    const key = trainerStatus(t).key;
    return key === "active" || key === "full";
  }

  const BASE_SPECS = [
    "Conditioning", "CrossFit", "Flexibility", "Functional",
    "HIIT", "Mobility", "Strength", "Weight Loss", "Yoga",
  ];

  function populateSpecializations() {
    const menu = document.getElementById("trSpecMenu");
    const labelEl = document.getElementById("trSpecLabel");
    if (!menu) return;
    const merged = Array.from(new Set([
      ...BASE_SPECS,
      ...trainers.map(t => String(t.specialization || "").trim()).filter(Boolean),
    ])).sort((a, b) => a.localeCompare(b));
    if (specFilter !== "all" && !merged.includes(specFilter)) specFilter = "all";
    if (labelEl) labelEl.textContent = specFilter === "all" ? "All Specializations" : specFilter;
    const items = [{ value: "all", label: "All Specializations" }, ...merged.map(s => ({ value: s, label: s }))];
    menu.innerHTML = items.map(it =>
      `<button type="button" class="tr-combo-item${it.value === specFilter ? " is-selected" : ""}" role="option" aria-selected="${it.value === specFilter}" data-spec-val="${esc(it.value)}"><i class="fa-solid ${it.value === "all" ? "fa-users" : "fa-dumbbell"} pfc-opt-ico ${it.value === "all" ? "is-gold" : "is-cyan"}" aria-hidden="true"></i><span>${esc(it.label)}</span></button>`
    ).join("");
  }

  function trainerCard(t, idx) {
    const accent = ACCENTS[idx % ACCENTS.length];
    const pct = t.max_members ? Math.min(100, Math.round((t.load / t.max_members) * 100)) : 0;
    const capCls = pct >= 90 ? "is-cap-full" : pct >= 70 ? "is-cap-high" : pct >= 40 ? "is-cap-med" : "is-cap-low";
    const st = trainerStatus(t);
    const avatarSrc = window.ProFitAvatar
      ? window.ProFitAvatar.resolve(t.avatar_url, t.email || t.name || t.id)
      : (t.avatar_url || "");
    const avatarHtml = avatarSrc
      ? `<img src="${esc(avatarSrc)}" alt="${esc(t.name)}">`
      : `<span>${esc(initials(t.name))}</span>`;

    return `<article class="tr-card tr-accent-${accent}" data-trainer-id="${t.id}">
      <div class="tr-card-top">
        <div class="tr-avatar">${avatarHtml}</div>
        <div class="tr-card-badges">
          <span class="tr-status ${st.cls}">${st.label}</span>
        </div>
      </div>

      <div class="tr-card-identity">
        <h3>${esc(t.name)}</h3>
        <p class="tr-spec">${esc(t.specialization || "General Fitness & Training")}</p>
      </div>

      <div class="tr-card-meta">
        <div><i class="fa-regular fa-calendar" aria-hidden="true"></i> <span>${esc(t.availability || "Schedule not set")}</span></div>
        <div><i class="fa-solid fa-users" aria-hidden="true"></i> <span>${t.load} / ${t.max_members} Members</span></div>
      </div>

      <div class="tr-progress-row" aria-label="${t.load} of ${t.max_members} members (${pct}%)">
        <div class="tr-progress-track">
          <span class="tr-progress-fill ${capCls}" style="width:${pct}%"></span>
        </div>
        <strong class="tr-progress-pct">${pct}%</strong>
      </div>

      <div class="tr-card-actions">
        <button type="button" class="tr-btn-outline" data-profile="${t.id}"><i class="fa-regular fa-eye" aria-hidden="true"></i> View Profile</button>
        <button type="button" class="tr-btn-edit" data-edit="${t.id}"><i class="fa-solid fa-pen" aria-hidden="true"></i> Edit</button>
      </div>
    </article>`;
  }

  function renderDirectory() {
    list.classList.toggle("is-list", viewMode === "list");
    const countEl = document.getElementById("trCountLabel");

    if (trainersState === "loading") {
      if (countEl) countEl.textContent = "Trainers (—)";
      list.innerHTML = SKEL_HTML;
      return;
    }
    if (trainersState === "error") {
      if (countEl) countEl.textContent = "Trainers (—)";
      return;
    }

    const q = (document.getElementById("trSearch")?.value || "").trim().toLowerCase();

    const filtered = trainers.filter(t => {
      const st = trainerStatus(t).key;
      if (statusFilter === "active" && st !== "active" && st !== "full") return false;
      else if (statusFilter !== "all" && statusFilter !== "active" && st !== statusFilter) return false;
      if (specFilter !== "all" && !String(t.specialization || "").toLowerCase().includes(specFilter.toLowerCase())) return false;
      if (q) {
        const hay = `${t.name} ${t.specialization || ""} ${t.availability || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (countEl) countEl.textContent = `Trainers (${filtered.length})`;

    if (!trainers.length) {
      list.innerHTML = `<div class="tr-empty"><i class="fa-solid fa-dumbbell" aria-hidden="true"></i><strong>No trainers yet</strong><p>Add a trainer profile to get started.</p></div>`;
      return;
    }
    if (!filtered.length) {
      list.innerHTML = `<div class="tr-empty"><i class="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i><strong>No matching trainers</strong><p>Try adjusting your search or filter selection.</p></div>`;
      return;
    }
    list.innerHTML = filtered.map((t, i) => trainerCard(t, i)).join("");
  }

  async function loadTrainers() {
    if (trainersPromise) return trainersPromise;
    trainersState = "loading";
    updateKPIs();
    renderDirectory();

    trainersPromise = (async () => {
      try {
        trainers = await api.get("/staff/trainers/");
        trainersState = "ready";
        updateKPIs();
        populateSpecializations();
        renderDirectory();
        const active = trainers.filter(isAssignableTrainer);
        const asTrainer = document.getElementById("asTrainer");
        if (asTrainer) {
          const keep = asTrainer.value;
          const keepValid = keep && active.some(t => String(t.id) === String(keep));
          asTrainer.innerHTML = active.length
            ? opt("", "Choose trainer...") + active.map(t => opt(t.id, `${t.name}${t.is_full ? " (full)" : ` (${t.load}/${t.max_members})`}`, t.is_full ? "disabled" : "")).join("")
            : opt("", "No active trainers available");
          asTrainer.value = keepValid ? keep : "";
          asTrainer.dispatchEvent(new Event("change"));
        }
      } catch (err) {
        trainersState = "error";
        updateKPIs();
        const countEl = document.getElementById("trCountLabel");
        if (countEl) countEl.textContent = "Trainers (—)";
        list.innerHTML = `<div class="tr-empty"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load trainers</strong><p>${esc(err.message || "Please try again.")}</p><button type="button" class="tr-btn-gold" id="trRetryBtn" style="margin-top:8px">Retry</button></div>`;
        document.getElementById("trRetryBtn")?.addEventListener("click", ev => {
          const btn = ev.currentTarget;
          btn.disabled = true;
          btn.textContent = "Retrying...";
          refreshAll();
        });
      } finally {
        trainersPromise = null;
      }
    })();
    return trainersPromise;
  }

  async function loadCandidates() {
    try {
      const rows = await api.get("/staff/trainers/candidates/");
      const sel = document.getElementById("trUser");
      if (sel) {
        sel.innerHTML = rows.length
          ? rows.map(u => opt(u.id, `${u.name} (${u.email || "no email"})`)).join("")
          : opt("", "No trainer logins without a profile");
      }
    } catch { /* keep current options */ }
  }

  function renderMemberMenu(query = "") {
    const menu = document.getElementById("asMemberMenu");
    if (!menu) return;
    if (membersLoading && !members.length) {
      menu.innerHTML = `<div class="tr-combo-empty">Loading members...</div>`;
      return;
    }
    if (membersError && !members.length) {
      menu.innerHTML = `<div class="tr-combo-empty">Could not load members. Click to retry.</div>`;
      return;
    }
    const q = String(query || "").trim().toLowerCase();
    const selectedId = document.getElementById("asMember")?.value || "";
    const matched = members.filter(m => {
      if (!q) return true;
      const hay = `${m.name || ""} ${m.email || ""} ${m.username || ""}`.toLowerCase();
      return hay.includes(q);
    }).slice(0, 30);

    if (!members.length) {
      menu.innerHTML = `<div class="tr-combo-empty">No members available</div>`;
      return;
    }
    if (!matched.length) {
      menu.innerHTML = `<div class="tr-combo-empty">No matching members</div>`;
      return;
    }
    menu.innerHTML = matched.map(m => {
      const active = String(m.id) === String(selectedId);
      const sub = m.trainer ? `Assigned: ${m.trainer.name}` : (m.email || "No trainer yet");
      return `<button type="button" class="tr-combo-item${active ? " is-selected" : ""}" role="option" aria-selected="${active}" data-member-id="${esc(m.id)}">
        <span class="tr-combo-main">${esc(m.name || m.username || "Member")}</span>
        <small class="tr-combo-sub">${esc(sub)}</small>
      </button>`;
    }).join("");
  }

  async function loadMembers() {
    if (membersPromise) return membersPromise;
    const searchEl = document.getElementById("asMemberSearch");
    membersLoading = true;
    membersError = false;
    if (document.activeElement === searchEl) renderMemberMenu(searchEl?.value || "");
    membersPromise = (async () => {
      try {
        const data = await api.get("/staff/members/", { timeoutMs: 25000 });
        members = Array.isArray(data) ? data : (data?.results || []);
        membersError = false;
      } catch {
        membersError = true;
      } finally {
        membersLoading = false;
        membersPromise = null;
        renderMemberMenu(searchEl?.value || "");
        showCurrent();
      }
    })();
    return membersPromise;
  }

  function showCurrent() {
    const memberId = document.getElementById("asMember")?.value;
    const m = members.find(x => String(x.id) === String(memberId));
    const curEl = document.getElementById("asCurrent");
    const remBtn = document.getElementById("asRemove");
    if (!curEl) return;
    if (!m) {
      curEl.hidden = true;
      curEl.innerHTML = "";
      curEl.classList.remove("has-trainer");
      if (remBtn) remBtn.hidden = true;
      return;
    }
    curEl.hidden = false;
    if (m.trainer) {
      curEl.innerHTML = `<i class="fa-solid fa-user-check" aria-hidden="true"></i> Currently assigned to <strong>${esc(m.trainer.name)}</strong>`;
      curEl.classList.add("has-trainer");
      if (remBtn) remBtn.hidden = false;
    } else {
      curEl.innerHTML = `<i class="fa-regular fa-circle" aria-hidden="true"></i> No trainer assigned yet`;
      curEl.classList.remove("has-trainer");
      if (remBtn) remBtn.hidden = true;
    }
  }

  function renderRequests() {
    const box = document.getElementById("reqList");
    const badge = document.getElementById("reqCountBadge");
    if (!box) return;
    if (badge) {
      badge.textContent = `${requests.length} pending`;
      badge.hidden = requests.length === 0;
    }
    if (!requests.length) {
      box.innerHTML = `<div class="tr-empty tr-empty-compact"><i class="fa-regular fa-circle-check" aria-hidden="true"></i><strong>All caught up</strong><p>No pending trainer requests from members.</p></div>`;
      return;
    }

    const activeTrainers = trainers.filter(isAssignableTrainer);
    box.innerHTML = `<table class="tr-req-table">
      <thead>
        <tr>
          <th>Member</th>
          <th>Requested Trainer</th>
          <th>Date</th>
          <th>Status</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${requests.map(r => {
      const trainerOptions = activeTrainers.length
        ? activeTrainers.map(t => {
          const selected = r.trainer_id && String(r.trainer_id) === String(t.id) ? "selected" : "";
          const disabled = t.is_full ? "disabled" : "";
          return opt(t.id, `${t.name}${t.is_full ? " (full)" : ""}`, `${selected} ${disabled}`);
        }).join("")
        : opt("", "No active trainers");

      return `<tr>
            <td>
              <div class="tr-req-member">
                <div class="tr-req-ava">${esc(initials(r.member_name))}</div>
                <div>
                  <strong>${esc(r.member_name)}</strong>
                  ${r.note ? `<small title="${esc(r.note)}">${esc(r.note)}</small>` : `<small>${r.trainer_name ? "Requested " + esc(r.trainer_name) : "Any available trainer"}</small>`}
                </div>
              </div>
            </td>
            <td>
              <select class="tr-req-select" id="rq${r.id}" aria-label="Trainer to assign for ${esc(r.member_name)}">
                ${trainerOptions}
              </select>
            </td>
            <td class="tr-req-date">${esc(fmtReqDate(r.created_at))}</td>
            <td><span class="tr-req-badge"><i class="fa-regular fa-clock" aria-hidden="true"></i> Pending</span></td>
            <td>
              <div class="tr-req-actions">
                <button type="button" class="tr-btn-approve" data-decide="${r.id}" data-approve="1"><i class="fa-solid fa-check" aria-hidden="true"></i> Approve</button>
                <button type="button" class="tr-btn-decline" data-decide="${r.id}" data-approve="0"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Decline</button>
              </div>
            </td>
          </tr>`;
    }).join("")}
      </tbody>
    </table>`;
  }

  async function loadRequests() {
    const box = document.getElementById("reqList");
    try {
      requests = await api.get("/staff/trainer-requests/?status=PENDING");
      renderRequests();
    } catch (err) {
      if (box) {
        box.innerHTML = `<div class="tr-empty tr-empty-compact"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Could not load requests</strong><p>${esc(err.message || "Please retry.")}</p></div>`;
      }
    }
  }

  async function refreshAll() {
    await Promise.all([loadTrainers(), loadMembers(), loadRequests()]);
    // Re-render requests once trainers are guaranteed loaded so select options match
    renderRequests();
  }

  // ---- Modals (Add/Edit Trainer & View Profile) ----
  const trModal = document.getElementById("trModal");
  const trForm = document.getElementById("trForm");
  const profModal = document.getElementById("trProfileModal");
  let activeProfileId = null;

  function openModal(el) {
    if (!el) return;
    el.hidden = false;
    el.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }
  function closeModal(el) {
    if (!el) return;
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  function randomTempPassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
    let out = "Pf!";
    for (let i = 0; i < 9; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  async function copyText(text, btn) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    if (btn) {
      const orig = btn.innerHTML;
      btn.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> Copied`;
      setTimeout(() => { btn.innerHTML = orig; }, 1800);
    }
  }

  function syncAccessModeUI() {
    const mode = document.querySelector('input[name="trAccessMode"]:checked')?.value || "invite";
    document.querySelectorAll(".tr-access-card").forEach(card => {
      const r = card.querySelector('input[type="radio"]');
      card.classList.toggle("is-selected", !!r?.checked);
    });
    const pwWrap = document.getElementById("trTempPwWrap");
    if (pwWrap) pwWrap.hidden = mode !== "temp_password";
    const pwInput = document.getElementById("trTempPw");
    if (mode === "temp_password" && pwInput && !pwInput.value) {
      pwInput.value = randomTempPassword();
    }
  }

  function openAddModal() {
    trForm.reset();
    sayModal("");
    document.getElementById("trId").value = "";
    document.getElementById("trModalHead").hidden = false;
    trForm.hidden = false;
    document.getElementById("trSuccessView").hidden = true;
    document.getElementById("trCreateFields").hidden = false;
    document.getElementById("trAccessSection").hidden = false;
    const statusWrap = document.getElementById("trEditStatusWrap");
    if (statusWrap) statusWrap.hidden = true;
    const deactBtn = document.getElementById("trDeactivateBtn");
    if (deactBtn) deactBtn.hidden = true;
    document.getElementById("trModalTitle").textContent = "Add Trainer";
    document.getElementById("trModalSub").textContent = "Create a trainer profile and configure their account access.";
    document.getElementById("trSave").textContent = "Add Trainer";
    const inviteRadio = document.querySelector('input[name="trAccessMode"][value="invite"]');
    if (inviteRadio) inviteRadio.checked = true;
    document.getElementById("trTempPw").value = "";
    syncAccessModeUI();
    openModal(trModal);
  }

  function openEditModal(t) {
    sayModal("");
    document.getElementById("trId").value = t.id;
    document.getElementById("trModalHead").hidden = false;
    trForm.hidden = false;
    document.getElementById("trSuccessView").hidden = true;
    document.getElementById("trCreateFields").hidden = true;
    document.getElementById("trAccessSection").hidden = true;
    document.getElementById("trPhone").value = t.phone || "";
    document.getElementById("trSpec").value = t.specialization || "";
    document.getElementById("trAvail").value = t.availability || "";
    document.getElementById("trCap").value = t.max_members;
    document.getElementById("trBio").value = t.bio || "";
    const statusKey = resolvedTrainerStatus(t);
    const isDeactivated = t.invite_status === "DEACTIVATED" || t.account_active === false;
    const statusSel = document.getElementById("trEditStatus");
    const statusWrap = document.getElementById("trEditStatusWrap");
    const statusHint = document.getElementById("trStatusHint");
    if (statusSel) {
      statusSel.value = isDeactivated ? "inactive" : statusKey;
      statusSel.disabled = isDeactivated;
      statusSel.dispatchEvent(new Event("change"));
    }
    if (statusHint) {
      statusHint.textContent = isDeactivated
        ? "Account access is deactivated. Click Reactivate Account below to restore login and set them Active."
        : "Only Active trainers can receive new member assignments.";
    }
    if (statusWrap) statusWrap.hidden = false;
    const deactBtn = document.getElementById("trDeactivateBtn");
    if (deactBtn) {
      deactBtn.hidden = false;
      deactBtn.classList.toggle("is-reactivate", isDeactivated);
      deactBtn.innerHTML = isDeactivated
        ? `<i class="fa-solid fa-user-check" aria-hidden="true"></i> <span>Reactivate Account</span>`
        : `<i class="fa-solid fa-user-slash" aria-hidden="true"></i> <span>Deactivate Account</span>`;
      deactBtn.title = isDeactivated ? "Restore trainer login and portal access" : "Revoke trainer login and portal access";
    }
    document.getElementById("trModalTitle").textContent = `Edit ${t.name}`;
    document.getElementById("trModalSub").textContent = "Update contact, specialization, schedule, capacity, or trainer status.";
    document.getElementById("trSave").textContent = "Save Changes";
    openModal(trModal);
  }

  function showSuccessScreen(res) {
    document.getElementById("trModalHead").hidden = true;
    trForm.hidden = true;
    const sv = document.getElementById("trSuccessView");
    sv.hidden = false;
    trModal?.querySelector(".tr-modal")?.scrollTo({ top: 0 });
    document.getElementById("trSuccName").textContent = res.name || "—";
    document.getElementById("trSuccSpec").textContent = res.specialization || "General Fitness & Training";
    document.getElementById("trSuccCap").textContent = `${res.load ?? 0} / ${res.max_members ?? 20} members`;

    const stEl = document.getElementById("trSuccStatus");
    const invBox = document.getElementById("trSuccInviteBox");
    const tmpBox = document.getElementById("trSuccTempBox");
    if (res.access_mode === "temp_password") {
      stEl.textContent = "Active · Temp Password";
      stEl.className = "tr-status is-active";
      invBox.hidden = true;
      tmpBox.hidden = false;
      document.getElementById("trSuccCreds").value = `Email: ${res.email} | Password: ${res.temp_password}`;
      document.getElementById("trSuccSub").textContent = "Trainer profile and active login account have been created.";
    } else {
      stEl.textContent = "Invite Pending";
      stEl.className = "tr-status is-pending";
      tmpBox.hidden = true;
      invBox.hidden = false;
      document.getElementById("trSuccLink").value = res.invite_url || "";
      document.getElementById("trSuccEmailNote").textContent = res.email_status_note || "";
      document.getElementById("trSuccSub").textContent = res.email_sent
        ? "Trainer profile created and invitation email sent."
        : "Trainer profile created. Share the invitation link below.";
    }
  }

  function openProfileModal(t) {
    activeProfileId = t.id;
    const st = trainerStatus(t);
    document.getElementById("trProfAvatar").textContent = initials(t.name);
    document.getElementById("trProfName").textContent = t.name;
    document.getElementById("trProfSpec").textContent = t.specialization || "General Fitness & Training";
    const pill = document.getElementById("trProfStatusPill");
    if (pill) {
      pill.textContent = st.label;
      pill.className = `tr-status ${st.cls}`;
    }
    document.getElementById("trProfEmail").textContent = t.email || "—";
    document.getElementById("trProfPhone").textContent = t.phone || "—";
    document.getElementById("trProfLoad").textContent = `${t.load} / ${t.max_members} members`;
    document.getElementById("trProfAvail").textContent = t.availability || "Not set";

    const accStatusEl = document.getElementById("trProfAccStatus");
    const resendBtn = document.getElementById("trProfResendBtn");
    const invMsgEl = document.getElementById("trProfInviteMsg");
    if (invMsgEl) { invMsgEl.textContent = ""; invMsgEl.classList.remove("err"); }
    const isPending = t.invite_status === "INVITE_PENDING" || t.invite_status === "INVITE_EXPIRED";
    if (accStatusEl) {
      accStatusEl.textContent = t.invite_status === "INVITE_EXPIRED"
        ? "Invite Expired"
        : t.invite_status === "INVITE_PENDING"
          ? "Invite Pending"
          : (t.invite_status === "DEACTIVATED" || t.account_active === false)
            ? "Deactivated"
            : "Active";
    }
    if (resendBtn) resendBtn.hidden = !isPending;

    document.getElementById("trProfBio").textContent = t.bio || "No bio provided yet.";

    const assigned = members.filter(m => m.trainer && String(m.trainer.id) === String(t.id));
    document.getElementById("trProfMemCount").textContent = String(assigned.length);
    const memListEl = document.getElementById("trProfMemList");
    memListEl.innerHTML = assigned.length
      ? assigned.map(m => `<div class="tr-prof-mem-chip"><span>${esc(initials(m.name))}</span><div><strong>${esc(m.name)}</strong><small>${esc(m.plan || "Member")}</small></div></div>`).join("")
      : `<p class="tr-prof-empty">No members currently assigned to this trainer.</p>`;
    openModal(profModal);
  }

  document.getElementById("openAddTrainer")?.addEventListener("click", openAddModal);
  document.getElementById("closeTrModal")?.addEventListener("click", () => closeModal(trModal));
  document.getElementById("trReset")?.addEventListener("click", () => closeModal(trModal));
  document.getElementById("trAddAnother")?.addEventListener("click", openAddModal);
  document.getElementById("trSuccessDone")?.addEventListener("click", async () => {
    closeModal(trModal);
    await refreshAll();
  });
  document.querySelectorAll('input[name="trAccessMode"]').forEach(r => r.addEventListener("change", syncAccessModeUI));
  document.getElementById("trGenPwBtn")?.addEventListener("click", () => {
    document.getElementById("trTempPw").value = randomTempPassword();
  });
  document.getElementById("trCopyTempBtn")?.addEventListener("click", e => copyText(document.getElementById("trTempPw")?.value, e.currentTarget));
  document.getElementById("trCopyLinkBtn")?.addEventListener("click", e => copyText(document.getElementById("trSuccLink")?.value, e.currentTarget));
  document.getElementById("trCopyCredsBtn")?.addEventListener("click", e => copyText(document.getElementById("trSuccCreds")?.value, e.currentTarget));
  trModal?.addEventListener("click", e => { if (e.target === trModal) closeModal(trModal); });

  document.getElementById("trProfResendBtn")?.addEventListener("click", async e => {
    if (!activeProfileId) return;
    const btn = e.currentTarget;
    const msgEl = document.getElementById("trProfInviteMsg");
    btn.disabled = true;
    try {
      const res = await api.post(`/staff/trainers/${activeProfileId}/resend-invite/`, {});
      if (msgEl) {
        msgEl.classList.remove("err");
        msgEl.innerHTML = `${esc(res.email_status_note || "New invite link ready.")} <button type="button" class="tr-inline-copy" id="trProfCopyFresh">Copy Link</button>`;
        document.getElementById("trProfCopyFresh")?.addEventListener("click", ev => copyText(res.invite_url, ev.currentTarget));
      }
      await refreshAll();
    } catch (err) {
      if (msgEl) {
        msgEl.classList.add("err");
        msgEl.textContent = err.message || "Could not resend invitation.";
      }
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("closeProfModal")?.addEventListener("click", () => closeModal(profModal));
  document.getElementById("closeProfBtn")?.addEventListener("click", () => closeModal(profModal));
  profModal?.addEventListener("click", e => { if (e.target === profModal) closeModal(profModal); });
  document.getElementById("profEditBtn")?.addEventListener("click", () => {
    const t = trainers.find(x => String(x.id) === String(activeProfileId));
    closeModal(profModal);
    if (t) openEditModal(t);
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      const specMenu = document.getElementById("trSpecMenu");
      if (specMenu && !specMenu.hidden) {
        specMenu.hidden = true;
        document.getElementById("trSpecBtn")?.setAttribute("aria-expanded", "false");
      }
      const memMenu = document.getElementById("asMemberMenu");
      if (memMenu && !memMenu.hidden) memMenu.hidden = true;
      if (trModal && !trModal.hidden) closeModal(trModal);
      if (profModal && !profModal.hidden) closeModal(profModal);
    }
  });

  // Status Dropdown, Search, Specialization Dropdown & Grid/List Toggle
  const statusBtn = document.getElementById("trStatusBtn");
  const statusMenu = document.getElementById("trStatusMenu");
  const statusLabel = document.getElementById("trStatusLabel");
  statusBtn?.addEventListener("click", e => {
    e.stopPropagation();
    if (!statusMenu) return;
    if (specMenu && !specMenu.hidden) {
      specMenu.hidden = true;
      specBtn?.setAttribute("aria-expanded", "false");
    }
    const willOpen = statusMenu.hidden;
    statusMenu.hidden = !willOpen;
    statusBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });
  document.querySelectorAll("[data-status-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      statusFilter = btn.dataset.statusTab || "all";
      if (statusLabel) statusLabel.textContent = btn.textContent.trim();
      const icoBox = document.getElementById("trStatusIcoBox");
      const icoEl = document.getElementById("trStatusIco");
      if (icoBox && btn.dataset.tone) icoBox.className = "pfc-trig-ico " + btn.dataset.tone;
      if (icoEl && btn.dataset.ico) icoEl.className = "fa-solid " + btn.dataset.ico;
      document.querySelectorAll("[data-status-tab]").forEach(b => {
        const on = b === btn;
        b.classList.toggle("is-on", on);
        b.classList.toggle("is-selected", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      if (statusMenu) {
        statusMenu.hidden = true;
        statusBtn?.setAttribute("aria-expanded", "false");
      }
      renderDirectory();
    });
  });
  document.getElementById("trSearch")?.addEventListener("input", renderDirectory);
  const specBtn = document.getElementById("trSpecBtn");
  const specMenu = document.getElementById("trSpecMenu");
  specBtn?.addEventListener("click", e => {
    e.stopPropagation();
    if (!specMenu) return;
    if (statusMenu && !statusMenu.hidden) {
      statusMenu.hidden = true;
      statusBtn?.setAttribute("aria-expanded", "false");
    }
    const willOpen = specMenu.hidden;
    specMenu.hidden = !willOpen;
    specBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });
  specMenu?.addEventListener("click", e => {
    const item = e.target.closest("[data-spec-val]");
    if (!item) return;
    specFilter = item.dataset.specVal || "all";
    populateSpecializations();
    specMenu.hidden = true;
    specBtn?.setAttribute("aria-expanded", "false");
    renderDirectory();
  });
  document.addEventListener("click", e => {
    if (statusMenu && !statusMenu.hidden && !e.target.closest("#trStatusWrap")) {
      statusMenu.hidden = true;
      statusBtn?.setAttribute("aria-expanded", "false");
    }
    if (specMenu && !specMenu.hidden && !e.target.closest("#trSpecWrap")) {
      specMenu.hidden = true;
      specBtn?.setAttribute("aria-expanded", "false");
    }
    const memMenu = document.getElementById("asMemberMenu");
    if (memMenu && !memMenu.hidden && !e.target.closest("#asMemberWrap")) {
      memMenu.hidden = true;
    }
  });
  document.getElementById("trViewGrid")?.addEventListener("click", () => {
    viewMode = "grid";
    document.getElementById("trViewGrid")?.classList.add("is-on");
    document.getElementById("trViewGrid")?.setAttribute("aria-pressed", "true");
    document.getElementById("trViewList")?.classList.remove("is-on");
    document.getElementById("trViewList")?.setAttribute("aria-pressed", "false");
    renderDirectory();
  });
  document.getElementById("trViewList")?.addEventListener("click", () => {
    viewMode = "list";
    document.getElementById("trViewList")?.classList.add("is-on");
    document.getElementById("trViewList")?.setAttribute("aria-pressed", "true");
    document.getElementById("trViewGrid")?.classList.remove("is-on");
    document.getElementById("trViewGrid")?.setAttribute("aria-pressed", "false");
    renderDirectory();
  });

  // Directory card interactions
  list.addEventListener("click", e => {
    const editBtn = e.target.closest("[data-edit]");
    if (editBtn) {
      const t = trainers.find(x => String(x.id) === editBtn.dataset.edit);
      if (t) openEditModal(t);
      return;
    }
    const profBtn = e.target.closest("[data-profile]");
    if (profBtn) {
      const t = trainers.find(x => String(x.id) === profBtn.dataset.profile);
      if (t) openProfileModal(t);
    }
  });

  // Deactivate / Reactivate Account inside Edit Trainer modal
  document.getElementById("trDeactivateBtn")?.addEventListener("click", async e => {
    const id = document.getElementById("trId")?.value;
    const t = trainers.find(x => String(x.id) === String(id));
    if (!t) return;
    const isDeactivated = t.invite_status === "DEACTIVATED" || t.account_active === false;
    const nextAcc = isDeactivated;
    const confirmText = isDeactivated
      ? `Reactivate ${t.name}'s account? They will be able to log in to the Trainer Portal again and receive new member assignments.`
      : `Deactivate ${t.name}'s account? They will immediately lose login and portal access, while their coaching history stays preserved.`;
    if (!window.confirm(confirmText)) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    sayModal("");
    try {
      await api.patch(`/staff/trainers/${t.id}/`, {
        account_active: nextAcc,
        status: nextAcc ? "active" : "inactive",
        is_active: nextAcc,
      });
      closeModal(trModal);
      await refreshAll();
      say(`${t.name}'s account has been ${nextAcc ? "reactivated" : "deactivated"}.`);
    } catch (err) {
      sayModal(err.message || `Could not ${nextAcc ? "reactivate" : "deactivate"} account.`, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Save Add/Edit Trainer Form
  trForm?.addEventListener("submit", async e => {
    e.preventDefault();
    sayModal("");
    const id = document.getElementById("trId").value;
    const saveBtn = document.getElementById("trSave");
    const body = {
      phone: document.getElementById("trPhone").value.trim(),
      specialization: document.getElementById("trSpec").value.trim(),
      availability: document.getElementById("trAvail").value.trim(),
      max_members: Number(document.getElementById("trCap").value),
      bio: document.getElementById("trBio").value.trim(),
    };
    if (!body.max_members || body.max_members < 1) {
      return sayModal("Maximum members must be at least 1.", true);
    }
    if (!id) {
      body.full_name = document.getElementById("trFullName").value.trim();
      body.email = document.getElementById("trEmail").value.trim();
      body.access_mode = document.querySelector('input[name="trAccessMode"]:checked')?.value || "invite";
      if (!body.full_name) return sayModal("Full name is required.", true);
      if (!body.email || !body.email.includes("@")) return sayModal("Enter a valid email address.", true);
      if (body.access_mode === "temp_password") {
        body.temp_password = document.getElementById("trTempPw").value.trim();
        if (body.temp_password.length < 8) return sayModal("Temporary password must be at least 8 characters.", true);
      }
    }
    const origText = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = id ? "Saving..." : "Creating...";
    try {
      if (id) {
        const statusEl = document.getElementById("trEditStatus");
        if (statusEl && !statusEl.disabled) {
          const statusVal = statusEl.value || "active";
          body.status = statusVal;
          body.is_active = statusVal === "active";
        }
        await api.patch(`/staff/trainers/${id}/`, body);
        say("Trainer profile updated.");
        closeModal(trModal);
        await refreshAll();
      } else {
        const res = await api.post("/staff/trainers/", body);
        showSuccessScreen(res);
        await refreshAll();
      }
    } catch (err) {
      sayModal(err.message || "Failed to save trainer.", true);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = origText;
    }
  });

  // Assign / Change / Remove Trainer (searchable member picker)
  const memSearchEl = document.getElementById("asMemberSearch");
  const memHiddenEl = document.getElementById("asMember");
  const memMenuEl = document.getElementById("asMemberMenu");
  const memClearEl = document.getElementById("asMemberClear");

  memSearchEl?.addEventListener("focus", () => {
    if (membersError || (!members.length && !membersLoading)) loadMembers();
    renderMemberMenu(memHiddenEl?.value ? "" : memSearchEl.value);
    if (memMenuEl) memMenuEl.hidden = false;
  });
  memSearchEl?.addEventListener("input", () => {
    if (memHiddenEl) memHiddenEl.value = "";
    if (memClearEl) memClearEl.hidden = !memSearchEl.value;
    showCurrent();
    renderMemberMenu(memSearchEl.value);
    if (memMenuEl) memMenuEl.hidden = false;
  });
  memClearEl?.addEventListener("click", () => {
    if (memHiddenEl) memHiddenEl.value = "";
    if (memSearchEl) memSearchEl.value = "";
    memClearEl.hidden = true;
    showCurrent();
    renderMemberMenu("");
    memSearchEl?.focus();
  });
  memMenuEl?.addEventListener("click", e => {
    const item = e.target.closest("[data-member-id]");
    if (!item) return;
    const m = members.find(x => String(x.id) === String(item.dataset.memberId));
    if (!m) return;
    if (memHiddenEl) memHiddenEl.value = String(m.id);
    if (memSearchEl) memSearchEl.value = m.name || m.username || "Member";
    if (memClearEl) memClearEl.hidden = false;
    memMenuEl.hidden = true;
    showCurrent();
  });
  document.getElementById("asAssign")?.addEventListener("click", async () => {
    const memberId = document.getElementById("asMember")?.value;
    const trainerId = document.getElementById("asTrainer")?.value;
    const m = members.find(x => String(x.id) === String(memberId));
    const t = trainers.find(x => String(x.id) === String(trainerId));
    if (!m || !t) return say("Please select both a member and an active trainer.", true);
    const question = m.trainer && m.trainer.id !== t.id
      ? `Change ${m.name}'s trainer from ${m.trainer.name} to ${t.name}? Both trainers and the member will be notified.`
      : `Assign ${t.name} to ${m.name}? They will be notified.`;
    if (!confirm(question)) return;
    try {
      const res = await api.post(`/staff/members/${memberId}/trainer/`, { trainer_id: Number(trainerId) });
      say(res.detail || "Trainer assigned successfully.");
      await refreshAll();
    } catch (err) {
      say(err.message || "Could not assign trainer.", true);
    }
  });

  document.getElementById("asRemove")?.addEventListener("click", async () => {
    const memberId = document.getElementById("asMember")?.value;
    const m = members.find(x => String(x.id) === String(memberId));
    if (!m || !m.trainer) return say("This member has no trainer to remove.", true);
    if (!confirm(`Remove ${m.trainer.name} from ${m.name}? Both will be notified.`)) return;
    try {
      const res = await api.post(`/staff/members/${memberId}/trainer/remove/`, {});
      say(res.detail || "Trainer removed.");
      await refreshAll();
    } catch (err) {
      say(err.message || "Could not remove trainer.", true);
    }
  });

  // Approve / Decline Member Requests
  document.getElementById("reqList")?.addEventListener("click", async e => {
    const b = e.target.closest("[data-decide]");
    if (!b) return;
    const approve = b.dataset.approve === "1";
    const pick = document.getElementById(`rq${b.dataset.decide}`);
    const body = { approve };
    if (approve) {
      if (!pick || !pick.value) return say("Choose an active trainer to approve this request.", true);
      body.trainer_id = Number(pick.value);
    }
    b.disabled = true;
    try {
      await api.post(`/staff/trainer-requests/${b.dataset.decide}/decide/`, body);
      say(approve ? "Request approved. Member assigned and notified." : "Request declined. Member notified.");
      await refreshAll();
    } catch (err) {
      b.disabled = false;
      say(err.message || "Action failed.", true);
    }
  });

  // ---- Owner Trainer Schedules Supervision ----
  let allSessions = [];
  let sessPage = 1;
  const SESS_PER_PAGE = 6;

  const findTrainerMeta = (s) => {
    return trainers.find(t => String(t.id) === String(s.trainer_id)) || null;
  };

  const renderSessions = () => {
    const wrap = document.getElementById("trSessList");
    const badge = document.getElementById("trSessCountBadge");
    const pager = document.getElementById("trSessPager");
    const sel = document.getElementById("trSessFilter");
    if (!wrap) return;
    const picked = sel ? sel.value : "all";
    const list = picked === "all"
      ? allSessions
      : allSessions.filter(s => String(s.trainer_id) === String(picked));
    if (badge) {
      badge.textContent = `${list.length} session${list.length === 1 ? "" : "s"}`;
      badge.hidden = false;
    }
    if (!list.length) {
      wrap.innerHTML = `<div class="tr-empty" style="padding:28px 16px;text-align:center"><i class="fa-regular fa-calendar-xmark" aria-hidden="true"></i><p>${picked === "all" ? "No trainer sessions scheduled yet." : "No sessions for this trainer yet."}</p></div>`;
      if (pager) pager.hidden = true;
      return;
    }

    const totalPages = Math.max(1, Math.ceil(list.length / SESS_PER_PAGE));
    if (sessPage > totalPages) sessPage = totalPages;
    const startIdx = (sessPage - 1) * SESS_PER_PAGE;
    const pageRows = list.slice(startIdx, startIdx + SESS_PER_PAGE);

    wrap.innerHTML = `<table class="tr-sched-table">
      <thead>
        <tr>
          <th>Trainer</th>
          <th>Session</th>
          <th>Day &amp; Time</th>
          <th>Room</th>
          <th class="is-right">Action</th>
        </tr>
      </thead>
      <tbody>
        ${pageRows.map(s => {
          const t = findTrainerMeta(s);
          const coachName = s.coach || t?.name || "Trainer";
          const spec = t?.specialty ? esc(t.specialty) : "Personal Trainer";
          const ava = window.ProFitAvatar
            ? window.ProFitAvatar.resolve(t?.photo, t?.email || coachName || s.trainer_id)
            : "";
          const initials = coachName.trim().split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase() || "PT";
          return `<tr>
            <td>
              <div class="tr-sched-coach">
                <span class="tr-sched-ava">${ava ? `<img src="${esc(ava)}" alt="">` : esc(initials)}</span>
                <div class="tr-sched-coach-copy">
                  <strong>${esc(coachName)}</strong>
                  <small>${spec}</small>
                </div>
              </div>
            </td>
            <td>
              <strong class="tr-sched-name">${esc(s.name)}</strong>
              <small class="tr-sched-meta">${Number(s.mins) || 60} min · ${Number(s.cap) || 12} spots</small>
            </td>
            <td><span class="tr-sched-time-pill"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(s.day || "")} · ${esc(s.time || "")}</span></td>
            <td><span class="tr-sched-room">${esc(s.room || "Main Floor")}</span></td>
            <td class="is-right">
              <button type="button" class="tr-sess-del" data-del-sess="${esc(s.id)}" data-sess-name="${esc(s.name)}">
                <i class="fa-solid fa-trash-can" aria-hidden="true"></i>
                <span>Remove</span>
              </button>
            </td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>`;

    if (pager) {
      if (totalPages > 1) {
        const endIdx = Math.min(startIdx + SESS_PER_PAGE, list.length);
        pager.hidden = false;
        pager.innerHTML = `
          <span class="tr-sched-pager-info">Showing ${startIdx + 1}–${endIdx} of ${list.length}</span>
          <div class="tr-sched-pager-btns">
            <button type="button" class="tr-sched-page-btn" data-sess-page="${sessPage - 1}"${sessPage <= 1 ? " disabled" : ""}>
              <i class="fa-solid fa-chevron-left" aria-hidden="true"></i> Prev
            </button>
            <span class="tr-sched-page-num">Page ${sessPage} of ${totalPages}</span>
            <button type="button" class="tr-sched-page-btn" data-sess-page="${sessPage + 1}"${sessPage >= totalPages ? " disabled" : ""}>
              Next <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
            </button>
          </div>`;
      } else {
        pager.hidden = true;
      }
    }
  };

  const loadTrainerSessions = async () => {
    const sel = document.getElementById("trSessFilter");
    try {
      const res = await api.get("/trainer/schedule/sessions/", { silent: true });
      allSessions = Array.isArray(res?.items) ? res.items : [];
      if (sel) {
        const cur = sel.value || "all";
        const byId = new Map();
        allSessions.forEach(s => { if (s.trainer_id) byId.set(String(s.trainer_id), s.coach || `Trainer #${s.trainer_id}`); });
        sel.innerHTML = `<option value="all">All trainers</option>` + [...byId.entries()].map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join("");
        if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
      }
      renderSessions();
    } catch {
      const wrap = document.getElementById("trSessList");
      if (wrap) wrap.innerHTML = `<p style="padding:14px;opacity:.75">Could not load trainer schedules.</p>`;
    }
  };

  document.getElementById("trSessFilter")?.addEventListener("change", () => {
    sessPage = 1;
    renderSessions();
  });
  document.getElementById("trSessPager")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-sess-page]");
    if (!btn || btn.disabled) return;
    sessPage = Math.max(1, Number(btn.dataset.sessPage) || 1);
    renderSessions();
    document.getElementById("trSessList")?.scrollTo({ top: 0, behavior: "smooth" });
  });
  document.getElementById("trSessList")?.addEventListener("click", async e => {
    const btn = e.target.closest("[data-del-sess]");
    if (!btn) return;
    const id = btn.dataset.delSess;
    const name = btn.dataset.sessName || "this session";
    if (!confirm(`Remove "${name}" from the trainer's weekly schedule?`)) return;
    btn.disabled = true;
    try {
      await api.request(`/trainer/schedule/sessions/${id}/`, { method: "DELETE" });
      say(`Removed "${name}".`);
      await loadTrainerSessions();
    } catch (err) {
      btn.disabled = false;
      say(err.message || "Could not remove session.", true);
    }
  });

  loadCandidates();
  refreshAll().then(() => renderSessions());
  loadTrainerSessions();
  if (location.hash === "#schedules") {
    setTimeout(() => document.getElementById("trSchedulesSection")?.scrollIntoView({ behavior: "smooth" }), 250);
  }
})();
