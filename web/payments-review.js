/* Owner/Cashier review of member-submitted GCash payments on the Payments page. */
(function () {
  const $ = (id) => document.getElementById(id);
  const tbody = $("reviewRows");
  if (!tbody) return;

  const modal = $("rejectPaymentModal");
  const reason = $("rejectPaymentReason");
  const previewModal = $("proofPreviewModal");
  const previewFrame = $("proofPreviewFrame");
  const previewOpen = $("proofPreviewOpen");
  const chips = $("reviewChips");
  const statusSelect = $("reviewStatusSelect");
  const searchInput = $("reviewSearch");
  let rejectId = null;
  let currentStatus = "pending_review";
  let cachedItems = [];

  function previewUrl(raw) {
    try {
      const url = new URL(raw);
      const search = url.search || "";
      if (url.hostname === "drive.google.com") {
        const file = url.pathname.match(/\/file\/d\/([^/]+)/);
        const id = file ? file[1] : url.searchParams.get("id");
        if (id) {
          return "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/preview" + search;
        }
      }
      const doc = url.pathname.match(/\/document\/d\/([^/]+)/);
      if (url.hostname === "docs.google.com" && doc) {
        return "https://docs.google.com/document/d/" + doc[1] + "/preview" + search;
      }
    } catch (e) {
      /* keep the submitted link as-is */
    }
    return raw;
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function closeModal() {
    modal.hidden = true;
    rejectId = null;
    reason.value = "";
  }

  function statusBadge(status) {
    if (status === "approved") return '<span class="badge paid">Approved</span>';
    if (status === "rejected") return '<span class="badge declined">Rejected</span>';
    return '<span class="badge pending">Pending</span>';
  }

  function emptyMessage() {
    if ((searchInput?.value || "").trim()) return "No payment matches your search.";
    if (currentStatus === "approved") return "No approved payments yet.";
    if (currentStatus === "rejected") return "No rejected payments.";
    if (currentStatus === "all") return "No GCash payment submissions yet.";
    return "No payments are waiting for review.";
  }

  let reviewPage = 1;
  const REVIEW_PER_PAGE = 10;

  function paint() {
    const q = (searchInput?.value || "").trim().toLowerCase();
    const items = q
      ? cachedItems.filter((c) =>
        (String(c.member_name || "") + " " + String(c.reference_number || "")).toLowerCase().includes(q)
      )
      : cachedItems;
    $("reviewCount").textContent = items.length + (items.length === 1 ? " payment" : " payments");
    const paged = window.ProFitPager
      ? window.ProFitPager.paginate(items, reviewPage, REVIEW_PER_PAGE)
      : { page: 1, totalPages: 1, slice: items };
    reviewPage = paged.page;
    tbody.innerHTML = paged.slice.length
      ? paged.slice.map((c) => {
        const id = esc(c.id);
        const link = esc(c.proof_link);
        const member = esc(c.member_name);
        const reference = esc(c.reference_number);
        const basePlan = c.plan ? c.plan.charAt(0).toUpperCase() + c.plan.slice(1) : "Membership";
        const plan = esc(c.includes_registration_fee ? `${basePlan} + Reg. Fee` : basePlan);
        const amount = "\u20b1" + esc((c.amount_centavos / 100).toFixed(2));
        const submittedDt = c.created_at ? new Date(c.created_at) : null;
        const submitted = esc(
          submittedDt && !isNaN(submittedDt.getTime())
            ? submittedDt.toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
            : String(c.created_at || "").slice(0, 10)
        );
        const waiting = Math.max(1, Math.min(7, Math.floor((Date.now() - new Date(submitted).getTime()) / 86400000) + 1));
        const dayWord = waiting === 1 ? "day" : "days";
        const initials = String(c.member_name || "").trim().split(/\s+/)
          .slice(0, 2).map((w) => w[0] || "").join("").toUpperCase();
        const matchedMember = (window.DB && typeof window.DB.member === "function" && c.member_id)
          ? window.DB.member("M" + (202600 + Number(c.member_id))) || window.DB.member(c.member_id)
          : null;
        const avaSrc = window.ProFitAvatar
          ? window.ProFitAvatar.resolve(c.member_photo || c.photo || (matchedMember && matchedMember.photo), c.member_email || (matchedMember && matchedMember.email) || c.member_name || c.member_id)
          : "";
        const avaHtml = avaSrc
          ? '<span class="pp-avatar" aria-hidden="true"><img src="' + esc(avaSrc) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block"></span>'
          : '<span class="pp-avatar" aria-hidden="true">' + esc(initials) + '</span>';
        const isPending = c.status === "pending_review";
        const rejectNote = c.status === "rejected" && c.reject_reason
          ? '<small class="pay-note" style="display:block;margin-top:4px;">Reason: ' + esc(c.reject_reason) + '</small>'
          : "";
        const actionButtons = isPending
          ? '<div class="fn-review-actions">'
          + '<button type="button" class="fn-btn-confirm" data-confirm="' + id + '"><i class="fa-solid fa-check" aria-hidden="true"></i><span>Confirm</span></button>'
          + '<button type="button" class="fn-btn-reject" data-reject="' + id + '" data-member="' + member + '"><i class="fa-solid fa-xmark" aria-hidden="true"></i><span>Reject</span></button>'
          + '</div>'
          : '<div>' + statusBadge(c.status) + rejectNote + '</div>';
        const cardActions = isPending
          ? '<div class="review-decision-actions">'
          + '<button type="button" class="fn-btn-confirm" data-confirm="' + id + '"><i class="fa-solid fa-check" aria-hidden="true"></i><span>Confirm</span></button>'
          + '<button type="button" class="fn-btn-reject" data-reject="' + id + '" data-member="' + member + '"><i class="fa-solid fa-xmark" aria-hidden="true"></i><span>Reject</span></button>'
          + '</div>'
          : (rejectNote ? '<div class="review-decision-actions"><div style="width:100%;text-align:left;">' + rejectNote + '</div></div>' : '');
        return '<tr>'
          + '<td><strong>' + member + '</strong></td>'
          + '<td>' + plan + '</td>'
          + '<td>' + amount + '</td>'
          + '<td>' + reference + '</td>'
          + '<td><button type="button" class="fn-btn-proof" data-preview="' + link + '"><i class="fa-solid fa-up-right-from-square" aria-hidden="true"></i><span>Open proof</span></button></td>'
          + '<td>' + submitted + '</td>'
          + '<td class="fn-right">' + actionButtons + '</td>'
          + '<td class="review-card-cell" colspan="7">'
          + '<article class="pp-member review-card">'
          + '<header>'
          + avaHtml
          + '<div class="pp-member-title"><h3>' + member + '</h3><span>' + submitted + '</span></div>'
          + statusBadge(c.status)
          + '</header>'
          + '<dl class="pp-kv">'
          + '<div><dt>Plan</dt><dd>' + plan + '</dd></div>'
          + '<div><dt>Amount</dt><dd>' + amount + '</dd></div>'
          + '<div><dt>Reference</dt><dd>' + reference + '</dd></div>'
          + '<div><dt>Waiting</dt><dd>' + waiting + ' ' + dayWord + '</dd></div>'
          + '</dl>'
          + '<div class="review-proof-actions">'
          + '<button type="button" class="fn-btn-proof" data-preview="' + link + '"><i class="fa-solid fa-up-right-from-square" aria-hidden="true"></i><span>Open proof</span></button>'
          + '</div>'
          + cardActions
          + '</article></td></tr>';
      }).join("")
      : '<tr class="fn-review-empty"><td colspan="7">' + esc(emptyMessage()) + '</td></tr>';
    window.ProFitPager?.render($("reviewPager"), paged.page, paged.totalPages, next => {
      reviewPage = next;
      paint();
    });
  }

  async function load() {
    try {
      const path = currentStatus === "pending_review"
        ? "/staff/claims"
        : "/staff/claims?status=" + encodeURIComponent(currentStatus);
      const data = await window.ProFitAPI.get(path);
      cachedItems = Array.isArray(data.items) ? data.items : [];
      paint();
    } catch (e) {
      tbody.innerHTML = '<tr class="fn-review-empty is-error"><td colspan="7">' + esc(e.message || "Could not load payments.") + '</td></tr>';
    }
  }

  tbody.addEventListener("click", async (event) => {
    const preview = event.target.closest("[data-preview]");
    const confirm = event.target.closest("[data-confirm]");
    const reject = event.target.closest("[data-reject]");
    if (preview) {
      const link = preview.dataset.preview;
      previewFrame.src = previewUrl(link);
      previewOpen.href = link;
      previewModal.hidden = false;
    } else if (confirm) {
      confirm.disabled = true;
      try {
        await window.ProFitAPI.post("/staff/claims/" + confirm.dataset.confirm + "/approve/", {});
        await load();
      } catch (e) {
        window.alert(e.message || "Could not confirm this payment.");
      } finally {
        confirm.disabled = false;
      }
    } else if (reject) {
      rejectId = reject.dataset.reject;
      $("rejectPaymentInfo").textContent =
        "Rejecting the payment from " + (reject.dataset.member || "this member") +
        ". The member will see the reason you enter below.";
      modal.hidden = false;
      reason.focus();
    }
  });

  function closePreview() {
    previewModal.hidden = true;
    previewFrame.src = "about:blank";
  }

  $("proofPreviewClose").addEventListener("click", closePreview);
  $("rejectPaymentCancel").addEventListener("click", closeModal);
  $("rejectPaymentForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = reason.value.trim();
    if (!text) return;
    const button = event.submitter || event.target.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await window.ProFitAPI.post("/staff/claims/" + rejectId + "/reject/", { reason: text });
      closeModal();
      await load();
    } catch (e) {
      window.alert(e.message || "Could not reject this payment.");
    } finally {
      button.disabled = false;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!previewModal.hidden) closePreview();
    else if (!modal.hidden) closeModal();
  });

  chips?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-status]");
    if (!btn) return;
    currentStatus = btn.dataset.status || "pending_review";
    reviewPage = 1;
    chips.querySelectorAll("[data-status]").forEach((el) => {
      const on = el === btn;
      el.classList.toggle("active", on);
      el.setAttribute("aria-pressed", String(on));
    });
    if (statusSelect && statusSelect.value !== currentStatus) {
      statusSelect.value = currentStatus;
      statusSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
    load();
  });
  statusSelect?.addEventListener("change", () => {
    const next = statusSelect.value || "pending_review";
    if (next === currentStatus) return;
    currentStatus = next;
    reviewPage = 1;
    if (chips) {
      chips.querySelectorAll("[data-status]").forEach((el) => {
        const on = el.dataset.status === currentStatus;
        el.classList.toggle("active", on);
        el.setAttribute("aria-pressed", String(on));
      });
    }
    load();
  });
  searchInput?.addEventListener("input", () => {
    reviewPage = 1;
    paint();
  });

  load();
})();
