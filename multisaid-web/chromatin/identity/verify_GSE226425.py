"""Trace five archive conflicts across GEO, SRA, ENA and the article supplements.

Use python3 -B verify_GSE226425.py on the reviewed bundle. Supply --fetch to
populate a NEW directory with the current public records. Download only the
metadata and article supplements. No sequence or alignment downloads.
"""
from pathlib import Path
import argparse, csv, gzip, hashlib, json, re, subprocess, xml.etree.ElementTree as ET, zipfile
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict

GSE, PRJ = 'GSE226425','PRJNA940164'
GSMS = [f'GSM{i}' for i in range(7074762,7074767)]
RUNS = [f'SRR{i}' for i in range(23681973,23681968,-1)]
SRX = [f'SRX{i}' for i in range(19544728,19544733)]
BIO = [f'SAMN{i}' for i in range(33560544,33560539,-1)]
ENA = 'https://www.ebi.ac.uk/ena/browser/api/xml/'
PMC = 'https://pmc-oa-opendata.s3.amazonaws.com/PMC10710069.1/'
GEO = 'https://ftp.ncbi.nlm.nih.gov/geo/series/GSE226nnn/'
NCBI = 'https://www.ncbi.nlm.nih.gov/'
EFETCH = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db='
ANTIBODY = 'anti-H3K27me3'
CATALOG = 'MA5-11198'
TERMS = re.compile(r'H3K(?:27|4)me3|GSM707476[2-6]|SRR236819(?:69|7[0-3])|SRX195447(?:28|29|3[0-2])|SAMN3356054[0-4]|MA5-11198|(?<![A-Za-z0-9])U[24567]2(?!\d)',re.I)
XLS = [f'pnas.2315096120.sd0{i}.xlsx' for i in range(1,7)]
SOURCES = {
 'GSE226425_family.soft.gz':GEO+'GSE226425/soft/GSE226425_family.soft.gz',
 'superseries.gz':GEO+'GSE226428/soft/GSE226428_family.soft.gz',
 'entrez.xml':EFETCH+'sra&id='+','.join(RUNS)+'&rettype=full&retmode=xml',
 'pubmed.xml':EFETCH+'pubmed&id=38011564,40722672&rettype=full&retmode=xml',
 'xref.json':'https://api.crossref.org/works/10.1073/pnas.2315096120',
 'runs.tsv':'https://www.ebi.ac.uk/ena/portal/api/filereport?accession=PRJNA940164&result=read_run&fields=run_accession,experiment_accession,sample_accession,secondary_sample_accession,study_accession,sample_alias,experiment_alias,library_name,run_alias,experiment_title,submitted_ftp,submitted_md5&format=tsv',
 'pnas2315096120.sapp.pdf':PMC+'pnas.2315096120.sapp.pdf',
 'PMC10710069.1.txt':PMC+'PMC10710069.1.txt',
 'pmc_supp.xml':'https://pmc-oa-opendata.s3.amazonaws.com/?list-type=2&prefix=PMC10710069.1/',
 **{s:PMC+s for s in XLS},
 **{s+'.xml':ENA+s for s in BIO+SRX+RUNS}
}

def check(ok, why):
    if not ok:
        raise ValueError('Re-review before use: '+why)

def fetch(name):
    target=Path(name)
    if target.exists():
        raise FileExistsError(name)
    tmp=target.with_suffix(target.suffix+'.partial')
    subprocess.run(['curl','-qfsSL','--max-time','115','--retry','1','--output',str(tmp),SOURCES[name]],check=True)
    tmp.rename(target)

def soft(file):
    result={}
    with gzip.open(file,'rt') as f:
        for line in f:
            key,_,value=line.strip().partition(' = ')
            if key=='^SAMPLE':
                check(value not in result, 'duplicate GEO sample')
                row=result[value]=defaultdict(list)
            elif key.startswith('!Sample_'):
                row[key[8:]].append(value)
    return result

def external(node, name):
    return node.findtext("IDENTIFIERS/EXTERNAL_ID[@namespace='"+name+"']")

def attr(node, key):
    return [n.findtext('VALUE') for n in node.findall('SAMPLE_ATTRIBUTES/SAMPLE_ATTRIBUTE') if n.findtext('TAG')==key]

def xml(name):
    return ET.parse(name+'.xml').getroot()

def trace():
    series=soft('GSE226425_family.soft.gz')
    parent=soft('superseries.gz')
    check(len(series)==20 and set(series)<=set(parent),'GEO series membership')
    check(sorted(name for name,row in series.items() if row['title'][0].startswith('H3K4me3'))==GSMS,'affected accession set')
    # Verify all other histone records share the protocol. Its antibody list
    # describes the panel, so it cannot adjudicate any one sample's identity.
    histones=[v for v in series.values() if v['title'][0].startswith('H3K')]
    check(len(histones)==15 and len(set(tuple(v['extract_protocol_ch1']) for v in histones))==1,'protocol uniformity')
    with open('runs.tsv') as f:
        runs=list(csv.DictReader(f,delimiter='\t'))
    check(len(runs)==20 and {r['sample_alias'] for r in runs}==set(series),'ENA run membership')
    packages=xml('entrez').findall('EXPERIMENT_PACKAGE')
    check(len(packages)==5,'SRA receipt')
    for gsm,srr,srx,bio in zip(GSMS,RUNS,SRX,BIO):
        row=series[gsm]
        for k in ('title','characteristics_ch1','extract_protocol_ch1','relation','supplementary_file_1','supplementary_file_2'):
            check(row[k] and row[k]==parent[gsm][k],gsm+' and parent mismatch '+k)
        title,=row['title']
        check(row['geo_accession']==[gsm] and title.startswith('H3K4me3 '),gsm+' title')
        check([v for v in row['characteristics_ch1'] if v.startswith('chip antibody:')]==['chip antibody: '+ANTIBODY],gsm+' GEO antibody')
        check(set(row['relation'])=={f'BioSample: {NCBI}biosample/{bio}',f'SRA: {NCBI}sra?term={srx}'},gsm+' GEO links')
        files=[row['supplementary_file_'+i][0].rsplit('/',1)[-1] for i in ('1','2')]
        stem,=re.findall(gsm+r'_(U\d+)\.coverage\.bigWig$',files[0])
        check(files[1]==f'{gsm}_{stem}_peaks.narrowPeak.gz',gsm+' file pair')
        report,=(r for r in runs if r['sample_alias']==gsm)
        srs=report['secondary_sample_accession']
        check((report['run_accession'],report['experiment_accession'],report['sample_accession'],report['study_accession'])==(srr,srx,bio,PRJ),gsm+' ENA project')
        pkg,=(p for p in packages if p.find('SAMPLE').get('alias')==gsm)
        check(external(pkg.find('STUDY'),'BioProject')==PRJ and external(pkg.find('STUDY'),'GEO')==GSE,gsm+' NCBI project')
        s=pkg.find('SAMPLE')
        es=xml(bio).find('SAMPLE')
        check(s.get('accession')==srs and external(s,'BioSample')==bio and es.get('accession')==bio and es.get('alias')==gsm and es.findtext('IDENTIFIERS/SECONDARY_ID')==srs,gsm+' BioSample ID')
        for sample in (s,es):
            check(sample.findtext('TITLE')==title and attr(sample,'chip antibody')==[ANTIBODY],gsm+' title or antibody changed')
        for exp in (pkg.find('EXPERIMENT'),xml(srx).find('EXPERIMENT')):
            check(exp.get('accession')==srx and exp.find('DESIGN/SAMPLE_DESCRIPTOR').get('accession')==srs and gsm+': '+title in exp.findtext('TITLE'),gsm+' experiment')
            desc=exp.find('DESIGN/LIBRARY_DESCRIPTOR')
            check(desc.findtext('LIBRARY_NAME')==gsm and 'H3K27me3 (Invitrogen, Cat# MA5-11198)' in desc.findtext('LIBRARY_CONSTRUCTION_PROTOCOL'),gsm+' experiment protocol')
        run,=pkg.findall('RUN_SET/RUN')
        for r in (run,xml(srr).find('RUN')):
            check(r.get('accession')==srr and r.find('EXPERIMENT_REF').get('accession')==srx,gsm+' run')
        member,=run.findall('Pool/Member')
        check(member.get('sample_name')==gsm and member.get('sample_title')==title and external(member,'BioSample')==bio,gsm+' assignment')
        fq=sorted(f.get('filename') for f in run.findall('SRAFiles/SRAFile') if f.get('supertype')=='Original')
        check(fq==[f'{stem}_R{i}_001.fastq.gz' for i in (1,2)],gsm+' raw and processed aliases disagree')
        yield {'GEO':gsm,'Library alias':stem,'GEO title':title,'BioSample':bio,'SRA experiment':srx,
               'SRA run':srr,'Original R1':fq[0],'Original R2':fq[1],'GEO and BioSample antibody':ANTIBODY,
               'Shared protocol reagent':CATALOG,'Mark decision':'Unresolved','Comparison':'Excluded',
               'Requested evidence':f'Library record for {stem} ({srr}) with antibody catalog and lot, or corrected sample record.',
               'GEO link':NCBI+'geo/query/acc.cgi?acc='+gsm,'BioSample link':NCBI+'biosample/'+bio,
               'SRA link':'https://trace.ncbi.nlm.nih.gov/Traces/?view=run_browser&acc='+srr,'ENA experiment':ENA+srx}

def literature():
    appendix=subprocess.check_output(['pdftotext','-layout','pnas2315096120.sapp.pdf','-']).decode().split('\f')
    check('MA5-11198' in appendix[7] and 'H3K27me3' in appendix[7],'supplement protocol on page 8')
    check('H3K4me3' in Path('PMC10710069.1.txt').read_text(),'article results')
    check('Table S1' in appendix[25] and 'CUT&RUN' in appendix[25] and not TERMS.search(appendix[25]),'sample table on page 26')
    check({e.text.rsplit('/',1)[1] for e in xml('pmc_supp').findall('.//{*}Key') if e.text.endswith('.xlsx')}==set(XLS),'supplement inventory')
    for file in XLS:
        with zipfile.ZipFile(file) as book:
            texts=[]
            for key in book.namelist():
                if key.endswith('.xml'):
                    section=ET.fromstring(book.read(key))
                    texts.extend(section.itertext())
                    for elem in section.iter():
                        texts.extend(v for k,v in elem.attrib.items() if k=='name')
            check(not any(TERMS.search(v) for v in texts),file+' contains an identifier, reagent or disputed mark')
    types={e.get('RefType') for e in xml('pubmed').findall('.//CommentsCorrections')}
    check(types=={'CommentIn'},'PubMed update links changed')
    record=json.loads(Path('xref.json').read_text())['message']
    check(not record.get('update-to') and not record.get('updated-by') and not record.get('relation'),'Crossref updates changed')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fetch',action='store_true')
    options=parser.parse_args()
    if options.fetch:
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(fetch,SOURCES))
    records=list(trace())
    literature()
    with open('GSE226425-library-review.csv','w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=records[0],lineterminator='\n')
        w.writeheader()
        w.writerows(records)
    Path('source-checksums.tsv').write_text('File\tSHA256\tPublic URL\n'+''.join(f'{name}\t{hashlib.sha256(Path(name).read_bytes()).hexdigest()}\t{url}\n' for name,url in SOURCES.items()))
    print(f'{len(records)} accession chains checked across {len(SOURCES)} public records. Five conflicts remain.')
