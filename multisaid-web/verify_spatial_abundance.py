"""Browser check for spatially scoped abundance estimates, scale changes and downloads."""
from playwright.sync_api import sync_playwright, expect
from pathlib import Path
import sys,os,urllib.parse as u,csv,json
origin=sys.argv[1].rstrip('/')
out=Path(sys.argv[2]);out.mkdir(exist_ok=True,parents=True)
def check(p,width):
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.on('console',lambda m:errors.append(m.text[:150]) if 'Content Security Policy' in m.text else None)
 def visit(dataset):
  p.goto(origin+'/assays/spatial/architecture.html?'+u.urlencode(dict(dataset=dataset))+'#cell-distribution',wait_until='domcontentloaded')
  view=p.locator('#cell-distribution .mx-tools select').nth(1)
  view.wait_for()
  expect(p.locator('#cell-distribution .mx-pending')).to_have_count(0)
  return view
 host=p.locator('#cell-distribution .mx-abundance')
 for k,(i,label,n,unit) in enumerate([
  ('human:GSE312129:SSC1','Fibroblast',495,'posterior median'),
  ('human:GSE173651:P10_set1_rep2','Mesenchymal',695,'connected 3'),
  ('human:GSE308929:D1','Mesenchymal',743,'32 µm'),
  ('human:E-MTAB-13084:WSSKNKCLsp10446613','Basal keratinocytes',986,'5th percentile')]):
  view=visit(i)
  view.select_option(label='Abundance')
  line=host.locator('select').first
  line.wait_for(timeout=10000)
  if k==2:expect(host).to_contain_text('22 supported units')
  line.select_option(label=label)
  expect(host).to_contain_text(str(n)+' supported units')
  expect(host).to_contain_text(unit)
  p.evaluate("document.querySelector('#cell-distribution').scrollIntoView({behavior:'instant'})")
  p.wait_for_timeout(400)
  canvas=host.locator('canvas')
  assert canvas.evaluate("el=>{let g=el.getContext('2d');return g.getImageData(0,0,el.width,el.height).data.some((c,i)=>i%4===3&&c>0)}")
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  p.screenshot(path=out/f'{width}-{k}.png')
  with p.expect_download()as event:host.get_by_role('button',name='Download TSV').click()
  rows=list(csv.DictReader(open(event.value.path()),delimiter='\t'))
  assert len(rows)==n and all(r['source_dataset']==i and r['lineage']==label for r in rows)
  if k==1:assert all(int(r['native_members']) in (3,4)for r in rows)
  view.select_option(label='Spatial Map')
  expect(host).to_be_hidden()
  view.select_option(label='Abundance')
  expect(host.locator('select').first).to_have_value(label)
  print(width,i,label,n,rows[0]['unit_id'],rows[0]['estimate'],'PASS')
 for i in ['mouse:GSE166948:WT_UNWO','human:GSE306130:336_SCC']:
  view=visit(i)
  assert 'Abundance' not in view.inner_text()
 assert not errors,errors
 print(width,'PASS')
if __name__=='__main__':
 with sync_playwright()as pw:
  browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
  expect.set_options(timeout=40000)
  for width in (1440,390):
   p=browser.new_page(viewport={'width':width,'height':940},reduced_motion='reduce')
   p.set_default_timeout(45000)
   try:check(p,width)
   except Exception:
    p.screenshot(path=out/'failed.png')
    print(p.url,p.locator('#cell-distribution').inner_text()[-480:]);raise
   finally:p.close()
  browser.close()
