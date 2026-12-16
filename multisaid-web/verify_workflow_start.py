"""Check a single immediate click during a delayed load of the research workspace."""
import asyncio
import os
from pathlib import Path
from playwright.async_api import async_playwright, expect

ORIGIN = "https://skin-multisaid.com"


async def test_start():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        page = await browser.new_page(viewport={"width": 1366, "height": 850})
        page.set_default_timeout(45000)
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        requested, resume = asyncio.Event(), asyncio.Event()

        async def intercept(route):
            if "/assets/cross-omics-research.js?" in route.request.url:
                requested.set()
                await resume.wait()
            if os.getenv("OVERLAY"):
                root = Path(os.environ["OVERLAY"]).resolve()
                path = root / route.request.url[len(ORIGIN)+1:].split("?")[0]
                if path.is_dir():
                    path /= "index.html"
                if root in path.resolve().parents and path.is_file() and path.suffix in (".js", ".css", ".html"):
                    await route.fulfill(path=path)
                    return
            await route.continue_()

        await page.route(ORIGIN + "/**", intercept)
        await page.goto(ORIGIN + "/cross-omics/research/?gene=KRT14", wait_until="commit")
        await asyncio.wait_for(requested.wait(), 40)
        tab = page.locator('[data-research-mode="rna-atac"]')
        try:
            await expect(tab).to_be_visible(timeout=30000)
            await expect(tab).to_be_disabled()
            await expect(page.locator("#research-form")).to_have_attribute("inert", "")
        finally:
            resume.set()
        await tab.click()
        await expect(tab).to_have_attribute("aria-pressed", "true")
        count = page.locator(".research-pair-count")
        await expect(page.get_by_label("Panel gene")).to_have_value("KRT14", timeout=45000)
        await expect(count).to_contain_text("102 of 637")
        await page.locator(".research-pair-filter").get_by_role("button", name="Reset filters").click()
        await expect(count).to_contain_text("637 of 637")
        assert "gene=KRT14" in page.url and "mode=rna-atac" in page.url
        await page.go_back(wait_until="domcontentloaded")
        await expect(page.locator("#research-form")).to_be_visible()
        await expect(page.locator("#research-form")).not_to_have_attribute("inert", "")
        assert not errors, errors
        print("PASS deferred script, single activation, GSE312129 archive and Back")
        await browser.close()


if __name__ == "__main__":
    asyncio.run(test_start())
