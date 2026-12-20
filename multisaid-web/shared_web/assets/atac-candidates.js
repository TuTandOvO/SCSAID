/* Supplementary ATAC libraries. Keep the V8 sample denominator and its query service separate. */
(() => {
    'use strict';
    const release='/data/20261204-atac-downstream-v1/';
    const supplement='/data/assay-supplement/20261215-v2/atac';
    const cohorts={
        GSE227783:{build:'mm10',ids:['GSM7108145','GSM7761852'],
            species:'Mouse',samples:['P28 control','24-month control'],
            study:{title:'Single cell analysis of transcriptome and open chromatin reveals the dynamics of hair follicle stem cell aging [scATAC-Seq]',
                design:'The source series sampled mouse skin at postnatal day 28, 12 months and 24 months. The archive includes day 28 and 24-month controls. The 12-month control is available separately in the Gene & Region Explorer.',pmids:['37465120']},
            reason:'Each included mouse age has one control library. An age effect cannot be estimated independently of library effects.'},
        GSE277165:{build:'hg38',ids:['GSM8515688','GSM8515689','GSM8515691','GSM8515692','GSM8515693'],
            species:'Human',samples:['pm1','pm2','pm4','pm5','pm6'],
            study:{title:'Single-cell transcriptomics and epigenomics point to CD58/CD59-CD2 interactions in controlling primary melanoma growth and immunity',
                design:'The source series includes primary melanoma and benign nevi. Five melanoma ATAC libraries passed the supplementary recovery checks. The pm3 and nevus matrices each had one unmatched barcode in the archived validation.',pmids:['39812166']},
            reason:'These five melanoma libraries have no verified comparison arm.'}
    };
    function supports(r) {
        const cohort=cohorts[r.study];
        return cohort && cohort.build===r.reference && cohort.ids.includes(r.key);
    }
    function metadata(record) {
        const c=cohorts[record.study],sample=c.samples[c.ids.indexOf(record.sample)];
        return {study:c.study,species:c.species,sample};
    }
    const sections={clustering:'clustering',profile:'landscape',markers:'markers',activity:'genes'};
    const fmt=n=>Number(n).toLocaleString('en-US',{maximumSignificantDigits:5});
    const stat=n=>n===0?'0 (stored)':n<.001?n.toExponential(3):fmt(n);
    const types={'<i4':Int32Array,'<u4':Uint32Array,'<i8':BigInt64Array,'<f8':Float64Array,'|b1':Uint8Array};
    const palette=['#25679d','#bd6339','#328472','#985994','#9b8122','#95715c','#5192c5','#ae4d62','#8272b2','#6c8922','#428690','#b57b15','#546586','#88687d'];
    function verify(ok) { if(!ok) throw Error('Archive identity, length or row order mismatch.'); }
    async function unpack(data,format='gzip') {
        const input=typeof data==='string' ? Uint8Array.from(atob(data),ch=>ch.charCodeAt(0)) : data;
        const stream=new Blob([input]).stream().pipeThrough(new DecompressionStream(format));
        return new Response(stream).arrayBuffer();
    }
    async function mount({record,panels,signal,node,link,status,geo}) {
        const lib=record.sample,cohort=cohorts[record.study],base=supplement+lib.slice(3);
        const cards={},cache=new Map();
        const note=text=>node('p',text,'atac-note');
        function button(text,fn) {
            const b=node('button',text);b.type='button';b.onclick=fn;return b;
        }
        function field(label,input) {
            const wrap=node('label',label);wrap.append(input);input.setAttribute('aria-label',label);return wrap;
        }
        function select(options) {
            const input=node('select');
            for(const [key,name] of options) input.add(new Option(name,key));
            return input;
        }
        function grid(label,columns,rows) {
            const wrap=node('div',null,'atac-grid'),t=node('table');
            t.setAttribute('aria-label',label);wrap.tabIndex=0;wrap.append(t);
            const head=t.createTHead().insertRow(),body=t.createTBody();
            for(const c of columns) {const th=node('th',c);th.scope='col';head.append(th);}
            for(const values of rows) {
                const r=body.insertRow();for(const v of values) r.insertCell().append(v);
            }
            return wrap;
        }
        function save(label,filename,rows) {
            const tools=node('div',null,'atac-controls');
            tools.append(button(label,()=>{
                const blob=new Blob([rows.map(row=>row.join('\t')).join('\n')+'\n'],{type:'text/tab-separated-values'});
                const a=link(label,URL.createObjectURL(blob));a.download=lib+'-'+filename+'.tsv';a.click();
                setTimeout(()=>URL.revokeObjectURL(a.href),1000);
            }));
            return tools;
        }
        function memo(key,job) {
            if(!cache.has(key)) cache.set(key,job().catch(e=>{cache.delete(key);throw e;}));
            return cache.get(key);
        }
        async function json(suffix) {
            const r=await fetch(base+suffix+'.json',{signal});verify(r.ok);
            const data=await r.json();verify(data.library===lib);return data;
        }
        // A slower request must never replace the current gene or cluster.
        function render(out,callback) {
            let generation=0;
            async function load() {
                const run=++generation;
                out.replaceChildren(status('Reading archived measurements…'));
                try {
                    const paint=children=>{
                        if(run===generation && !signal.aborted) out.replaceChildren(...children);
                    };
                    paint(await callback(paint));
                } catch(e) {
                    if(signal.aborted || run!==generation) return;
                    out.replaceChildren(status('The archived measurements could not be verified or loaded.'),button('Retry',load));
                    console.warn('ATAC supplementary data',e.message);
                }
            }
            return load;
        }
        for(const [key,panel] of Object.entries(sections)) {
            const card=node('article',null,'atac-card');card.id='downstream-'+key;
            card.append(status('Loading supplementary library…'));cards[key]=card;panels[panel].append(card);
        }
        const scope=node('article',null,'atac-card');
        scope.append(node('h3','Supplementary ATAC-seq library'),geo(lib),
            note('Independent recovery candidate outside the 66-library V8 catalog. The archive marks this result HOLD for exploratory interpretation. '+cohort.reason+' Nuclei are not biological replicates.'));
        panels.clustering.prepend(scope);
        let d;
        try {
            d=await json('');
            verify(d.version==='20261215-v2' && d.scope==='extra_exploratory' && d.study===record.study && d.build===cohort.build);
            for(const file of Object.values(d.files)) {
                verify(/^supplement\/[a-zA-Z0-9_.\/-]+$/.test(file.path) && file.path.includes(lib) && !file.path.includes('..'));
            }
        } catch(e) {
            if(!signal.aborted) for(const card of Object.values(cards)) card.replaceChildren(status('Supplementary index unavailable. Reload to retry.'));
            return;
        }
        for(const card of Object.values(cards)) card.replaceChildren();
        function downloads(...items) {
            const div=node('div',null,'atac-controls');
            for(const [key,text] of items) {const a=link(text,release+d.files[key].path);a.download='';div.append(a);}
            return div;
        }
        if(!window.DecompressionStream) {
            for(const card of Object.values(cards)) card.append(note('This browser cannot unpack archived tables. Use a current browser or download the source files.'));
            scope.append(downloads(['cells','Nuclei'],['genes','Genes'],['markers','Markers'],['activity','Activity'],['tss','TSS']));
            return;
        }
        async function lines(key) {
            const f=d.files[key],res=await fetch(release+f.path,{signal});verify(res.ok);
            const bytes=await res.arrayBuffer();verify(bytes.byteLength===f.bytes);
            const digest=await crypto.subtle.digest('SHA-256',bytes);
            verify(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')===f.sha256);
            return new TextDecoder().decode(await unpack(bytes)).trimEnd().split('\n').slice(1);
        }
        // Offsets describe the exact public HDF5 files sealed in the indexed release.
        // Only fetch chunks covering the selected gene or marker page.
        async function range(file,spec,start,end) {
            verify(start>=0 && start<=end && end<=spec.rows);
            const f=d.files[file],Type=types[spec.dtype],n=spec.width*spec.size,bytes=Type.BYTES_PER_ELEMENT;
            const result=new Type((end-start)*spec.width);
            for(let k=Math.floor(start/spec.size);k*spec.size<end;k++) {
                const [offset,length]=spec.offsets[k],last=offset+length-1;
                const res=await fetch(release+f.path,{signal,headers:{Range:'bytes='+offset+'-'+last}});
                verify(res.status===206 && res.headers.get('Content-Range')==='bytes '+offset+'-'+last+'/'+f.bytes);
                const raw=await unpack(await res.arrayBuffer(),'deflate');verify(raw.byteLength===n*bytes);
                let values;
                if(spec.shuffle) {
                    const src=new Uint8Array(raw),dest=new Uint8Array(raw.byteLength);
                    for(let j=0;j<bytes;j++) for(let i=0;i<n;i++) dest[i*bytes+j]=src[j*n+i];
                    values=new Type(dest.buffer);
                } else values=new Type(raw);
                const a=Math.max(0,start*spec.width-k*n),b=Math.min(n,end*spec.width-k*n);
                result.set(values.subarray(a,b),k*n+a-start*spec.width);
            }
            return result;
        }
        const cells=()=>memo('cells',async()=>{
            const rows=(await lines('cells')).map(line=>{
                const s=line.split('\t');
                verify(s.length===21 && s[0].startsWith(lib+'::') && s[13] && s[14]);
                return {depth:+s[1],k:+s[2],x:+s[13],y:+s[14],label:s[19]};
            });
            verify(rows.length===d.cells);
            return rows;
        });
        function umap(rows,colors) {
            const wrap=node('div',null,'atac-umap'),canvas=node('canvas'),ctx=canvas.getContext('2d');
            canvas.width=1360;canvas.height=650;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Library UMAP');
            const xs=rows.map(c=>c.x),ys=rows.map(c=>c.y),x0=Math.min(...xs),y0=Math.min(...ys);
            const dx=Math.max(...xs)-x0,dy=Math.max(...ys)-y0,scale=Math.min(1290/dx,590/dy);
            const coords=rows.map(c=>[680+(c.x-x0-dx/2)*scale,325-(c.y-y0-dy/2)*scale]);
            const order=rows.map((_,i)=>i);
            if(colors.values) order.sort((a,b)=>colors.values[a]-colors.values[b]);
            ctx.globalAlpha=.8;
            for(const i of order) {
                const [x,y]=coords[i];ctx.fillStyle=colors.color(rows[i],i);
                ctx.beginPath();ctx.arc(x,y,3.1,0,2*Math.PI);ctx.fill();
            }
            const hint=note('Hover or tap a nucleus to inspect its cluster and candidate label.');
            function inspect(e) {
                const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*canvas.width/rect.width,y=(e.clientY-rect.top)*canvas.height/rect.height;
                let best=225,idx=-1;
                coords.forEach(([u,v],i)=>{const dist=(x-u)**2+(y-v)**2;if(dist<best){best=dist;idx=i;}});
                if(idx<0) return;
                const c=rows[idx];hint.textContent='Cluster '+c.k+' · '+c.label+' · depth '+fmt(c.depth)+(colors.values?' · per 10k '+fmt(colors.values[idx]):'');
            }
            canvas.onpointermove=canvas.onclick=inspect;
            wrap.append(canvas,hint);return wrap;
        }
        const clusterCard=cards.clustering,clusterOut=node('div'),plotForm=node('div',null,'atac-controls');
        const by=select([['cluster','Leiden cluster'],['label','Candidate cell type']]);
        plotForm.append(field('Color UMAP by',by));
        clusterCard.append(node('h3',fmt(d.cells)+' nuclei · '+d.clusters.length+' clusters'),plotForm,clusterOut,
            note('Library-specific LSI and UMAP. Leiden resolution 0.6, adjusted Rand index vs 1.0 is '+fmt(d.ari)+'. Candidate labels require agreement between the reference and marker panel. Unresolved clusters lack that evidence.'),
            downloads(['cells','Final nucleus table'],['markerSummary','Cluster counts']));
        by.onchange=render(clusterOut,async()=>{
            const rows=await cells(),labels=[...new Set(rows.map(c=>c.label))];
            const color=c=>by.value==='cluster'?palette[c.k%palette.length]:c.label==='unresolved'?'#9aa8b2':palette[labels.indexOf(c.label)%palette.length];
            const legend=node('div',null,'atac-legend'),table=[];
            for(const c of d.clusters) {
                const members=rows.filter(r=>r.k===+c.cluster),group=[...new Set(members.map(m=>m.label))];
                verify(members.length===+c.n);
                table.push([c.cluster,fmt(c.n),group.join(', '),fmt(c.tested),fmt(c.selected)]);
                const name=by.value==='cluster'?'C'+c.cluster:members[0].label;
                if(Array.from(legend.children).some(e=>e.textContent===name)) continue;
                const item=node('span',name),dot=node('i');dot.style.backgroundColor=color(members[0]);item.prepend(dot);legend.append(item);
            }
            return [umap(rows,{color}),legend,grid('Cluster evidence',['Cluster','Nuclei','Candidate label','Tested peaks','Selected peaks'],table)];
        });
        by.onchange();
        const genes=()=>memo('genes',async()=>{
            const rows=await lines('genes');verify(rows.length===d.activityRows);
            return rows.map((line,i)=>{
                const v=line.split('\t');verify(+v[0]===i);
                return {i,id:v[4],name:v[5],version:v[8],peaks:+v[13],positive:+v[15],mean:+v[16],promoterPeaks:+v[17],promoterCPM:+v[22]};
            });
        });
        const params=new URL(location.href).searchParams;
        function query(card,key,title,callback) {
            const form=node('form',null,'atac-controls'),input=node('input'),out=node('div');
            input.type='search';input.maxLength=200;input.placeholder=d.build==='mm10'?'Krt14, Krt5':'KRT14, KRT5';
            input.value=params.get(key) ?? params.get('gene') ?? '';
            form.append(field('Gene symbol or stable ID (up to 6)',input),node('button',title));
            card.append(form,out);
            const run=render(out,async()=>{
                const keys=[...new Set(input.value.toUpperCase().split(',').map(x=>x.trim()).filter(Boolean))];
                if(!keys.length) return [];
                if(keys.length>6) return [status('Enter at most six genes.')];
                const index=await genes(),hits=[];
                for(const key of keys) {
                    const found=index.filter(g=>[g.id,g.name,g.version].some(x=>x.toUpperCase()===key));
                    if(!found.length) return [status('No matching gene in '+d.build+' for '+key+'.')];
                    if(found.length>1) return [status('Multiple genes match '+key+'. Use a stable ID from the gene index: '+found.map(g=>g.id).join(', ')+'.')];
                    if(!hits.includes(found[0])) hits.push(found[0]);
                }
                return callback(hits);
            });
            form.onsubmit=e=>{
                e.preventDefault();
                const url=new URL(location.href);
                url.searchParams.set(key,input.value.trim());history.replaceState(null,'',url);run();
            };
            if(input.value) run();
        }
        function heat(label,names,ticks,values) {
            const max=Math.max(...values.flat(),1e-15);
            return grid(label,['Gene',...ticks],values.map((row,i)=>[names[i],...row.map(x=>{
                const cell=node('span',fmt(x),'atac-count level-'+Math.ceil(x/max*5));cell.title=names[i]+' · '+x;return cell;
            })]));
        }
        function curve(label,series) {
            const ns='http://www.w3.org/2000/svg';
            function shape(tag,attrs,text) {
                const s=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs)) s.setAttribute(k,v);
                if(text!=null) s.textContent=text;return s;
            }
            const chart=shape('svg',{viewBox:'0 0 720 236',role:'img','aria-label':label});
            const peak=Math.max(...series.flatMap(r=>r.values)),legend=node('div',null,'atac-legend');
            const x=i=>76+i*15.4,y=v=>201-v/(peak||1)*177;
            chart.append(shape('path',{d:'M76 14V201H692 M384 14V201',stroke:'#a3b6bf',fill:'none'}));
            chart.append(shape('text',{x:7,y:28},fmt(peak)),shape('text',{x:46,y:201},'0'));
            for(const i of [0,10,20,30,40]) chart.append(shape('text',{x:x(i),y:224,'text-anchor':'middle'},i===20?'TSS':((i-20)*150)+' bp'));
            series.forEach(({name,values},k)=>{
                chart.append(shape('polyline',{fill:'none',stroke:palette[k],'stroke-width':2,points:values.map((v,i)=>x(i)+','+y(v)).join(' ')}));
                const item=node('span',name),dot=node('i');dot.style.backgroundColor=palette[k];item.prepend(dot);legend.append(item);
                values.forEach((v,i)=>{
                    const pt=shape('circle',{cx:x(i),cy:y(v),r:3,fill:palette[k]});
                    pt.append(shape('title',{},name+' · '+(i-20)*150+' bp · '+fmt(v)));chart.append(pt);
                });
            });
            const div=node('div');div.append(chart,legend);return div;
        }
        const tss=cards.profile,position=d.curves.filter(v=>v.set==='all').map(v=>+v.offset_bp);
        const curves=['all','protein_coding'].map((key,i)=>{
            const v=d.curves.filter(x=>x.set===key);
            return {name:(i?'Coding genes':'All genes')+' · '+fmt(v[0].n),values:v.map(x=>+x.mean)};
        });
        tss.append(node('h3','TSS profile · '+lib),note('Strand-aligned insertions per million in 100 bp windows, centered every 150 bp. The chart shows gene-set means.'),
            curve('Mean TSS signal',curves),downloads(['curve','Gene-set profiles'],['tss','TSS matrix (HDF5)']));
        query(tss,'tssGene','Show TSS',async hits=>{
            const index=await memo('tssRows',async()=>new Int32Array(await unpack(d.tssRows)));
            const series=[],nodes=[];
            for(const g of hits) {
                const row=index[g.i];
                if(row<0) {nodes.push(note(g.id+' has no eligible TSS window.'));continue;}
                const raw=await range('tss',d.insertions,row,row+1);
                const values=position.map(bp=>{
                    const j=(bp+3000)/50;
                    return (raw[j]+raw[j+1])*1e6/d.denominator;
                });
                series.push({name:g.name+' · '+g.id,values});
            }
            if(series.length) nodes.push(curve('Selected gene profiles',series),
                heat('Selected TSS windows',series.map(s=>s.name),position,series.map(s=>s.values)),
                save('Download selected profiles','TSS',[['Gene',...position],...series.map(s=>[s.name,...s.values])]));
            return nodes;
        });
        const activity=cards.activity,ticks=d.clusters.map(c=>'C'+c.cluster);
        activity.append(node('h3','Gene activity · '+lib),note('Whole peaks overlapping a gene body or its 2 kb upstream region. Activity per 10,000 total peak counts measures accessibility, not RNA abundance. The promoter summary uses the separate TSS −2,000 to +500 bp window. Use the gene index for promoter CPM. The HDF5 promoter group is an older sensitivity analysis.'),
            downloads(['genes','Full gene index'],['activity','Activity matrix (HDF5)'],['summary','Cluster means']));
        query(activity,'activityGene','Show activity',async hits=>{
            const rows=await cells(),nodes=[],means=[],names=[],table=[];
            for(const g of hits) {
                if(!g.peaks) {nodes.push(note('No overlapping peaks for '+g.name+' · '+g.id+'. Activity is unmeasured.'));continue;}
                const [start,end]=await range('activity',d.activity.indptr,g.i,g.i+2);
                const [indices,counts]=await Promise.all(['cell_index','count'].map(k=>range('activity',d.activity[k],start,end)));
                verify(indices.length===g.positive);
                const scores=new Float64Array(rows.length);
                indices.forEach((index,j)=>{verify(rows[index]?.depth>0);scores[index]=Number(counts[j])*10000/rows[index].depth;});
                const name=g.name+' · '+g.id;
                names.push(name);
                table.push([name,fmt(g.peaks),fmt(g.positive),fmt(g.mean),g.promoterPeaks?fmt(g.promoterCPM):'No peak']);
                const sums=d.clusters.map(()=>0);
                scores.forEach((v,i)=>{sums[rows[i].k]+=v;});
                means.push(sums.map((v,i)=>v/d.clusters[i].n));
                if(hits.length===1) {
                    const max=Math.max(...scores);
                    const color=(c,i)=>scores[i]?'hsl(207,68%,'+(85-55*Math.log1p(scores[i])/Math.log1p(max))+'%)':'#cbd4da';
                    nodes.push(note(name+' · gray = zero, blue = positive (log color scale), maximum '+fmt(max)+' per 10k.'),
                        umap(rows,{color,values:scores}),save('Download nucleus values','activity',[['Nucleus index','Cluster','Candidate label',g.id+' per 10k'],...rows.map((r,i)=>[i,r.k,r.label,scores[i]])]));
                }
            }
            if(table.length) nodes.push(grid('Gene activity summary',['Gene','Linked peaks','Positive nuclei','Mean / 10k','Promoter CPM'],table),
                heat('Queried activity per 10k',names,ticks,means),
                save('Download cluster means','clusters',[['Gene',...ticks],...means.map((v,i)=>[names[i],...v])]));
            return nodes;
        });
        activity.append(note('Archived marker panel · mean accessibility per 10k by cluster. Color intensities are scaled to this table.'),
            heat('Archived activity panel',d.matrix.map(g=>g.symbol),ticks,d.matrix.map(g=>ticks.map(c=>+g['mean_per10k_'+c]))));
        const markers=cards.markers,form=node('form',null,'atac-controls'),output=node('div');
        const cluster=select(d.clusters.map(c=>[c.cluster,'C'+c.cluster+' · '+fmt(c.selected)+' selected']));
        const mode=select([['top','Top 100 per cluster'],['selected','All selected peaks'],['tested','All tested peaks']]);
        const locus=node('input');locus.type='search';locus.placeholder='chr1:10000-25000';locus.maxLength=64;
        form.append(field('Cluster',cluster),field('Marker scope',mode),field('Interval · '+d.build,locus),node('button','Apply'));
        markers.append(node('h3','Cluster versus other nuclei'),note('Depth-stratified detection enrichment with one-sided tests and BH correction within each cluster. Selected peaks have q < 0.05, detection difference ≥ 0.10, at least 10 positive nuclei and variance ≥ 2. Rankings are exploratory within this library. Stored zeros may reflect numerical underflow.'),
            downloads(['top','Top markers'],['markers','All tests (HDF5)'],['peaks','Peak coordinates']),form,output);
        const peaks=()=>memo('peaks',async()=>{
            const rows=await lines('peaks');verify(rows.length===d.peakCount);return rows;
        });
        let offset=0;
        const limit=30;
        const updateMarkers=render(output,async paint=>{
            const c=d.clusters.find(x=>x.cluster===cluster.value),kind=mode.value,from=offset;
            const term=locus.value.trim().replaceAll(',',''),bounds=/^(chr[\w.]+):(\d+)-(\d+)$/.exec(term);
            if(term && (!bounds || +bounds[2]>=+bounds[3])) return [status('Enter a valid zero-based interval such as chr1:10000-25000.')];
            const within=(chrom,a,b)=>!term || (bounds[1]===chrom && +bounds[2]<b && +bounds[3]>a);
            function pageView(rows,total,loading) {
                if(!total) return [status('No matching '+(kind==='tested'?'tested':'selected')+' peaks in this view. Cluster '+c.cluster+' has '+fmt(c.tested)+' tested and '+fmt(c.selected)+' selected peaks in total.')];
                const nav=node('div',null,'atac-controls');
                const prev=button('Previous',()=>{offset=from-limit;updateMarkers();}),next=button('Next',()=>{offset=from+limit;updateMarkers();});
                prev.disabled=from===0;next.disabled=from+limit>=total;
                const headers=['Peak row','Region (0-based, end exclusive)','In cluster','Other nuclei','Z','P','BH q','Selected'];
                nav.append(prev,node('span',fmt(from+1)+'–'+fmt(from+rows.length)+' of '+fmt(total)),next,loading ? status('Top marker summary · loading full precision for export…') : save('Download page','markers',[headers,...rows]));
                return [nav,grid('Cluster marker peaks',headers,rows.map(v=>[v[0],v[1],...v.slice(2,5).map(fmt),stat(v[5]),stat(v[6]),v[7]]))];
            }
            // The archived top table has the same rank order for the first 100
            // selected peaks. Never use a rounded preview as a full-precision export.
            const preview=kind==='selected' && !term && Math.min(from+limit,+c.selected)<=100;
            if(kind==='selected' && !+c.selected) return pageView([],0,false);
            if(kind==='top'||preview) {
                const source=await memo('top',()=>lines('top'));
                const all=source.map(s=>s.split('\t')).filter(v=>v[4]===c.cluster && within(v[1],+v[2],+v[3]));
                const first=all.slice(from,from+limit).map(v=>[v[0],v[1]+':'+v[2]+'-'+v[3],...v.slice(5,10).map(Number),'Yes']);
                if(kind==='top') return pageView(first,all.length,false);
                if(all.length===Math.min(100,+c.selected)) paint(pageView(first,+c.selected,true));
            }
            const rows=[];
            let total;
            const [positions,result]=await Promise.all([
                peaks(),kind==='selected' ? memo('selected',()=>json('markers')) : null
            ]);
            const coords=i=>positions[i].split('\t');
            const match=i=>{
                if(!term) return true;
                const [,chrom,start,end]=coords(i);
                return within(chrom,+start,+end);
            };
            const fields=['in_detected','out_detected','z','p','q'];
            function add(i,columns,j,selected) {
                const [id,chrom,start,end]=coords(i);
                verify(+id===i);
                rows.push([id,chrom+':'+start+'-'+end,Number(columns[0][j])/c.n,Number(columns[1][j])/c.rest,
                    columns[2][j],columns[3][j],columns[4][j],selected?'Yes':'No']);
            }
            if(kind==='selected') {
                const values=result.markers[c.cluster];
                const columns=await Promise.all(['row',...fields].map(async(k,i)=>{
                    const raw=await unpack(values[k]);
                    const v=i<3?new Uint32Array(raw):new Float64Array(raw);verify(v.length===+c.selected);return v;
                }));
                const ids=columns.shift(),order=Array.from(ids.keys()).filter(i=>match(ids[i])).sort((a,b)=>columns[2][b]-columns[2][a]);
                total=order.length;
                for(const j of order.slice(from,from+limit)) add(ids[j],columns,j,true);
            } else {
                const tested=await memo('tested',async()=>{
                    const mask=new Uint8Array(await unpack(d.tested)),ids=[];
                    for(let i=0;i<positions.length;i++) if(mask[i>>3]&(1<<(i%8))) ids.push(i);
                    return ids;
                });
                verify(tested.length===+c.tested);
                const order=term?Array.from(tested.keys()).filter(j=>match(tested[j])):null;
                total=order?order.length:tested.length;
                const page=order?order.slice(from,from+limit):Array.from({length:Math.min(limit,total-from)},(_,j)=>from+j);
                for(let i=0;i<page.length;) {
                    const first=page[i];let next=i+1;
                    while(next<page.length && page[next]-first<2000) next++;
                    const columns=await Promise.all([...fields,'selected'].map(k=>range('markers',c.ranges[k],first,page[next-1]+1)));
                    for(;i<next;i++) add(tested[page[i]],columns,page[i]-first,columns[5][page[i]-first]);
                }
            }
            return pageView(rows,total,false);
        });
        form.onsubmit=e=>{e.preventDefault();offset=0;updateMarkers();};
        cluster.onchange=mode.onchange=()=>{offset=0;updateMarkers();};
        updateMarkers();
    }
    window.atacCandidates={mount,sections,supports,metadata,study:id=>cohorts[id]?.study};
})();
