// One exact peak at a time. Never join recalled coordinates to a native count column by row number.
(() => {
    'use strict';
    const references={
        GRCh38:'/assets/chip-evidence/GRCh38-genes.tsv.gz',
        GRCm38:'/assets/chip-evidence/GRCm38-genes.tsv.gz',
        GRCm39:'/assets/atac-evidence/GRCm39-genes.tsv.gz'
    };
    // GEO GSE189210, GSM5696149. Study summary and design are condensed from the family SOFT.
    const authorDeposits={
        GSM5696149:{
            "study": {
                "title": "Parallel single cell multi-omics analysis of neonatal skin reveals transitional fibroblast states that restrict differentiation into distinct fates",
                "summary": "The study examined how gene expression and chromatin accessibility vary among fibroblasts in newborn mouse skin.",
                "design": "The researchers pooled trunk skin cells from four wild-type littermates on postnatal day 0. They ran single-cell RNA sequencing and ATAC sequencing separately on this pool. The two assays do not identify the same individual cells.",
                "pmids": [
                    "34922949"
                ]
            },
            "checks": {
                "GSM5696149_fragments.tsv.gz": "dcac1e8184e5f2d02e1618b40c848df51d660b04c89f1b17951c929363455fe8",
                "GSM5696149_singlecell.csv.gz": "55f0688a3900bff656f1f17319d39efb33dae850c9fb2fde726b471000d55b23"
            }
        }
    };
    const studyNotes={
        GSE230842:{
            title:"Celastrol targets LRP1 to inhibit fibroblast-macrophage crosstalk and ameliorates psoriasis progression",
            summary:'The researchers examined gene expression and chromatin accessibility in human skin.',
            design:'The study includes one ATAC library from normal skin and one from psoriasis skin. The normal skin library matched 11,475 of 11,480 submitted barcodes to fragment records. Only the psoriasis library passed the checks for this browser. A disease comparison is unavailable.',
            pmids:['40177548']
        }
    };
    const recovered=[
        ['GSM5397136','GSE178758','Inner wound · POD7','Dorsal wound','scATAC-seq Inner POD7'],
        ['GSM5696149','GSE189210','Postnatal day 0 · Wild type','Trunk skin','wild-type neonate scATAC-seq'],
        ['GSM7108146','GSE227783','12-month control','Skin','12month Ctrl'],
        ['GSM7244926','GSE230842','Psoriasis','Skin','scATAC-seq for patient 2','human','GRCh38'],
        ['GSM8539201','GSE278069','Unwounded · Wildtype','Skin','Unwounded [scATAC-seq]'],
        ['GSM8539202','GSE278069','Day 12 · Wildtype','Skin','Day 12 [scATAC-seq]'],
        ['GSM8539203','GSE278069','Day 21 · Wildtype','Skin','Day 21 [scATAC-seq]'],
        ['GSM8539204','GSE278069','Day 28 · Wildtype','Skin','Day 28 [scATAC-seq]']
    ].map(([sample,study,condition,tissue,label,species='mouse',reference='GRCm38'])=>({
        id:species+':'+study+':'+sample,sample,study,condition,tissue,label,species,
        platform:'Single-cell ATAC-seq',reference,recovered:true,deposit:authorDeposits[sample],studyNote:studyNotes[study]
    }));
    const recoveredRoot='/assets/atac-recovered-v1/';
    const pins={
        "GSM5397136": "84294ee5f350f66eafbc796f6469685dee7792e6188dfc256019a7260955176d",
        "GSM5696149": "7c50ab55767c0abce1137c927aee0e9811ae140ea3e886050efee3d06f577ff3",
        "GSM7108146": "45548cf978df6910ccfbcba6b48b48240bfe251353feea50c6253a111fc2237e",
        "GSM7244926": "76a5a33227dd1a4cf6468709587875e5cb268b2441faf230c80b95e6874153ba",
        "GSM8539201": "91ab4fe79772f95d00f62b5a6732cd2b9eb2f603a6c654ff2d37a874ac004eca",
        "GSM8539202": "e8dcd47d68b4fd135ab33e17cc078f7b4ca4f037b3c4eef686f38609e466792f",
        "GSM8539203": "5057ba1e760c46ea243e34e4246ba444a95071169fbb3e7ba92df02363eac521",
        "GSM8539204": "6611e951e871221768783a236397f39ea42a77e4d2965f0c9e426ba2646dfed1"
    };
    const archivePins={
        "GSM7108145": "280bb2489af00eb29084f787a818625a935cd7ad21780da75c290f0a4ca040ab",
        "GSM7761852": "8707d9adf92024456803f5a1eae1af577728fa3b66b9171088cbb299ca874eb5",
        "GSM8515688": "69e381ce84a370e08e33b773cd1fa57db8bf967eaa7c7999251b637886bf5d4d",
        "GSM8515689": "eeab7559e8d28916a24e246df612951bc02fb6a741221db87a7cba46ae8f21c1",
        "GSM8515691": "012da3c35440482126808f7d5b01f8e17c671a1e10eecee1ec3cf79f8d4f94d5",
        "GSM8515692": "1607836c81e38211cbe31ae72bd3a6cd3343c4c7a53cbeb1acc2bec655a03a15",
        "GSM8515693": "2e0f31dfd7d75c93270a360ccfa1ba59357598c18efe88ca2f3a2bffd02984e3",
        "GSM9244046": "cf0f023888ae8748d5b6700a9c16912e85c54af0b2da1a0a7adb97fc0852e1d6",
        "GSM9244049": "e64e4388d20aca201d894e02a266383887a9e465de0b77480d9647cf3d4da5f9",
        "GSM9244050": "6816e14393a22d2d705e837f70eeadf75ee8b5602d2d932e95e9456700a290ef",
        "GSM9244051": "43cdbf0c807afcfa3290af11355b85e66009cbd73da3bbfbc480db30fae5c2b7"
    };
    const dataRoot=m=>m.scope==='recovered'?recoveredRoot:'/assets/atac-peaks-v1/';
    const fmt=n=>n.toLocaleString('en-US');
    const stable=s=>s.replace(/\.\d+$/,'').toUpperCase();
    const decode=b=>new TextDecoder().decode(b);
    function verify(ok) {
        if (!ok) throw Error('Unverified library, interval or nucleus coordinates.');
    }
    async function bytes(path,signal,pin) {
        const response=await fetch(path,{signal});
        if (!response.ok) throw Error('Data unavailable.');
        const body=await response.arrayBuffer();
        const magic=new Uint8Array(body,0,2);
        const raw=magic[0]===31 && magic[1]===139
            ? await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
            : body;
        if (pin) {
            const sha=await crypto.subtle.digest('SHA-256',raw);
            verify(Array.from(new Uint8Array(sha),n=>n.toString(16).padStart(2,'0')).join('')===pin);
        }
        signal.throwIfAborted();
        return raw;
    }
    async function reference(assembly,signal) {
        const rows=decode(await bytes(references[assembly],signal)).trimEnd().split('\n');
        verify(rows.shift()==='id\tsymbol\tchrom\tstart\tend\tstrand\ttss0');
        return rows.map(row=>row.split('\t'));
    }
    async function manifest(record,signal) {
        const pin=pins[record.sample];
        verify(pin);
        const data=JSON.parse(decode(await bytes(recoveredRoot+record.sample+'/manifest.json',signal,pin)));
        verify(data.library===record.sample && data.study===record.study && data.assembly===record.reference &&
            data.scope==='recovered' && data.step===2048 && data.blocks.length===Math.ceil(data.peaks/data.step));
        return data;
    }
    async function archiveManifest(record,meta,signal) {
        const pin=archivePins[meta.key];
        verify(pin && (meta.version==='extra_exploratory' || meta.version==='recalled_exploratory'));
        const m=JSON.parse(decode(await bytes(dataRoot(meta)+meta.key+'/manifest.json',signal,pin)));
        verify(m.library===meta.key && m.study===record.study && m.assembly===record.reference &&
            m.scope===meta.version && m.originals.peaks===meta.sha256 && m.peaks===meta.rows &&
            m.projected===m.cells && m.step===1024 && m.blocks.length===Math.ceil(m.peaks/m.step));
        if (m.scope==='recalled_exploratory') {
            verify(m.method==='overlap' && m.retainedObject===record.metrics['Source SHA-256'] &&
                m.cells===record.metrics['Retained nuclei']);
        } else verify(m.method==='native' && record.archiveLibrary===m.library);
        return m;
    }
    async function supplementalIndex(m,signal) {
        const data=JSON.parse(decode(await bytes(dataRoot(m)+m.library+'/index.json.gz',signal,m.index)));
        verify(data.sha256===m.sha256 && data.library===m.library && data.assembly===m.assembly &&
            data.axis.length===m.peaks && data.coords.length===m.projected);
        return data;
    }
    function overlaps(data,gene) {
        const rows=[];
        const from=Math.max(0,gene.start-2000),to=gene.end+2000;
        data.axis.forEach((peak_id,peak_index)=>{
            if (!peak_id.startsWith(gene.chrom+':')) return;
            const [start,end]=peak_id.split(':')[1].split('-').map(Number);
            if (start>=to || end<=from) return;
            const delta=Math.floor((start+end)/2)-gene.tss;
            rows.push({peak_id,peak_index,start,end,distance_tss:gene.strand==='-'?-delta:delta,
                feature:start<=gene.tss && end>gene.tss ? 'TSS' :
                    start<gene.end && end>gene.start ? 'Gene body' : 'Flank'});
        });
        return rows;
    }
    async function archivedValues(m,index,row,signal) {
        const block=Math.floor(row.peak_index/m.step),start=block*m.step;
        const column=row.peak_index-start,n=Math.min(m.step,m.peaks-start);
        verify(index.axis[row.peak_index]===row.peak_id && m.blocks[block]);
        const b=await bytes(dataRoot(m)+m.library+'/'+start+'.bin.gz',signal,m.blocks[block]);
        const ptr=new Uint32Array(b,0,n+1),nnz=ptr[n];
        verify(ptr[0]===0 && ptr.byteLength+nnz*4===b.byteLength);
        const delta=new Uint16Array(b,ptr.byteLength,nnz),count=new Uint16Array(b,ptr.byteLength+nnz*2,nnz);
        const values=new Uint16Array(m.cells);
        let id=0;
        for (let i=0;i<ptr[column+1];i++) {
            id=(id+delta[i])&65535;
            if (i<ptr[column]) continue;
            verify(id<m.cells && values[id]===0 && count[i]>0);
            values[id]=count[i];
        }
        const points=index.coords.map(([i,x,y,cluster,label])=>({cell_id:i+1,x,y,value:values[i],cluster,label}));
        return {points,total_cells:m.cells,plotted_cells:points.length,detected_cells:ptr[column+1]-ptr[column]};
    }
    async function annotation(record) {
        const catalog=await window.readAtacDownstreamCatalog();
        const matches=catalog.enrichment.filter(r=>r.module==='ATAC' && r.kind==='annotation' && r.available &&
            r.assembly===record.reference && r.study===record.study &&
            (record.archiveLibrary ? r.scope==='extra_candidate' && r.key===record.sample :
                r.dataset_id===record.id));
        verify(matches.length===1);
        return matches[0];
    }
    async function annotatedRegions(read,meta,gene,signal) {
        const rows=[],ids=new Set();
        let offset=0,total;
        do {
            const query=new URLSearchParams({module:'ATAC',result:meta.id,q:gene.id,limit:250,offset});
            const page=await read('/api/downstream/enrichment?'+query,signal);
            total ??= page.total;
            verify(page.metadata.id===meta.id && page.metadata.sha256===meta.sha256 &&
                page.offset===offset && page.total===total && Array.isArray(page.rows));
            for (const row of page.rows) {
                if (stable(row.gene_id)!==gene.id) continue;
                verify(row.assembly===meta.assembly && row.chr===gene.chrom && Number.isInteger(row.peak_index) &&
                    row.peak_index>=0 && !ids.has(row.peak_index) && row.end>row.start &&
                    Number.isFinite(row.distance_tss) && row.peak_id===row.chr+':'+row.start+'-'+row.end);
                ids.add(row.peak_index);
                rows.push(row);
            }
            offset+=page.rows.length;
            verify(page.next_offset==null ? offset===total : page.next_offset===offset && page.rows.length>0);
        } while (offset<total);
        return rows;
    }
    async function nativeValues(read,record,meta,row,signal) {
        verify(meta.version==='V8_exploratory' && meta.dataset_id===record.id);
        const req=new URLSearchParams({module:'ATAC',view:'feature',library:meta.key,peak_row:row.peak_index});
        const data=await read('/api/downstream/marker_view?'+req,signal);
        verify(data.source===record.id && data.study===record.study && data.library===meta.key &&
            data.source_sha256===record.metrics['Source SHA-256'] && data.version===meta.version &&
            data.build===meta.reference && data.symbol===row.peak_id && data.peak_row===row.peak_index &&
            data.unit==='native peak counts per nucleus');
        return data;
    }
    function validatePoints(data) {
        const {points,detected_cells:positive,total_cells:all}=data;
        verify(Number.isInteger(all) && Number.isInteger(positive) && points.length>0 &&
            points.length===data.plotted_cells && points.length<=all &&
            new Set(points.map(p=>p.cell_id)).size===points.length &&
            points.every(p=>p.cell_id && Number.isFinite(p.x) && Number.isFinite(p.y) &&
                Number.isInteger(p.value) && p.value>=0));
        const shown=points.filter(p=>p.value>0).length;
        verify(shown<=positive && positive<=all-points.length+shown);
    }
    function peakSource(record,gene,meta,projection,data) {
        // The matrix key can differ from the paired ATAC accession. A pooled series has no single GSM.
        const library=projection?.library ?? data.library;
        const recalled=projection?.scope==='recalled_exploratory';
        const source=window.atacSources.info(record);
        return {
            library, atac_accession:source.atac ?? '', study:record.study, assembly:record.reference,
            release:meta?.version ?? 'atac-recovered-v1',
            source_sha256:projection?.sha256 ?? data.source_sha256,
            peak_origin:recalled?'recalled':'native',
            count_unit:recalled?'overlapping fragment records per nucleus':'native peak counts per nucleus',
            qc_status:data.status ?? meta?.scientific_status ?? record.metrics?.['Public visualization'] ?? 'not_reported',
            technical_status:meta?.status ?? 'verified_singlets',
            gene_id:gene.id, gene_symbol:gene.name
        };
    }
    function tsvField(value) {
        if (typeof value==='number') return String(value);
        const text=String(value ?? '').replace(/[\t\r\n]/g,' ');
        return /^\s*[=+@-]/.test(text) && !Number.isFinite(Number(text)) ? "'"+text : text;
    }
    function plot(node,host,data,region,source) {
        const {points,total_cells:total,detected_cells:positive}=data;
        const colors=['#c5d2dc','#3679af','#58469c','#b53856'];
        const note=text=>node('p',text,'atac-note');
        const count=points.filter(p=>p.value>0).length;
        const stats=note(fmt(positive)+' / '+fmt(total)+' nuclei have a nonzero count. '+
            (total===points.length?'All nuclei shown.':fmt(points.length)+' plotted, including '+fmt(count)+' positive.'));
        host.append(node('h3',region.peak_id),stats);
        const candidates=points.some(p=>p.label && !/^(unresolved|unassigned|unknown)$/i.test(p.label));
        const group=p=>candidates ? p.label : p.cluster==null ? '' : 'Cluster '+p.cluster;
        const labels=[...new Set(points.map(group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
        const summary=note(''),select=node('select');
        if (labels.length>1) {
            const controls=node('div',null,'atac-controls'),label=node('label',candidates?'Candidate cell type':'Cell cluster');
            select.add(new Option('All plotted nuclei',''));
            for (const name of labels) select.add(new Option(name,name));
            label.append(select); controls.append(label);host.append(controls);
        }
        if (!candidates) host.append(note('Cell types are unassigned for this library.'));
        const canvas=node('canvas'),box=node('div',null,'atac-umap');
        const width=520,height=330;
        canvas.width=width*2;canvas.height=height*2;
        canvas.setAttribute('role','img');
        const ctx=canvas.getContext('2d');
        ctx.scale(2,2);
        const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
        const xmin=Math.min(...xs),ymin=Math.min(...ys),dx=Math.max(...xs)-xmin,dy=Math.max(...ys)-ymin;
        const scale=Math.min((width-40)/(dx||1),(height-40)/(dy||1));
        const coords=points.map(p=>({p,x:width/2+(p.x-xmin-dx/2)*scale,y:height/2-(p.y-ymin-dy/2)*scale}))
            .sort((a,b)=>a.p.value-b.p.value);
        const legend=node('div',null,'atac-legend');
        legend.append('Peak count');
        ['0','1','2','3+'].forEach((text,i)=>{
            const dot=node('i');dot.style.background=colors[i];
            const item=node('span');item.append(dot,text);legend.append(item);
        });
        const hover=note('');
        hover.classList.add('atac-peak-hover');
        const visible=p=>!select.value || group(p)===select.value;
        const draw=()=>{
            ctx.clearRect(0,0,width,height);
            let n=0,hits=0;
            for (const {p,x,y} of coords) {
                if (!visible(p)) continue;
                n++;if (p.value>0) hits++;
                ctx.fillStyle=colors[Math.min(3,p.value)];
                ctx.beginPath();ctx.arc(x,y,p.value>0?2.85:1.65,0,2*Math.PI);ctx.fill();
            }
            summary.textContent=select.value ? select.value+' · '+fmt(hits)+' / '+fmt(n)+' plotted nuclei are positive.' : '';
            canvas.setAttribute('aria-label','UMAP for '+region.peak_id+'. '+(select.value || 'All plotted nuclei')+
                '. '+hits+' of '+n+' have nonzero counts.');
            hover.textContent='';
        };
        canvas.onpointermove=canvas.onpointerdown=event=>{
            const rect=canvas.getBoundingClientRect();
            const x=(event.clientX-rect.left)*width/rect.width,y=(event.clientY-rect.top)*height/rect.height;
            let nearest=null,best=75;
            for (const point of coords) {
                if (!visible(point.p)) continue;
                const d=(point.x-x)**2+(point.y-y)**2;
                if (d<=best) {nearest=point.p;best=d;}
            }
            hover.textContent=nearest ? ['Nucleus '+nearest.cell_id,nearest.label,
                nearest.cluster!=null?'Cluster '+nearest.cluster:'','Count '+nearest.value].filter(Boolean).join(' · ') : '';
        };
        canvas.onpointerleave=()=>{hover.textContent='';};
        select.onchange=draw;draw();box.append(canvas);
        const save=node('button','Download plotted nuclei');
        save.type='button';
        save.onclick=()=>{
            const selected=points.filter(visible);
            const context={...source,
                filter_type:select.value ? (candidates?'candidate_label':'cluster') : 'all',
                filter_value:select.value,
                exported_nuclei:selected.length, plotted_nuclei:points.length, total_nuclei:total
            };
            const header=['Nucleus','UMAP1','UMAP2','Candidate label','Cluster',region.peak_id,...Object.keys(context)];
            const suffix=Object.values(context).map(tsvField).join('\t');
            const lines=[header.map(tsvField).join('\t')];
            for (const p of selected) {
                lines.push([p.cell_id,p.x,p.y,p.label,p.cluster,p.value].map(tsvField).join('\t')+'\t'+suffix);
            }
            const a=node('a');
            a.href=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/tab-separated-values;charset=utf-8'}));
            a.download=[source.library,source.assembly,source.peak_origin,'peak',region.peak_id,select.value || 'all']
                .map(part=>part.replace(/[^a-zA-Z0-9_.-]+/g,'-')).join('-')+'.tsv';
            a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
        };
        const actions=node('div',null,'atac-controls'); actions.append(save);
        host.append(summary,box,legend,hover,actions);
    }
    function mount({host,record,signal,node,link,status,read,recovery}) {
        if (!host) return;
        const card=node('div',null,'atac-card atac-region-browser');
        const note=text=>node('p',text,'atac-note');
        const form=node('form',null,'atac-controls'),label=node('label','Gene symbol or Ensembl ID');
        const input=node('input'),submit=node('button','Find regions');
        input.type='search';input.maxLength=100;
        input.placeholder=record.reference==='GRCh38'?'e.g. COL1A2':'e.g. Col1a2';
        label.append(input);form.append(label,submit);
        const intro=note((recovery ? 'Peaks overlapping the gene or its 2 kb flanks.' :
            'Peaks assigned to the nearest transcription start site (TSS).')+
            ' '+record.reference+' · Select a region to inspect accessibility. Proximity alone does not establish regulation.');
        const summary=status(''),layout=node('div',null,'atac-regions-layout');
        const list=node('div',null,'atac-region-list'),activity=node('div',null,'atac-region-activity');
        list.setAttribute('role','group');list.setAttribute('aria-label','Regions by distance to TSS');
        layout.append(list,activity);
        card.append(form,intro,summary,layout); host.append(card);
        const params=new URL(location.href).searchParams;
        let ref,index,meta,load,projection=recovery;
        signal.addEventListener('abort',()=>load?.abort(),{once:true});
        async function run(message,target,fn) {
            load?.abort();
            if (signal.aborted) return;
            load=new AbortController();
            const active=load.signal;
            const finish=window.MultiSAIDLoading?.start(message,{signal:active});
            if (target===summary) target.textContent=message;
            else target.replaceChildren(status(message));
            try {await fn(active);}
            catch {
                if (!active.aborted) {
                    const text='These data could not be loaded or verified. Please try again.';
                    if (target===summary) target.textContent=text;
                    else target.replaceChildren(status(text));
                }
            } finally {finish?.();}
        }
        function select(gene,row,button) {
            for (const b of list.children) b.setAttribute('aria-pressed',String(b===button));
            const dest=new URL(location.href);
            dest.searchParams.set('atacGene',gene.id);dest.searchParams.set('atacPeak',row.peak_id);
            dest.hash='gene-regions';
            const links=node('div',null,'atac-region-actions');
            links.append(link('Link to this region',dest.href));
            if (!record.archiveLibrary && !recovery) {
                dest.searchParams.set('locus',row.peak_id);dest.hash='genome';
                dest.searchParams.delete('atacGene');dest.searchParams.delete('atacPeak');
                links.append(link('Open genome browser',dest.href));
            }
            if (!recovery && meta.version!=='V8_exploratory') {
                const target=new URL(location.href);
                target.searchParams.set(record.archiveLibrary?'activityGene':'gene',gene.id);
                target.searchParams.delete('atacGene');target.searchParams.delete('atacPeak');
                target.hash='downstream-activity';
                links.append(link('Open '+gene.name+' gene activity',target.href));
            }
            run('Loading peak counts…',activity,async active=>{
                if (!projection && meta.version!=='V8_exploratory') {
                    projection=await archiveManifest(record,meta,active);
                }
                if (projection) index ??= await supplementalIndex(projection,active);
                const result=projection ? await archivedValues(projection,index,row,active) :
                    await nativeValues(read,record,meta,row,active);
                active.throwIfAborted();
                validatePoints(result);
                activity.replaceChildren();
                plot(node,activity,result,row,peakSource(record,gene,meta,projection,result));
                if (projection?.scope==='recalled_exploratory') {
                    activity.append(note('Re-called peak · one count for each overlapping fragment record. '+
                        'Every nucleus was checked against its archived peak depth. The native genome track uses a separate peak set.'));
                } else if (record.archiveLibrary) {
                    activity.append(note('Native peak counts matched to archived coordinates by exact nucleus ID.'));
                }
                activity.append(links);
            });
        }
        function search(peak) {
            const query=input.value.trim().toUpperCase();
            list.replaceChildren();activity.replaceChildren();layout.hidden=true;
            if (!query || query.length>100) {
                load?.abort();
                summary.textContent='Enter a gene symbol or Ensembl ID.';
                return;
            }
            run('Finding regions…',summary,async active=>{
                if (!ref) ref=await reference(record.reference,active);
                active.throwIfAborted();
                const matches=ref.filter(([id,name])=>stable(id)===stable(query) || name.toUpperCase()===query);
                if (matches.length!==1) {
                    summary.textContent=matches.length?'Multiple matches. Search by Ensembl ID · '+matches.map(g=>g[0]).join(', '):
                        'No gene matched in '+record.reference+'. Check the spelling or try an Ensembl ID.';
                    return;
                }
                const [id,name,chrom,start,end,strand,tss]=matches[0];
                const gene={id:stable(id),name,chrom,start:+start,end:+end,strand,tss:+tss};
                let rows;
                if (recovery) {
                    index ??= await supplementalIndex(recovery,active);
                    rows=overlaps(index,gene);
                } else {
                    meta ??= await annotation(record);
                    active.throwIfAborted();
                    rows=await annotatedRegions(read,meta,gene,active);
                }
                active.throwIfAborted();
                rows.sort((a,b)=>Math.abs(a.distance_tss)-Math.abs(b.distance_tss) || a.start-b.start);
                const title=name+' · '+chrom+' · '+fmt(rows.length)+' '+(rows.length===1?'region':'regions');
                summary.textContent=title+(rows.length?'':' in this library. Try another gene.');
                if (!rows.length) return;
                layout.hidden=false;
                const buttons=rows.map(row=>{
                    const b=node('button');b.type='button';b.setAttribute('aria-pressed','false');
                    const delta=row.distance_tss;
                    b.append(node('span',row.peak_id),node('small',row.feature+' · '+(delta>0?'+':'')+
                        fmt(delta)+' bp from TSS'+(row.nearest_ties>1?' · tied':'')));
                    b.onclick=()=>select(gene,row,b);
                    list.append(b);
                    return b;
                });
                const i=peak ? rows.findIndex(r=>r.peak_id===peak) : 0;
                if (i<0) {
                    activity.append(status('The linked peak is absent from this result. Choose a region.'));
                    return;
                }
                list.scrollTop=buttons[i].offsetTop;
                select(gene,rows[i],buttons[i]);
            });
        }
        form.onsubmit=event=>{event.preventDefault();search();};
        input.oninput=()=>{
            load?.abort();
            summary.textContent='';
            list.replaceChildren();activity.replaceChildren();layout.hidden=true;
        };
        layout.hidden=true;
        if (params.has('atacGene')) {
            input.value=params.get('atacGene');
            search(params.get('atacPeak'));
        }
    }
    window.atacRegions={mount,recovered,manifest,reference};
})();
