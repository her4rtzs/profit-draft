---
date: 2026-12-01
status: accepted
tags: [decision]
---
# Use overflow-x clip on html and body to preserve wheel scroll
- Decision: Replace `overflow-x: hidden` with `overflow-x: clip !important` on `html`, `body`, `.main-content`, and `.member-main` in `web/mobile.css`, `web/member-shell.css`, and `web/trainer/trainer.css` (and set `html { overflow-y: auto; }` with `body { overflow-y: visible; }`), bumping `/mobile.css?v=2` across all HTML pages.
- Reason: Setting `overflow-x: hidden` on both `html` and `body` causes Chromium browsers to compute `overflow-y: auto` on `body`, creating a nested scroll container that traps mouse-wheel scrolling (forcing users to drag the scrollbar manually) and breaking sticky headers. `overflow-x: clip` prevents horizontal overflow without creating a scroll container.
- Trade-offs: None on modern browsers (Chrome/Edge/Brave/Safari/Firefox all support `overflow-x: clip`).
- Evidence: `web/mobile.css`, `web/member-shell.css`, `web/trainer/trainer.css`, `profit/tests/test_mobile_css.py`, `templates/base.html`, `web/**/*.html`.

## Related
- [[2026-11-30 Centralize mobile fixes in web mobile.css]]
