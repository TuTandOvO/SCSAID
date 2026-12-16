"""Browser regressions for archived ST schemas and cross-page links. Supply a site origin."""
import os
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright


def check(page, host, width, output):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(45000)
    page.set_viewport_size({"width": width, "height": 930})
    q = page.locator
    ssc = "human:GSE312129:SSC1"
    xenium = "human:GSE306130:336_SCC"

    def visit(name, sample, fragment="", **kwargs):
        args = urlencode({"dataset": sample, **kwargs})
        page.goto(f"{host}/assays/spatial/{name}?{args}#{fragment}", wait_until="domcontentloaded")

    def shot(name, element):
        element.evaluate("el => el.scrollIntoView({behavior:'instant',block:'center'})")
        page.wait_for_timeout(250)
        if output:
            page.screenshot(path=output / f"{width}-{name}.png")

    for dataset, gene in [(xenium, "LUM"), (ssc, "TAGLN"),
                          ("mouse:GSE289263:GSM8788019_0025294_Region_1", "Col17a1")]:
        visit("architecture.html", dataset, "domains")
        markers = q(".dm-bottom tbody tr")
        expect(markers.first).to_contain_text(gene)
        assert "—" not in markers.first.inner_text(), markers.first.inner_text()
        q(".dm-bottom svg circle").first.wait_for()
        print(width, dataset, markers.first.inner_text(), "dots", q(".dm-bottom svg circle").count())
        if dataset == xenium:
            shot("markers", q(".dm-bottom"))
            markers.first.click()
            expect(q("#domains .sg-card a").first).to_have_attribute("href", re.compile("gene=LUM"))
    visit("molecular.html", xenium, "svg-go")
    expect(q("#deg [data-deg-state=unavailable]")).to_contain_text("immunocompetent")
    expect(q("#deg select, #deg input, #deg table")).to_have_count(0)
    expect(q(".dg-volcano")).to_be_hidden()
    q("#svg-go").get_by_text("View all archived terms", exact=True).click()
    expect(q("#svg-go .sg-scroll [data-term]").first).to_be_visible()
    expect(q("#svg-go")).to_contain_text("1423 terms without FDR filtering")
    shot("terms", q("#svg-go .sg-scroll").last)
    visit("molecular.html", "human:GSE206391:P16357_1046_42", "deg")
    expect(q(".dg-summary")).to_contain_text("measured genes")
    effect = q("#deg .dg-card tbody tr").first
    expect(effect).to_contain_text("DEFB4A")
    expect(effect).to_contain_text("11.79")
    expect(q("#deg .dg-summary")).to_contain_text("Untested")
    expect(q("#deg .dg-card table").first).not_to_contain_text("Adjusted P")
    shot("effects", effect)
    visit("regions.html", xenium, "roi-selection", gene="KRT14")
    expect(q(".sx-panel").first).to_have_value("KRT14")
    expect(q(".sx-panel option:checked").first).to_contain_text("unavailable")
    q(".sx-panel").first.select_option("LUM")
    expect(q('aside a[href*="details.html"]').first).to_have_attribute("href", re.compile("gene=LUM"))
    fields = dict(gene="COL1A1", assembly="GRCh38", chrom="chr17", start="50183015", end="50185015")
    visit("", ssc, "spatial-map", **fields)
    expect(q("#ov-layer")).to_have_value("gene")
    expect(q("#ov-gene")).to_have_value("COL1A1")
    for a in [page.url, q('aside a[href*="molecular.html"]').first.get_attribute("href")]:
        state = parse_qs(urlsplit(a).query)
        assert all(state.get(k) == [v] for k, v in fields.items()), state
    visit("cross-study.html", ssc, "cross-study-comparison", compare="human:GSE312129:SSC2", **fields)
    other = q("#st-cross-result a[href*='details.html']").nth(1)
    other.wait_for()
    state = parse_qs(urlsplit(other.get_attribute("href")).query)
    assert state["dataset"] == ["human:GSE312129:SSC2"] and state["compare"] == [ssc], state
    assert all(state.get(k) == [v] for k, v in fields.items()), state
    visit("", ssc, "domains", **fields)
    expect(q("#domains .dm-bottom tbody tr").first).to_contain_text("TAGLN")
    assert urlsplit(page.url).fragment == "domains"
    q("#inventory-find-dataset").click()
    q("#spatial-header-query").fill("SSC1")
    if width >= 768:
        q("#spatial-header-query").press("Enter")
    else:
        q("#spatial-header-search button[type=submit]").click()
    q("#st-dataset-rows a").first.wait_for()
    catalog = urlsplit(page.url)
    assert catalog.path == "/assays/spatial/" and parse_qs(catalog.query)["q"] == ["SSC1"]
    expect(q("#st-dataset-rows").first).to_contain_text("SSC1")
    state = parse_qs(urlsplit(q("#st-dataset-rows a").first.get_attribute("href")).query)
    assert all(state.get(k) == [v] for k, v in fields.items()), state
    page.goto(host + "/review/spatial/?slide=SSC2&gene=KRT14", wait_until="domcontentloaded")
    expect(q("#svg-go .sg-controls select").first).to_have_value("human:GSE312129:SSC2")
    assert not errors, errors
    print(width, "PASS")


if __name__ == "__main__":
    expect.set_options(timeout=45000)
    directory = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if directory:
        directory.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for w in (1440, 390):
            tab = browser.new_page(reduced_motion="reduce")
            check(tab, sys.argv[1].rstrip("/"), w, directory)
            tab.close()
        browser.close()
