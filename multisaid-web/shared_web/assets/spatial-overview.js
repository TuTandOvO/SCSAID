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

    function regionActions(parent, layer, source) {
        const paper = node('a', layer.info.source);
        paper.href = layer.info.url;
        paper.target = '_blank';
        paper.rel = 'noopener noreferrer';
        const download = node('a', 'Download spot labels (TSV)');
        const rows = [['dataset','geo_sample','author_sample','spot','pixel_x','pixel_y','author_cluster','author_region']];
        layer.codes.forEach((code,i) => {
            const label = layer.labels[code] || '';
            const cluster = layer.info.numbered && code >= 0 ? code : '';
            rows.push([source.dataset,layer.gsm,layer.sample,source.ids[i],source.x[i],source.y[i],
                cluster, layer.info.numbered ? label.replace(/^\d+ /,'') : label]);
        });
        download.download = layer.gsm + '-author-regions.tsv';
        download.href = 'data:text/tab-separated-values;charset=utf-8,' +
            encodeURIComponent(rows.map(row => row.join('\t')).join('\n') + '\n');
        parent.append(' ',paper,' · ',download);
    }

    async function open({record, slide, read, address, scope, onMapReady}) {
        const dataset = record.id;
        const incoming = new URL(location.href);
        if (incoming.searchParams.has('fraction') && incoming.searchParams.get('layer') !== 'authorFractions') {
            incoming.searchParams.delete('fraction');
            history.replaceState(history.state,'',incoming);
        }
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
        const regions = await window.STAuthorLabels?.layer(dataset,source);
        if (regions) layers.authorRegions = regions;
        const tangram = window.STTangram?.section(source,regions);
        const isWeight = key => Boolean(tangram && Object.hasOwn(tangram.layers,key));
        const weights = tangram && window.STTangram.controls(tangram,$('ov-tangram-spot'),$('ov-note'),$('ov-weights'),chooseSpot);
        const loadFractions = window.STAuthorFractions?.section(source,regions);
        const fraction = $('ov-fraction');
        let fractions, pendingMap, displayed;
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
        let fullImage = false, imageReady = false, feature = '', suggest, searchTimer;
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
        if (loadFractions) addLayer('authorFractions','RNA fractions');
        if (tangram) {
            const group = document.createElement('optgroup');
            group.label = 'Tangram weights';
            for (const [key,layer] of Object.entries(tangram.layers)) {
                layers[key] = layer;
                group.append(new Option(layer.title,key));
            }
            mode.append(group);
        }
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
            renderPlot(ctx, pixel);
        }
        function renderPlot(ctx, pixel) {
            ctx.setTransform(pixel,0,0,pixel,0,0);
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#fafafa'; ctx.fillRect(0,0,width,height);
            if (imageAvailable()) {
                const frame = registration.frame(width/2+dx-cx*fit*zoom,height/2+dy-cy*fit*zoom,fit*zoom);
                if (ctx.canvas === canvas) tissueView.draw(...frame);
                const [x,y,sx,sy] = frame;
                if (imageToggle.checked) ctx.drawImage(registration.img,x,y,registration.width*sx,registration.height*sy);
                if (!spotsToggle.checked) return;
            }
            ctx.globalAlpha = +$('ov-opacity').value/100;
            const r = radius(), layer = layers[mode.value];
            if (!layer) return;
            const swatches = series(layer), scored = isWeight(mode.value);
            const opacity = ctx.globalAlpha;
            for (const i of shown) {
                const [x,y] = pointAt(i);
                if (x < -r || y < -r || x > width+r || y > height+r) continue;
                const v = layer.values?.[i];
                if (scored) ctx.globalAlpha = v == null ? opacity * .65 : opacity;
                ctx.fillStyle = layer.codes ? (annotationToggle.checked ? colors(layer.codes[i],swatches) : '#a4afb9') : v == null ? missing :
                    scale.color(v);
                if (r <= 1.3) ctx.fillRect(x-r,y-r,2*r,2*r);
                else { ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); if (r>=3 && layer.codes) {ctx.strokeStyle='#fff';ctx.lineWidth=.5;ctx.stroke();} }
                if (scored && v != null) {
                    ctx.beginPath();
                    ctx.arc(x,y,Math.max(2,r),0,Math.PI*2);
                    ctx.strokeStyle = '#243e56'; ctx.lineWidth = 1.25; ctx.stroke();
                }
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
            if (layer === layers.authorFractions) return layer.values[i] == null ? 'No estimate' : fmt(layer.values[i]) + '%';
            if (isWeight(mode.value)) return layer.values[i] == null ? 'No published weight' : String(Number(layer.values[i].toPrecision(6)));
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
            const extra = isWeight(mode.value) ? weights.inspect(i,layer.group) : '';
            if (i < 0) detail.textContent='';
            else {
                const value=pointValue(layer,i);
                detail.textContent=`${active.ids[i]}\n${layer.title}: ${value}\nx ${fmt(geometry.x[i])} · y ${fmt(geometry.y[i])}`;
                detail.textContent+=extra;
                if (active===source && source.layers.domain)
                    detail.textContent+='\nDomain: '+(source.layers.domain.labels[source.layers.domain.codes[i]] || 'Unassigned');
            }
            draw();
        }
        function legend() {
            const layer=layers[mode.value], box=$('regionLegend');
            shown=selectedLabel === null ? rows : rows.filter(i => layer.codes[i] === selectedLabel);
            // Draw sparse scores on top of the grey background, even on narrow screens.
            if (isWeight(mode.value)) shown = rows.filter(i => layer.values[i] == null)
                .concat(rows.filter(i => layer.values[i] != null));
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
                const scored=isWeight(mode.value);
                $('ov-count').textContent=caption(n,scored ? 'scored' : mode.value==='authorFractions' ? 'estimated' : 'measured');
                scale=scored ? window.STMeasure.scale([0,1]) : window.STMeasure.scale(layer.values,rows);
                scale.legend(box,value=>{setting=value;draw();},
                    scored ? 'Tangram weight (0–1)' :
                    mode.value==='authorFractions' ? 'Estimated RNA share (%)' :
                    mode.value==='gene' ? matched ? 'log(1 + UMI per 10,000 panel UMIs)' : window.STReview.english(source.notes.gene || 'Source expression')
                    : mode.value==='raw' ? 'Raw UMI' : mode.value==='normalized' ? 'log1p (host counts per 10,000)' : '',setting);
                if (scored) box.querySelector('.st-value-scale').title = 'All groups use the same weight scale from 0 to 1.';
                if (n!==rows.length) box.append(node('small',count(rows.length-n)+' missing values shown in grey.'));
            }
        }
        function refresh(changeAxis=false) {
            const layer=layers[mode.value];
            const saved = isWeight(mode.value) ? (isWeight(displayed) ? selected : tangram.data.rows[0][0]) : -1;
            displayed = mode.value;
            if (fraction) fraction.parentElement.hidden = displayed !== 'authorFractions';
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
                summary.textContent=layer.info.description + ' Grey spots have no published region. ';
                regionActions(summary,layer,source);
            }
            if (mode.value === 'authorFractions') fractions.describe($('ov-note'));
            weights?.show(isWeight(displayed));
            $('ov-method').textContent=note;
            $('ov-overlay-control').hidden = !layer.codes;
            $('ov-visibility-control').hidden = !registeredAxis();
            $('ov-image-control').hidden = !imageAvailable();
            $('ov-fit-image').hidden = !imageAvailable();
            status.textContent='';
            legend(); resize(); chooseSpot(saved);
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
            if (mode.value==='authorFractions') next.searchParams.set('fraction',fraction.value);
            else next.searchParams.delete('fraction');
            if (['gene','raw','normalized'].includes(mode.value) && feature) next.searchParams.set('gene',feature);
            history.replaceState(history.state,'',next);
            for (const id of ['st-native-viewer','st-sample-map-viewer','st-sample-roi']) {
                const link=$(id);
                if (!link?.href) continue;
                const target=new URL(link.href);
                for (const key of ['layer','gene','fraction']) {
                    if (next.searchParams.has(key)) target.searchParams.set(key,next.searchParams.get(key));
                    else target.searchParams.delete(key);
                }
                link.href=target.href;
            }
            document.dispatchEvent(new CustomEvent('multisaid:spatial-feature',{detail:{gene:next.searchParams.get('gene')}}));
        }
        // Expression and fraction requests compete for the same map. A new
        // selection cancels the old request and its spinner immediately.
        function cancelMapRequest() {
            clearTimeout(searchTimer);
            suggest?.abort();
            pendingMap?.abort();
            pendingMap = null;
        }
        function selectFraction() {
            const spot = displayed === 'authorFractions' ? selected : -1;
            layers.authorFractions = fractions.layer(fraction.value);
            mode.value = 'authorFractions';
            refresh();
            if (spot >= 0) inspect(spot);
            rememberLayer();
        }
        async function showFractions(type) {
            // Keep the previous layer usable until the entire table has been verified.
            mode.value = displayed;
            cancelMapRequest();
            const request = pendingMap = new AbortController();
            const signal = request.signal;
            const finish = window.MultiSAIDLoading?.start('Loading author RNA estimates…',{signal});
            try {
                const table = await loadFractions(signal);
                if (signal.aborted) return;
                fractions = table;
                fraction.replaceChildren(...table.types.map(key => new Option(table.names[key],key)));
                fraction.value = table.types.includes(type) ? type : 'KC';
                selectFraction();
                if (type && type !== fraction.value)
                    status.textContent = 'The requested cell type is unavailable. Showing keratinocytes.';
            } catch {
                if (!signal.aborted) {
                    rememberLayer();
                    status.textContent = 'Could not verify the RNA estimates. Select RNA fractions to retry.';
                }
            } finally {
                if (pendingMap === request) pendingMap = null;
                finish?.();
            }
        }
        if (loadFractions) fraction.onchange = () => {
            cancelMapRequest();
            selectFraction();
        };
        mode.onchange=()=>{
            if (mode.value === 'authorFractions' && !fractions) return showFractions();
            cancelMapRequest();
            rememberLayer();
            status.textContent = registeredAxis() ? (outlines ? registration.stain + ' on the released cell grid.' : 'Registered tissue coordinates.') : 'Native coordinates from the reviewed sample.';
            refresh();
        };
        field.onchange=()=>{refresh();reset();};
        for (const pane of [canvas,tissueView?.ref]) pane?.addEventListener('wheel',e=>{
            e.preventDefault(); const box=pane.getBoundingClientRect();
            magnify(Math.exp(-e.deltaY*.0015),e.clientX-box.left,e.clientY-box.top);
        },{passive:false});
        function chooseSpot(i) {
            if (i >= 0) {
                const [x,y] = pointAt(i);
                const margin = radius()+4;
                if (x < margin || x > width-margin || y < margin || y > height-margin) {
                    dx += width/2-x;
                    dy += height/2-y;
                }
            }
            inspect(i);
        }
        canvas.onkeydown=e=>{
            if (e.key==='+' || e.key==='=') magnify(1.4);
            else if (e.key==='-') magnify(1/1.4);
            else if (e.key==='0') reset();
            else if (e.key==='Escape') inspect(-1);
            else if (e.key==='Enter') {
                if (!shown.length || (imageAvailable() && !spotsToggle.checked)) return;
                const order = isWeight(mode.value) ? [...tangram.bySpot.keys()] : shown;
                const index = order.indexOf(selected);
                const next = e.shiftKey ? (index <= 0 ? order.length : index) - 1 : (index + 1) % order.length;
                chooseSpot(order[next]);
            }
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
            const scored = isWeight(mode.value);
            const name = mode.value === 'authorFractions' ? fraction.value : scored ? tangram.data.gene : feature;
            link.download=('ST-'+(data?'reviewed-':'')+record.sample+'-'+mode.value+'-'+name+'.png').replace(/[^\w.-]/g,'_');
            const layer=layers[mode.value];
            if (!layer.codes) {
                const exported=node('canvas',''), g=exported.getContext('2d');
                const rna = mode.value === 'authorFractions';
                const credited = rna || scored;
                const exportWidth = credited ? Math.max(canvas.width,Math.ceil(pixel*440)) : canvas.width;
                const innerWidth = exportWidth / pixel - 20;
                const plotHeight = credited ? Math.round(exportWidth * height / width) : canvas.height;
                exported.width=exportWidth; exported.height=plotHeight+Math.round(pixel*(credited ? 123 : 80));
                g.fillStyle='#fff';g.fillRect(0,0,exported.width,exported.height);
                if (credited) {
                    // Repaint the points at export resolution on narrow displays.
                    g.save();
                    g.beginPath();g.rect(0,0,exportWidth,plotHeight);g.clip();
                    renderPlot(g,exportWidth/width);
                    g.restore();
                } else g.drawImage(canvas,0,0);
                g.setTransform(pixel,0,0,pixel,0,plotHeight);
                g.fillStyle='#243e56';
                g.font='300 13px "Inter Variable", Helvetica, Arial, system-ui, sans-serif';
                const unit=$('regionLegend').querySelector('.st-scale-title')?.textContent;
                const caption = rna ? [record.sample,layer.title + ' (%)'] : [record.sample,layer.title,unit];
                g.fillText(caption.filter(Boolean).join(' · '),10,20,innerWidth);
                const ticks=[...$('regionLegend').querySelectorAll('.st-ticks span')];
                const note=$('regionLegend').querySelector('.st-scale-note');
                if (ticks.length) {
                    const a=+ticks[0].textContent, b=+ticks.at(-1).textContent;
                    for (let x=0;x<150;x++) {
                        g.fillStyle=scale.color(a+(b-a)*x/149);g.fillRect(10+x,31,1,11);
                    }
                    g.fillStyle='#243e56';g.fillText(ticks.map(e=>e.textContent).join('  →  '),10,61,160);
                    g.fillText(note.textContent,176,42,Math.max(1,innerWidth-166));
                } else g.fillText($('regionLegend').innerText,10,48,innerWidth);
                if (rna) {
                    g.fillText($('ov-count').textContent + ' · Grey indicates no estimate',10,82,innerWidth);
                    g.fillText('Sidhu & Prystupa (2023) · doi:10.5281/zenodo.7562864 · CC BY 4.0',10,105,innerWidth);
                } else if (scored) {
                    g.fillText([tangram.data.gsm,tangram.data.gene,$('ov-count').textContent,'Grey = no weight'].join(' · '),10,82,innerWidth);
                    g.fillText('Schäbitz et al. (2022) · doi:10.1038/s41467-022-35319-w · CC BY 4.0',10,105,innerWidth);
                }
                link.href=exported.toDataURL('image/png');
            } else link.href=canvas.toDataURL('image/png');
            link.click();
        };
        // Recovered mouse Xenium panels include a separate pre-normalized host
        // matrix. Never normalize an API vector or attach it to another cell axis.
        const supplement='/data/assay-supplement/20261214-v1/';
        let normalizedCache, normalizedIndex;
        async function archive(file,signal) {
            const res=await fetch(supplement+file,{signal});
            if(!res.ok) throw Error('Missing archive');
            return res.json();
        }
        async function normalized(target,signal) {
            if(!dataset.startsWith('mouse:GSE289263:')) return;
            normalizedIndex ||= (await archive('spatial.json',signal)).normalized;
            const entry=normalizedIndex.find(a=>a.dataset===dataset);
            const symbol=entry?.genes.find(g=>g.toLowerCase()===target.toLowerCase());
            if(!symbol) return;
            if(!/^spatial\/[a-f0-9]{20}\.json$/.test(entry.file) || entry.axis_key!==source.axis_key) throw Error();
            normalizedCache ||= await archive(entry.file,signal);
            const d=normalizedCache, values=d.values[symbol];
            if(d.axis_key!==source.axis_key || d.dataset!==dataset || d.n!==source.ids.length ||
               values?.length!==source.ids.length || !values.every(Number.isFinite)) throw Error();
            return {title:symbol+' · log1p CP10K',values,
                note:'Archived ln(1 + 10,000 × host count / host library size). Targeted 100-gene host panel.'};
        }
        const queryPublic=async (q,signal)=>(await read(tissue+'search',{slide:slide.sample,q},signal)).matches.filter(m=>m.targeted);
        async function expression(activate=true) {
            cancelMapRequest();
            const target=gene.value.trim();
            if (!target) {status.textContent='Enter a measured gene or feature ID.';return;}
            const request = pendingMap = new AbortController();
            const signal = request.signal;
            const finish = window.MultiSAIDLoading?.start('Loading measured expression…',{signal});
            status.textContent='Reading measured expression…';
            try {
                let layer;
                if (matched) {
                    const hits=await queryPublic(target,signal);
                    const exact=hits.filter(m=>[m.id,m.symbol].some(s=>s?.toLowerCase()===target.toLowerCase()));
                    if (exact.length!==1) throw Error();
                    const match=exact[0];
                    const result=await read(tissue+'expression',{slide:slide.sample,gene:match.id},signal);
                    if (signal.aborted) return;
                    if (result.total_spots!==registered.spots.length || result.targeted!==true) throw Error();
                    const values=Array(result.total_spots).fill(0), raw=values.slice();
                    for (const [i,n,v] of result.values) { values[i]=v; raw[i]=n; }
                    feature=result.symbol || result.id;
                    layer={title:feature+' · expression',values:spotOrder.map(i=>values[i]),note:'log(1 + UMI per 10,000 panel UMIs).'};
                    layers.raw={title:feature+' · raw UMI',values:spotOrder.map(i=>raw[i])};
                    addLayer('raw',layers.raw.title);
                } else {
                    const result=await api('overview-gene',{target},signal);
                    if (signal.aborted) return;
                    if (result.axis_key!==source.axis_key || result.values.length!==source.ids.length) throw Error();
                    let norm, failed=false;
                    if(dataset.startsWith('mouse:GSE289263:')){
                        try {norm=await normalized(target,signal);} catch {failed=true;}
                        if(signal.aborted)return;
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
                return true;
            } catch {
                if (!signal.aborted) status.textContent='No unique measurement could be loaded. Check the gene or feature ID. The displayed layer is unchanged.';
            } finally {
                if (pendingMap === request) pendingMap = null;
                finish?.();
            }
        }
        $('ov-controls').onsubmit=e=>{e.preventDefault();expression();};
        gene.oninput=()=>{
            clearTimeout(searchTimer); suggest?.abort();
            const signal=(suggest=new AbortController()).signal, target=gene.value.trim();
            $('ov-genes').replaceChildren();
            if (target.length<2) return;
            searchTimer=setTimeout(async()=>{
                const finish = window.MultiSAIDLoading?.start('Finding features…',{signal});
                try {
                    const options=matched ? (await queryPublic(target,signal)).map(m=>[m.symbol,m.id]) :
                        (await api('overview-search',{target},signal)).matches;
                    if (!signal.aborted) $('ov-genes').replaceChildren(...options.map(([name,id])=>new Option(id||name,name||id)));
                } catch { /* An exact feature query can still be submitted. */ }
                finally { finish?.(); }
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
                    next.searchParams.delete('fraction');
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
        window.STTangram?.related(dataset,studySupplement);
        new ResizeObserver(resize).observe(canvas);
        refresh(true);
        const requested = url.searchParams.get('layer');
        if (requested && Object.hasOwn(layers,requested)) { mode.value=requested; refresh(); }
        onMapReady?.();
        if (requested?.startsWith('tangram-')) {
            if (!isWeight(requested)) {
                rememberLayer();
                status.textContent = 'The requested Tangram weights are unavailable for this section.';
            }
            return;
        }
        if (requested === 'authorFractions') {
            if (loadFractions) await showFractions(url.searchParams.get('fraction'));
            else {
                rememberLayer();
                if (url.searchParams.get('gene')) await expression();
                else status.textContent = 'No verified author RNA estimates are available for this section.';
            }
            return;
        }
        if (matched || dataset.startsWith('mouse:GSE289263:') || url.searchParams.has('gene') || ['gene','raw','normalized'].includes(requested)) {
            const activated = await expression(requested ? ['gene','raw','normalized'].includes(requested) : url.searchParams.has('gene') || !layers.domain);
            if (!activated) return;
            if (requested==='normalized' && layers.normalized && mode.value==='gene') {mode.value='normalized';refresh();rememberLayer();}
            if (requested==='raw' && layers.raw && mode.value==='gene') {mode.value='raw';refresh();rememberLayer();}
        }
    }
    window.SpatialOverview={open};
})();
