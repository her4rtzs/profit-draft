// Shared footer + dynamic gym name hydration for public pages.
(() => {
  // Site-wide a11y shell: a keyboard skip link on every page with main content,
  // and a page heading only where the markup has none (staff pages build theirs in layout.js).
  const main = document.querySelector('main');
  if (main) {
    if (!main.id) main.id = 'main-content';
    if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
    const skip = document.createElement('a');
    skip.href = '#' + main.id;
    skip.className = 'pf-skip-link';
    skip.textContent = 'Skip to content';
    skip.style.cssText = 'position:fixed;top:-60px;left:12px;z-index:99999;padding:10px 16px;background:#0a0e16;color:#fff;border-radius:0 0 8px 8px;font:600 14px/1.2 system-ui,sans-serif;text-decoration:none';
    skip.addEventListener('focus', () => { skip.style.top = '0'; });
    skip.addEventListener('blur', () => { skip.style.top = '-60px'; });
    document.body.insertBefore(skip, document.body.firstChild);
  }
  if (!document.querySelector('h1')) {
    const h1 = document.createElement('h1');
    h1.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0';
    h1.textContent = document.body.dataset.title || document.title.split('|')[0].trim();
    (main || document.body).insertBefore(h1, (main || document.body).firstChild);
  }
  try {
    const prof = JSON.parse(localStorage.getItem("profit-gym-profile") || "null");
    const customName = prof && prof.name && prof.name.trim() && prof.name.trim().toLowerCase() !== "profit"
      ? prof.name.trim()
      : "Functional Fitness Gym";
    document.querySelectorAll("[data-gym-name]").forEach(el => {
      el.textContent = customName;
    });
  } catch (_) { }
  // Register the offline shell service worker on HTTPS public pages; clean up stale SWs on local HTTP dev.
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator && !window.__pfSwRegistered) {
    const isLocalHttp =
      location.protocol !== "https:" &&
      (location.hostname === "localhost" ||
        location.hostname === "127.0.0.1" ||
        location.hostname === "[::1]");
    window.__pfSwRegistered = true;
    if (isLocalHttp) {
      navigator.serviceWorker.getRegistrations().then(regs => {
        regs.forEach(reg => reg.unregister().catch(() => { }));
      }).catch(() => { });
      if (typeof caches !== "undefined" && caches.keys) {
        caches.keys().then(keys => {
          keys.filter(k => k.startsWith("profit-")).forEach(k => caches.delete(k).catch(() => { }));
        }).catch(() => { });
      }
    } else if (location.protocol === "https:") {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => { });
      }, { once: true });
    }
  }
  const pfPublicPage = location.pathname === "/" || /(welcome|login|join|forgot|faq|terms|privacy)(?:\.html)?$/.test(location.pathname);
  if (!pfPublicPage) return;
  if (document.querySelector(".site-footer")) return;
  if (!document.querySelector('link[href^="site-footer.css"]')) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "site-footer.css?v=9";
    document.head.appendChild(link);
  }
  const footer = document.createElement("footer");
  footer.className = "site-footer pf-injected";
  const icoPin = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
  const icoPhone = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
  const icoMail = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`;
  const icoFb = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5z"/></svg>`;
  footer.innerHTML = `<div class="foot-inner"><div class="foot-top"><div class="foot-lead"><div class="foot-brand"><img src="logo.jpg" alt="ProFit logo" width="52" height="52"><div><strong>ProFit</strong><small data-gym-name>Functional Fitness Gym</small></div></div><div class="foot-built"><img src="ausfitious-logo.png" alt="Team AusFITious logo" width="56" height="56"><div><span class="kicker">Built by</span><strong>Team AusFITious</strong><small>Gym Management System</small></div></div></div><div class="foot-col"><h3>Explore</h3><a href="/#why">Features</a><a href="/#programs">Programs</a><a href="/#plans">Membership</a><a href="/#about">About</a><a href="/faq">FAQs</a></div><div class="foot-col"><h3>Contact</h3><div class="foot-contact-item"><span class="foot-ico" aria-hidden="true">${icoPin}</span><span>Luksuhin - Mangas Rd, Alfonso, 4123 Cavite</span></div><div class="foot-contact-item"><span class="foot-ico" aria-hidden="true">${icoPhone}</span><a href="tel:+639060536064">0906 053 6064</a></div><div class="foot-contact-item"><span class="foot-ico" aria-hidden="true">${icoMail}</span><a href="mailto:FunctionalPerformance.2022@gmail.com">FunctionalPerformance.2022@gmail.com</a></div><div class="foot-contact-item"><span class="foot-ico" aria-hidden="true">${icoFb}</span><a href="https://www.facebook.com/FunctionalPerformance.2022" target="_blank" rel="noopener noreferrer">Functional Fitness Gym</a></div></div></div><div class="foot-bottom"><span>&copy; <span class="foot-year" id="year">${new Date().getFullYear()}</span> ProFit. All rights reserved.</span></div></div>`;
  document.body.appendChild(footer);
})();
