"""Browser test for the real marker endpoint, rankings and both domain workspaces."""
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright

SAMPLES = ['human:GSE306130:336_SCC', 'human:GSE312129:SSC1',
           'human:S-BIAD2376:D004_SKIN_NS_S03_R01', 'human:GSE314158:CosMx_TMA2',
           'mouse:GSE289263:GSM8788019_0025294_Region_1', 'human:GSE206391:P16357_1054_50',
           'human:GSE298774:A22']
PLOT = '#domains .dm-bottom .st-domain-dots'


def snapshot(plot):
    return plot.evaluate("""el => {
        const s = selector => Array.from(el.querySelectorAll(selector));
        const genes = s('.sd-gene');
        const area = el.querySelector('.sd-viewport');
        const labels = genes.map(b => b.getBoundingClientRect());
        if (!genes.length || labels.some((box,i)=>box.height < 12 || box.width < 10 ||
          (i && box.left < labels[i-1].right - .1) || Math.max(genes[i].scrollHeight - genes[i].clientHeight,
            genes[i].scrollWidth - genes[i].clientWidth) > 1)) throw Error('Overlapping or clipped label');
        if (document.documentElement.scrollWidth > innerWidth + 1) throw Error('Page overflow');
        return {genes:genes.map(e=>e.textContent), key:el.querySelector('.sd-keys').innerHTML,
          rows:s('.sd-values').map(e=>e.dataset.domain),
          dots:s('.sd-point').map(b=>[+b.dataset.mean,+b.dataset.detected,+b.dataset.n,b.innerHTML]),
          width:area.scrollWidth, visible:area.clientWidth};
    }""")


def check(page, host, width, output, samples):
    page.set_default_timeout(55000)
    expect.set_options(timeout=45000)
    page.set_viewport_size(dict(width=width, height=920))
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    q = page.locator
    for dataset in samples:
        url = host + '/assays/spatial/architecture.html?' + urlencode({'dataset': dataset}) + '#domains'
        with page.expect_response(lambda r: 'catalog?view=domain-markers&' in r.url) as request:
            page.goto(url, wait_until='domcontentloaded')
        data = request.value.json()
        assert data['dataset'] == dataset
        plot = q(PLOT)
        plot.locator('.sd-active').wait_for()
        first = snapshot(plot)
        assert first['genes'] == list(dict.fromkeys(g for group in data['top'] for g in group))
        assert first['rows'] == data['domains']
        actual = [p[:3] for p in first['dots']]
        assert actual == [[m, h, n] for counts, means, n in zip(data['detected'], data['mean'], data['n'])
                          for m, h in zip(means, counts)]
        if width >= 1440:
            assert first['width'] <= first['visible'] + 1, first['width']
        # A switch must retain the same plot, including its horizontal scroll offset.
        plot.evaluate("e=>e.remember=e.querySelector('.sd-grid')")
        search = q('#domains .dm-bottom input[type=search]')
        search.fill('not_a_gene')
        expect(q('#domains .dm-bottom tbody tr')).to_have_count(0)
        assert snapshot(plot) == first
        search.fill('')
        for i, name in enumerate(data['domains']):
            q('#domains .dm-top .mx-legend button[data-key="' + name + '"]').click()
            expect(plot.locator('.sd-active')).to_have_attribute('data-domain', name)
            if data['top'][i]:
                expect(q('#domains .dm-bottom tbody tr').first).to_contain_text(data['top'][i][0])
            else:
                expect(q('#domains .dm-bottom')).to_contain_text('No markers met')
            assert plot.evaluate("e=>e.remember===e.querySelector('.sd-grid')")
            assert snapshot(plot) == first
        if output:
            target = q('#domains .dm-bottom') if width > 950 else q('#domains .dm-bottom > :last-child')
            target.evaluate("e=>scrollBy({top:e.getBoundingClientRect().top-128,behavior:'instant'})")
            page.wait_for_timeout(200)
            page.screenshot(path=output / (str(width) + '-' + dataset.split(':')[1] + '.png'))
        if dataset == SAMPLES[0]:
            plot.locator('.sd-point').first.click()
            expect(q('#domains .sg-card a').first).to_have_attribute('href', re.compile('gene=LUM'))
            expect(plot.locator('.sd-active')).to_have_attribute('data-domain', data['domains'][0])
            q('#domains > .mx-extra > summary').click()
            extra = q('#domains .mx-extra .st-domain-dots')
            extra.locator('.sd-active').wait_for()
            old = snapshot(extra)
            extra.locator('.sd-key').last.click()
            expect(extra.locator('.sd-active')).to_have_attribute('data-domain', data['domains'][-1])
            assert old == snapshot(extra) and old['dots'] == first['dots']
        assert not errors, errors
        print(width, dataset, len(first['genes']), len(first['dots']), 'PASS', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        for width in [1440, 390]:
            p = b.new_page(reduced_motion='reduce')
            check(p, sys.argv[1].rstrip('/'), width, None, SAMPLES if width > 950 else SAMPLES[::3])
            p.close()
        b.close()
