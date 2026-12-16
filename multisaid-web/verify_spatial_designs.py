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
        q('#deg [data-deg-state]').wait_for(state='attached')
        expect(q('#deg [data-study], #deg [data-choose], #st-exploratory')).to_have_count(0)
        expect(q('#deg')).not_to_contain_text('Study / Cohort')

    def unavailable(reason):
        expect(q('#deg-heading')).to_be_visible()
        expect(q('#deg [data-deg-state="unavailable"]')).to_contain_text(reason)
        expect(q('#deg select, #deg input, #deg table, #deg svg, #deg button')).to_have_count(0)
        expect(q('#deg .mx-extra')).to_be_hidden()

    def full_tables():
        q('#deg > .mx-extra > summary').click()
        selected = q('#deg .mx-filter strong').first.text_content()
        tables = q('#deg [data-result] option')
        expect(tables.first).to_have_text(selected)
        assert all(t == selected or t.startswith(selected + ' · ') for t in tables.all_text_contents())
        expect(q('#deg [data-study], #deg [data-choose]')).to_have_count(0)
        expect(q('#deg .st-review [data-status]')).to_contain_text('matching rows')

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
    sel=q('#deg select[data-deg-comparison]')
    sel.select_option(label='Fibro — epidermis vs dermis')
    ready('348 measured')
    q('#deg .dg-card tbody tr').first.click()
    q('#deg summary').filter(has_text='Fibro — epidermis vs dermis · design').first.click()
    expect(q('#deg details[open]').filter(has_text='Fibro — epidermis vs dermis · design').first).to_contain_text('D004')
    visit('human:GSE197023:AD_2_NL')
    ready('11,688 measured')
    expect(q('#deg')).to_contain_text('Exploratory')
    expect(sel).to_have_count(0)
    q('#deg').get_by_label('|log2FC| cutoff').select_option('0')
    expect(q('#deg .dg-summary')).to_contain_text('Upregulated: 11')
    expect(q('#deg .dg-summary')).to_contain_text('Downregulated: 2')
    shot('nonlesional')
    with p.expect_download() as pending:
        q('#deg').get_by_text('Download TSV',exact=True).first.click()
    t=Path(pending.value.path()).read_text()
    assert 'FDR' in t and len(t.splitlines())>=11689
    visit('mouse:GSE320484:GSM9712817')
    ready('5,106 measured')
    expect(q('#deg .dg-volcano')).to_have_count(0)
    expect(q('#deg [data-deg-state="descriptive"]')).to_contain_text('No significance test')
    expect(q('#deg .dg-tools select:visible')).to_have_count(0)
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
    unavailable('healthy section')
    visit('human:GSE301280:11027_B1_Nonlesional')
    unavailable('No lesion from the same donor')
    visit('human:GSE301280:10305_A1_Nonlesional')
    unavailable('Donor pairing is unconfirmed')
    visit('human:GSE306130:336_SCC')
    unavailable('immunocompetent')
    shot('no-case')
    visit('human:GSE168013:expanded')
    ready('109 measured')
    expect(q('#deg [data-deg-state="no-hits"]')).to_contain_text('No genes are significant')
    expect(q('#deg .dg-volcano circle')).to_have_count(109)
    shot('completed-zero')
    full_tables()
    sel.select_option('12')
    ready('94 measured')
    expect(q('#deg [data-deg-state="tested"]')).to_be_attached()
    expect(q('#deg .st-review [data-result]')).to_have_count(0)
    full_tables()
    visit('human:GSE197023:AD_1_NL')
    ready('11,688 measured')
    expect(sel).to_have_value('de15-f793c403da1954')
    expect(q('#deg .dg-volcano svg')).to_be_visible()
    sel.select_option(label='GSE197023__atopic_dermatitis__LS_vs_NL')
    ready('16,660 measured')
    expect(q('#deg .dg-volcano')).to_have_count(0)
    sel.select_option(label='Non-lesional AD skin vs healthy skin')
    ready('11,688 measured')
    expect(q('#deg .dg-volcano svg')).to_be_visible()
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
