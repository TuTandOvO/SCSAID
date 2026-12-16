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
        ])
        expect(q('#mr-nav [role=group][aria-label="Across studies"] a')).to_have_text([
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
    # The Study column and shared study URLs must use the same workspace.
    q(".mr-study-link").click()
    expect(q("#mr-study-choice")).to_have_value("GSE245676")
    expect(q("#mr-sample-choice")).to_have_value("")
    expect(q("#sample-qc, #expression")).to_have_count(0)
    expect(q("#study-record")).to_contain_text("basal cell carcinoma")
    expect(q("#study-expression")).to_be_in_viewport()
    check_index()
    expect(q("#mr-work")).to_have_attribute("aria-busy", "false")

    def select_scope(key, value):
        if width < 1200:
            q(".analysis-menu-toggle").click()
        q(key).select_option(value)
        expect(q(key)).to_have_value(value)
        expect(q("#mr-work")).to_have_attribute("aria-busy", "false")

    q("#heatmap [data-key=top]").select_option("10")
    q("#differential [data-key=contrast]").select_option(index=1)
    contrast = q("#differential [data-key=contrast]").input_value()
    select_scope("#mr-sample-choice", "GSM7846774")
    expect(q("#sample-qc")).to_be_visible()
    expect(q("#heatmap [data-key=top]")).to_have_value("10")
    expect(q("#differential [data-key=contrast]")).to_have_value(contrast)
    expect(q("#targets [data-key=contrast]")).to_have_value(contrast)
    select_scope("#mr-study-choice", "GSE51359")
    expect(q("#mr-sample-choice")).to_have_value("")
    expect(q("#sample-qc, #expression")).to_have_count(0)
    assert "dataset" not in parse_qs(urlsplit(page.url).query)
    expect(q("#overview h1")).to_have_text("GSE51359")
    page.go_back()
    expect(q("#mr-study-choice")).to_have_value("GSE245676")
    expect(q("#mr-sample-choice")).to_have_value("GSM7846774")
    expect(q("#heatmap [data-key=top]")).to_have_value("10")
    expect(q("#differential [data-key=contrast]")).to_have_value(contrast)
    q(".mi-back").click()
    expect(q("#inventory-search")).to_have_value("GSM7846774")
    q(".mr-study-entry").click()
    expect(q("#mr-studies tbody tr")).to_have_count(1)
    expect(q("#differential, #study-expression")).to_have_count(0)
    assert not documents and not errors, (documents, errors)
    q("#mr-studies tbody a").first.click()
    expect(q("#mr-study-choice")).to_have_value("GSE245676")
    expect(q("#study-expression")).to_be_in_viewport()
    page.reload(wait_until="domcontentloaded")
    expect(q("#mr-study-choice")).to_have_value("GSE245676")
    expect(q("#study-expression [data-key=sample]")).to_be_visible()
    matrix = page.evaluate("""() => Object.values(window.MultiSAIDMirnaReview.samples)
        .find(r=>r.matrixOnly && r.study === "GSE245676") ||
        Object.values(window.MultiSAIDMirnaReview.samples).find(r=>r.matrixOnly)""")
    inventory = []
    page.on("request", lambda r: inventory.append(r.url) if "/api/inventory/mirna/" in r.url else None)
    page.goto(root + "?dataset=" + matrix["id"], wait_until="domcontentloaded")
    expect(q("#sample-qc")).to_contain_text("Study-level quantification")
    expect(q("#mr-sample-choice")).to_have_value(matrix["id"])
    expect(q("#study-expression [data-key=sample]")).to_have_value(matrix["id"])
    expect(q("#expression, #network, #enrichment")).to_have_count(0)
    assert not inventory and not errors, (inventory, errors)
    page.close()
    print(width, "PASS")


if __name__ == "__main__":
    expect.set_options(timeout=30000)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for viewport in (1440, 390):
            check(browser, sys.argv[1].rstrip("/") + "/assays/mirna/", viewport)
        browser.close()
