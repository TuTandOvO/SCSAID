"""Exercise the public browser flow with real catalogs and measurements.

Run with --live after promotion. Without it, only changed static sources
are read from this checkout. API calls keep their normal origins.
"""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

BASE = 'https://skin-multisaid.com'
SOURCES = Path(__file__).resolve().parent / 'shared_web'
SSC = 'human:GSE312129:SSC1'
PAGES = {
    'home': '/', 'scrna': '/browse.jsp', 'scrna-details': '/details.jsp?said=SAID002',
    'markers': '/gene-search.jsp', 'deg': '/deg-search.jsp', 'feature': '/featureplot.jsp',
    'conditions': '/compare.jsp', 'psospotter': '/psospotter.jsp',
    'spatial': '/assays/spatial/', 'st-sample': '/assays/spatial/details.html?dataset=' + SSC,
    'methylation': '/assays/methylation/', 'accessibility': '/assays/accessibility/',
    'chromatin': '/assays/chromatin/', 'overlap': '/assays/chromatin/overlap/',
    'miRNA': '/assays/mirna/', 'miRNA-detail': '/assays/mirna/?dataset=GSM2700200',
    'cross': '/cross-omics/', 'research': '/cross-omics/research/',
    'help': '/help?topic=faq', 'release': '/releases/', 'download': '/download.jsp',
}


def candidate(route):
    path = urlsplit(route.request.url).path
    local = (SOURCES / path.lstrip('/')).resolve()
    if local.is_dir():
        local /= 'index.html'
    if (SOURCES in local.parents and local.is_file() and
            (path.startswith('/assays/spatial/') or
             local.name.startswith(('site-header.', 'research-', 'spatial-')))):
        return route.fulfill(path=local)
    route.continue_()


def smoke(page, out):
    for key, path in PAGES.items():
        result = page.goto(BASE + path, wait_until='domcontentloaded')
        assert result.ok and page.url.startswith(BASE + '/'), (path, result.status, page.url)
        host = page.locator('#research-assistant')
        if key == 'home':
            expect(page.locator('header[data-site-navigation]')).to_be_visible()
            expect(host).to_have_count(0)
        else:
            launch = host.locator('#launch')
            expect(launch).to_be_in_viewport()
            launch.click()
            pane = host.locator('#side')
            expect(pane).to_be_in_viewport(ratio=0.98)
            assert host.locator('#context span').inner_text()
            if key in ('scrna', 'overlap', 'research', 'miRNA'):
                page.screenshot(path=out / (key + '.png'))
            host.locator('#close').click()
            expect(pane).to_be_hidden()
            expect(launch).to_be_in_viewport()
        print(key, 'PASS', flush=True)


def conversation(page, out):
    page.goto(BASE + '/assays/spatial/details.html?dataset=' + SSC + '&gene=KRT14#spatial-map',
              wait_until='domcontentloaded')
    host = page.locator('#research-assistant')
    h = host.locator
    h('#launch').click()
    question = 'Compare KRT14 expression across ST studies'

    def ask(prompt):
        h('textarea').fill(prompt)
        h('textarea').press('Enter')
        expect(h('#status')).to_be_hidden()
        expect(h('#thread .user').last).to_contain_text(prompt)
        answer = h('#thread .answer').last.inner_text()
        assert 'could not finish' not in answer, answer
        print(prompt, answer[:180], flush=True)
        return answer

    assert 'GSE312129' in ask(question)
    compare = h('#route a[href*="cross-study.html"]')
    url = compare.first.get_attribute('href')
    params = parse_qs(urlsplit(url).query)
    samples = params['sample']
    assert samples[0] == SSC and len({s.split(':')[1] for s in samples}) >= 2
    assert params['gene'] == ['KRT14'] and params['topic'] == ['expression']
    h('#route input').first.check()
    page.screenshot(path=out / 'plan.png')
    compare.first.click()
    page.wait_for_url('**/cross-study.html*')
    expect(h('#goal p')).to_have_text(question)
    expect(h('#route input').first).to_be_checked()
    expect(h('#steps span')).to_contain_text('1/')
    expect(page.locator('.cp-cell[data-state="ready"]')).to_have_count(len(samples))
    assert 'panels are available' in ask('Explain this grid and any missing results')
    assert 'Tissue Architecture' in ask('Now compare domains and markers in these samples')
    changed = parse_qs(urlsplit(compare.first.get_attribute('href')).query)
    assert changed['topic'] == ['architecture'] and changed['sample'] == samples
    assert 'Next step' in ask('What next?')
    ask('Link KRT14 expression to chromatin and DNA methylation')
    link = h('#route a[href^="/cross-omics/"]').first
    link.click()
    page.wait_for_url('**/cross-omics/*')
    expect(h('#goal p')).to_have_text(question)
    expect(h('#thread .user')).to_have_count(5)
    h('#edit').click()
    goal = 'Find experimentally supported targets of miR-21-5p'
    assert 'MIMAT0000076' in ask(goal)
    h('#route a[href*="/assays/mirna/"]').first.click()
    page.wait_for_url('**/assays/mirna/*')
    expect(h('#goal p')).to_have_text(goal)
    expect(h('#thread .user')).to_have_count(6)
    h('#add').click()
    expect(h('#welcome')).to_be_visible()
    h('#history').click()
    h('#recent button').first.click()
    expect(h('#goal p')).to_have_text(goal)
    h('#history').click()
    h('#clear').click()
    h('#clear').click()
    page.reload(wait_until='domcontentloaded')
    expect(h('#thread .user')).to_have_count(0)
    expect(h('#welcome')).to_be_visible()
    page.set_viewport_size({'width':390, 'height':844})
    expect(h('#side')).to_be_in_viewport(ratio=.99)
    h('textarea').focus()
    page.keyboard.press('Escape')
    expect(h('#launch')).to_be_in_viewport()
    print('Follow-up, navigation, progress, task history, mobile and clearing PASS', flush=True)


def grid(page, out):
    page.goto(BASE + '/assays/spatial/cross-study.html?dataset=' + SSC +
              '&sample=' + SSC + '&sample=human:E-MTAB-13084:WSSKNKCLsp10446613&gene=KRT14&topic=expression',
              wait_until='domcontentloaded')
    expect(page.locator('#st-sample-rows tr')).to_have_count(406)
    for topic, rows in [('expression',1), ('molecular',3), ('architecture',2),
                        ('microenvironment',3), ('interactions',4)]:
        page.locator(f'[data-topic="{topic}"]').click()
        button = page.get_by_role('button', name='Export visible results')
        expect(button).to_be_enabled()
        with page.expect_download() as download:
            button.click()
        panels = json.loads(download.value.path().read_text())['panels']
        assert len(panels) == rows * 2 and all(p['topic'] == topic for p in panels)
        assert all(p['dataset'] == SSC for p in panels[::2])
        expect(page.locator('.cp-cell[data-state=error]')).to_have_count(0)
        expect(page.locator('.cp-cell[data-state=ready]').first).to_be_visible()
        page.locator('.cp-head .cp-button:enabled').first.click()
        expect(page.locator('.cp-dialog')).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.locator('.cp-dialog')).to_have_count(0)
        page.locator('.cp-grid').screenshot(path=out / (topic + '.png'))
        print(topic, len(panels), 'panels, download and enlargement PASS', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('sections', nargs='*')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    expect.set_options(timeout=60000)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for name in args.sections or ['smoke','conversation','grid']:
            page = browser.new_page(viewport={'width':1440,'height':920})
            page.set_default_timeout(60000)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            if not args.live:
                page.route(BASE + '/**', candidate)
            {'smoke':smoke,'conversation':conversation,'grid':grid}[name](page, args.out)
            assert not errors, errors
            page.close()
        browser.close()
