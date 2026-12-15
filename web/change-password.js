/* Change password modal, shared across every role (owner, cashier, trainer, member).
   Provides window.PFChangePassword.open / window.openChangePasswordModal for
   Settings and Profile controls without injecting into the sidebar menu. Needs api.js. */
(() => {
  "use strict";
  const MIN = 8;
  let dialog;

  const css = `
  .pf-cp{margin:auto;inset:0;max-height:92dvh;overflow:auto;border:1px solid rgba(255,255,255,.14);border-radius:18px;padding:0;width:min(420px,92vw);background:#161b24;color:#eef0f4;box-shadow:0 30px 80px rgba(0,0,0,.5)}
  .pf-cp::backdrop{background:rgba(2,6,14,.62);backdrop-filter:blur(3px)}
  .pf-cp form{padding:22px;display:grid;gap:14px}
  .pf-cp h3{margin:0;font-size:18px}.pf-cp p{margin:0;font-size:13px;opacity:.7}
  .pf-cp label{display:grid;gap:6px;font-size:13px;font-weight:600}
  .pf-cp .pf-cp-field{position:relative}
  .pf-cp input{width:100%;box-sizing:border-box;padding:11px 44px 11px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font:inherit}
  .pf-cp input:focus{outline:2px solid #e0b13f;outline-offset:1px}
  .pf-cp .pf-cp-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);border:0;background:none;color:inherit;opacity:.7;cursor:pointer;padding:8px;font-size:15px;line-height:1;display:inline-flex;align-items:center;justify-content:center}
  .pf-cp .pf-cp-msg{min-height:18px;font-size:13px;font-weight:600}.pf-cp .pf-cp-msg.err{color:#ff7b7b}.pf-cp .pf-cp-msg.ok{color:#5fe39a}
  .pf-cp .pf-cp-row{display:flex;gap:10px;justify-content:flex-end}
  .pf-cp button.pf-cp-btn{border-radius:12px;border:1px solid rgba(255,255,255,.18);background:transparent;color:inherit;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer}
  .pf-cp button.pf-cp-primary{background:linear-gradient(110deg,#e0b13f,#c99a2e);color:#1a1405;border-color:transparent}
  .pf-cp button:disabled{opacity:.6;cursor:progress}
  .pf-cp-item{cursor:pointer}`;

  function readCurrentUser() {
    try {
      return (
        (window.ProFitAuth && window.ProFitAuth.user) ||
        JSON.parse(sessionStorage.getItem("profit-verified-session") || "null") ||
        JSON.parse(localStorage.getItem("profit-offline-user") || "null") ||
        null
      );
    } catch {
      return null;
    }
  }

  let isSetMode = false;

  function applyMode(setMode) {
    isSetMode = Boolean(setMode);
    const title = dialog.querySelector("#pfCpTitle");
    const sub = dialog.querySelector(".pf-cp-sub");
    const curWrap = dialog.querySelector("[data-current-wrap]");
    const curInput = dialog.querySelector("input[name='current']");
    if (title) title.textContent = isSetMode ? "Set a password" : "Change password";
    if (sub) {
      sub.textContent = isSetMode
        ? "You signed in with Google. Set a password so you can also sign in with email."
        : `Use at least ${MIN} characters. Avoid common passwords.`;
    }
    if (curWrap) curWrap.hidden = isSetMode;
    if (curInput) curInput.required = !isSetMode;
  }

  function build() {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    dialog = document.createElement("dialog");
    dialog.className = "pf-cp";
    dialog.setAttribute("aria-labelledby", "pfCpTitle");
    dialog.innerHTML = `<form method="dialog" novalidate>
      <div><h3 id="pfCpTitle">Change password</h3><p class="pf-cp-sub">Use at least ${MIN} characters. Avoid common passwords.</p></div>
      <label data-current-wrap>Current password<span class="pf-cp-field"><input type="password" name="current" autocomplete="current-password" required><button type="button" class="pf-cp-eye" aria-label="Show password" tabindex="-1"><i class="fa-regular fa-eye" aria-hidden="true"></i></button></span></label>
      <label>New password<span class="pf-cp-field"><input type="password" name="next" autocomplete="new-password" required minlength="${MIN}"><button type="button" class="pf-cp-eye" aria-label="Show password" tabindex="-1"><i class="fa-regular fa-eye" aria-hidden="true"></i></button></span></label>
      <label>Confirm new password<span class="pf-cp-field"><input type="password" name="confirm" autocomplete="new-password" required><button type="button" class="pf-cp-eye" aria-label="Show password" tabindex="-1"><i class="fa-regular fa-eye" aria-hidden="true"></i></button></span></label>
      <div class="pf-cp-msg" role="alert" aria-live="polite"></div>
      <div class="pf-cp-row"><button type="button" class="pf-cp-btn" data-cancel>Cancel</button><button type="submit" class="pf-cp-btn pf-cp-primary">Save password</button></div>
    </form>`;
    document.body.appendChild(dialog);
    const form = dialog.querySelector("form");
    const msg = dialog.querySelector(".pf-cp-msg");
    const submit = form.querySelector("[type=submit]");
    const say = (text, kind) => { msg.textContent = text || ""; msg.className = "pf-cp-msg" + (kind ? " " + kind : ""); };

    dialog.querySelectorAll(".pf-cp-eye").forEach(btn => btn.addEventListener("click", () => {
      const input = btn.previousElementSibling;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      btn.innerHTML = show
        ? '<i class="fa-regular fa-eye-slash" aria-hidden="true"></i>'
        : '<i class="fa-regular fa-eye" aria-hidden="true"></i>';
    }));
    dialog.querySelector("[data-cancel]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });

    form.addEventListener("submit", async e => {
      e.preventDefault();
      const current = form.current.value, next = form.next.value, confirm = form.confirm.value;
      if ((!isSetMode && !current) || !next) return say("Fill in every field.", "err");
      if (next.length < MIN) return say(`The new password needs at least ${MIN} characters.`, "err");
      if (next !== confirm) return say("The new passwords do not match.", "err");
      if (!isSetMode && next === current) return say("Choose a password that is different from the current one.", "err");
      submit.disabled = true; say("Saving…");
      try {
        if (isSetMode) {
          const res = await window.ProFitAPI.post("/auth/set-password/", { new_password: next, confirm_password: confirm });
          const updated = (res && res.user) || null;
          if (updated) {
            if (window.ProFitAuth && window.ProFitAuth.user) window.ProFitAuth.user = Object.assign({}, window.ProFitAuth.user, updated);
            try { sessionStorage.setItem("profit-verified-session", JSON.stringify(updated)); } catch {}
          }
          form.reset();
          applyMode(false);
          say("Password saved. You can now sign in with email and password too.", "ok");
        } else {
          await window.ProFitAPI.post("/auth/change-password", { current_password: current, new_password: next });
          form.reset();
          say("Password changed. Use it the next time you sign in.", "ok");
        }
        setTimeout(() => { if (dialog.open) dialog.close(); }, 1400);
      } catch (err) {
        say(err.message || "The password could not be changed.", "err");
      } finally {
        submit.disabled = false;
      }
    });
  }

  function open() {
    if (!window.ProFitAPI) return alert("Change password is not available on this page.");
    if (!dialog) build();
    const form = dialog.querySelector("form");
    form.reset();
    dialog.querySelector(".pf-cp-msg").textContent = "";
    dialog.querySelectorAll("input").forEach(i => { i.type = "password"; });
    dialog.querySelectorAll(".pf-cp-eye").forEach(b => {
      b.setAttribute("aria-label", "Show password");
      b.innerHTML = '<i class="fa-regular fa-eye" aria-hidden="true"></i>';
    });
    const curUser = readCurrentUser();
    applyMode(Boolean(curUser && curUser.has_password === false));
    if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", "");
    (isSetMode ? form.next : form.current).focus();
    // Double-check live session in case cached user is stale
    if (window.ProFitAPI && (!curUser || typeof curUser.has_password !== "boolean")) {
      window.ProFitAPI.get("/auth/me/", { silent: true }).then(me => {
        const u = (me && me.user) || me;
        if (u && typeof u.has_password === "boolean" && dialog.open) {
          applyMode(u.has_password === false);
          (isSetMode ? form.next : form.current).focus();
        }
      }).catch(() => {});
    }
  }

  window.PFChangePassword = { open };
  window.openChangePasswordModal = open;
})();
