// =====================================================
// pages.js — logic for Members, Attendance, Payments, Reports
// (needs data.js loaded first)
// =====================================================

(() => {
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const params = new URLSearchParams(location.search);
    // Waits for the skeleton placeholders to hand over; falls back to immediate if data.js is absent.
    const afterSync = window.pfAfterSync || (fn => fn());
    const fmtPayDateTime = p => {
        if (p && p.createdAt) {
            const d = new Date(p.createdAt);
            if (!isNaN(d.getTime())) {
                return d.toLocaleString("en-PH", {
                    timeZone: "Asia/Manila",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                });
            }
        }
        return p && p.date ? fmtShort(p.date) : "—";
    };

    // ---------- shared bits ----------
    let toastTimer;
    function toast(msg, isError = false) {
        let t = $(".toast");
        if (!t) {
            t = document.createElement("div");
            t.className = "toast";
            t.setAttribute("role", "status");
            document.body.appendChild(t);
        }
        t.textContent = msg;
        t.classList.toggle("error", isError);
        t.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
    }

    function showTab(name) {
        $$(".tab").forEach(t => {
            const active = t.dataset.tab === name;
            t.classList.toggle("active", active);
            t.setAttribute("aria-selected", String(active));
        });
        $$(".pane").forEach(p => p.classList.toggle("active", p.dataset.pane === name));
    }

    function initTabs() {
        $$(".tab").forEach(t => t.addEventListener("click", () => {
            showTab(t.dataset.tab);
            history.replaceState(null, "", "#" + t.dataset.tab);
        }));
        const syncHash = () => {
            const h = location.hash.slice(1);
            if (h && $(`.tab[data-tab="${h}"]`)) showTab(h);
        };
        window.addEventListener("hashchange", syncHash);
        syncHash();
    }

    function initChips(container, onChange) {
        container.addEventListener("click", e => {
            const chip = e.target.closest(".chip");
            if (!chip) return;
            $$(".chip", container).forEach(c => c.classList.toggle("active", c === chip));
            onChange(chip.dataset.filter);
        });
    }

    const planLabel = k => (k === "registration_fee" ? "Registration Fee" : ((window.PLANS && PLANS[k]?.label) || k || "Plan"));
    const planDays = k => (window.PLANS && PLANS[k]?.days) || 30;
    const planPrice = k => (window.PLANS && PLANS[k]?.price) ?? 0;

    const planOptions = () => (window.PLANS ? Object.entries(PLANS)
        .map(([k, p]) => `<option value="${k}">${p.label} - ${peso(p.price)}</option>`).join("") : "");
    const methodOptions = () => METHODS.map(m => `<option>${m}</option>`).join("");

    const memberCell = m => {
        const avaSrc = window.ProFitAvatar ? window.ProFitAvatar.resolve(m.photo, m.email || m.name || m.id) : "";
        return `
        <div class="member">
            <div class="mini-avatar">${avaSrc ? `<img src="${avaSrc}" alt="">` : initials(m.name)}</div>
            <div><strong>${esc(m.name)}</strong><small>${esc(planLabel(m.plan))}</small></div>
        </div>`;
    };

    const badge = m => { const s = statusOf(m); return `<span class="badge ${s.cls}">${s.label}</span>`; };
    const todays = () => DB.checkins.filter(c => toISO(c.date) === toISO(TODAY));
    const newest = (a, b) => (b.date - a.date) || b.ref.localeCompare(a.ref);

    function renew(m, planKey) {
        const base = m.end > TODAY ? m.end : TODAY;
        m.plan = planKey;
        m.start = base;
        m.end = addDays(base, planDays(planKey));
    }

    function recordPayment(m, planKey, method) {
        const p = { ref: DB.nextRef(), date: TODAY, memberId: m.id, plan: planKey, method, amount: planPrice(planKey) };
        DB.payments.push(p);
        return p;
    }

    const SVG_ICONS = {
        receipt: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:20px;height:20px;"><path d="M4 2v20l3-2 3 2 3-2 3 2 4-2V2l-4 2-3-2-3 2-3-2z"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="14" y2="13"/></svg>`,
        hourglass: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:20px;height:20px;"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>`,
        pen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`,
        trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`,
        ban: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>`,
        lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`
    };
    const svgIcon = name => SVG_ICONS[name] || SVG_ICONS.receipt;
    const planPill = (k, suffix = "") => {
        const key = String(k || "").toLowerCase();
        const cls = ["daily", "monthly", "quarterly", "annual"].includes(key) ? key : "unassigned";
        return `<span class="fn-plan-pill plan-${cls}">${esc(planLabel(k) + suffix)}</span>`;
    };
    const empty = (icon, text) => {
        const svgKey = icon === "fa-hourglass-half" ? "hourglass" : "receipt";
        return `<div class="empty-state"><span class="fn-empty-icon">${svgIcon(svgKey)}</span><p>${text}</p></div>`;
    };

    // =====================================================
    // MEMBERS
    // =====================================================
    function pageMembers() {
        let filter = "all";
        let subPage = 1;
        let histPage = 1;
        const PAY_PER_PAGE = 10;
        let current = DB.members.length ? DB.members[DB.members.length - 1].id : null;
        const search = $("#memberSearch");
        const rows = $("#memberRows");
        const view = $("#profileView");
        const form = $("#enrollForm");

        search.value = params.get("q") || "";

        const draw = () => {
            const q = search.value.trim().toLowerCase();
            const list = [...DB.members].reverse().filter(m =>
                (filter === "all" || statusOf(m).key === filter) &&
                (!q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)));

            rows.innerHTML = list.length ? list.map(m => `
                <tr data-id="${m.id}">
                    <td><span class="member-id">${m.id}</span></td>
                    <td>${memberCell(m)}</td>
                    <td>${fmtShort(m.end)}</td>
                    <td>${badge(m)}</td>
                    <td><button class="action-btn" type="button" aria-label="View profile of ${esc(m.name)}"><i class="fa-solid fa-chevron-right"></i></button></td>
                </tr>`).join("")
                : `<tr><td colspan="5">${empty("fa-user-slash", "No members found.")}</td></tr>`;

            $("#memberCount").textContent = `${list.length} member${list.length === 1 ? "" : "s"}`;
        };

        const drawProfile = () => {
            const m = DB.member(current);
            if (!m) { view.innerHTML = empty("fa-id-card", "Pick a member from the list to see their profile."); return; }

            const dl = daysLeft(m);
            const mine = DB.payments.filter(p => p.memberId === m.id).sort(newest);
            const total = mine.reduce((s, p) => s + p.amount, 0);

            view.innerHTML = `
                <div class="profile-head">
                    <div class="ring lg"><div class="face">${initials(m.name)}</div></div>
                    <div class="profile-main">
                        <h2>${esc(m.name)} ${badge(m)}</h2>
                        <p class="muted">Member ID ${m.id}</p>
                        <div class="profile-actions">
                            <a class="btn btn-primary btn-sm" href="/payments?member=${m.id}#daily">Renew membership</a>
                            <a class="btn btn-soft btn-sm" href="/attendance?member=${m.id}">Check in today</a>
                        </div>
                        <div class="profile-stats">
                            <div><strong>${m.checkins}</strong><span>Check-ins</span></div>
                            <div><strong>${Math.max(dl, 0)}</strong><span>Days left</span></div>
                            <div><strong>${esc(planLabel(m.plan))}</strong><span>Plan</span></div>
                        </div>
                    </div>
                </div>
                <div class="details">
                    <div><small>Contact number</small><strong>${esc(m.phone || "Not provided")}</strong></div>
                    <div><small>Membership started</small><strong>${fmtDate(m.start)}</strong></div>
                    <div><small>Membership ends</small><strong>${fmtDate(m.end)}</strong></div>
                    <div><small>Last payment</small><strong>${mine[0] ? `${peso(mine[0].amount)} · ${fmtPayDateTime(mine[0])}` : "No payments yet"}</strong></div>
                    <div><small>Total paid</small><strong>${peso(total)}</strong></div>
                    <div><small>Payments made</small><strong>${mine.length}</strong></div>
                </div>`;
        };

        initChips($("#memberChips"), f => { filter = f; draw(); });
        search.addEventListener("input", draw);

        rows.addEventListener("click", e => {
            const tr = e.target.closest("tr[data-id]");
            if (!tr) return;
            current = tr.dataset.id;
            drawProfile();
            showTab("profile");
            history.replaceState(null, "", "#profile");
        });

        $("#addMember").addEventListener("click", () => { showTab("enroll"); history.replaceState(null, "", "#enroll"); });

        // enrollment form
        const ePlan = $("#ePlan");
        const eAmount = $("#eAmount");
        ePlan.innerHTML = planOptions();
        $("#eMethod").innerHTML = methodOptions();
        const resetForm = () => { form.reset(); $("#eStart").value = toISO(TODAY); eAmount.value = peso(planPrice(ePlan.value)); };
        ePlan.addEventListener("change", () => { eAmount.value = peso(planPrice(ePlan.value)); });
        resetForm();

        form.addEventListener("submit", e => {
            e.preventDefault();
            const f = new FormData(form);
            const plan = f.get("plan");
            const start = fromISO(f.get("start"));
            const m = {
                id: DB.nextMemberId(),
                name: f.get("name").trim(),
                phone: f.get("phone").trim(),
                plan, start,
                end: addDays(start, planDays(plan)),
                checkins: 0
            };
            DB.members.push(m);
            recordPayment(m, plan, f.get("method"));
            DB.save();
            current = m.id;
            resetForm();
            draw();
            drawProfile();
            showTab("profile");
            history.replaceState(null, "", "#profile");
            toast(`${m.name} is enrolled`);
        });

        afterSync(() => { draw(); drawProfile(); });
        initTabs();
        if (params.get("q")) showTab("all");
    }

    // =====================================================
    // ATTENDANCE
    // =====================================================
    function pageAttendance() {
        const input = $("#ciInput");
        const acMenu = $("#ciAcMenu");
        let acIdx = -1;

        const closeAc = () => {
            if (!acMenu) return;
            acMenu.hidden = true;
            input?.setAttribute("aria-expanded", "false");
            acIdx = -1;
        };

        const renderAc = (query) => {
            if (!acMenu) return;
            const q = String(query || "").trim().toLowerCase();
            const matches = (DB.members || [])
                .filter(m => !q || String(m.id).toLowerCase().includes(q) || String(m.name).toLowerCase().includes(q))
                .slice(0, 12);
            if (!matches.length) {
                acMenu.innerHTML = `<div class="ci-ac-empty">No matching member found</div>`;
            } else {
                acMenu.innerHTML = matches.map((m, i) => {
                    const st = statusOf(m);
                    return `<button type="button" class="ci-ac-item${i === acIdx ? " is-active" : ""}" role="option" data-ci-val="${esc(m.id + " - " + m.name)}">
                        <span class="ci-ac-main"><strong>${esc(m.id)}</strong> &mdash; ${esc(m.name)}</span>
                        <span class="ci-ac-pill is-${esc(st.key)}">${esc(st.label)}</span>
                    </button>`;
                }).join("");
            }
            acMenu.hidden = false;
            input?.setAttribute("aria-expanded", "true");
        };

        input?.addEventListener("focus", () => renderAc(input.value));
        input?.addEventListener("input", () => { acIdx = -1; renderAc(input.value); });
        acMenu?.addEventListener("mousedown", e => {
            const btn = e.target.closest("[data-ci-val]");
            if (!btn) return;
            e.preventDefault();
            input.value = btn.dataset.ciVal;
            closeAc();
            input.focus();
        });
        document.addEventListener("click", e => {
            if (!e.target.closest(".checkin-input-wrap")) closeAc();
        });
        input?.addEventListener("keydown", e => {
            if (!acMenu || acMenu.hidden) return;
            const items = [...acMenu.querySelectorAll(".ci-ac-item")];
            if (e.key === "ArrowDown") {
                e.preventDefault();
                acIdx = Math.min(items.length - 1, acIdx + 1);
                items.forEach((el, i) => el.classList.toggle("is-active", i === acIdx));
                items[acIdx]?.scrollIntoView({ block: "nearest" });
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                acIdx = Math.max(0, acIdx - 1);
                items.forEach((el, i) => el.classList.toggle("is-active", i === acIdx));
                items[acIdx]?.scrollIntoView({ block: "nearest" });
            } else if (e.key === "Escape") {
                closeAc();
            } else if (e.key === "Enter" && acIdx >= 0 && items[acIdx]) {
                e.preventDefault();
                input.value = items[acIdx].dataset.ciVal;
                closeAc();
            }
        });

        if (params.get("member")) {
            const m = DB.member(params.get("member"));
            if (m) input.value = `${m.id} - ${m.name}`;
        }

        let ciPage = 1;
        const CI_PER_PAGE = 10;

        const draw = () => {
            const list = todays().slice().reverse();
            const paged = window.ProFitPager
                ? window.ProFitPager.paginate(list, ciPage, CI_PER_PAGE)
                : { page: 1, totalPages: 1, slice: list };
            ciPage = paged.page;

            // The period chart and its three summary numbers are owned by
            // chart-periods.js, which buckets real check-ins for whichever
            // window (Days / Week / Month / Year) is selected. Drawing the
            // old hard-coded series here would just overwrite it.

            // today's table
            $("#ciRows").innerHTML = paged.slice.length ? paged.slice.map(c => {
                const m = DB.member(c.memberId);
                return m ? `
                <tr>
                    <td>${c.time}${c.pendingSync ? ' <span class="pf-sync-badge">Pending sync</span>' : ""}</td>
                    <td>${memberCell(m)}</td>
                    <td>${fmtShort(m.end)}</td>
                    <td>${badge(m)}</td>
                </tr>` : "";
            }).join("") : `<tr><td colspan="4">${empty("fa-door-open", "No one has checked in yet today.")}</td></tr>`;
            window.ProFitPager?.render($("#ciPager"), paged.page, paged.totalPages, next => {
                ciPage = next;
                draw();
            });
        };

        const checkIn = async (overrideRaw) => {
            const raw = String(overrideRaw !== undefined ? overrideRaw : input.value).replace(/^PROFIT:/i, "").trim();
            if (!raw) return { ok: false, message: "Type a member name or ID first" };

            const idMatch = raw.match(/^m\d+/i);
            const m = idMatch
                ? DB.member(idMatch[0].toUpperCase())
                : DB.members.find(x => x.name.toLowerCase().includes(raw.toLowerCase()));

            if (!m) { toast("No member found with that name or ID"); return { ok: false, message: "No member found for this QR code." }; }
            if (statusOf(m).key === "expired") { toast(`${m.name}'s membership has expired. Renew it first.`); return { ok: false, message: `${m.name}'s membership has expired.` }; }
            if (todays().some(c => c.memberId === m.id)) { toast(`${m.name} already checked in today`); return { ok: false, message: `${m.name} already checked in today.` }; }

            let queuedRes = null;
            try {
                queuedRes = await window.ProFitAPI.post("/staff/attendance/check-in/", { member_id: m.serverId });
            } catch (err) {
                const msg = err.message || "Check-in failed";
                toast(msg);
                return { ok: false, message: msg };
            }
            const isQueued = Boolean(queuedRes && queuedRes.queued);
            DB.checkins.push({ date: TODAY, time: nowTime(), memberId: m.id, pendingSync: isQueued });
            m.checkins++;
            DB.save();
            input.value = "";
            draw();
            toast(isQueued ? `${m.name} saved offline (Pending sync)` : `${m.name} checked in`);
            return { ok: true, message: isQueued ? `${m.name} queued offline (Pending sync)` : `${m.name} checked in!` };
        };

        window.addEventListener("profit-queue-synced", () => {
            let changed = false;
            DB.checkins.forEach(c => {
                if (c.pendingSync) { c.pendingSync = false; changed = true; }
            });
            if (changed) DB.save();
            if (typeof draw === "function") draw();
        });

        $("#ciBtn").addEventListener("click", () => checkIn());
        input.addEventListener("keydown", e => { if (e.key === "Enter") checkIn(); });

        // ---- QR Check-in Camera Scanner ----
        const qrBtn = $("#ciQrBtn");
        const qrModal = $("#qrScanModal");
        const qrStatus = $("#qrScanStatus");
        let qrScanner = null;
        let qrBusy = false;

        const setQrStatus = (msg, tone) => {
            if (!qrStatus) return;
            qrStatus.textContent = msg;
            qrStatus.style.color = tone === "ok" ? "#22c55e" : tone === "err" ? "#f87171" : "";
        };

        const stopQrScanner = async () => {
            if (qrScanner) {
                try { await qrScanner.stop(); } catch (_) { }
                try { qrScanner.clear(); } catch (_) { }
                qrScanner = null;
            }
            qrBusy = false;
            if (qrModal) qrModal.hidden = true;
        };

        const openQrScanner = async () => {
            if (!qrModal) return;
            qrModal.hidden = false;
            setQrStatus("Starting camera...", "");
            if (typeof window.Html5Qrcode !== "function") {
                setQrStatus("QR scanner library failed to load. Check your internet connection.", "err");
                return;
            }
            try {
                qrScanner = new window.Html5Qrcode("qrReader");
                await qrScanner.start(
                    { facingMode: "environment" },
                    { fps: 10, qrbox: { width: 220, height: 220 } },
                    async decodedText => {
                        if (qrBusy) return;
                        qrBusy = true;
                        setQrStatus("Checking in...", "");
                        try {
                            const res = await checkIn(decodedText);
                            setQrStatus(res.message, res.ok ? "ok" : "err");
                        } finally {
                            setTimeout(() => { qrBusy = false; }, 2200);
                        }
                    },
                    () => { }
                );
                setQrStatus("Point the camera at the member's Check-in QR pass.", "");
            } catch (err) {
                setQrStatus("Could not access camera. Allow camera permission (HTTPS or localhost required).", "err");
            }
        };

        qrBtn?.addEventListener("click", openQrScanner);
        $("#qrScanClose")?.addEventListener("click", stopQrScanner);
        $("#qrScanDone")?.addEventListener("click", stopQrScanner);
        qrModal?.addEventListener("click", e => { if (e.target === qrModal) stopQrScanner(); });
        document.addEventListener("keydown", e => { if (e.key === "Escape" && qrModal && !qrModal.hidden) stopQrScanner(); });

        afterSync(draw);
    }

    // =====================================================
    // PAYMENTS
    // =====================================================
    function pagePayments() {
        const sel = $("#payMember");
        const planSel = $("#payPlan");
        const amount = $("#payAmount");
        let filter = "all";
        let subPage = 1;
        let histPage = 1;
        const PAY_PER_PAGE = 10;

        const populateMembers = () => {
            if (!sel) return;
            if (DB.members && DB.members.length) {
                sel.innerHTML = DB.members.map(m => `<option value="${m.id}">${esc(m.name)} (${m.id})</option>`).join("");
            } else {
                sel.innerHTML = `<option value="">No members registered</option>`;
            }
        };

        populateMembers();
        if (planSel) planSel.innerHTML = planOptions();
        const payMethod = $("#payMethod");
        if (payMethod) payMethod.innerHTML = methodOptions();

        const syncGcashQrHighlight = () => {
            const qrCard = $("#dailyGcashQrCard");
            if (!qrCard || !payMethod) return;
            const code = METHOD_CODE[payMethod.value] || String(payMethod.value || "").toUpperCase();
            qrCard.classList.toggle("is-gcash-active", code === "GCASH");
        };
        payMethod?.addEventListener("change", syncGcashQrHighlight);
        syncGcashQrHighlight();

        const gcashQrModal = $("#gcashQrModal");
        const openGcashQrModal = () => {
            if (!gcashQrModal) return;
            gcashQrModal.hidden = false;
            $("#gcashQrClose")?.focus();
        };
        const closeGcashQrModal = () => {
            if (gcashQrModal) gcashQrModal.hidden = true;
        };
        $$("[data-gcash-qr-open]").forEach(btn => btn.addEventListener("click", openGcashQrModal));
        $("#gcashQrClose")?.addEventListener("click", closeGcashQrModal);
        gcashQrModal?.addEventListener("click", e => { if (e.target === gcashQrModal) closeGcashQrModal(); });
        document.addEventListener("keydown", e => { if (e.key === "Escape" && gcashQrModal && !gcashQrModal.hidden) closeGcashQrModal(); });

        const studentChk = $("#payStudent");
        const effectivePrice = key => {
            if (window.ADDONS && window.ADDONS[key]) {
                const a = window.ADDONS[key];
                if (studentChk?.checked && a.studentPrice != null && a.studentPrice > 0) return a.studentPrice;
                return a.price;
            }
            const p = window.PLANS ? window.PLANS[key] : null;
            if (!p) return planPrice(key);
            if (studentChk?.checked && p.studentPrice != null && p.studentPrice > 0) return p.studentPrice;
            return p.price;
        };
        const renderPayPlanOpts = () => {
            if (!planSel) return;
            const cur = planSel.value;
            const keys = window.PLANS ? Object.keys(window.PLANS).filter(k => k !== "other") : ["daily", "monthly", "quarterly", "annual"];
            const planGroup = `<optgroup label="Membership Plans">${keys.map(k => {
                const p = window.PLANS[k];
                return `<option value="${k}">${esc(p.label)} – ${peso(effectivePrice(k))}</option>`;
            }).join("")}</optgroup>`;
            const addonKeys = window.ADDONS ? Object.keys(window.ADDONS) : [];
            const addonGroup = addonKeys.length
                ? `<optgroup label="Registration Fee &amp; Coaching Add-ons">${addonKeys.map(k => {
                    const a = window.ADDONS[k];
                    return `<option value="${k}">${esc(a.label)} – ${peso(effectivePrice(k))}</option>`;
                }).join("")}</optgroup>`
                : "";
            planSel.innerHTML = planGroup + addonGroup;
            if (cur && (keys.includes(cur) || addonKeys.includes(cur))) planSel.value = cur;
        };
        const syncAmount = () => {
            if (!amount || !planSel) return;
            amount.value = peso(effectivePrice(planSel.value));
        };
        const syncFromMember = () => {
            if (!sel || !planSel) return;
            const m = DB.member(sel.value);
            if (m && m.plan) planSel.value = m.plan;
            renderPayPlanOpts();
            syncAmount();
        };

        if (params.get("member") && DB.member(params.get("member"))) {
            if (sel) sel.value = params.get("member");
        }
        syncFromMember();
        sel?.addEventListener("change", syncFromMember);
        planSel?.addEventListener("change", syncAmount);
        studentChk?.addEventListener("change", () => {
            renderPayPlanOpts();
            syncAmount();
        });
        window.addEventListener("profit:plans-updated", () => {
            renderPayPlanOpts();
            syncAmount();
        });

        const drawToday = () => {
            const list = DB.payments.filter(p => p.status !== "voided" && toISO(p.date) === toISO(TODAY)).sort(newest);
            const total = list.reduce((s, p) => s + p.amount, 0);
            const cashTotal = list
                .filter(p => String(p.methodCode || p.method || "").toUpperCase() === "CASH")
                .reduce((s, p) => s + p.amount, 0);
            const gcashTotal = list
                .filter(p => String(p.methodCode || p.method || "").toUpperCase() === "GCASH")
                .reduce((s, p) => s + p.amount, 0);

            const todayTotal = $("#todayTotal");
            if (todayTotal) todayTotal.textContent = peso(total);
            const todayCount = $("#todayCount");
            if (todayCount) todayCount.textContent = `${list.length} payment${list.length === 1 ? "" : "s"} received today`;

            const cashAmt = $("#todayCashAmt");
            if (cashAmt) cashAmt.textContent = peso(cashTotal);
            const gcashAmt = $("#todayGcashAmt");
            if (gcashAmt) gcashAmt.textContent = peso(gcashTotal);
            const cashBar = $("#todayCashBar");
            if (cashBar) cashBar.style.width = `${total ? Math.round((cashTotal / total) * 100) : 0}%`;
            const gcashBar = $("#todayGcashBar");
            if (gcashBar) gcashBar.style.width = `${total ? Math.round((gcashTotal / total) * 100) : 0}%`;

            const todayFeed = $("#todayFeed");
            if (todayFeed) {
                todayFeed.innerHTML = list.length ? list.map(p => {
                    const m = DB.member(p.memberId);
                    const name = m ? m.name : p.memberId;
                    const avaSrc = window.ProFitAvatar ? window.ProFitAvatar.resolve(m && m.photo, (m && m.email) || name || p.memberId) : "";
                    const isGcash = String(p.methodCode || p.method || "").toUpperCase() === "GCASH";
                    const pillCls = isGcash ? "is-gcash" : "is-cash";
                    return `
                    <li>
                        <div class="mini-avatar">${avaSrc ? `<img src="${avaSrc}" alt="">` : initials(name)}</div>
                        <div class="grow">
                            <strong>${esc(name)}</strong>
                            <small><span class="fn-feed-method-pill ${pillCls}">${esc(p.method)}</span>${esc(planLabel(p.plan))}</small>
                        </div>
                        <span class="amt">${peso(p.amount)}</span>
                    </li>`;
                }).join("") : `<li>${empty("fa-receipt", "No payments recorded today.")}</li>`;
            }
        };

        const drawSubs = () => {
            const q = ($("#subSearch")?.value || "").trim().toLowerCase();
            const isDeactivated = m => m.isActive === false;
            const currentMembers = DB.members.filter(m => !isDeactivated(m));
            const all = DB.members.filter(m => {
                if (filter === "deactivated") return isDeactivated(m);
                if (isDeactivated(m)) return false;
                return filter === "all" || statusOf(m).key === filter;
            }).sort((a, b) => daysLeft(a) - daysLeft(b));
            // Search narrows the same list the chips already filtered, so the two
            // controls compose instead of one overriding the other.
            const list = q
                ? all.filter(m => `${m.name} ${m.id}`.toLowerCase().includes(q))
                : all;

            const count = $("#subCount");
            const baseCount = filter === "deactivated" ? all.length : currentMembers.length;
            if (count) count.textContent = `${list.length} of ${baseCount} member${baseCount === 1 ? "" : "s"}`;

            const subPaged = window.ProFitPager
                ? window.ProFitPager.paginate(list, subPage, PAY_PER_PAGE)
                : { page: 1, totalPages: 1, slice: list };
            subPage = subPaged.page;

            const subRows = $("#subRows");
            if (subRows) {
                subRows.innerHTML = subPaged.slice.length ? subPaged.slice.map(m => {
                    const deactivated = isDeactivated(m);
                    const st = deactivated ? { key: "inactive", label: "Deactivated" } : statusOf(m);
                    const dl = daysLeft(m);
                    const totalDays = planDays(m.plan);
                    const pct = Math.max(0, Math.min(100, (dl / totalDays) * 100));
                    const label = dl < 0 ? `Expired ${-dl} day${dl === -1 ? "" : "s"} ago`
                        : dl === 0 ? "Expires today"
                            : `${dl} day${dl === 1 ? "" : "s"} left`;
                    const tone = st.key === "active" ? "" : st.key === "expiring" ? "warning" : "expired";
                    const stBadge = deactivated ? `<span class="badge inactive">Deactivated</span>` : badge(m);
                    return `
                    <tr>
                        <td>${memberCell(m)}</td>
                        <td>${fmtShort(m.end)}</td>
                        <td><div class="timeleft"><div class="progress ${tone}"><i style="width:${pct}%"></i></div><small>${label}</small></div></td>
                        <td class="fn-center">${stBadge}</td>
                        <td class="fn-right"><a class="fn-btn-dark fn-btn-sm" href="/payments?member=${m.id}#daily">Renew</a></td>
                    </tr>`;
                }).join("") : `<tr><td colspan="5">${empty("fa-hourglass-half", q ? `No member matches “${esc(q)}”.` : "No members in this group.")}</td></tr>`;
            }
            window.ProFitPager?.render($("#subPager"), subPaged.page, subPaged.totalPages, next => {
                subPage = next;
                drawSubs();
            });
        };

        const payForm = $("#payForm");
        payForm?.addEventListener("submit", async e => {
            e.preventDefault();
            const m = DB.member(sel.value);
            if (!m) return toast("Pick a member first");
            if (!m.serverId) return toast("Syncing member record—please try again in a moment.");
            try {
                // The server records the payment and renews the membership in one step.
                const method = METHOD_CODE[$("#payMethod").value] || "CASH";
                const reference = $("#payReference") ? $("#payReference").value.trim() : "";
                if (method === "GCASH" && !reference) return toast("Enter the GCash reference number.", true);
                await window.ProFitAPI.post("/staff/payments/", {
                    member_id: m.serverId, plan: planSel.value, method: method,
                    reference_number: reference,
                    is_student: Boolean($("#payStudent")?.checked)
                });
                if (!(await DB.sync(false))) throw new Error("Saved, but the list could not be refreshed. Reload the page.");
            } catch (err) {
                return toast(err.message || "The payment could not be recorded.", true);
            }
            const fresh = DB.member(m.id) || m;
            drawToday();
            drawSubs();
            toast(`Payment recorded. ${fresh.name} is covered until ${fmtShort(fresh.end)}`);
        });

        // ---- Payment history (Owner can void desk payments with a reason; rows are never edited or deleted) ----
        const isCashier = () => {
            const r = window.ProFitAuth?.role || (() => {
                try { return JSON.parse(sessionStorage.getItem("profit-verified-session") || "null")?.role; } catch { return ""; }
            })();
            return String(r || "").toUpperCase() === "CASHIER";
        };
        const histStatusSel = $("#histStatus");
        const histMethodSel = $("#histMethod");
        let approvedClaimRows = [];
        const drawHist = () => {
            const q = ($("#histSearch")?.value || "").trim().toLowerCase();
            const stFilter = histStatusSel?.value || "all";
            const methodFilter = histMethodSel?.value || "all";
            const all = DB.payments.concat(approvedClaimRows).sort((a, b) => {
                const ta = a.createdAt ? Date.parse(a.createdAt) : (a.date ? a.date.getTime() : 0);
                const tb = b.createdAt ? Date.parse(b.createdAt) : (b.date ? b.date.getTime() : 0);
                return (tb - ta) || String(b.ref || "").localeCompare(String(a.ref || ""));
            });
            const list = all.filter(p => {
                const pStatus = p.status === "voided" ? "voided" : "paid";
                if (stFilter !== "all" && pStatus !== stFilter) return false;
                const pMethod = String(p.methodCode || (p.method === "Cash" ? "CASH" : p.method === "GCash" ? "GCASH" : "ONLINE")).toUpperCase();
                if (methodFilter !== "all" && pMethod !== methodFilter) return false;
                if (!q) return true;
                const m = DB.member(p.memberId);
                return `${m ? m.name : (p.memberName || "")} ${p.ref} ${p.method} ${p.status === "voided" ? "voided " + (p.voidReason || "") : ""}`.toLowerCase().includes(q);
            });
            const histCount = $("#histCount");
            if (histCount) histCount.textContent = `${list.length} of ${all.length} payment${all.length === 1 ? "" : "s"}`;
            const cashierMode = isCashier();
            const histPaged = window.ProFitPager
                ? window.ProFitPager.paginate(list, histPage, PAY_PER_PAGE)
                : { page: 1, totalPages: 1, slice: list };
            histPage = histPaged.page;
            const histRows = $("#histRows");
            if (histRows) {
                histRows.innerHTML = histPaged.slice.length ? histPaged.slice.map(p => {
                    const m = DB.member(p.memberId);
                    const isVoided = p.status === "voided";
                    const canVoidItem = Boolean(p.desk || p.claimId);
                    const action = isVoided
                        ? `<span class="fn-locked-pill" title="${esc(p.voidReason || "Voided")}">${svgIcon("ban")}Voided</span>`
                        : !canVoidItem
                            ? `<span class="fn-locked-pill">${svgIcon("lock")}Locked</span>`
                            : cashierMode
                                ? `<span class="fn-locked-pill">${svgIcon("receipt")}Recorded</span>`
                                : `<div class="pay-actions"><button type="button" class="pay-edit-btn pay-del-btn" data-void="${esc(p.id)}" aria-label="Void payment ${esc(p.ref)}" title="Void payment">${svgIcon("ban")}</button></div>`;
                    const refExtra = isVoided && p.voidReason ? `<small class="pay-note">Voided: ${esc(p.voidReason)}</small>` : "";
                    const mobName = m ? m.name : (p.memberName || p.memberId);
                    const mobBadge = isVoided
                        ? `<span class="badge inactive">Voided</span>`
                        : `<span class="badge paid">Paid</span>`;
                    const canVoid = canVoidItem && !isVoided && !cashierMode;
                    const mobVoidBtn = canVoid
                        ? `<button type="button" class="pay-edit-btn pay-del-btn fn-mob-pay-void" data-void="${esc(p.id)}" aria-label="Void payment ${esc(p.ref)}" title="Void payment">${svgIcon("ban")}</button>`
                        : "";
                    const mobCard = `<td class="fn-mob-card-cell" colspan="7">
                        <div class="fn-mob-pay-card">
                            <div class="fn-mob-pay-top">
                                <strong class="fn-mob-pay-name">${esc(mobName)}</strong>
                                <span class="fn-amt fn-mob-pay-amt">${peso(p.amount)}</span>
                            </div>
                            <div class="fn-mob-pay-mid">
                                <div class="fn-mob-pay-meta">
                                    <span>${esc(planLabel(p.plan) + (p.includesRegFee ? " + Reg. Fee" : ""))}</span><span aria-hidden="true">&middot;</span><span>${esc(p.method)}</span><span aria-hidden="true">&middot;</span><span>${esc(fmtPayDateTime(p))}</span>
                                </div>
                                ${mobVoidBtn}
                            </div>
                            <div class="fn-mob-pay-bot">
                                <div class="fn-mob-pay-ref-row">
                                    <span class="fn-ref">${esc(p.ref)}</span>
                                    ${refExtra}
                                </div>
                                ${mobBadge}
                            </div>
                        </div>
                    </td>`;
                    return `<tr${isVoided ? ' style="opacity:0.65;"' : ""}><td><div class="fn-ref-stack"><span class="fn-ref">${esc(p.ref)}</span>${refExtra}</div></td><td>${m ? memberCell(m) : esc(p.memberName || p.memberId)}</td><td>${planPill(p.plan, p.includesRegFee ? " + Reg. Fee" : "")}</td><td>${esc(p.method)}</td><td>${esc(fmtPayDateTime(p))}</td><td class="num"><span class="fn-amt">${peso(p.amount)}</span></td><td class="fn-right">${action}</td>${mobCard}</tr>`;
                }).join("") : `<tr><td colspan="7">${empty("fa-receipt", q || stFilter !== "all" || methodFilter !== "all" ? "No payment matches your filters." : "No payments recorded yet.")}</td></tr>`;
            }
            window.ProFitPager?.render($("#histPager"), histPaged.page, histPaged.totalPages, next => {
                histPage = next;
                drawHist();
            });
        };
        window.addEventListener("profit-auth-ready", drawHist);
        (async () => {
            if (!window.ProFitAPI) return;
            try {
                const data = await window.ProFitAPI.get("/staff/claims/?status=all");
                const items = Array.isArray(data?.items) ? data.items : [];
                approvedClaimRows = items
                    .filter(c => c.status === "approved" || c.status === "voided")
                    .map(c => ({
                        id: `claim-${c.id}`,
                        claimId: c.id,
                        ref: c.reference_number ? `GC-${c.reference_number}` : `GC-${c.id}`,
                        desk: false,
                        memberId: c.member_id ? `M${202600 + Number(c.member_id)}` : "",
                        memberName: c.member_name || "Member",
                        plan: c.plan || "monthly",
                        includesRegFee: Boolean(c.includes_registration_fee),
                        method: "GCash",
                        methodCode: "GCASH",
                        amount: Number(c.amount_centavos || 0) / 100,
                        date: fromISO(c.reviewed_at || c.created_at) || TODAY,
                        createdAt: c.reviewed_at || c.created_at || "",
                        status: c.status === "voided" ? "voided" : "paid",
                        voidReason: c.reject_reason || "",
                    }));
                drawHist();
            } catch {}
        })();
        $("#histSearch")?.addEventListener("input", () => { histPage = 1; drawHist(); });
        histStatusSel?.addEventListener("change", () => { histPage = 1; drawHist(); });
        histMethodSel?.addEventListener("change", () => { histPage = 1; drawHist(); });

        // ---- Void a desk payment (Owner only) ----
        const voidModal = $("#payVoidModal");
        const voidForm = $("#payVoidForm");
        const voidReason = $("#payVoidReason");
        const voidConfirm = $("#payVoidConfirm");
        let voiding = null;
        const closeVoid = () => {
            if (voidModal) voidModal.hidden = true;
            if (voidForm) voidForm.reset();
            voiding = null;
        };
        $("#histRows")?.addEventListener("click", e => {
            const btn = e.target.closest("[data-void]");
            if (!btn) return;
            voiding = DB.payments.concat(approvedClaimRows).find(p => String(p.id) === btn.dataset.void);
            if (!voiding) return;
            const m = DB.member(voiding.memberId);
            const info = $("#payVoidInfo");
            if (info) {
                info.textContent = `${voiding.ref} · ${m ? m.name : (voiding.memberName || "")} · ${peso(voiding.amount)} · ${fmtPayDateTime(voiding)} — Marked Voided in history and excluded from revenue totals. The member's expiry date does not change.`;
            }
            if (voidReason) voidReason.value = "";
            if (voidModal) voidModal.hidden = false;
            voidReason?.focus();
        });
        $("#payVoidCancel")?.addEventListener("click", closeVoid);
        voidModal?.addEventListener("click", e => { if (e.target === voidModal) closeVoid(); });
        document.addEventListener("keydown", e => { if (e.key === "Escape" && voidModal && !voidModal.hidden) closeVoid(); });
        voidForm?.addEventListener("submit", async e => {
            e.preventDefault();
            if (!voiding) return;
            const reason = (voidReason?.value || "").trim();
            if (!reason) {
                toast("Please enter a reason for voiding.", true);
                voidReason?.focus();
                return;
            }
            const target = voiding;
            if (voidConfirm) voidConfirm.disabled = true;
            try {
                if (target.claimId) {
                    await window.ProFitAPI.post(`/staff/claims/${target.claimId}/void/`, { reason });
                    const row = approvedClaimRows.find(r => r.claimId === target.claimId);
                    if (row) {
                        row.status = "voided";
                        row.voidReason = reason;
                    }
                } else {
                    await window.ProFitAPI.post(`/staff/payments/${target.id}/void/`, { reason });
                    if (!(await DB.sync(false))) throw new Error("Voided, but the list could not be refreshed. Reload the page.");
                }
                closeVoid();
                drawHist();
                drawToday();
                drawSubs();
                toast("Payment voided and membership days adjusted.");
            } catch (err) {
                toast(err.message || "The payment could not be voided.", true);
            } finally {
                if (voidConfirm) voidConfirm.disabled = false;
            }
        });

        const subSelect = $("#subStatusSelect");
        initChips($("#subChips"), f => {
            filter = f;
            subPage = 1;
            if (subSelect && subSelect.value !== f) subSelect.value = f;
            drawSubs();
        });
        subSelect?.addEventListener("change", () => {
            const val = subSelect.value || "all";
            filter = val;
            subPage = 1;
            $$("#subChips .chip").forEach(c => c.classList.toggle("active", c.dataset.filter === val));
            drawSubs();
        });
        // Typing narrows as you go, same as the reports search.
        $("#subSearch")?.addEventListener("input", () => { subPage = 1; drawSubs(); });
        afterSync(() => { drawToday(); drawSubs(); drawHist(); });
        initTabs();

        // Listen for server sync updates
        document.addEventListener("profit:synced", () => {
            populateMembers();
            if (params.get("member") && DB.member(params.get("member"))) {
                if (sel) sel.value = params.get("member");
            }
            syncFromMember();
            drawToday();
            drawSubs();
            drawHist();
        });
    }

    // =====================================================
    // REPORTS
    // =====================================================
    function pageReports() {
        let method = "all";
        let txStatus = "paid";
        let claimRows = [];
        let txPage = 1;
        const TX_PER_PAGE = 10;
        const search = $("#txSearch");
        const methodSel = $("#txMethod");
        const statusSel = $("#txStatus");
        const fromInput = $("#txFrom");
        const toInput = $("#txTo");
        const clearDatesBtn = $("#txClearDates");
        methodSel.innerHTML = `<option value="all">All methods</option>` + methodOptions();

        const syncDateBounds = () => {
            const fromVal = fromInput?.value || "";
            const toVal = toInput?.value || "";
            if (toInput) toInput.min = fromVal;
            if (fromInput) fromInput.max = toVal;
            if (clearDatesBtn) clearDatesBtn.hidden = !(fromVal || toVal);
        };

        const nameOf = row => row.memberName || (DB.member(row.memberId) || { name: row.memberId || "Member" }).name;
        const statusOfTx = p => {
            if (p.status === "voided") return { key: "voided", label: "Voided", cls: "declined" };
            if (p.status === "pending_review") return { key: "pending_review", label: "Pending review", cls: "pending" };
            if (p.status === "rejected") return { key: "rejected", label: "Rejected", cls: "declined" };
            return { key: "paid", label: "Paid", cls: "paid" };
        };
        const allTransactions = () => {
            const base = DB.payments.map(p => ({ ...p, status: p.status === "voided" ? "voided" : "paid" }));
            return base.concat(claimRows);
        };
        const filtered = () => {
            const q = search.value.trim().toLowerCase();
            const fromVal = fromInput?.value || "";
            const toVal = toInput?.value || "";
            return allTransactions().filter(p => {
                const st = statusOfTx(p).key;
                if (txStatus !== "all" && st !== txStatus) return false;
                if (method !== "all" && p.method !== method) return false;
                if (q && !nameOf(p).toLowerCase().includes(q) && !String(p.ref || "").toLowerCase().includes(q)) return false;
                if (fromVal || toVal) {
                    const day = toISO(p.date);
                    if (fromVal && day < fromVal) return false;
                    if (toVal && day > toVal) return false;
                }
                return true;
            }).sort(newest);
        };

        const drawTx = () => {
            const list = filtered();
            const txPaged = window.ProFitPager
                ? window.ProFitPager.paginate(list, txPage, TX_PER_PAGE)
                : { page: 1, totalPages: 1, slice: list };
            txPage = txPaged.page;
            $("#txRows").innerHTML = txPaged.slice.length ? txPaged.slice.map(p => {
                const st = statusOfTx(p);
                const note = p.voidReason ? `Voided: ${p.voidReason}` : p.rejectReason ? `Rejected: ${p.rejectReason}` : "";
                const refExtra = note ? `<small class="pay-note">${esc(note)}</small>` : "";
                const mobCard = `<td class="fn-mob-card-cell" colspan="7">
                    <div class="fn-mob-pay-card">
                        <div class="fn-mob-pay-top">
                            <strong class="fn-mob-pay-name">${esc(nameOf(p))}</strong>
                            <span class="fn-amt fn-mob-pay-amt">${peso(p.amount)}</span>
                        </div>
                        <div class="fn-mob-pay-body">
                            <div class="fn-mob-pay-info">
                                <div class="fn-mob-pay-meta">
                                    <span>${esc(planLabel(p.plan) + (p.includesRegFee ? " + Reg. Fee" : ""))}</span><span aria-hidden="true">&middot;</span><span>${esc(p.method)}</span><span aria-hidden="true">&middot;</span><span>${esc(fmtPayDateTime(p))}</span>
                                </div>
                                <div class="fn-mob-pay-ref-row">
                                    <span class="fn-ref">${esc(p.ref)}</span>
                                    ${refExtra}
                                </div>
                            </div>
                            <span class="badge ${st.cls}">${st.label}</span>
                        </div>
                    </div>
                </td>`;
                return `<tr${st.key !== "paid" ? ' style="opacity:0.72;"' : ""}>
                    <td>${esc(fmtPayDateTime(p))}</td>
                    <td><div class="fn-ref-stack"><span class="fn-ref">${esc(p.ref)}</span>${refExtra}</div></td>
                    <td><strong class="plain">${esc(nameOf(p))}</strong></td>
                    <td>${planPill(p.plan, p.includesRegFee ? " + Reg. Fee" : "")}</td>
                    <td>${esc(p.method)}</td>
                    <td class="fn-center"><span class="badge ${st.cls}">${st.label}</span></td>
                    <td class="num"><span class="fn-amt">${peso(p.amount)}</span></td>
                    ${mobCard}
                </tr>`;
            }).join("")
                : `<tr><td colspan="7">${empty("fa-receipt", "No transactions match your filters.")}</td></tr>`;
            const settledSum = list.filter(p => statusOfTx(p).key === "paid").reduce((s, p) => s + p.amount, 0);
            const txTotalEl = $("#txTotal");
            if (txTotalEl) {
                txTotalEl.textContent = txStatus === "paid"
                    ? peso(settledSum)
                    : txStatus === "all"
                        ? `${peso(settledSum)} (settled only)`
                        : `${peso(0)} (excluded from revenue)`;
            }
            $("#txCount").textContent = `${list.length} transaction${list.length === 1 ? "" : "s"}`;
            window.ProFitPager?.render($("#txPager"), txPaged.page, txPaged.totalPages, next => {
                txPage = next;
                drawTx();
            });
        };

        const bars = (target, groups, total) => {
            target.innerHTML = groups.map(([label, value]) => `
                <div class="break-row">
                    <div class="top"><span>${label}</span><strong>${peso(value)}</strong></div>
                    <div class="progress gold"><i style="width:${total ? (value / total) * 100 : 0}%"></i></div>
                </div>`).join("");
        };

        let summaryPeriod = "all";
        const SUMMARY_LABELS = {
            all: "All time",
            month: "This month",
            week: "This week",
            today: "Today",
        };
        const filterBySummaryPeriod = (payments) => {
            const settled = payments.filter(p => p.status === "paid");
            if (summaryPeriod === "all") return settled;
            const todayIso = toISO(TODAY);
            if (summaryPeriod === "today") return settled.filter(p => toISO(p.date) === todayIso);
            if (summaryPeriod === "month") return settled.filter(p => toISO(p.date).slice(0, 7) === todayIso.slice(0, 7));
            if (summaryPeriod === "week") {
                const start = new Date(TODAY);
                const day = start.getDay();
                const diff = day === 0 ? 6 : day - 1;
                start.setDate(start.getDate() - diff);
                const mondayIso = toISO(start);
                return settled.filter(p => {
                    const d = toISO(p.date);
                    return d >= mondayIso && d <= todayIso;
                });
            }
            return settled;
        };

        const getSummaryData = () => {
            const all = filterBySummaryPeriod(allTransactions());
            const total = all.reduce((s, p) => s + p.amount, 0);
            const avg = all.length ? Math.round(total / all.length) : 0;
            const byPlan = Object.entries(window.PLANS || {}).map(([k, p]) => [
                p.label,
                all.filter(x => x.plan === k).reduce((s, x) => s + x.amount, 0),
                all.filter(x => x.plan === k).length,
            ]);
            const methodKeys = [...new Set([...METHODS, ...all.map(x => x.method).filter(Boolean)])];
            const byMethod = methodKeys.map(m => [
                m,
                all.filter(x => x.method === m).reduce((s, x) => s + x.amount, 0),
                all.filter(x => x.method === m).length,
            ]);
            return { all, total, avg, byPlan, byMethod, periodLabel: SUMMARY_LABELS[summaryPeriod] || "All time" };
        };

        const drawSummary = () => {
            const { all, total, avg, byPlan, byMethod } = getSummaryData();
            $("#sumTotal").textContent = peso(total);
            $("#sumCount").textContent = all.length;
            $("#sumAvg").textContent = peso(avg);
            bars($("#byPlan"), byPlan.map(([label, value]) => [label, value]), total);
            bars($("#byMethod"), byMethod.map(([label, value]) => [label, value]), total);
        };

        initChips($("#summaryPeriodChips"), p => { summaryPeriod = p; drawSummary(); });

        search.addEventListener("input", () => { txPage = 1; drawTx(); });
        methodSel.addEventListener("change", () => { method = methodSel.value; txPage = 1; drawTx(); });
        statusSel?.addEventListener("change", () => { txStatus = statusSel.value || "paid"; txPage = 1; drawTx(); });
        const onDateChange = () => { syncDateBounds(); txPage = 1; drawTx(); };
        fromInput?.addEventListener("change", onDateChange);
        toInput?.addEventListener("change", onDateChange);
        clearDatesBtn?.addEventListener("click", () => {
            if (fromInput) fromInput.value = "";
            if (toInput) toInput.value = "";
            syncDateBounds();
            txPage = 1;
            drawTx();
        });

        $("#exportCsv").addEventListener("click", () => {
            const q = v => `"${String(v).replace(/"/g, '""')}"`;
            const lines = [["Date & Time", "Reference", "Member ID", "Member", "Plan", "Method", "Status", "Amount"].join(",")]
                .concat(filtered().map(p => [fmtPayDateTime(p), p.ref, p.memberId, nameOf(p), planLabel(p.plan) + (p.includesRegFee ? " + Reg. Fee" : ""), p.method, statusOfTx(p).label, p.amount].map(q).join(",")));
            const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "profit-transactions.csv";
            a.click();
            URL.revokeObjectURL(a.href);
            toast("Transactions exported");
        });

        // PDF: a print-perfect A4 sheet of whatever is currently filtered.
        // Rendered into a hidden frame so Ctrl+P on the app itself stays intact,
        // and no third-party library is needed to open it offline.
        $("#exportPdf")?.addEventListener("click", () => {
            const rows = filtered();
            if (!rows.length) return toast("There is nothing to export yet.", true);
            const total = rows.filter(p => statusOfTx(p).key === "paid").reduce((s, p) => s + p.amount, 0);
            const gyml = document.getElementById("gymNameTxt")?.textContent || "ProFit";
            const esc = v => String(v ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
            const fromVal = fromInput?.value || "";
            const toVal = toInput?.value || "";
            const rangeLabel = fromVal && toVal ? `${fromVal} to ${toVal}` : fromVal ? `From ${fromVal}` : toVal ? `Up to ${toVal}` : "";
            const scope = [
                methodSel.options[methodSel.selectedIndex]?.text || "All methods",
                statusSel?.options[statusSel.selectedIndex]?.text || "Paid (settled)",
                rangeLabel,
                search.value.trim() ? `“${esc(search.value.trim())}”` : "",
            ].filter(Boolean).join(" · ");
            const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Financial report</title><style>
                @page { size: A4; margin: 18mm 14mm; }
                * { box-sizing: border-box; }
                body { margin: 0; font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #14181f; font-size: 11px; }
                header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #b8891c; padding-bottom: 10px; margin-bottom: 16px; }
                h1 { margin: 0 0 3px; font-size: 20px; letter-spacing: -.02em; }
                .meta { color: #5b6472; font-size: 10px; }
                .scope { text-align: right; }
                .chips { display: flex; gap: 26px; margin-bottom: 18px; }
                .chip b { display: block; font-size: 16px; }
                .chip span { color: #5b6472; font-size: 9px; text-transform: uppercase; letter-spacing: .07em; }
                table { width: 100%; border-collapse: collapse; }
                th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: .08em; color: #5b6472; border-bottom: 1px solid #c9ced6; padding: 6px 8px; }
                td { padding: 7px 8px; border-bottom: 1px solid #eceef1; }
                th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
                tfoot td { font-weight: 700; border-top: 2px solid #14181f; border-bottom: 0; padding-top: 10px; }
                footer { margin-top: 22px; padding-top: 8px; border-top: 1px solid #eceef1; color: #8a919d; font-size: 9px; }
                tr { page-break-inside: avoid; }
            </style></head><body>
                <header>
                    <div><h1>${esc(gyml)} — Financial report</h1>
                    <div class="meta">Payments &amp; billing · generated ${new Date().toLocaleString()}</div></div>
                    <div class="meta scope">${scope}<br>${rows.length} transaction${rows.length === 1 ? "" : "s"}</div>
                </header>
                <div class="chips">
                    <div class="chip"><b>${peso(total)}</b><span>Settled collected</span></div>
                    <div class="chip"><b>${rows.length}</b><span>Transactions</span></div>
                    <div class="chip"><b>${peso(rows.length ? Math.round(total / rows.length) : 0)}</b><span>Average</span></div>
                </div>
                <table>
                    <thead><tr><th>Date</th><th>Reference</th><th>Member</th><th>Plan</th><th>Method</th><th>Status</th><th class="num">Amount</th></tr></thead>
                    <tbody>${rows.map(p => `<tr><td>${esc(toISO(p.date))}</td><td>${esc(p.ref)}</td><td>${esc(nameOf(p))}</td><td>${esc(planLabel(p.plan))}</td><td>${esc(p.method)}</td><td>${esc(statusOfTx(p).label)}</td><td class="num">${peso(p.amount)}</td></tr>`).join("")}</tbody>
                    <tfoot><tr><td colspan="6">Settled total</td><td class="num">${peso(total)}</td></tr></tfoot>
                </table>
                <footer>Generated by ProFit. Pending, rejected, and voided items are excluded from settled totals.</footer>
            </body></html>`;

            const frame = document.createElement("iframe");
            frame.setAttribute("aria-hidden", "true");
            frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0";
            document.body.appendChild(frame);
            const fdoc = frame.contentDocument || frame.contentWindow.document;
            fdoc.open(); fdoc.write(doc); fdoc.close();
            setTimeout(() => {
                frame.contentWindow.focus();
                frame.contentWindow.print();
                toast("Choose “Save as PDF” in the print dialog");
                setTimeout(() => frame.remove(), 60000);
            }, 350);
        });

        $("#exportSummaryCsv")?.addEventListener("click", () => {
            const { all, total, avg, byPlan, byMethod, periodLabel } = getSummaryData();
            if (!all.length) return toast("There is nothing to export yet.", true);
            const q = v => `"${String(v).replace(/"/g, '""')}"`;
            const lines = [
                ["Section", "Label", "Transactions", "Amount (PHP)"].map(q).join(","),
                ["Period", periodLabel, all.length, total].map(q).join(","),
                ["Overview", "Total collected", all.length, total].map(q).join(","),
                ["Overview", "Average payment", all.length, avg].map(q).join(","),
                ...byPlan.map(([label, amt, cnt]) => ["Revenue by plan", label, cnt, amt].map(q).join(",")),
                ...byMethod.map(([label, amt, cnt]) => ["Revenue by method", label, cnt, amt].map(q).join(",")),
            ];
            const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "profit-financial-summary.csv";
            a.click();
            URL.revokeObjectURL(a.href);
            toast("Financial summary exported");
        });

        $("#exportSummaryPdf")?.addEventListener("click", () => {
            const { all, total, avg, byPlan, byMethod, periodLabel } = getSummaryData();
            if (!all.length) return toast("There is nothing to export yet.", true);
            const gyml = document.getElementById("gymNameTxt")?.textContent || "ProFit";
            const escHtml = v => String(v ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
            const pct = v => total ? `${Math.round((v / total) * 100)}%` : "0%";
            const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Financial summary</title><style>
                @page { size: A4; margin: 18mm 14mm; }
                * { box-sizing: border-box; }
                body { margin: 0; font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #14181f; font-size: 11px; }
                header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #b8891c; padding-bottom: 10px; margin-bottom: 16px; }
                h1 { margin: 0 0 3px; font-size: 20px; letter-spacing: -.02em; }
                h2 { margin: 18px 0 8px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: #334155; }
                .meta { color: #5b6472; font-size: 10px; }
                .chips { display: flex; gap: 26px; margin-bottom: 14px; }
                .chip b { display: block; font-size: 16px; }
                .chip span { color: #5b6472; font-size: 9px; text-transform: uppercase; letter-spacing: .07em; }
                table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
                th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: .08em; color: #5b6472; border-bottom: 1px solid #c9ced6; padding: 6px 8px; }
                td { padding: 7px 8px; border-bottom: 1px solid #eceef1; }
                th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
                footer { margin-top: 22px; padding-top: 8px; border-top: 1px solid #eceef1; color: #8a919d; font-size: 9px; }
            </style></head><body>
                <header>
                    <div><h1>${escHtml(gyml)} — Financial summary</h1>
                    <div class="meta">${escHtml(periodLabel)} · generated ${new Date().toLocaleString()}</div></div>
                    <div class="meta">${all.length} transaction${all.length === 1 ? "" : "s"}</div>
                </header>
                <div class="chips">
                    <div class="chip"><b>${peso(total)}</b><span>Total collected</span></div>
                    <div class="chip"><b>${all.length}</b><span>Transactions</span></div>
                    <div class="chip"><b>${peso(avg)}</b><span>Average payment</span></div>
                </div>
                <h2>Revenue by plan</h2>
                <table>
                    <thead><tr><th>Plan</th><th class="num">Transactions</th><th class="num">Share</th><th class="num">Amount</th></tr></thead>
                    <tbody>${byPlan.map(([label, amt, cnt]) => `<tr><td>${escHtml(label)}</td><td class="num">${cnt}</td><td class="num">${pct(amt)}</td><td class="num">${peso(amt)}</td></tr>`).join("")}</tbody>
                </table>
                <h2>Revenue by payment method</h2>
                <table>
                    <thead><tr><th>Method</th><th class="num">Transactions</th><th class="num">Share</th><th class="num">Amount</th></tr></thead>
                    <tbody>${byMethod.map(([label, amt, cnt]) => `<tr><td>${escHtml(label)}</td><td class="num">${cnt}</td><td class="num">${pct(amt)}</td><td class="num">${peso(amt)}</td></tr>`).join("")}</tbody>
                </table>
                <footer>Generated by ProFit. Voided desk payments and unapproved claims are excluded.</footer>
            </body></html>`;

            const frame = document.createElement("iframe");
            frame.setAttribute("aria-hidden", "true");
            frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0";
            document.body.appendChild(frame);
            const fdoc = frame.contentDocument || frame.contentWindow.document;
            fdoc.open(); fdoc.write(doc); fdoc.close();
            setTimeout(() => {
                frame.contentWindow.focus();
                frame.contentWindow.print();
                toast("Choose “Save as PDF” in the print dialog");
                setTimeout(() => frame.remove(), 60000);
            }, 350);
        });

        const loadClaims = async () => {
            if (!window.ProFitAPI || typeof window.ProFitAPI.get !== "function") return;
            try {
                const data = await window.ProFitAPI.get("/staff/claims/?status=all");
                const items = Array.isArray(data?.items) ? data.items : [];
                claimRows = items.map(c => ({
                    ref: c.reference_number ? `GC-${c.reference_number}` : `GC-${c.id}`,
                    memberId: c.member_id ? `M${202600 + Number(c.member_id)}` : "",
                    memberName: c.member_name || "Member",
                    plan: c.plan || "monthly",
                    includesRegFee: Boolean(c.includes_registration_fee),
                    method: "GCash",
                    amount: Number(c.amount_centavos || 0) / 100,
                    date: fromISO(c.reviewed_at || c.created_at) || TODAY,
                    createdAt: c.reviewed_at || c.created_at || "",
                    status: c.status === "approved" ? "paid" : (c.status || "pending_review"),
                    rejectReason: c.reject_reason || "",
                }));
                drawTx();
                drawSummary();
            } catch {
                /* keep desk + online rows if claims endpoint is unreachable offline */
            }
        };

        afterSync(() => { drawTx(); drawSummary(); });
        loadClaims();
        initTabs();
    }

    // ---------- start ----------
    try {
        const page = document.body.dataset.page;
        ({ members: pageMembers, attendance: pageAttendance, payments: pagePayments, reports: pageReports })[page]?.();
    } catch (err) {
        console.error("ProFit page initialization error:", err);
    }
})();
