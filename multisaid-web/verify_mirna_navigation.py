"""Check the continuous microRNA detail page against real records with Playwright."""
import os
import sys
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser, root, width):
    page = browser.new_page(viewport={"width": width, "height": 940})
    documents, errors = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: documents.append(r.url)
            if r.is_navigation_request() and r.frame == page.main_frame else None)
    q = page.locator

    def check_index():
        expect(q("#mr-nav a[data-jump], #mr-nav a[data-parent]")).to_have_count(0)
        expect(q('#mr-nav [role=group][aria-label="Study analyses"] a')).to_have_text([
            "Expression Explorer", "Differential Expression", "Targets & Enrichment",
            "Cross-study Evidence", "Study Index",
        ])

    page.goto(root, wait_until="domcontentloaded")
    expect(q(".mr-total")).to_be_visible()
    documents.clear()
    q("#inventory-find-dataset").click()
    q("#inventory-search").fill("GSM7846774")
    q("#inventory-study").select_option("GSE245676")
    expect(q("[data-mirna-catalog] tbody tr")).to_have_count(1)
    q(".cell-link").click()
    expect(q("#mirna-detail .mi-qc table")).to_be_visible()
    expect(q("#mr-work")).to_have_attribute("aria-busy", "false")
    expect(q(".mr-section:visible")).to_have_count(5)
    expect(q("#study-expression [data-key=sample]")).to_have_value("GSM7846774")
    expect(q("#differential [data-key=q]")).to_have_value("0.05")
    page.evaluate("window.originalIndex = document.querySelector('.mi-index')")
    check_index()
    for section in ["expression", "study-expression", "differential", "targets",
                    "cross-study", "studies", "overview"]:
        if width < 1200:
            q(".analysis-menu-toggle").click()
        q(f'.mi-index nav a[href="#{section}"]').click()
        expect(q("#" + section)).to_be_in_viewport()
        if section == "study-expression":
            q("#heatmap").scroll_into_view_if_needed()
            q("#heatmap [data-key=top]").select_option("10")
        if section == "differential":
            expect(q("#volcano svg").first).to_be_visible()
        if section == "targets":
            q("#functional").scroll_into_view_if_needed()
            q("#functional [data-key=collection]").select_option("KEGG")
        if section == "studies":
            q("#studies [data-key=search]").fill("GSE245676")
            expect(q("#mr-studies tbody tr")).to_have_count(1)
            q('#mr-studies tbody a[href*="profiles="]').click()
            expect(q("#study-profiles")).to_be_in_viewport()
        assert parse_qs(urlsplit(page.url).query)["dataset"] == ["GSM7846774"]
        assert page.evaluate("window.originalIndex === document.querySelector('.mi-index')")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    expect(q("#heatmap [data-key=top]")).to_have_value("10")
    expect(q("#functional [data-key=collection]")).to_have_value("KEGG")
    assert page.evaluate("""() => [...document.querySelectorAll('.mi-index nav a')].every(
        a => a.hash && document.getElementById(a.hash.slice(1)))""")
    check_index()
    q(".mi-back").click()
    expect(q("#inventory-search")).to_have_value("GSM7846774")
    expect(q("[data-mirna-catalog] tbody tr")).to_have_count(1)
    assert not documents and not errors, (documents, errors)
    page.close()
    print(width, "PASS")


if __name__ == "__main__":
    expect.set_options(timeout=30000)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for viewport in (1440, 390):
            check(browser, sys.argv[1].rstrip("/") + "/assays/mirna/", viewport)
        browser.close()
