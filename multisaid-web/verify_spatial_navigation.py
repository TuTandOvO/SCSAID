"""Run with Playwright and the site origin. Only the test browser interrupts requests."""
from playwright.sync_api import sync_playwright, expect
import os, sys, re
base = sys.argv[1].rstrip('/') + '/assays/spatial/'
query = '?dataset=human%3AGSE312129%3ASSC1&gene=KRT14'
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    p = b.new_page()
    p.set_default_timeout(60000)
    q = p.locator
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    link = q('aside a[href*="molecular.html"]').first
    p.goto(base + 'details.html' + query)
    expect(q('#ov-layer')).to_have_value('gene', timeout=60000)
    q('#ov-gene').fill('COL1A1')
    q('#ov-apply').click()
    expect(link).to_have_attribute('href', re.compile('gene=COL1A1'), timeout=30000)
    assert 'gene=COL1A1' in p.url and '#svg-go' in q('#ov-markers tbody a').first.get_attribute('href')
    p.goto(base + 'regions.html' + query)
    q('.sx-panel').first.select_option('COL1A1')
    expect(link).to_have_attribute('href', re.compile('gene=COL1A1'), timeout=30000)
    print('Overview and ROI links passed')
    p.goto(base + 'molecular.html' + query)
    q('#svg-go a[href*="layer=gene"]').first.wait_for()
    expect(q('#deg [data-deg-state=unavailable]')).to_contain_text('healthy spatial controls')
    expect(q('#deg select, #deg input, #deg table, #deg svg')).to_have_count(0)
    p.goto(base + 'molecular.html?dataset=human%3AGSE168013%3Aexpanded#deg')
    comparison = q('#deg [data-deg-comparison]')
    expect(q('#deg .dg-volcano circle')).to_have_count(109, timeout=40000)
    failed = re.compile(r'review-table.*GSE168013.*[?&]id=12(?:&|$)')
    p.route(failed, lambda r: r.abort())
    comparison.select_option('12')
    retry = q('#deg').get_by_text('Retry', exact=True)
    retry.wait_for()
    expect(q('#deg .dg-volcano, #deg table, #deg .dg-controls button')).to_have_count(0)
    expect(q('#deg .mx-extra')).to_be_hidden()
    expect(q('#deg .dg-summary')).to_be_empty()
    p.unroute(failed)
    retry.click()
    expect(q('#deg .dg-summary')).to_contain_text('94 measured genes', timeout=40000)
    expect(comparison).to_have_value('12')
    expect(q('#deg .dg-volcano circle')).to_have_count(94)
    assert not errors, errors
    print('DEG comparison failure, stale data removal and retry passed')
    p.goto(base + 'interactions.html' + query)
    q('#neighborhood .sx g[data-choose]').first.wait_for()
    p.route('**/*review-index*GSE166120*', lambda r: r.abort())
    q('.sx-sample').first.select_option('human:GSE166120:GSE166120')
    retry = q('#neighborhood [data-sample-status] button')
    retry.wait_for()
    assert not q('#neighborhood .sx g[data-choose]').count()
    p.unroute('**/*review-index*GSE166120*')
    retry.click()
    expect(q('#neighborhood .sx-sample')).to_have_value('human:GSE166120:GSE166120', timeout=30000)
    assert not q('#neighborhood .sx g[data-choose]').count() and (not errors), errors
    print('Sample change, stale network removal and retry passed')
