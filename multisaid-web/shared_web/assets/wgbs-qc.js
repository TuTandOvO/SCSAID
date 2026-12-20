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
        const compact = window.matchMedia('(max-width: 560px)').matches;
        const width = compact ? 304 : 560, height = compact ? 192 : 168;
        const left = 48, right = width-20, top = 14, bottom = height-40;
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
            chart.append(svg('text', {x:x(cycle),y:bottom+18,'text-anchor':'middle'},cycle));
        });
        chart.append(svg('text',{x:(left+right)/2,y:height-3,'text-anchor':'middle'}, 'Read position (cycle)'));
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
        const caption=node('figcaption',r.countsByCycle.R2 ? 'R1 dashed · R2 solid blue' : 'R1 dashed · single-end library');
        figure.append(chart,caption);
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
                const row=body.insertRow(), value=pct(pair), ends=r.ends?.[picker.value];
                const excluded=ends && (index+1<ends.start || index+1>ends.end);
                const displayed=value==null ? (excluded?'Masked':'No coverage') : value.toFixed(2)+'%';
                for (const text of [index+1,count.format(pair[0]),count.format(pair[1]),displayed]) {
                    row.insertCell().textContent=text;
                }
            }
            frame.replaceChildren(grid);
        }
        details.ontoggle=()=>{if(details.open && !frame.firstChild) fill();};
        picker.onchange=fill;
        return details;
    }

    function correctedSample(record) {
        const file=window.wgbsCorrectedQC;
        const assembly=({GRCh38:'hg38', GRCm38:'mm10'})[record.reference] || record.reference;
        const data=file?.samples?.[record.sample];
        if(file?.decisionSha256!==decision || file.version!=='internal_downstream_20261202_02' ||
            !data || data.study!==record.study || data.assembly!==assembly ||
            data.technical?.processingReceipt!==true || data.technical.endpointScreen!=='PASS') return null;
        return data;
    }

    function link(label,url) {
        const a=node('a',label);
        a.href=url;
        return a;
    }

    function sampledControl(info,record,qc,inspected) {
        const audit=window.wgbsControlReview;
        const review=audit?.decisionSha256===decision && audit.version===window.wgbsCorrectedQC.version
            ? audit.samples?.[record.sample] : null;
        const unit=qc.prefixPairs?'pair':'read';
        const units=n=>count.format(n)+' '+unit+(n===1?'':'s');
        info.append(node('p','Sampled conversion was '+qc.prefixPct.toFixed(3)+'% in '+inspected+
            '. After duplicate removal, '+units(qc.prefixDedup)+' contributed '+count.format(qc.prefixCalls)+
            ' cytosine calls. This estimate covers only the sampled reads.'));
        if(!review) {
            info.append(node('p','Additional control counts are unavailable. Scientific use remains on hold.'));
            return;
        }
        if(review.discarded) info.append(node('p','The sampled check is partial. Control extraction discarded '+
            units(review.discarded)+'.'));
        if(review.ambiguous) {
            info.append(node('p','After excluding '+count.format(review.excluded)+' unique mouse matches, '+
                units(qc.prefixSpecific)+' remained. These included '+count.format(review.ambiguous)+
                ' reads with ambiguous mouse matches.'));
        } else {
            info.append(node('p','The mouse alignment check retained '+units(qc.prefixSpecific)+
                ' that matched the lambda control.'));
        }
        const full=review.full;
        if(!full || full.scientificUse!=='HOLD' || full.status!=='PARTIAL') return;
        const rate=([converted,calls])=>(100*converted/calls).toFixed(3)+'% ('+
            count.format(converted)+' of '+count.format(calls)+' calls)';
        info.append(node('p','Full-input check · partial. The check covered all '+units(full.input)+
            '. Control extraction discarded '+units(full.discarded)+'. Scientific use remains on hold.'));
        const details=node('details');
        details.append(node('summary','Compare conversion before and after duplicate removal'),
            node('p','Before removal, '+units(full.specific)+' gave '+rate(full.before)+
                '. After removal, '+units(full.retained)+' gave '+rate(full.after)+'.'));
        if(full.firstInput) details.append(node('p','The first of '+qc.prefixRuns+' runs supplied '+
            (100*full.firstInput/full.input).toFixed(2)+'% of input reads and '+
            (100*full.firstRetained/full.retained).toFixed(2)+
            '% of retained control reads. Duplicate selection can affect this estimate.'));
        details.append(node('p','The sampled reads are part of this input. The two estimates overlap.'));
        info.append(details);
    }

    function conversion(record) {
        const qc=correctedSample(record)?.conversion;
        if(!qc) return null;
        const info=node('div');
        info.className='wg-control-evidence';
        if(qc.scope==='external_library') {
            const summary=node('p');
            summary.append(link('ENCODE',qc.source),' reports '+qc.pct.toFixed(3)+'% conversion from '+
                count.format(qc.controlReads)+' control reads for '+qc.library+'.');
            if(qc.bismarkSource) summary.append(' A separate ',link('Bismark report',qc.bismarkSource),
                ' gives '+qc.bismarkPct+'%.');
            info.append(summary);
        } else {
            const inspected=qc.prefixPairs ? 'the first '+count.format(qc.prefixPairs)+' read pairs'
                : count.format(qc.prefixReads)+' single reads from the starts of '+qc.prefixRuns+' runs';
            if(Number.isFinite(qc.prefixPct)) {
                sampledControl(info,record,qc,inspected);
            } else if(qc.prefixMatches!=null) {
                info.append(node('p','No unique lambda control matches were found in '+inspected+
                    '. Conversion for this library remains unverified.'));
                const archive=node('p');
                archive.append('The ',link('public archive','https://www.ncbi.nlm.nih.gov/bioproject/PRJNA967261'),
                    ' for this dorsal sample contains only mouse-aligned reads. Verification requires the original unfiltered reads or a library control report.');
                info.append(archive);
            }
            const summary=node('p');
            summary.append('The ',link('study',qc.source),' reports a mean conversion of '+qc.pct+
                '% across libraries. This average cannot verify an individual library.');
            info.append(summary);
        }
        info.append(node('p','The original 1 − CHH estimate ('+qc.proxyPct+'%) uses endogenous DNA and is a proxy.'));
        return info;
    }
    window.wgbsConversionEvidence=conversion;

    function cycleReview(panel,record,original) {
        const corrected=correctedSample(record);
        const mate=original.countsByCycle.R2?'R2':'R1';
        const delta=v=>v==null?'no coverage':signed.format(v)+' pp';
        const current=node('div');
        const group=node('div');
        group.className='wg-cycle-switch';
        group.setAttribute('role','group');
        group.setAttribute('aria-label','Read-position profile');
        const status=node('p');
        status.setAttribute('role','status');
        function display(masked) {
            const active=masked?corrected:original;
            const summary=[];
            if(masked) {
                for(const [name,e] of Object.entries(corrected.ends)) {
                    summary.push(name+' retains cycles '+e.start+'–'+e.end+'. The first and last five retained cycles differ by '+
                        delta(e.firstPP)+' and '+delta(e.lastPP)+' from cycles 31–50.');
                }
            } else {
                const d=original.signedDeltaPP[mate];
                summary.push('Relative to cycles 15–29, '+mate+' methylation changes by '+delta(d.first5)+
                    ' in the first five cycles and '+delta(d.last5)+' in the last five cycles, weighted by calls.');
            }
            for(const button of group.children) button.setAttribute('aria-pressed',String(button.value===String(masked)));
            status.textContent=masked?'After masking · '+corrected.retainedPct.toFixed(2)+'% of CpG calls retained.':'Original archive · unmasked counts';
            const table=cycleTable(active);
            const previous=current.querySelector('details');
            if(previous?.open) {
                table.querySelector('select').value=previous.querySelector('select').value;
                table.open=true;
            }
            current.replaceChildren(plot(active,record.sample),...summary.map(text=>node('p',text)),table);
        }
        if(corrected) {
            const peaks=Object.values(corrected.ends).flatMap(e=>[Math.abs(e.firstPP),Math.abs(e.lastPP),
                e.fixed15to29PeakPP,e.retained15to29PeakPP]);
            panel.append(node('p','After masking, the largest read-end difference was '+Math.max(...peaks).toFixed(2)+
                ' percentage points, below the 5-point threshold. Scientific use remains on hold.'));
            const method=node('details');
            method.append(node('summary','How the read ends were checked'),node('p',
                'We compared the first and last five retained cycles of each read with three reference windows. '+
                'These were original cycles 31–50, original cycles 15–29 and retained cycles 15–29. '+
                'Each result is weighted by the number of calls. The chart keeps the original cycle numbers. '+
                'Gaps indicate absent or masked calls. pp means percentage points.'));
            panel.append(method);
            for(const [label,masked] of [['Original',false],['After masking',true]]) {
                const button=node('button',label);
                button.type='button';
                button.value=String(masked);
                button.onclick=()=>display(masked);
                group.append(button);
            }
            panel.append(group);
        } else {
            panel.append(node('p','The corrected profile could not be verified. Only original counts are shown.'));
        }
        display(false);
        panel.append(status,current,node('h3','Conversion evidence'));
        panel.append(conversion(record) || node('p','Conversion verification is pending. The CHH-based estimate is a proxy.'));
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
                    ? (flagged ? 'Unresolved R2 M-bias was flagged in the original archive. Read position affected the measured methylation fraction.'
                        : 'The harmonized QC review recorded no unresolved R2 M-bias flag.')
                    : 'Single-end library. The R2 screen does not apply. Scientific use remains on hold.';
                panel.append(node('p',biasText));
                cycleReview(panel,record,r);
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
