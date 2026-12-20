/* Sample maps use either registered public spot coordinates or a verified,
   dataset-specific review axis. Never infer an image transform from extents. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const count = n => n.toLocaleString('en-US');
    const fmt = n => n == null ? 'Missing' : Number(n.toPrecision(5)).toString();
    const palette = ['#337ab7','#e96479','#20b486','#905bb3','#b47d0a','#c25280','#497d32','#516689','#a83949','#218b9f','#695343','#84893a'];
    const missing = '#c0c8ce';
    const review = '/api/review/spatial/analysis';
    const tissue = '/api/review/spatial/';
    const node = (tag, value) => {
        const el = document.createElement(tag);
        el.textContent = value;
        return el;
    };
    const regionPalette = [...palette,'#df962f','#5a548f','#1b9eb8','#ab5577','#538dda'];
    const colors = (i,series) => i < 0 ? missing : series[i % series.length];
    const axis = spots => ({
        ids: spots.map(s => s.barcode), x: spots.map(s => s.x), y: spots.map(s => s.y),
        fov: spots.map(() => ''), layers: {}, markers: {}, notes: {}, unit: 'registered image pixels'
    });

    // Author clusters describe tissue in the study's own sections. Never use
    // them to infer cell identity, transfer a label or change the source map.
    async function authorRegions(dataset, source) {
        const data = window.STAuthorRegionData;
        const row = data?.sections?.[dataset];
        if (!row || !globalThis.crypto?.subtle || source.dataset !== dataset ||
            source.kind !== 'points' || source.access !== 'public' || source.public_admission !== 'public' ||
            row.axis !== source.axis_key || row.codes.length !== source.ids?.length ||
            source.x?.length !== row.codes.length || source.y?.length !== row.codes.length) return null;
        // Bind the published assignments to the exact ordered identifiers and
        // full-resolution pixel positions, including every unlabeled spot.
        const text = JSON.stringify([dataset, source.ids, source.x, source.y,
            row.gsm, row.sample, data.labels, row.codes]);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
        if (key !== row.check) return null;
        const codes = Array.from(row.codes, letter => letter === '.' ? -1 : letter.charCodeAt(0) - 65);
        if (codes.some(code => code < -1 || code >= data.labels.length)) return null;
        return {
            title:'Author regions', codes, labels:data.labels, sample:row.sample, gsm:row.gsm,
            note:'The authors grouped spots across study sections by gene expression. ' +
                'Cluster numbers and names follow Data File S3 for ' + row.sample + ' (' + row.gsm + ').'
        };
    }

    function regionActions(parent, layer, source) {
        const paper = node('a', 'Data File S3');
        paper.href = 'https://www.ebi.ac.uk/biostudies/files/S-EPMC10502701/NIHMS1915255-supplement-data_file_S3.xlsx';
        paper.target = '_blank';
        paper.rel = 'noopener noreferrer';
        const download = node('a', 'Download spot labels (TSV)');
        const rows = [['dataset','geo_sample','author_sample','spot','pixel_x','pixel_y','author_cluster','author_region']];
        layer.codes.forEach((code,i) => rows.push([source.dataset,layer.gsm,layer.sample,source.ids[i],
            source.x[i],source.y[i],code < 0 ? '' : code,code < 0 ? '' : layer.labels[code].replace(/^\d+ /,'')]));
        download.download = layer.gsm + '-author-regions.tsv';
        download.href = 'data:text/tab-separated-values;charset=utf-8,' +
            encodeURIComponent(rows.map(row => row.join('\t')).join('\n') + '\n');
        parent.append(' ',paper,' · ',download);
    }

    async function open({record, slide, read, address, scope, onMapReady}) {
        const dataset = record.id;
        const status = $('st-sample-map-status');
        const api = async (view, params = {}, signal) => {
            const result = await read(review, {view, dataset, ...params}, signal);
            if (result.dataset !== dataset)
                throw Error('Unexpected map response');
            if (view === 'overview-map') return window.STScope?.annotate?.(dataset,result) || result;
            return result;
        };
        const [data, registered] = await Promise.all([
            api('overview-map').catch(() => null),
            slide ? read(tissue + 'slide', {slide: slide.sample}).catch(() => null) : null
        ]);
        $('ov-scope').textContent = data ? 'Scientific review' : '';
        const markerNote = $('ov-marker-note');
        markerNote.textContent = data ? 'No regional marker index is available for this object.' : 'The regional marker index could not be loaded.';
        if (data?.kind === 'areas') {
            status.textContent = 'This assay reports areas by ID without point coordinates. Select an area in the Region Explorer.';
            const box = $('ov-areas');
            box.hidden = false;
            const link = node('a', 'Open Region Explorer');
            const region = new URL('regions.html', location.href);
            region.search = location.search;
            region.searchParams.set('dataset',dataset);
            region.searchParams.delete('id');
            region.hash = 'roi-selection';
            link.href = region.href;
            box.append(link, node('p', count(data.ids.length) + ' recorded area IDs'), node('pre', data.ids.join('\n')));
            return;
        }
        if (!data && !registered) {
            status.textContent = 'The map service is unavailable for this sample. Search measured features below.';
            return;
        }
        const source = data || axis(registered.spots);
        const byBarcode = new Map((registered?.spots || []).map((s,i) => [s.barcode,i]));
        const matched = registered && byBarcode.size === registered.spots.length &&
            source.ids.length === byBarcode.size && source.ids.every(id => byBarcode.has(id));
        const spotOrder = matched ? source.ids.map(id => byBarcode.get(id)) : [];
        const registration = window.STHistology.axis(dataset,source);
        const layers = {...source.layers};
        // Detailed subtypes stay on their source axis. A shared observation
        // may have a broader scSAID name, but never infer it from the subtype.
        const sameCellAxis = layers.fine && layers.cell && source.sourceCell &&
            !layers.fine.axis && !layers.cell.axis &&
            layers.fine.codes?.length === source.ids.length && layers.cell.codes?.length === source.ids.length;
        if (layers.fine) layers.fine = {
            ...layers.fine, title:'Cell type · source detail',
            note:[layers.fine.note || source.notes?.fine, sameCellAxis &&
                'Select a position to see its corresponding cell label. Detailed subtypes retain their study names.']
                .filter(Boolean).join(' · ')
        };
        const corroborated = window.STReference?.layer(dataset, source);
        if (corroborated) layers.reference = {
            ...corroborated.layers.cell, note:corroborated.notes.cell + ' Grey positions lack corroborating evidence.'
        };
        const matrix = window.STReference?.matrix(dataset, source);
        if (matrix) layers.matrix = {...matrix.layers.cell, note:matrix.notes.cell};
        if (window.STAuthorRegionData?.sections?.[dataset]) {
            const regions = await authorRegions(dataset,source).catch(() => null);
            if (regions) layers.authorRegions = regions;
        }
        const unit = window.STMeasure.unit(record.platform);
        if (unit === 'Spot' && layers.cell && !source.composition) layers.cell = {...layers.cell,title:'Dominant cell-type label'};
        const hd = /visium hd/i.test(record.platform);
        if (hd) {
            for (const [key, layer] of Object.entries(layers)) {
                layers[key] = {...layer, title:layer.title + (layer.axis ? ' · 32 µm grid' : ' · 8 µm bins')};
            }
        }
        const mode = $('ov-layer'), field = $('ov-field'), gene = $('ov-gene');
        const series = layer => layer === layers.authorRegions ? regionPalette : palette;
        const canvas = $('ov-canvas'), ctx = canvas.getContext('2d');
        const imageToggle = $('tissueVisible'), annotationToggle = $('regionVisible'), spotsToggle = $('ov-points-visible');
        const url = new URL(location.href);
        const outlines = window.STHistology.isOutline(registration);
        if (outlines) {
            $('ov-image-control').lastChild.textContent = ' ' + registration.stain;
            $('ov-fit-image').textContent = 'All outlines';
        }
        let fullImage = false, imageReady = false, feature = '', geneTicket = 0, suggest, searchTimer;
        let active = source, geometry = source, rows = [], shown = [], selected = -1;
        let width = 1, height = 1, fit = 1, cx = 0, cy = 0, zoom = 1, dx = 0, dy = 0;
        let selectedLabel = null, scale, setting = "robust", pixel = 1, frame = 0;
        const tissueView = window.STHistology.pair(canvas,registration,'Spatial map',draw);
        const registeredAxis = () => registration?.axes.includes(active.axis_key);
        const imageAvailable = () => registeredAxis() && imageReady;
        if (registration) registration.ready.then(() => {
            imageReady = !!registration.img;
            $('ov-image-control').hidden = $('ov-fit-image').hidden = !imageAvailable();
            draw();
        });
        const initial = url.searchParams.get('gene') || (record.species === 'mouse' ? 'Krt14' : 'KRT14');
        gene.value = initial;
        if (matched) {
            for (const [key,title] of [['total_umi','Total UMIs'],['panel_umi','Panel UMIs'],['stain_fraction','Stain fraction']])
                layers[key] = {title, values: spotOrder.map(i => registered.spots[i][key])};
        }
        const addLayer = (id,title) => {
            const existing = [...mode.options].find(o => o.value === id);
            if (existing) existing.text = title;
            else mode.add(new Option(title,id));
        };
        const checks = {matrix:'RNA match',
            reference:corroborated?.referenceMode === 'signature' ? 'Marker signal' : 'Marker match'};
        Object.entries(layers).forEach(([k,v]) => addLayer(k,checks[k] || v.title));
        status.textContent = registration ? registration.method + '.'
            : window.STHistology.unavailable(dataset,source);
        $('ov-tools').hidden = false;
        $('ov-visibility-control').hidden = !registration;
        if (layers.domain) mode.value = 'domain';
        const pointAt = i => [width/2 + dx + (geometry.x[i]-cx)*fit*zoom, height/2 + dy + (geometry.y[i]-cy)*fit*zoom];
        const radius = () => (registeredAxis() && registration.diameter ? registration.diameter * fit * zoom / (2 * registration.scale) :
            Math.max(1,Math.min(8, 0.31*Math.sqrt(width*height/Math.max(1,rows.length)))) * Math.sqrt(zoom)) * +$('ov-size').value/100;
        function draw() {
            if (!frame) frame = requestAnimationFrame(paint);
        }
        function paint() {
            frame = 0;
            ctx.setTransform(pixel,0,0,pixel,0,0);
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#fafafa'; ctx.fillRect(0,0,width,height);
            if (imageAvailable()) {
                const frame = registration.frame(width/2+dx-cx*fit*zoom,height/2+dy-cy*fit*zoom,fit*zoom);
                tissueView.draw(...frame);
                const [x,y,sx,sy] = frame;
                if (imageToggle.checked) ctx.drawImage(registration.img,x,y,registration.width*sx,registration.height*sy);
                if (!spotsToggle.checked) return;
            }
            ctx.globalAlpha = +$('ov-opacity').value/100;
            const r = radius(), layer = layers[mode.value];
            if (!layer) return;
            const swatches = series(layer);
            for (const i of shown) {
                const [x,y] = pointAt(i);
                if (x < -r || y < -r || x > width+r || y > height+r) continue;
                const v = layer.values?.[i];
                ctx.fillStyle = layer.codes ? (annotationToggle.checked ? colors(layer.codes[i],swatches) : '#a4afb9') : v == null ? missing :
                    scale.color(v);
                if (r <= 1.3) ctx.fillRect(x-r,y-r,2*r,2*r);
                else { ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); if (r>=3 && layer.codes) {ctx.strokeStyle='#fff';ctx.lineWidth=.5;ctx.stroke();} }
            }
            if (selected >= 0) {
                const [x,y] = pointAt(selected);
                ctx.globalAlpha = 1; ctx.lineWidth = 2; ctx.strokeStyle = '#182c3f';
                ctx.beginPath(); ctx.arc(x,y,r+3,0,Math.PI*2); ctx.stroke();
            }
        }
        function reset() { zoom = 1; dx = dy = 0; draw(); }
        function resize() {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            width = rect.width; height = rect.height; pixel = Math.min(devicePixelRatio || 1,2);
            canvas.width = Math.round(width*pixel); canvas.height = Math.round(height*pixel);
            let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity;
            if (fullImage && imageAvailable()) {
                [x0,x1,y0,y1] = registration.bounds;
            } else for (const i of rows) {
                x0=Math.min(x0,geometry.x[i]); x1=Math.max(x1,geometry.x[i]);
                y0=Math.min(y0,geometry.y[i]); y1=Math.max(y1,geometry.y[i]);
            }
            if (!fullImage && registeredAxis()) {
                const margin=0.12*Math.max(x1-x0,y1-y0);
                x0-=margin; x1+=margin; y0-=margin; y1+=margin;
            }
            cx=(x0+x1)/2; cy=(y0+y1)/2;
            fit=Math.min((width-32)/(x1-x0 || 1),(height-32)/(y1-y0 || 1));
            draw();
        }
        function pointValue(layer, i) {
            if (!layer.codes) return fmt(layer.values[i]);
            const value = layer.labels[layer.codes[i]] || 'Unassigned';
            if (layer === layers.fine && sameCellAxis)
                return value + ' · Cell label ' + (layers.cell.labels[layers.cell.codes[i]] || 'Unassigned');
            if (layer === layers.cell && source.sourceCell) {
                const original = source.sourceCell.labels[source.sourceCell.codes[i]];
                if (original && original !== value) return value + ' (source ' + original + ')';
            }
            return value;
        }
        function inspect(i) {
            selected=i;
            const detail=$('ov-point'), layer=layers[mode.value];
            if (i < 0) detail.textContent='';
            else {
                const value=pointValue(layer,i);
                detail.textContent=`${active.ids[i]}\n${layer.title}: ${value}\nx ${fmt(geometry.x[i])} · y ${fmt(geometry.y[i])}`;
                if (active===source && source.layers.domain)
                    detail.textContent+='\nDomain: '+(source.layers.domain.labels[source.layers.domain.codes[i]] || 'Unassigned');
            }
            draw();
        }
        function legend() {
            const layer=layers[mode.value], box=$('regionLegend');
            shown=selectedLabel === null ? rows : rows.filter(i => layer.codes[i] === selectedLabel);
            const units=layer.axis && source.composition?.scale==='connected_visium_pool' ? 'adjacent spot pools' : hd ? (layer.axis ? '32 µm grid locations' : '8 µm bins') : unit.toLowerCase()+'s';
            const caption=(n, verb)=>count(n)+' of '+count(rows.length)+' '+units+' '+verb+(field.value ? ' in this field' : '');
            $('ov-title').textContent=layer.title;
            box.replaceChildren();
            if (layer.codes) {
                const entries=new Map();
                for (const i of rows) entries.set(layer.codes[i],(entries.get(layer.codes[i]) || 0)+1);
                // Retain unresolved observations in the legend and the denominator only.
                const reviewed = source.composition && ['cell', 'fine'].includes(mode.value);
                const pending = reviewed ? layer.labels.indexOf('unresolved') : -1;
                const assigned = rows.length - (entries.get(-1) || 0) - (pending >= 0 ? entries.get(pending) || 0 : 0);
                $('ov-count').textContent = selectedLabel === null
                    ? caption(assigned, mode.value === 'matrix' ? 'in agreement' : reviewed ? 'assigned' : 'labeled') : caption(shown.length, 'selected');
                for (const [code,n] of [...entries].sort((a,b) => (a[0]<0)-(b[0]<0) || String(layer.labels[a[0]]).localeCompare(String(layer.labels[b[0]]),'en',{numeric:true}))) {
                    const b=node('button','');
                    b.type='button'; b.setAttribute('aria-pressed',String(code===selectedLabel));
                    const swatch=node('i',''); swatch.style.backgroundColor=colors(code,series(layer));
                    b.append(swatch,node('span',layer.labels[code] || (mode.value === 'matrix' ? 'No demonstrated agreement' : 'Unassigned')),node('small',count(n)));
                    b.onclick=()=>{
                        const restoreFocus = document.activeElement === b;
                        const index = Array.from(box.children).indexOf(b);
                        selectedLabel=selectedLabel===code ? null : code;
                        legend();
                        inspect(-1);
                        if (restoreFocus) box.children[index]?.focus({preventScroll:true});
                    };
                    box.append(b);
                }
                if (layer.labels.length>series(layer).length) box.append(node('small','Colors repeat. Select a label to isolate it.'));
            } else {
                const n=rows.reduce((count,i)=>count+Number(layer.values[i]!=null),0);
                $('ov-count').textContent=caption(n,'measured');
                scale=window.STMeasure.scale(layer.values,rows);
                scale.legend(box,value=>{setting=value;draw();},
                    mode.value==='gene' ? matched ? 'log(1 + UMI per 10,000 panel UMIs)' : window.STReview.english(source.notes.gene || 'Source expression')
                    : mode.value==='raw' ? 'Raw UMI' : mode.value==='normalized' ? 'log1p (host counts per 10,000)' : '',setting);
                if (n!==rows.length) box.append(node('small',count(rows.length-n)+' missing values shown in grey.'));
            }
        }
        function refresh(changeAxis=false) {
            const layer=layers[mode.value];
            const previous=active;
            active=layer.axis || source;
            geometry=active;
            tissueView?.show(registeredAxis());
            if (previous!==active || changeAxis) {
                const fields=[...new Set(active.fov)];
                field.replaceChildren(...fields.map(v=>new Option(v || 'Unspecified',v)));
                field.parentElement.hidden=fields.length<2;
            }
            rows=[];
            for (let i=0;i<active.ids.length;i++) if (active.fov[i]===field.value) rows.push(i);
            selectedLabel=null;
            const axisNote=active!==source ? (hd ? 'This layer uses its own 32 µm grid. Expression and domains use 8 µm bins.' : 'Separate pooled coordinates. Assignments are shown only on their recorded grid.')
                : source.unit.replaceAll('_',' ')+'.';
            const reference = registeredAxis() ? registration.method + '.' : window.STHistology.unavailable(dataset,active);
            const note=layer.note || source.notes[mode.value] || '';
            const coverage = mode.value==='gene' && scope?.doublets > 0
                ? ' Doublets excluded from expression appear in grey.'
                : mode.value==='cell' && source.composition
                ? ' '+count(source.composition.resolved)+' of '+count(source.composition.rows)+' assigned. Unresolved locations are retained.'
                : mode.value==='cell' && scope?.lowConfidence > 0
                ? ' Top labels include '+count(scope.lowConfidence)+' low-confidence assignments.'
                : mode.value==='cell' && scope?.study==='GSE308952'
                ? ' Labels cover only the region near nerve bundles.' : '';
            $('ov-note').textContent=axisNote+coverage+' '+reference+' Drag to pan. Scroll to zoom. Select a point to inspect it.';
            if (mode.value === 'authorRegions') {
                const summary = $('ov-note');
                summary.textContent='Each region groups spots with similar expression. A spot may contain several cell types. Grey spots have no published region. ';
                regionActions(summary,layer,source);
            }
            $('ov-method').textContent=note;
            $('ov-overlay-control').hidden = !layer.codes;
            $('ov-visibility-control').hidden = !registeredAxis();
            $('ov-image-control').hidden = !imageAvailable();
            $('ov-fit-image').hidden = !imageAvailable();
            status.textContent='';
            legend(); inspect(-1); resize();
            if (changeAxis || previous!==active) reset();
        }
        function magnify(factor,x=width/2,y=height/2) {
            const next=Math.max(0.5,Math.min(40,zoom*factor));
            dx=x-width/2-(x-width/2-dx)*next/zoom;
            dy=y-height/2-(y-height/2-dy)*next/zoom;
            zoom=next; draw();
        }
        $('ov-expand').onclick=()=>{
            const large=canvas.classList.toggle('ov-large');
            $('ov-expand').textContent=large ? 'Standard height' : 'Enlarge map';
            $('ov-expand').setAttribute('aria-pressed',String(large));
        };
        $('detailZoom').onclick=()=>magnify(1.4);
        $('detailZoomOut').onclick=()=>magnify(1/1.4);
        $('detailReset').onclick=()=>{fullImage=false;resize();reset();};
        $('ov-fit-image').onclick=()=>{fullImage=true;imageToggle.checked=true;resize();reset();};
        for (const id of ['tissueVisible','regionVisible','ov-points-visible','ov-size','ov-opacity']) $(id).oninput=draw;
        function rememberLayer() {
            const next=new URL(location.href);
            next.searchParams.set('layer',mode.value);
            if (['gene','raw','normalized'].includes(mode.value) && feature) next.searchParams.set('gene',feature);
            history.replaceState(history.state,'',next);
            document.dispatchEvent(new CustomEvent('multisaid:spatial-feature',{detail:{gene:next.searchParams.get('gene')}}));
        }
        mode.onchange=()=>{
            rememberLayer();
            // A slow initial expression query must not override a manually chosen layer.
            geneTicket++;
            status.textContent = registeredAxis() ? (outlines ? registration.stain + ' on the released cell grid.' : 'Registered tissue coordinates.') : 'Native coordinates from the reviewed sample.';
            refresh();
        };
        field.onchange=()=>{refresh();reset();};
        for (const pane of [canvas,tissueView?.ref]) pane?.addEventListener('wheel',e=>{
            e.preventDefault(); const box=pane.getBoundingClientRect();
            magnify(Math.exp(-e.deltaY*.0015),e.clientX-box.left,e.clientY-box.top);
        },{passive:false});
        canvas.onkeydown=e=>{
            if (e.key==='+' || e.key==='=') magnify(1.4);
            else if (e.key==='-') magnify(1/1.4);
            else if (e.key==='0') reset();
            else if (e.key.startsWith('Arrow')) {
                dx+=e.key==='ArrowRight'?30:e.key==='ArrowLeft'?-30:0;
                dy+=e.key==='ArrowDown'?30:e.key==='ArrowUp'?-30:0; draw();
            } else return;
            e.preventDefault();
        };
        function nearest(event) {
            const box=event.target.getBoundingClientRect();
            const px=event.clientX-box.left, py=event.clientY-box.top;
            let closest=-1, distance=Math.max(10,radius()+3);
            if (imageAvailable() && !spotsToggle.checked) return closest;
            for (const i of shown) {
                const deltaX=width/2+dx+(geometry.x[i]-cx)*fit*zoom-px;
                if (Math.abs(deltaX)>=distance) continue;
                const deltaY=height/2+dy+(geometry.y[i]-cy)*fit*zoom-py;
                const d=Math.hypot(deltaX,deltaY);
                if (d<distance) {distance=d;closest=i;}
            }
            return closest;
        }
        let drag,hover=0;
        canvas.onpointerleave=()=>{cancelAnimationFrame(hover);canvas.title='';};
        canvas.onpointerdown=e=>{
            drag={x:e.clientX,y:e.clientY,dx,dy}; e.currentTarget.setPointerCapture(e.pointerId);
        };
        canvas.onpointermove=e=>{
            if (!drag) {
                cancelAnimationFrame(hover);
                hover=requestAnimationFrame(()=>{
                    const i=nearest(e), layer=layers[mode.value];
                    if (i<0) {canvas.title='';return;}
                    const v=pointValue(layer,i);
                    canvas.title=active.ids[i]+' · '+layer.title+' '+v+' · x '+fmt(geometry.x[i])+' · y '+fmt(geometry.y[i]);
                });
                return;
            }
            dx=drag.dx+e.clientX-drag.x; dy=drag.dy+e.clientY-drag.y; draw();
        };
        canvas.onpointerup=e=>{
            if (!drag) return;
            if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) {
                inspect(nearest(e));
            }
            drag=null;
        };
        canvas.onlostpointercapture=()=>{drag=null;};
        tissueView?.sync();
        $('ov-save').onclick=()=>{
            if (frame) { cancelAnimationFrame(frame); paint(); }
            const link=node('a','');
            link.download=('ST-'+(data?'reviewed-':'')+record.sample+'-'+mode.value+'-'+feature+'.png').replace(/[^\w.-]/g,'_');
            const layer=layers[mode.value];
            if (!layer.codes) {
                const exported=node('canvas',''), g=exported.getContext('2d');
                exported.width=canvas.width; exported.height=canvas.height+Math.round(pixel*80);
                g.fillStyle='#fff';g.fillRect(0,0,exported.width,exported.height);
                g.drawImage(canvas,0,0);g.scale(pixel,pixel);
                g.fillStyle='#243e56';g.font='13px sans-serif';
                const unit=$('regionLegend').querySelector('.st-scale-title')?.textContent;
                g.fillText([record.sample,layer.title,unit].filter(Boolean).join(' · '),10,height+20,width-20);
                const ticks=[...$('regionLegend').querySelectorAll('.st-ticks span')];
                const note=$('regionLegend').querySelector('.st-scale-note');
                if (ticks.length) {
                    const a=+ticks[0].textContent, b=+ticks.at(-1).textContent;
                    for (let x=0;x<150;x++) {
                        g.fillStyle=scale.color(a+(b-a)*x/149);g.fillRect(10+x,height+31,1,11);
                    }
                    g.fillStyle='#243e56';g.fillText(ticks.map(e=>e.textContent).join('  →  '),10,height+61,160);
                    g.fillText(note.textContent,176,height+42,Math.max(1,width-186));
                } else g.fillText($('regionLegend').innerText,10,height+48,width-20);
                link.href=exported.toDataURL('image/png');
            } else link.href=canvas.toDataURL('image/png');
            link.click();
        };
        // Recovered mouse Xenium panels include a separate pre-normalized host
        // matrix. Never normalize an API vector or attach it to another cell axis.
        const supplement='/data/assay-supplement/20261214-v1/';
        let normalizedCache, normalizedIndex;
        async function archive(file) {
            const res=await fetch(supplement+file);
            if(!res.ok) throw Error('Missing archive');
            return res.json();
        }
        async function normalized(target) {
            if(!dataset.startsWith('mouse:GSE289263:')) return;
            normalizedIndex ||= (await archive('spatial.json')).normalized;
            const entry=normalizedIndex.find(a=>a.dataset===dataset);
            const symbol=entry?.genes.find(g=>g.toLowerCase()===target.toLowerCase());
            if(!symbol) return;
            if(!/^spatial\/[a-f0-9]{20}\.json$/.test(entry.file) || entry.axis_key!==source.axis_key) throw Error();
            normalizedCache ||= await archive(entry.file);
            const d=normalizedCache, values=d.values[symbol];
            if(d.axis_key!==source.axis_key || d.dataset!==dataset || d.n!==source.ids.length ||
               values?.length!==source.ids.length || !values.every(Number.isFinite)) throw Error();
            return {title:symbol+' · log1p CP10K',values,
                note:'Archived ln(1 + 10,000 × host count / host library size). Targeted 100-gene host panel.'};
        }
        const queryPublic=async q=>(await read(tissue+'search',{slide:slide.sample,q})).matches.filter(m=>m.targeted);
        async function expression(activate=true) {
            const ticket=++geneTicket, target=gene.value.trim();
            if (!target) {status.textContent='Enter a measured gene or feature ID.';return;}
            status.textContent='Reading measured expression…';
            try {
                let layer;
                if (matched) {
                    const hits=await queryPublic(target);
                    const exact=hits.filter(m=>[m.id,m.symbol].some(s=>s?.toLowerCase()===target.toLowerCase()));
                    if (exact.length!==1) throw Error();
                    const match=exact[0];
                    const result=await read(tissue+'expression',{slide:slide.sample,gene:match.id});
                    if (ticket!==geneTicket) return;
                    if (result.total_spots!==registered.spots.length || result.targeted!==true) throw Error();
                    const values=Array(result.total_spots).fill(0), raw=values.slice();
                    for (const [i,n,v] of result.values) { values[i]=v; raw[i]=n; }
                    feature=result.symbol || result.id;
                    layer={title:feature+' · expression',values:spotOrder.map(i=>values[i]),note:'log(1 + UMI per 10,000 panel UMIs).'};
                    layers.raw={title:feature+' · raw UMI',values:spotOrder.map(i=>raw[i])};
                    addLayer('raw',layers.raw.title);
                } else {
                    const result=await api('overview-gene',{target});
                    if (ticket!==geneTicket) return;
                    if (result.axis_key!==source.axis_key || result.values.length!==source.ids.length) throw Error();
                    let norm, failed=false;
                    if(dataset.startsWith('mouse:GSE289263:')){
                        try {norm=await normalized(target);} catch {failed=true;}
                        if(ticket!==geneTicket)return;
                        delete layers.normalized;
                        mode.querySelector('option[value="normalized"]')?.remove();
                        if(norm) {layers.normalized=norm;addLayer('normalized',norm.title);}
                    }
                    feature=target;
                    layer={title:target+(norm?' · host counts':' · expression'),values:result.values,note:source.notes.gene,
                        message:failed?'The normalized archive could not be verified. Showing the source measurement. Retry with Show expression.':''};
                }
                layers.gene=layer; addLayer('gene',layer.title);
                if (!activate) {status.textContent='';return;}
                mode.value='gene'; refresh(); rememberLayer();
                status.textContent=layer.message || (layers.normalized?'Use Map layer to switch between host counts and stored log1p CP10K.':'');
                for (const id of ['st-native-viewer','st-sample-map-viewer','st-sample-roi']) {
                    const link=$(id); if (!link.href) continue;
                    const next=new URL(link.href); next.searchParams.set('gene',feature); link.href=next.href;
                }
            } catch {
                if (ticket===geneTicket) status.textContent='No unique measurement could be loaded. Check the gene or feature ID. The displayed layer is unchanged.';
            }
        }
        $('ov-controls').onsubmit=e=>{e.preventDefault();expression();};
        gene.oninput=()=>{
            clearTimeout(searchTimer); suggest?.abort();
            const signal=(suggest=new AbortController()).signal, target=gene.value.trim();
            $('ov-genes').replaceChildren();
            if (target.length<2) return;
            searchTimer=setTimeout(async()=>{
                try {
                    const options=matched ? (await queryPublic(target)).map(m=>[m.symbol,m.id]) :
                        (await api('overview-search',{target},signal)).matches;
                    if (!signal.aborted) $('ov-genes').replaceChildren(...options.map(([name,id])=>new Option(id||name,name||id)));
                } catch { /* An exact feature query can still be submitted. */ }
            },240);
        };
        if (Object.keys(source.markers).length) {
            const section=$('ov-markers'), list=section.querySelector('tbody');
            section.hidden=false;
            markerNote.textContent='Representative genes from the recorded domain marker table. Select a gene for detailed analysis.';
            if (scope?.rankArchived && (scope.rankOnly > 0 || scope.domain < scope.map)) {
                markerNote.textContent='The ranking used '+count(scope.rank)+' positions. '+count(scope.rankOverlap)+
                    ' of '+count(scope.map)+' positions on this map carry those domain labels.'+
                    (scope.rankOnly > 0 ? ' The ranking includes '+count(scope.rankOnly)+' positions outside this map.' : '');
            }
            for (const [name,genes] of Object.entries(source.markers)) {
                const row=list.insertRow();
                row.insertCell().textContent=name;
                const cell=row.insertCell();
                for (const symbol of genes) {
                    const a=node('a',symbol+' ↗');
                    const next=new URL('molecular.html',url);
                    next.search=url.search;
                    next.searchParams.set('dataset',dataset);
                    next.searchParams.set('gene',symbol);
                    next.searchParams.delete('layer');
                    next.hash='svg-go';
                    a.href=next.href;
                    if (cell.childNodes.length) cell.append(' · ');
                    cell.append(a);
                }
            }
        }
        // Map metadata can add a source after the study brief has been rendered.
        const studySupplement = document.querySelector('#study-information + .study-supplement');
        const canonical = href => href.toLowerCase().replace(/\/$/, '');
        const cited = new Set([...document.querySelectorAll(
            '#study-information a, #study-information + .study-supplement a',
        )].map(a => canonical(a.href)));
        for (const [label,id,pattern,prefix] of [
            ['PubMed',data?.pmid,/^\d+$/,'https://pubmed.ncbi.nlm.nih.gov/'],
            ['DOI',data?.doi,/^10\.\d{4,9}\/\S+$/,'https://doi.org/'],
        ]) {
            if (!studySupplement || !pattern.test(id || '') || cited.has(canonical(prefix + id))) continue;
            const link = node('a',label === 'PubMed' ? 'PMID: ' + id : id);
            link.href = prefix + id;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            const group = node('div',''), title = node('span',label), value = node('div','');
            group.className = 'study-brief__item';
            title.className = 'study-brief__label';
            value.className = 'study-brief__value';
            value.append(link);
            group.append(title,value);
            studySupplement.append(group);
        }
        new ResizeObserver(resize).observe(canvas);
        refresh(true);
        const requested = url.searchParams.get('layer');
        if (requested && Object.hasOwn(layers,requested)) { mode.value=requested; refresh(); }
        onMapReady?.();
        if (matched || dataset.startsWith('mouse:GSE289263:') || url.searchParams.has('gene') || ['gene','raw','normalized'].includes(requested)) {
            await expression(requested ? ['gene','raw','normalized'].includes(requested) : url.searchParams.has('gene') || !layers.domain);
            if (requested==='normalized' && layers.normalized && mode.value==='gene') {mode.value='normalized';refresh();rememberLayer();}
            if (requested==='raw' && layers.raw && mode.value==='gene') {mode.value='raw';refresh();rememberLayer();}
        }
    }
    window.SpatialOverview={open};
})();
