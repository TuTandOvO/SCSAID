from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import sys,os,urllib.parse as u
origin=sys.argv[1].rstrip('/')
out=Path(sys.argv[2]);out.mkdir(exist_ok=True,parents=True)
def check(p,width):
 q=p.locator
 errors=[]
 p.on('pageerror', lambda e:errors.append(str(e)))
 p.on('console',lambda m:errors.append(m.text[:130]) if 'Content Security Policy' in m.text else None)
 def visit(view,i,anchor):
  p.goto(origin+'/assays/spatial/'+view+'.html?'+u.urlencode({'dataset':i})+'#'+anchor,wait_until='domcontentloaded')
 def shot(anchor):
  p.evaluate("id=>document.getElementById(id).scrollIntoView({behavior:'instant'})",anchor)
  p.wait_for_timeout(450)
  p.screenshot(path=out/f'{width}-{anchor}.png')
  assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
 visit('molecular','mouse:GSE289263:GSM8788015_0024930_Region_3','pathways')
 expect(q('#pathways .mx .mx-map-title')).to_contain_text('Activity')
 expect(q('#pathways .mx')).to_contain_text('measured cells')
 expect(q('#pathways .mx')).to_contain_text('depth adjusted')
 expect(q('#pathways .mx tbody')).to_contain_text('0.2573')
 expect(q('#svg-go .mx .sg-card tbody').first).to_contain_text('0.2021')
 expect(q('#pathways .mx')).not_to_contain_text('undefined')
 print(width,q('#pathways .mx tbody tr').first.inner_text()[:125],q('#svg-go .mx tbody tr').first.inner_text()[:100])
 shot('pathways')
 for sample,n in [('GSM9765777',52),('GSM9765778',54)]:
  visit('interactions','mouse:GSE333479:'+sample,'cci')
  expect(q('#cci')).to_contain_text('The '+str(n)+' tested ligand')
  assert q('#cci [data-body] canvas').count()==0
  print(width,sample,n,'no retained interactions')
 shot('cci')
 assert not errors, errors
 print(width,'PASS')
if __name__=='__main__':
 with sync_playwright()as pw:
  browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'));expect.set_options(timeout=30000)
  for width in (1440,390):
   p=browser.new_page(viewport={'width':width,'height':940},reduced_motion='reduce')
   try:check(p,width)
   except Exception:
    p.screenshot(path=out/'path-failed.png');print(p.url,p.locator('body').inner_text()[-600:]);raise
   finally:p.close()
  browser.close()
