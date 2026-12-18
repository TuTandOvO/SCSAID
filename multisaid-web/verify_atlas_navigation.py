"""Exercise public search, assay links, tools and supplement navigation in Chromium."""
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


TOOLS = [
    ["Search Marker", "/gene-search.jsp"], ["Search DEG", "/deg-search.jsp"],
    ["Compare conditions", "/compare.jsp"], ["Expression", "/featureplot.jsp"],
    ["psoSpotter", "/psospotter.jsp"],
]
ORIGIN = "https://skin-multisaid.com"


def check(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 896})
    page.set_default_timeout(45000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    q = page.locator

    def go(path):
        response = page.goto(ORIGIN + path, wait_until="domcontentloaded")
        assert response.ok, (path, response.status)
        expect(q("header[data-site-navigation=shared]")).to_be_visible()
        assert q(".inventory-primary-nav .site-tools a").evaluate_all(
            "links => links.map(a => [a.textContent.trim(),a.getAttribute('href')])") == TOOLS
        assert q("#multiomics-mobile-navigation .site-tools a").evaluate_all(
            "links => links.map(a => [a.textContent.trim(),a.getAttribute('href')])") == TOOLS

    def snapshot(name):
        page.evaluate("document.fonts.ready")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        if os.getenv("SCREENSHOTS"):
            page.screenshot(path=Path(os.environ["SCREENSHOTS"]) / f"{width}-{name}.png")

    go("/")
    q('a.primary[href="#compare-studies"]').click()
    expect(q("#hc-form")).to_be_in_viewport()
    q('a.secondary[href="#assays"]').click()
    expect(q("#assays")).to_be_in_viewport()
    expect(q("#assays a[data-assay]")).to_have_count(6)
    page.wait_for_timeout(650)
    snapshot("assays")
    expect(q(".home-omics-frame")).to_have_attribute("data-artwork-ready", "")
    assert q(".home-omics a[data-assay]").evaluate_all("a=>a.map(x=>x.href).sort()") == q(
        "#assays a[data-assay]").evaluate_all("a=>a.map(x=>x.href).sort()")
    q(".home-processing summary").click()
    q("#inventory-find-dataset").click()
    dialog = q("#header-search-dialog")
    dialog.locator("input").fill("GSE312129")
    dialog.locator("button[type=submit]").click()
    menu = dialog.get_by_label("Filter search results by assay")
    menu.select_option("ATAC-seq")
    link = dialog.locator("li:visible a").first
    expect(link).to_be_visible()
    assert "/assays/accessibility/" in link.get_attribute("href")
    snapshot("search")
    link.click()
    page.wait_for_url("**/assays/accessibility/**", wait_until="domcontentloaded")
    page.go_back(wait_until="domcontentloaded")
    expect(dialog).to_be_visible()
    expect(dialog.locator("input")).to_have_value("GSE312129")
    expect(menu).to_have_value("ATAC-seq")
    expect(dialog.locator("li:visible a").first).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    go("/releases/?assay=ST#release-files")
    expect(q("#release-next")).to_be_enabled()
    q("#release-next").click()
    expect(q("#release-range")).to_contain_text("9")
    url = page.url
    assert "filesPage=2" in url
    text = q("#release-list summary").first.inner_text()
    page.reload(wait_until="domcontentloaded")
    expect(q("#release-list summary").first).to_have_text(text)
    q("#release-query").fill("GSE")
    page.wait_for_function("!new URLSearchParams(location.search).has('filesPage')")
    q("#release-query").fill("")
    expect(q("#release-export")).to_be_enabled()
    with page.expect_download() as download:
        q("#release-export").click()
    rows = download.value.path().read_text().splitlines()
    assert len(rows) > 9 and all(row.startswith("ST\t") for row in rows[1:])
    print(width, len(rows)-1, "ST supplements")
    snapshot("releases")
    go("/browse.jsp")
    expect(q(".browse-table tbody tr").first).to_be_visible()
    if width < 1000:
        q("#inventory-menu-toggle > summary").click()
    q(".site-tools:visible > summary").click()
    q(".site-tools:visible").get_by_role("link", name="Search Marker").click()
    page.wait_for_url(ORIGIN + "/gene-search.jsp", wait_until="domcontentloaded")
    expect(q("header[data-site-navigation=shared]")).to_be_visible()
    assert urlsplit(page.url).hostname == "skin-multisaid.com"
    snapshot("markers")
    assert not errors, errors
    page.close()
    print(width, "PASS")


if __name__ == "__main__":
    expect.set_options(timeout=40000)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for w in (1440, 390):
            check(browser, w)
        browser.close()
