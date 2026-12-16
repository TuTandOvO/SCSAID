"""Verify WGBS state, navigation and corrected counts against public mouse and human records."""
import csv
import os
import re
from pathlib import Path
import sys
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser, base, width, output):
    page = browser.new_page(viewport={"width": width, "height": 950})
    page.set_default_navigation_timeout(65000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    q = page.locator
    path = base.rstrip("/") + "/assays/methylation/"
    sample = "GSM7295284"
    site = q("#wg-private-sites")
    gene = q("#wg-private-genes")
    diff = q("#wg-private-diff")
    terms = q("#wg-private-terms")
    original = q("input[name=interval]")
    interval = site.locator("form input").first
    depth = site.locator("form input").last
    bins = q('table[aria-label="Methylation bins"]')
    calls = diff.locator('table[aria-label="Differential results"] tbody tr')

    def ready():
        q("[data-wgbs-browser]:not([aria-busy])").wait_for()
        expect(site).to_be_visible()
        assert not errors, errors

    def visit(url):
        page.goto(url, wait_until="domcontentloaded")
        ready()

    def param(name):
        return parse_qs(urlsplit(page.url).query).get(name, [None])[0]

    def snap(name):
        if output:
            page.screenshot(path=output / f"wgbs-{width}-{name}.png")

    def input_state():
        expect(interval).to_have_value("chr1:3200000-3210000")
        expect(depth).to_have_value("5")
        expect(original).to_have_value("chr1:3000000-3100000")
        expect(gene.locator("form input")).to_have_value("Trp53")
        expect(diff.locator("select").first).to_have_value("dorsal_Dox_Old")
        expect(diff.locator("select").nth(2)).to_have_value("stable")
        expect(terms.locator("select").nth(5)).to_have_value("KEGG")
        expect(calls).to_have_count(16)
        assert param("q") == "GSM7295284"
        assert param("mask") == "Available"

    visit(path + "?q=GSM7295284&mask=Available&dataset=" + sample +
          "&gene=Krt14&assembly=GRCm38&chrom=chr1&start=3000000&end=3100000#genome")
    expect(interval).to_have_value("chr1:3000000-3100000")
    expect(original).to_have_value("chr1:3000000-3100000")
    expect(gene.locator("form input")).to_have_value("Krt14")
    expect(diff.locator("select").first).to_have_value("dorsal_Dox_Old")
    expect(calls).to_have_count(58)
    expect(diff).to_contain_text("GSM7295284 participates")
    diff.locator("select").first.select_option("dorsal_Old_Young")
    expect(diff).to_contain_text("GSM7295284 is not included")
    expect(diff).to_contain_text("No regions meet the archived criteria")
    interval.fill("chr1:3200000-3210000")
    depth.fill("5")
    site.locator("button[type=submit]").click()
    cpg = site.locator('table[aria-label="Single CpG sites"] tbody tr')
    expect(cpg).to_have_count(32)
    first = cpg.first.locator("td").all_text_contents()
    assert first[:4] == ["chr1:3200241", "8", "7", "15"], first
    assert abs(float(first[4]) - 8 / 15) < 0.00001
    assert param("depth") == "5" and param("start") == "3200000"
    snap("sites")
    gene.locator("form input").fill("Trp53")
    gene.locator("button[type=submit]").click()
    expect(gene.locator(".wg-gene-strip")).to_contain_text("Trp53")
    diff.locator("select").first.select_option("dorsal_Dox_Old")
    expect(calls).to_have_count(58)
    diff.locator("select").nth(2).select_option("stable")
    expect(calls).to_have_count(16)
    terms.locator("select").nth(5).select_option("KEGG")
    expect(page).to_have_url(re.compile(r"[?&]wg\.terms\.resource=KEGG(?:[&#]|$)"))
    expect(terms.locator("select").first).to_have_value("dorsal_Dox_Old")
    # The original binned track lives in a separate disclosure.
    q('#regions .wg-original > summary').click()
    expect(bins).to_be_visible()
    input_state()
    page.reload(wait_until="domcontentloaded")
    ready()
    input_state()
    expect(cpg).to_have_count(32)
    expect(terms).to_be_in_viewport()
    snap("terms")

    q('#genome .wg-original > summary').click()
    page.get_by_role("link", name="Compare trimming profiles").click()
    q("#wgbs-result:not([hidden])").wait_for()
    expect(q("#wgbs-sample")).to_have_value(sample)
    q(".review-page a.back-link").click()
    ready()
    input_state()
    diff.locator("select").nth(1).select_option("dmc")
    diff.locator("select").nth(2).select_option("calls")
    expect(calls).to_have_count(100)
    diff.get_by_role("button", name="Next", exact=True).click()
    expect(diff).to_contain_text("101–200 of 681")
    page.reload(wait_until="domcontentloaded")
    ready()
    expect(diff).to_contain_text("101–200 of 681")
    expect(diff).to_be_in_viewport()
    snap("diff")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    page.get_by_role("link", name="Sample Browser").click()
    expect(q("#inventory-search")).to_have_value(sample)
    assert param("mask") == "Available" and param("depth") is None
    assert not any(k.startswith("wg.") for k in parse_qs(urlsplit(page.url).query))
    visit(path + "?dataset=GSM3633635&assembly=mm10&chrom=chr1&start=3000000&end=3100000#genome")
    expect(q("#genome")).to_contain_text("The linked queries were not applied")
    expect(original).to_have_value("chr17:41580278-41588896")
    expect(diff).to_contain_text("Not applicable")
    assert not errors, errors
    # Both strands, a real full-locus export and a zero-coverage interval.
    expect(gene.locator('[data-region=upstream]')).to_contain_text("28 CpGs")
    expect(site.locator('.wl-gene[data-gene="ENSG00000186847"] .wl-promoter')).to_be_visible()
    expect(site.locator(".wl-summary")).to_contain_text("130 CpGs")
    page.goto(path, wait_until="domcontentloaded")
    expect(q(".wg-entry option")).to_have_count(27)
    q(".wg-entry input").fill("SOX9")
    q(".wg-entry select").select_option("GSM3633635")
    q(".wg-entry button").click()
    expect(gene.locator(".wg-gene-title")).to_contain_text("SOX9")
    expect(gene.locator("[data-region=upstream]")).to_contain_text("91 CpGs")
    expect(site.locator('.wl-gene[data-gene="ENSG00000125398"]')).to_be_visible()
    with page.expect_download() as result:
        gene.get_by_text("Export profile TSV").click()
    with result.value.path().open() as stream:
        rows = list(csv.DictReader(stream, delimiter="\t"))
    assert [(x["region"], int(x["n5"])) for x in rows] == [
        ("upstream", 91), ("promoter", 133), ("body", 204), ("downstream", 16)]
    assert abs(float(rows[0]["beta"]) - 208 / 1402) < 1e-9
    gene.locator("[data-region=upstream]").click()
    expect(site.locator(".wl-summary")).to_contain_text("91 CpGs")
    expect(interval).to_have_value("chr17:72119012-72121012")
    site.get_by_text("Save region", exact=True).click()
    expect(q("#saved")).to_contain_text("chr17:72119012-72121012")
    site.get_by_role("button", name="CpG matrix", exact=True).click()
    expect(q("#wg-private-matrix tbody tr").first).to_be_visible()
    expect(q(".wg-context-chart meter")).to_have_count(8)
    gene.locator(".wg-examples").get_by_text("KRT14", exact=True).click()
    expect(gene.locator(".wg-gene-title")).to_contain_text("KRT14")
    gene.locator("[data-region=promoter]").click()
    expect(site.locator(".wl-summary")).to_contain_text("51 CpGs")
    page.reload(wait_until="domcontentloaded")
    ready()
    expect(site.locator(".wl-summary")).to_contain_text("51 CpGs")
    expect(gene.locator(".wg-gene-title")).to_contain_text("KRT14")
    expect(site.locator(".wl-region")).to_contain_text("KRT14")
    depth.fill("999")
    site.locator("button[type=submit]").click()
    expect(site).to_contain_text("No covered sites")
    expect(site.locator('.wl-gene[data-gene="ENSG00000186847"]')).to_be_visible()
    assert not errors, errors
    page.close()
    print(width, "PASS", flush=True)


if __name__ == "__main__":
    expect.set_options(timeout=25000)
    destination = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if destination:
        destination.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        for w in [1440, 390]:
            check(browser, sys.argv[1], w, destination)
        browser.close()
