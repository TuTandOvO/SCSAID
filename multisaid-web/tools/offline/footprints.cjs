'use strict';
// Reference calculations for offline validation only.
function footprintExample() {
    const lines=['assembly\tchrom\tposition0\tcorrected'];
    for (let i=0;i<600;i++) {
        const d=Math.min(Math.abs(i-150),Math.abs(i-390));
        const value=(d<14?-1.4:d<35?2.4:0.1)+0.35*Math.sin(i*1.43)+0.2*Math.cos(i*0.27);
        lines.push('Synthetic\tchrExample\t'+(1000+i)+'\t'+value.toFixed(4));
    }
    return lines.join('\n')+'\n';
}

function parseFootprint(text) {
    const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');
    if (lines.shift()!=='assembly\tchrom\tposition0\tcorrected') throw Error('Check the TSV header against the example.');
    if (lines.length<111 || lines.length>20060) throw Error('Supply 111 to 20,060 consecutive bases, including context.');
    const values=new Float32Array(lines.length);
    let assembly,chrom,first;
    for (const [i,line] of lines.entries()) {
        const [build,label,pos,raw,...extra]=line.split('\t');
        if (i===0) {assembly=build;chrom=label;first=Number(pos);}
        if (extra.length || !['GRCh38','GRCm38','GRCm39','Synthetic'].includes(build) || build!==assembly ||
            !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(label) || label!==chrom ||
            !/^(0|[1-9]\d{0,9})$/.test(pos) || Number(pos)!==first+i ||
            !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ||
            !Number.isFinite(Number(raw)) || Math.abs(Number(raw))>1e20) {
            throw Error('Check assembly, chromosome, consecutive positions and signal on row '+(i+2)+'.');
        }
        values[i]=Number(raw);
    }
    return {assembly,chrom,start:first+30,values};
}

// Match ScoreBigwig 0.17.5 with --score footprint --extend 0, including
// its strict upper bound on window starts and single-precision sums.
async function scoreFootprint(values,active,yieldFrame) {
    const n=values.length, scores=new Float32Array(n-60), f=Math.fround;
    const arrays=nWidths=>Array.from({length:nWidths},()=>new Float32Array(n));
    const positive=arrays(21), negative=arrays(31);
    active.throwIfAborted();
    for (let i=0;i<n;i++) {
        let hi=0,lo=0;
        for (let w=1;w<=50 && i+w<=n;w++) {
            const v=values[i+w-1];
            if (v>0) hi=f(hi+v);
            if (v<0) lo=f(lo+v);
            if (w>=10 && w<=30) positive[w-10][i]=hi;
            if (w>=20) negative[w-20][i]=f(lo/w);
        }
    }
    // Group candidate windows by their central interval. Only the best
    // flank score for a given center and width can affect the result.
    for (let start=10;start<n-80;start++) {
        if ((start-10)%1024===0) {await yieldFrame();active.throwIfAborted();}
        const lo=Math.max(10,start-n+111),hi=Math.min(30,start);
        let best=0;
        for (let w=50;w>=20;w--) {
            const mid=negative[w-20][start];
            for (let flank=lo;flank<=hi;flank++) {
                const side=positive[flank-10];
                const mean=f(f(side[start-flank]+side[start+w])/(2*flank));
                best=Math.max(best,f(mean-mid));
            }
            const j=start+w-1-30;
            if (j>=0 && j<scores.length && best>scores[j]) scores[j]=best;
        }
        for (let j=Math.max(0,start-30);j<Math.min(scores.length,start-11);j++) {
            if (best>scores[j]) scores[j]=best;
        }
    }
    return scores;
}

function cohortExample(paired=false) {
    const lines=['donor\tgroup\tassembly\tchrom\tposition0\tcorrected'];
    const perGroup=paired?8:5;
    for (let d=0;d<perGroup*2;d++) {
        for (let i=0;i<460;i++) {
            const x=Math.abs(i-122), y=Math.abs(i-325);
            const shape=r=>r<14?-1.1:r<38?2.2:0;
            const value=shape(x)*(d<perGroup?0.4:1.1)+shape(y)*(d<perGroup?1:0.55)
                +0.22*Math.sin(1.43*i+d)+0.19*Math.cos(i*0.27+d/3);
            lines.push(['D'+((paired?d%perGroup:d)+1),d<perGroup?'A':'B','Synthetic','chrExample',1000+i,value.toFixed(4)].join('\t'));
        }
    }
    return lines.join('\n')+'\n';
}

// Adjacent profiles form a pair in lexical group order. Never match by upload order.
function orderPairs(donors,groups) {
    const cmp=(a,b)=>a<b?-1:a>b?1:0;
    donors.sort((a,b)=>cmp(a.id,b.id)||cmp(a.group,b.group));
    const seen=new Set();
    if (groups.length!==2 || donors.length<4 || donors.length>64)
        throw Error('Supply 2–32 donors measured in both groups.');
    for (let i=0;i<donors.length;i+=2) {
        const a=donors[i],b=donors[i+1];
        if (!b || a.id!==b.id || a.group!==groups[0] || b.group!==groups[1] || seen.has(a.id.toLowerCase()))
            throw Error('Each donor ID must occur once in both groups, with identical spelling. Check '+a.id+'.');
        seen.add(a.id.toLowerCase());
    }
}

function parseCohort(text,paired=false) {
    const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');
    if (lines.shift()!=='donor\tgroup\tassembly\tchrom\tposition0\tcorrected') throw Error('Check the header against the cohort template.');
    if (lines.length>64*2060) throw Error('The cohort exceeds 64 profiles or 2,060 rows per profile.');
    const records=new Map(), names=new Set();
    for (const [i,line] of lines.entries()) {
        const [id,group,...base]=line.split('\t');
        if (base.length!==4 || ![id,group].every(s=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s))) {
            throw Error('Check donor, group and tab-separated fields on row '+(i+2)+'.');
        }
        names.add(group);
        const key=paired?id+'\t'+group:id;
        if (!records.has(key)) records.set(key,{id,group,lines:[]});
        const item=records.get(key);
        if (item.group!==group) throw Error('Each donor must belong to only one group.');
        item.lines.push(base.join('\t'));
        if (records.size>64 || item.lines.length>2060) throw Error('Use up to 64 profiles and 2,060 bases per profile.');
    }
    const groups=[...names].sort(), donors=[];
    for (const key of [...records.keys()].sort()) {
        const {id,group,lines}=records.get(key);
        let region;
        try {region=parseFootprint('assembly\tchrom\tposition0\tcorrected\n'+lines.join('\n'));}
        catch {throw Error('Check the assembly, positions and corrected signal for '+id+'. Use 111–2,060 consecutive bases in order.');}
        const first=donors[0];
        if (first && (first.assembly!==region.assembly || first.chrom!==region.chrom ||
                first.start!==region.start || first.values.length!==region.values.length)) {
            throw Error('All donors need the same assembly, chromosome, start and end.');
        }
        donors.push({id,group,...region});
    }
    if (paired) orderPairs(donors,groups);
    else if (groups.length!==2 || groups.some(g=>donors.filter(d=>d.group===g).length<2)) {
        throw Error('Supply two groups with at least two independent donors each.');
    }
    return {groups,donors,paired};
}

function* donorAssignments(n,k,exact,paired=false) {
    if (paired && exact) {
        for (let mask=0;mask<2**k;mask++) {
            yield Array.from({length:k},(_,i)=>2*i+((mask>>>i)&1));
        }
        return;
    }
    if (exact) {
        const ids=Array.from({length:k},(_,i)=>i);
        while (true) {
            yield ids;
            let i=k-1;
            while (i>=0 && ids[i]===n-k+i) i--;
            if (i<0) return;
            ids[i]++;
            for (let j=i+1;j<k;j++) ids[j]=ids[j-1]+1;
        }
    }
    // Reproducible independent draws of a fixed-size subset by partial Fisher–Yates.
    let seed=20261216;
    const draw=()=>{
        let t=seed=(seed+0x6D2B79F5)>>>0;
        t=Math.imul(t^(t>>>15),t|1);
        t^=t+Math.imul(t^(t>>>7),t|61);
        return ((t^(t>>>14))>>>0)/4294967296;
    };
    const ids=Array.from({length:n},(_,i)=>i);
    for (let b=0;b<9999;b++) {
        if (paired) {
            yield Array.from({length:k},(_,i)=>2*i+Math.floor(2*draw()));
            continue;
        }
        for (let i=0;i<n;i++) ids[i]=i;
        for (let i=0;i<k;i++) {
            const j=i+Math.floor(draw()*(n-i));
            [ids[j],ids[i]]=[ids[i],ids[j]];
        }
        yield ids.slice(0,k);
    }
}

async function compareProfiles(cohort,active,pause,progress) {
    const {groups,donors}=cohort;
    const n=donors.length, width=donors[0].scores.length;
    const sizes=groups.map(g=>donors.filter(d=>d.group===g).length);
    const k=Math.min(...sizes), other=n-k;
    let combinations=cohort.paired?2**k:1;
    if (!cohort.paired) for (let i=1;i<=k;i++) combinations=combinations*(n-i+1)/i;
    const exact=combinations<=20000, draws=exact?Math.round(combinations):9999;
    const init=()=>new Float64Array(width);
    const means=[init(),init()], difference=init(), total=init(), observed=init(), subset=init();
    const p=init(), adjusted=init(), maxima=new Float64Array(draws);
    for (const d of donors) {
        const sum=means[groups.indexOf(d.group)];
        for (let j=0;j<width;j++) sum[j]+=d.scores[j];
    }
    let peak=0;
    for (let j=0;j<width;j++) {
        total[j]=means[0][j]+means[1][j];
        // All permutations have the same denominators. Compare unscaled
        // absolute contrasts and include numerical ties conservatively.
        observed[j]=Math.max(0,Math.abs(means[1][j]*sizes[0]-means[0][j]*sizes[1])
            -64*Number.EPSILON*n*total[j]);
        means[0][j]/=sizes[0];means[1][j]/=sizes[1];
        difference[j]=means[1][j]-means[0][j];
        if (Math.abs(difference[j])>Math.abs(difference[peak])) peak=j;
    }
    let b=0;
    const chunk=Math.max(8,Math.min(256,Math.floor(1200000/(width*k))));
    for (const ids of donorAssignments(n,k,exact,cohort.paired)) {
        if (b%chunk===0) {
            progress(b,draws);
            await pause();
            active.throwIfAborted();
        }
        subset.fill(0);
        for (const i of ids) {
            const scores=donors[i].scores;
            for (let j=0;j<width;j++) subset[j]+=scores[j];
        }
        let maximum=0;
        for (let j=0;j<width;j++) {
            const statistic=Math.abs(other*subset[j]-k*(total[j]-subset[j]));
            if (statistic>=observed[j]) p[j]++;
            maximum=Math.max(maximum,statistic);
        }
        maxima[b++]=maximum;
    }
    maxima.sort();
    const add=exact?0:1;
    for (let j=0;j<width;j++) {
        let lo=0,hi=b;
        while (lo<hi) {
            const mid=(lo+hi)>>>1;
            if (maxima[mid]<observed[j]) lo=mid+1;
            else hi=mid;
        }
        adjusted[j]=(b-lo+add)/(b+add);
        p[j]=(p[j]+add)/(b+add);
    }
    return {...cohort,sizes,means,difference,p,adjusted,peak,exact,draws};
}

async function differentialScores(input,active,pause,progress,paired=false) {
    const cohort=typeof input==='string'?parseCohort(input,paired):input;
    for (const [i,d] of cohort.donors.entries()) {
        active.throwIfAborted();
        progress('Scoring donors',i,cohort.donors.length);
        d.scores=await scoreFootprint(d.values,active,pause);
    }
    return compareProfiles(cohort,active,pause,(i,n)=>progress('Testing assignments',i,n));
}

module.exports = {
    cohortExample,
    differentialScores,
    donorAssignments,
    footprintExample,
    parseCohort,
    parseFootprint,
    scoreFootprint
};
