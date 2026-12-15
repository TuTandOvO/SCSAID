"""Exercise public ST model selection, design rows and downloads after promotion."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import urllib.parse as u
import os
import sys
def validate(p, out, width):
    q=p.locator
    err=[]
    p.on('pageerror',lambda e:err.append(str(e)))
    p.on('console',lambda m:err.append(m.text[:120]) if 'Content Security Policy' in m.text else None)
    sample='human:S-BIAD2376:D004_SKIN_NS_S03_R01'
    def visit(dataset):
        p.goto(sys.argv[1].rstrip('/')+'/assays/spatial/molecular.html?'+u.urlencode({'dataset':dataset})+'#deg',wait_until='domcontentloaded')
        q('#deg .dg-tools select').first.wait_for()
    def shot(s):
        q('#deg').scroll_into_view_if_needed()
        p.evaluate("document.getElementById('deg').scrollIntoView({block:'start',behavior:'instant'})")
        p.wait_for_timeout(420)
        p.screenshot(path=out/f'{width}-{s}.png')
        assert p.evaluate('document.documentElement.scrollWidth<=1+innerWidth')
    def ready(s):
        expect(q('#deg .dg-summary')).to_contain_text(s)
        q('#deg .dg-card tbody tr').first.wait_for()
        print(width,p.url.split('?')[-1],q('#deg .dg-summary').inner_text()[:155].replace('\n',' '),q('#deg .dg-card tbody tr').first.inner_text()[:66])
    visit(sample)
    ready('379 measured')
    expect(q('#deg')).to_contain_text('Healthy skin anatomy')
    shot('anatomy')
    sel=q('#deg .dg-tools select').nth(1)
    sel.select_option(label='Fibro — epidermis vs dermis')
    ready('348 measured')
    q('#deg .dg-card tbody tr').first.click()
    q('#deg summary').filter(has_text='Fibro — epidermis vs dermis · design').first.click()
    expect(q('#deg details[open]').filter(has_text='Fibro — epidermis vs dermis · design').first).to_contain_text('D004')
    visit('human:GSE197023:AD_2_NL')
    ready('11,688 measured')
    expect(q('#deg')).to_contain_text('Exploratory')
    q('#deg .dg-tools select').nth(3).select_option('0')
    expect(q('#deg .dg-summary')).to_contain_text('Upregulated: 11')
    expect(q('#deg .dg-summary')).to_contain_text('Downregulated: 2')
    shot('nonlesional')
    with p.expect_download() as pending:
        q('#deg').get_by_text('Download TSV',exact=True).first.click()
    t=Path(pending.value.path()).read_text()
    assert 'FDR' in t and len(t.splitlines())>=11689
    visit('mouse:GSE320484:GSM9712817')
    ready('5,106 measured')
    expect(q('#deg .dg-volcano')).to_have_text('This comparison has no adjusted P values. The table shows descriptive effects.')
    expect(q('#deg .dg-card table').first).not_to_contain_text('Adjusted P')
    q('#deg .dg-tools input').first.fill('Krt16')
    expect(q('#deg .dg-card tbody tr').first).to_contain_text('2.656')
    shot('paired')
    visit('human:GSE206391:P21093_21L008964_63')
    ready('15,466 measured')
    expect(q('#deg')).to_contain_text('Sensitivity analysis')
    sel.select_option(label='Lichen planus vs psoriasis (expanded mapping)')
    ready('16,109 measured')
    shot('sensitivity')
    visit('human:GSE301280:11027_A2_Healthy')
    expect(q('#deg')).to_contain_text('This is a healthy section')
    expect(q('#st-exploratory')).to_be_visible()
    visit('human:GSE306130:336_SCC')
    expect(q('#st-exploratory')).to_have_count(0)
    expect(q('#deg')).to_contain_text('immunocompetent')
    expect(q('#deg .dg-tools select').first).to_have_value('')
    expect(q('#deg .dg-volcano')).to_be_hidden()
    shot('no-case')
    visit('human:GSE206391:P16357_1046_42')
    ready('measured genes')
    expect(q('#deg .dg-card tbody tr').first).to_contain_text('DEFB4A')
    assert not err,err
    print(width,'PASS')
if __name__=='__main__':
    out=Path(sys.argv[2]);out.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        expect.set_options(timeout=40000)
        for width in [1440,390]:
            p=b.new_page(viewport=dict(width=width,height=930),reduced_motion='reduce')
            try:validate(p,out,width)
            except Exception:
                p.screenshot(path=out/'failed.png')
                print(p.url,p.locator('#deg').inner_text()[:500]);raise
            p.close()
        b.close()
