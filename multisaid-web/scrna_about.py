"""Publish the scSAID citation, release notes, feedback and newsletter pages."""

import json
import re
from html import escape
from urllib.parse import urlencode

from scrna_gateway import FAVICON, HEADER_CSS, JAVASCRIPT, JSON_TYPES, RequestError, parameters


ABOUT_ROUTES = frozenset({"/cite.jsp", "/whats-new.jsp", "/feedback", "/feedback.jsp", "/contact.jsp", "/subscribe"})
ABOUT_POSTS = frozenset({"/feedback"})
ABOUT_ASSETS = {
    "/CSS/header.css": ({"text/css"}, {"20260712a"}),
    "/CSS/about-pages.css": ({"text/css"}, {"20260703a", "20260716a"}),
    "/JS/whats-new.js": (JAVASCRIPT, {"20260716a"}),
    "/CSS/newsletter-modal.css": ({"text/css"}, {"20260704b"}),
    "/JS/newsletter-modal.js": (JAVASCRIPT, {"20260704a"}),
}
PUBLIC_ORIGIN = "https://skin-multisaid.com"
FORM_TYPE = "application/x-www-form-urlencoded"
TOKEN_FIELD = "cf-turnstile-response"
MAX_FEEDBACK_BODY = 4096
BLOCKED_CONTENT = re.compile(r"<\s*(?:script|iframe|object|embed|base|meta|link|form)\b|\s(?:on\w+|srcdoc)\s*=", re.I)
FEEDBACK_GATE = re.compile(r'<div class="cf-turnstile"\s+data-sitekey="[A-Za-z0-9_-]{1,128}"')
FEEDBACK_SCRIPT = re.compile(r"<script>\s*\(function \(\) \{\s*function revealForm\(\) \{.*?</script>", re.S)
TURNSTILE = "https://challenges.cloudflare.com"
FEEDBACK_FORM = "https://docs.google.com/forms/d/e/1FAIpQLSflIMVjxnvApZ7I0uUwPdvt9_C7self4p-a3K2NoC6T8YLgLg/viewform"
FEEDBACK_EMBED = re.escape(FEEDBACK_FORM + "?embedded=true")
FEEDBACK_FRAME = re.compile(
    r'<iframe\s+id="feedbackIframe"\s+class="feedback-iframe(?: is-hidden)?"\s+title="Feedback form"\s+'
    rf'data-src="{FEEDBACK_EMBED}"(?:\s+src="{FEEDBACK_EMBED}")?\s+loading="lazy"\s*>\s*</iframe>',
)
BUTTONDOWN = "https://buttondown.com"
NEWSLETTER_ACTION = f"{BUTTONDOWN}/api/emails/embed-subscribe/ethan-scsaid"
NEWSLETTER = re.compile(
    r'<div class="nl-modal-overlay" id="newsletterModal"[^>]*>.*?'
    r'<iframe name="nl-buttondown-sink"[^>]*\bsrc="about:blank"\s*></iframe>', re.S,
)
NEWSLETTER_CLOSE = re.compile(r'<button type="button" class="nl-modal__close"[^>]*>.*?</button>', re.S)
NEWSLETTER_DONE = re.compile(r'<button type="button" class="nl-form__submit"[^>]*data-newsletter-done>Done</button>')


def validate_feedback_request(path, query, headers):
    if path not in ABOUT_POSTS:
        raise RequestError(405, "This About route accepts GET and HEAD.")
    if query:
        raise RequestError(400, "Unexpected feedback verification parameters.")
    if (headers.get("Origin") != PUBLIC_ORIGIN or
            headers.get("Sec-Fetch-Site", "") not in {"", "same-origin"}):
        raise RequestError(403, "Feedback verification must come from MultiSAID.")
    if headers.get("Content-Type", "").partition(";")[0].strip().lower() != FORM_TYPE:
        raise RequestError(415, "Unsupported feedback verification format.")
    length = headers.get("Content-Length", "")
    if not re.fullmatch(r"[0-9]{1,4}", length) or not 0 < int(length) <= MAX_FEEDBACK_BODY:
        raise RequestError(413, "The feedback verification body is missing or too large.")
    return int(length)


def source_main(source, page_class):
    main = re.search(r'<main class="' + re.escape(page_class) + r'" id="main-content"[^>]*>.*?</main>', source, re.S)
    if main is None:
        raise RequestError(502, "The scRNA-seq About layout is temporarily unavailable.")
    return main


def newsletter_content(source):
    modal = NEWSLETTER.search(source)
    if not modal:
        raise RequestError(502, "The scRNA-seq subscription layout is temporarily unavailable.")
    content = modal.group()
    forms = re.findall(r'<form\b[^>]*>', content, re.I)
    if (len(forms) != 1 or not re.fullmatch(r'<form id="newsletterForm" class="nl-form"\s+'
            rf'action="{re.escape(NEWSLETTER_ACTION)}"\s+method="post" target="nl-buttondown-sink">', forms[0])):
        raise RequestError(502, "The scRNA-seq subscription provider is unavailable.")
    content = re.sub(r'^<div class="nl-modal-overlay"[^>]*>', '<div id="newsletterModal">', content, count=1)
    content = content.replace('<div class="nl-modal" role="document">', '<div class="nl-modal">', 1)
    content = NEWSLETTER_CLOSE.sub("", content, count=1)
    content = content.replace('<h2 class="nl-modal__title" id="newsletterModalTitle">Subscribe for updates</h2>',
                              '<h1 class="nl-modal__title" id="newsletterModalTitle">Subscribe for updates</h1>', 1)
    content = NEWSLETTER_DONE.sub(
        '<a class="nl-form__submit" href="/whats-new.jsp" data-newsletter-done>Done</a>', content, count=1,
    )
    return f"""<style>
        .subscribe-page {{ padding: calc(var(--header-height, 50px) + 2rem) 1rem 2rem; }}
        .subscribe-page .nl-modal {{ margin-inline: auto; max-height: none; }}
    </style>
    <main class="subscribe-page" id="main-content" tabindex="-1">{content}</main>"""


class AboutCatalog:
    def about_document(self, response, path, title, main, *, styles=(), scripts=(), extra_policy=None):
        try:
            header = self.header.with_name("multisaid-about-header.html").read_text(encoding="utf-8")
        except OSError as exc:
            raise RequestError(502, "The MultiSAID About header is temporarily unavailable.") from exc
        header = header.replace(f'href="{path}"', f'href="{path}" aria-current="page"')
        css = "\n".join(f'<link rel="stylesheet" href="{style}">' for style in styles)
        js = "\n".join(f'<script defer src="{script}"></script>' for script in scripts)
        html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} | MultiSAID</title>
{FAVICON}
<link rel="stylesheet" href="/CSS/design-system.css">
<link rel="stylesheet" href="/CSS/header.css?v=20260712a">
{HEADER_CSS}
{css}
<script defer src="/assets/site-header.js?v=20261130-native"></script>
{js}
</head>
<body class="scrna-page">
<a class="skip-link" href="#main-content">Skip to main content</a>
{header}
{main}
</body>
</html>"""
        response = self.secure_document(response, html)
        if extra_policy:
            directives = response.headers["Content-Security-Policy"].split("; ")
            for name, sources in extra_policy.items():
                for index, directive in enumerate(directives):
                    if directive.startswith(name + " "):
                        directives[index] = directive + " " + sources
                        break
                else:
                    directives.append(f"{name} {sources}")
            response.headers["Content-Security-Policy"] = "; ".join(directives)
        return response

    def about_page(self, path, query):
        if query:
            raise RequestError(400, "Open the scRNA-seq About page without query parameters.")
        if path in {"/feedback.jsp", "/contact.jsp"}:
            path = "/feedback"
        source_path = "/cite.jsp" if path == "/subscribe" else path
        response = self.read(source_path, "", {"text/html"})
        if response.status != 200:
            return response
        source = response.body.decode("utf-8")
        if path == "/feedback":
            return self.about_feedback_page(response, source)
        if path == "/subscribe":
            return self.about_document(
                response, path, "Subscribe for updates", newsletter_content(source),
                styles=("/CSS/newsletter-modal.css?v=20260704b",),
                scripts=("/JS/newsletter-modal.js?v=20260704a",),
                extra_policy={"form-action": BUTTONDOWN, "frame-src": BUTTONDOWN},
            )
        cite = path == "/cite.jsp"
        title = "How to Cite" if cite else "What’s New"
        main = source_main(source, "about-page" if cite else "about-page changelog-page").group()
        if BLOCKED_CONTENT.search(main):
            raise RequestError(502, "The scRNA-seq About layout is temporarily unavailable.")
        return self.about_document(
            response, path, title, main,
            styles=(f"/CSS/about-pages.css?v={'20260703a' if cite else '20260716a'}",),
            scripts=() if cite else ("/JS/whats-new.js?v=20260716a",),
        )

    def about_feedback_page(self, response, source):
        main = source_main(source, "feedback-page")
        content, frames = FEEDBACK_FRAME.subn("", main.group())
        if frames != 1 or BLOCKED_CONTENT.search(content):
            raise RequestError(502, "The scRNA-seq feedback form is temporarily unavailable.")
        css = re.search(r"<style>\s*body\s*\{.*?</style>", source.partition("</head>")[0], re.S)
        if css is None:
            raise RequestError(502, "The scRNA-seq feedback layout is temporarily unavailable.")
        main_content = css.group() + main.group().replace('id="feedbackGateError"', 'id="feedbackGateError" role="status"', 1)
        policy = {"frame-src": "https://docs.google.com"}
        if FEEDBACK_GATE.search(main.group()):
            script = FEEDBACK_SCRIPT.match(source[main.end():].lstrip())
            if not script:
                raise RequestError(502, "The scRNA-seq verification widget is temporarily unavailable.")
            feedback_script = script.group().replace("fetch('feedback'", "fetch('/feedback'", 1)
            feedback_script = feedback_script.replace(
                "window.onTurnstileError = function () {",
                """window.onTurnstileError = function (code) {
            if (String(code) === '110200') {
                showError('Feedback verification is temporarily unavailable.');
                return;
            }""",
                1,
            )
            main_content += feedback_script
            main_content += f'<script src="{TURNSTILE}/turnstile/v0/api.js" async></script>'
            policy.update({"script-src": TURNSTILE, "connect-src": TURNSTILE,
                           "frame-src": "https://docs.google.com " + TURNSTILE})
        return self.about_document(response, "/feedback", "Feedback", main_content, extra_policy=policy)

    def about_post(self, path, query, headers, body):
        length = validate_feedback_request(path, query, headers)
        try:
            fields = parameters(body.decode("ascii"))
        except UnicodeError as exc:
            raise RequestError(400, "A feedback verification token is required.") from exc
        if fields.keys() != {TOKEN_FIELD}:
            raise RequestError(400, "Unexpected feedback verification fields.")
        token = fields[TOKEN_FIELD]
        if len(body) != length or not 0 < len(token) <= 2048 or not all(33 <= ord(char) <= 126 for char in token):
            raise RequestError(400, "Invalid feedback verification token.")
        response = self.read(path, "", JSON_TYPES, method="POST", headers={"Content-Type": FORM_TYPE},
                             body=urlencode({TOKEN_FIELD: token}).encode("ascii"))
        if response.status not in {200, 429}:
            raise RequestError(response.status, "Feedback verification is temporarily unavailable.")
        result = json.loads(response.body)
        if not isinstance(result, dict) or type(result.get("ok")) is not bool:
            raise RequestError(502, "Feedback verification returned an unexpected response.")
        payload = {"ok": response.status == 200 and result["ok"] and result.get("gate") != "disabled"}
        if response.status == 429:
            payload["error"] = "rate_limited"
        response.body = json.dumps(payload).encode("utf-8")
        return response

    def about_asset(self, path, query, params):
        kinds, versions = ABOUT_ASSETS[path]
        if query and (params.keys() != {"v"} or params["v"] not in versions):
            raise RequestError(400, "Unexpected scRNA-seq About resource parameters.")
        return self.read(path, urlencode(params), kinds)
