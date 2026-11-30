---
date: 2026-11-30
status: accepted
tags: [decision]
---
# Centralize mobile responsive fixes in web/mobile.css
- Decision: Put all shared and per-page mobile/tablet responsive fixes in one new stylesheet, `web/mobile.css`, loaded as the final `<link rel="stylesheet">` right before `</head>` on every `web/**/*.html` page and `templates/base.html`.
- Reason: The portal's CSS is already large and layered (`dashboard.css` 671 KB, `global.css` 626 KB, `portal-ui.css` 220 KB, `pf-system.css` 204 KB, `trainer/trainer.css` 160 KB, `member-shell.css` 117 KB, plus inline `<style>` blocks). Keeping all mobile overrides in one final file avoids scattering fixes across 6+ competing stylesheets and makes them easy to audit, maintain, or revert cleanly.
- Trade-offs: Some rules need higher selector specificity and `!important` to override legacy `!important` declarations and inline `<style>` blocks inside `<body>` (such as `cashier.html` and `member-home.html`). A few 7-column month calendar day cells (`.pp-cal-day`) stay `38px` wide at 360px because 7 columns cannot exceed `~44px` inside a padded 360px card, though they keep `44px` height.
- Evidence: `web/mobile.css`; 30 `web/**/*.html` pages + `templates/base.html`; `profit/tests/test_mobile_css.py`; headless Edge multi-viewport audit at 360, 390, 768, and 1024px across all 29 active pages plus hidden tabs and modals (0 overflowing tables, 0 inputs under 16px on mobile, 0 clipped modals, 0 non-calendar tap targets under 44px). Real Android and iPhone verification pending owner check.

## Related
- [[2026-10-30 Every staff list row becomes a card]]
- [[2026-10-30 members.html reuses its Cards view]]
- [[2026-11-27 Unify staff tablet navigation at 980px]]
