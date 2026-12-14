(() => {
    'use strict';
    const ns = 'http://www.w3.org/2000/svg';
    const decision = 'b66d70b8324fbe3ba679c6762ce24ac303f9a4517e4d1e6ae3ecd15132ab6329';
    const count = new Intl.NumberFormat('en-US');
    const signed = new Intl.NumberFormat('en-US', {maximumFractionDigits:2, signDisplay:'exceptZero'});

    function node(tag, text) {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        return el;
    }
    function svg(tag, attrs, text) {
        const el = document.createElementNS(ns, tag);
        for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
        if (text != null) el.textContent = text;
        return el;
    }
    function pct([m, u]) { return m + u ? 100 * m / (m + u) : null; }

    function plot(r, sample) {
        const figure = node('figure');
        figure.className = 'wg-cycle-plot';
        const width = 560, height = 168, left = 42, right = width-16, top = 12, bottom = height-32;
        const chart = svg('svg', {viewBox:`0 0 ${width} ${height}`, role:'img',
            'aria-label':'CpG methylation percentage by sequencing cycle for '+sample});
        const limit = Math.max(...Object.values(r.countsByCycle).map(rows => rows.length));
        const x = cycle => left + (right-left) * (cycle-1) / (limit-1);
        const y = value => bottom - (bottom-top) * value/100;
        for (const level of [0,50,100]) {
            chart.append(svg('line', {x1:left,x2:right,y1:y(level),y2:y(level),stroke:'#d8dde0'}),
                svg('text', {x:left-5,y:y(level)+4,'text-anchor':'end'},level+'%'));
        }
        [1,Math.round(limit / 2),limit].forEach(cycle => {
            chart.append(svg('text', {x:x(cycle),y:bottom+16,'text-anchor':'middle'},cycle));
        });
        chart.append(svg('text',{x:(left+right)/2,y:height-1,'text-anchor':'middle'}, 'Read position (cycle)'));
        for (const [mate, rows] of Object.entries(r.countsByCycle)) {
            let segments = '', connected = false;
            rows.forEach((pair, index) => {
                const value = pct(pair);
                if (value == null) { connected = false; return; }
                segments += (connected ? ' L' : ' M') + x(index+1).toFixed(2)+' '+y(value).toFixed(2);
                connected = true;
            });
            chart.append(svg('path', {d:segments, fill:'none', stroke:mate==='R2'?'#226892':'#40464a',
                'stroke-width':2, 'stroke-dasharray':mate==='R2'?'none':'5 3'}));
        }
        figure.append(chart, node('figcaption',r.countsByCycle.R2 ? 'R1 dashed · R2 solid blue' : 'R1 dashed · single-end library'));
        return figure;
    }

    function cycleTable(r) {
        const details=node('details');
        details.append(node('summary','Inspect per-cycle counts'));
        const label=node('label','Read '), picker=node('select');
        for (const mate of Object.keys(r.countsByCycle)) picker.add(new Option(mate,mate));
        picker.value=r.countsByCycle.R2 ? 'R2' : 'R1';
        label.append(picker);
        const frame=node('div'); frame.tabIndex=0; frame.className='wg-cycle-counts';
        details.append(label,frame);
        function fill() {
            const grid=node('table');
            grid.setAttribute('aria-label',picker.value+' per-cycle CpG counts');
            const header=grid.createTHead().insertRow();
            for (const title of ['Cycle','Methylated','Unmethylated','Methylation']) {
                const th=node('th',title); th.scope='col'; header.append(th);
            }
            const body=grid.createTBody();
            for (const [index, pair] of r.countsByCycle[picker.value].entries()) {
                const row=body.insertRow(), value=pct(pair);
                for (const text of [index+1,count.format(pair[0]),count.format(pair[1]),value==null?'No coverage':value.toFixed(2)+'%']) {
                    row.insertCell().textContent=text;
                }
            }
            frame.replaceChildren(grid);
        }
        details.ontoggle=()=>{if(details.open && !frame.firstChild) fill();};
        picker.onchange=fill;
        return details;
    }

    window.renderWgbsQuality = async function(host, record, decisions) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading methylation quality data…");
        try {
            if (decisions) decisions.textContent='Loading scientific use decisions…';
            const panel=node('section'); panel.className='wg-cycle-review';
            panel.append(node('h3','Read-position bias'));
            host.append(panel);
            window.renderWgbsSourceCheck?.(host,record);
            try {
                const res=await fetch('/assets/wgbs-qc.json');
                if (!res.ok) throw Error();
                const file=await res.json(), r=file.samples?.[record.sample];
                if (file.release!=='strict_release_20261120' || file.decisionSha256!==decision ||
                    !r || r.study!==record.study || r.archiveQC!==record.metrics['Archive QC'] ||
                    r.uses.exploratory_visualization!==record.metrics['Public review']) throw Error();
                const flagged=r.technicalFlags.includes('UNRESOLVED_R2_MBIAS');
                const biasText = r.countsByCycle.R2
                    ? (flagged ? 'Unresolved R2 M-bias in the harmonized QC review. Read position affects the measured methylation fraction.'
                        : 'The harmonized QC review recorded no unresolved R2 M-bias flag.')
                    : 'Single-end library. The R2 screen does not apply. Scientific use remains on hold.';
                panel.append(node('p',biasText));
                panel.append(plot(r,record.sample));
                const mate=r.countsByCycle.R2?'R2':'R1';
                const deltas=r.signedDeltaPP[mate];
                const delta=v=>v==null?'no coverage':signed.format(v)+' pp';
                panel.append(node('p','Relative to cycles 15–29, '+mate+' methylation changes by '+delta(deltas.first5)+
                    ' in the first five cycles and '+delta(deltas.last5)+' in the last five cycles, weighted by calls.'), cycleTable(r));
                if(r.pendingTechnical.includes('conversion_verified')) {
                    panel.append(node('p','Conversion verification is pending. The CHH-based estimate is a proxy.'));
                }
                const scope=node('details'), list=node('ul');
                const labels={exploratory_visualization:'Exploratory visualization', cpg_measurement:'CpG methylation measurement',
                    methylated_region_analysis:'Methylated-region analysis', dmr_inference:'Differential region inference',
                    reference_methylome:'Reference methylome', cross_study_integration:'Cross-study integration'};
                for(const [key,label] of Object.entries(labels)) {
                    list.append(node('li',label+' · '+(r.uses[key] || 'Not reported')));
                }
                scope.append(node('summary','Scientific use decisions'), list);
                panel.append(scope);
                if (decisions) {
                    const review=node('p','Scientific use decisions · '+record.sample+' · '+file.release);
                    const description=node('p','Archive QC covers technical checks. Each scientific use has a separate review decision. HOLD means that use is awaiting approval.');
                    decisions.replaceChildren(review,list.cloneNode(true),description);
                }
            } catch {
                if (decisions) decisions.textContent='Scientific use decisions could not be verified for this library.';
                panel.append(node('p','Read-position QC evidence could not be loaded for this library.'));
            }
        } finally {
            finishLoading?.();
        }
    };
})();
