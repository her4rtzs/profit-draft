"""Regression tests for the unified responsive stylesheet (web/mobile.css)."""

import re

from django.conf import settings
from django.test import TestCase, override_settings

WEB = settings.BASE_DIR / "web"
MOBILE_CSS = WEB / "mobile.css"
BASE_TEMPLATE = settings.BASE_DIR / "templates" / "base.html"

_PLAIN_STATIC = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


@override_settings(STORAGES=_PLAIN_STATIC)
class MobileCssTests(TestCase):
    def test_mobile_css_exists_and_contains_shared_guards(self):
        self.assertTrue(MOBILE_CSS.is_file(), "web/mobile.css is missing")
        css = MOBILE_CSS.read_text(encoding="utf-8")
        self.assertEqual(css.count("{"), css.count("}"), "Unbalanced CSS braces in web/mobile.css")
        self.assertIn("overflow-x: clip", css)
        self.assertNotIn("overflow-x: hidden", css.split("img,", 1)[0])
        self.assertIn("90dvh", css)
        self.assertIn("env(safe-area-inset-bottom", css)
        self.assertIn("--mob-input-fs: 16px", css)
        self.assertIn("--mob-tap: 44px", css)
        self.assertIn("@media (max-width: 640px)", css)

    def test_mobile_css_is_served_at_root(self):
        response = self.client.get("/mobile.css")
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/css", response.get("Content-Type", "").lower())

    def test_every_web_page_loads_mobile_css_last_in_head(self):
        pages = sorted(WEB.rglob("*.html"))
        self.assertTrue(pages, "no web pages found")
        css_or_style_re = re.compile(
            r'<link\b[^>]*rel=["\']stylesheet["\'][^>]*>|<style\b',
            re.IGNORECASE,
        )
        for page in pages:
            html = page.read_text(encoding="utf-8")
            head = html.split("</head>", 1)[0]
            self.assertIn("/mobile.css", head, f"{page.relative_to(WEB)} missing /mobile.css")
            matches = list(css_or_style_re.finditer(head))
            self.assertTrue(matches, f"{page.relative_to(WEB)} has no stylesheet tags in head")
            last_tag = matches[-1].group(0)
            self.assertIn(
                "/mobile.css",
                last_tag,
                f"{page.relative_to(WEB)} does not load /mobile.css last in <head>",
            )

    def test_django_base_template_loads_mobile_css_last(self):
        html = BASE_TEMPLATE.read_text(encoding="utf-8")
        head = html.split("</head>", 1)[0]
        self.assertIn("/mobile.css", head)
        self.assertGreater(head.index("/mobile.css"), head.index("app.css"))
