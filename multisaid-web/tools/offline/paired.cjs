'use strict';
// Reference calculations for offline validation only.
const pairedHeader='gene\tregion\tdonor\tcondition\tcells\trna_umi\tatac_insertions\trna_library\tatac_library';

function pairedExample() {
    const lines=[pairedHeader];
    for (let k=0;k<12;k++) for (let i=0;i<14;i++) {
        const group=i<9?'A':'B',x=(i*5+Math.floor(k/4)*4)%14;
        const counts=[5+x*2,35-x*2,(i*7+k)%13,(i*11+k)%21];
        lines.push(['Gene'+(1+Math.floor(k/4)),'Region'+(k+1),'D'+(i+1),group,100+i,
            5+x*3,counts[k%4],100000+i*50,50000+i*20].join('\t'));
    }
    return lines.join('\n')+'\n';
}

async function pairedCounts(text,task,pause) {
    const lines=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
    const extended=pairedHeader+'\trna_log_cpm\tatac_log_cpm';
    const supplied=lines[0]===extended;
    if (!supplied&&lines[0]!==pairedHeader) throw Error('Use the header and column order in the example TSV.');
    if (lines.length>100001) throw Error('Use up to 100,000 donor rows.');
    const pairs=new Map(),design=new Map(),rna=new Map(),atac=new Map(),blocks=new Map();
    const valid=/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,99}$/;
    for (let i=1;i<lines.length;i++) {
        if (i%1000===0) {await pause();task.throwIfAborted();}
        const row=lines[i].split('\t'),[gene,region,id,condition]=row;
        const fail=why=>{throw Error('Row '+(i+1)+' · '+why);};
        if (row.length!==(supplied?11:9)||!row.slice(0,4).every(v=>valid.test(v)))
            fail('Check the columns and identifiers.');
        const raw=row.slice(4,9),[cells,umi,cuts,rDepth,aDepth]=raw.map(Number);
        if (!raw.every(v=>/^\d+$/.test(v)&&Number.isSafeInteger(+v))||!cells||!rDepth||!aDepth||umi>rDepth||cuts>aDepth)
            fail('Use whole counts within library totals and positive cell and library sizes.');
        if (supplied&&![umi/rDepth,cuts/aDepth].every((v,k)=>row[9+k].trim()&&
            Math.abs(Number(row[9+k])-Math.log1p(v*1e6))<1e-10)) fail('Normalized values disagree with counts.');
        if (!design.has(id)) {
            if (design.size>=64) fail('Use up to 64 donors.');
            if (!blocks.has(condition)) blocks.set(condition,[]);
            blocks.get(condition).push(design.size);
            design.set(id,{id,condition,cells,rDepth,aDepth});
        }
        const donor=design.get(id);
        if (donor.condition!==condition||donor.cells!==cells||donor.rDepth!==rDepth||donor.aDepth!==aDepth)
            fail('The condition, paired cell count and library totals must agree within each donor.');
        for (const [seen,name,count,assay] of [[rna,gene,umi,'RNA'],[atac,region,cuts,'ATAC']]) {
            const key=name+'\t'+id;
            if (seen.has(key)&&seen.get(key)!==count) fail(assay+' count changed for the same donor and feature.');
            seen.set(key,count);
        }
        const key=gene+'\t'+region;
        if (!pairs.has(key)) {
            if (pairs.size>=2000) fail('Use up to 2,000 gene and region pairs.');
            pairs.set(key,{gene,region,values:new Map()});
        }
        const pair=pairs.get(key);
        if (pair.values.has(id)) fail('Duplicate donor for this gene and region.');
        pair.values.set(id,{umi,cuts});
    }
    if (design.size<8) throw Error('Supply at least eight independent donors.');
    if ([...blocks.values()].some(ids=>ids.length<2)) throw Error('Each condition needs at least two independent donors.');
    for (const pair of pairs.values()) if (pair.values.size!==design.size)
        throw Error(pair.gene+' · '+pair.region+' needs one observation per donor. Include measured zeros.');
    return {pairs:[...pairs.values()],donors:[...design.values()],blocks};
}

// PCG XSL RR 128/64 using NumPy PCG64(20261203) initial state.
async function pairedPermutations(blocks,n,task,pause) {
    let state=136644551520179322441460957214220966543n;
    const mask=(1n<<64n)-1n;
    function random() {
        state=BigInt.asUintN(128,state*47026247687942121848144207491837523525n+78088695783551449397188252822823702339n);
        const word=((state>>64n)^state)&mask,rot=state>>122n;
        return Number((((word>>rot)|(word<<(64n-rot)))&mask)>>11n);
    }
    const indices=new Uint8Array(n*9999),keys=new Float64Array(n);
    for (const group of [...blocks.keys()].sort()) {
        const ids=blocks.get(group);
        for (let row=0;row<9999;row++) {
            if (row%512===0) {await pause();task.throwIfAborted();}
            for (const i of ids) keys[i]=random();
            const order=ids.slice().sort((a,b)=>keys[a]-keys[b]);
            for (let i=0;i<ids.length;i++) indices[row*n+ids[i]]=order[i];
        }
    }
    return indices;
}

function pairedResiduals(values,blocks,omit=-1) {
    const result=new Float64Array(values.length);
    const ids=values.map((_,i)=>i).filter(i=>i!==omit).sort((i,j)=>values[i]-values[j]);
    for (let i=0;i<ids.length;) {
        let j=i+1;
        while (j<ids.length&&values[ids[j]]===values[ids[i]]) j++;
        for (let k=i;k<j;k++) result[ids[k]]=(i+j+1)/2;
        i=j;
    }
    let norm=0;
    for (const group of blocks.values()) {
        let sum=0,count=0;
        for (const i of group) if (i!==omit) {sum+=result[i];count++;}
        for (const i of group) if (i!==omit) {result[i]-=sum/count;norm+=result[i]**2;}
    }
    if (norm<1e-24) return null;
    norm=Math.sqrt(norm);
    for (const i of ids) result[i]/=norm;
    return result;
}

async function pairedAnalysis(text,task,pause,report) {
    return fitPaired(await pairedCounts(text,task,pause),task,pause,report);
}

async function fitPaired({pairs,donors,blocks},task,pause,report) {
    const n=donors.length,order=await pairedPermutations(blocks,n,task,pause);
    const rows=[],excluded=[];
    const dot=(a,b)=>{
        if (!a||!b) return null;
        const rho=a.reduce((s,x,i)=>s+x*b[i],0);
        // A numerically zero omission must never count as a stable direction.
        return Math.abs(rho)<=1e-12?0:Math.min(1,Math.max(-1,rho));
    };
    let last=performance.now();
    for (const [i,pair] of pairs.entries()) {
        if (!i||performance.now()-last>22) {
            report(i,pairs.length);await pause();task.throwIfAborted();last=performance.now();
        }
        const x=donors.map(d=>pair.values.get(d.id).cuts/d.aDepth);
        const y=donors.map(d=>pair.values.get(d.id).umi/d.rDepth);
        const a=pairedResiduals(x,blocks),b=pairedResiduals(y,blocks);
        const rho=dot(a,b);
        const insufficient=Math.min(x.filter(Boolean).length,y.filter(Boolean).length)<8;
        if (insufficient||rho===null) {
            excluded.push({...pair,reason:insufficient?'Fewer than eight positive donors in an assay':'Constant adjusted ranks'});
            continue;
        }
        let extreme=0;
        for (let r=0;r<order.length;r+=n) {
            let nullRho=0;
            for (let j=0;j<n;j++) nullRho+=a[j]*b[order[r+j]];
            if (Math.abs(nullRho)>=Math.abs(rho)-1e-12) extreme++;
        }
        const loo=donors.map((d,k)=>dot(pairedResiduals(x,blocks,k),pairedResiduals(y,blocks,k)));
        const valid=loo.filter(v=>v!==null);
        rows.push({...pair,x,y,rho,p:(extreme+1)/10000,loo,count:valid.length,
            min:valid.length?Math.min(...valid):null,max:valid.length?Math.max(...valid):null,
            stable:valid.length===n&&valid.every(v=>v*rho>0)});
    }
    rows.sort((a,b)=>a.p-b.p||Math.abs(b.rho)-Math.abs(a.rho));
    let q=1;
    for (let i=rows.length-1;i>=0;i--) rows[i].fdr=q=Math.min(q,rows[i].p*rows.length/(i+1));
    return {rows,excluded,donors,blocks};
}

async function pairedRerun(full,id,task,pause,report) {
    const omitted=full.donors.find(d=>d.id===id);
    if (!omitted) throw Error('Choose a donor from the current analysis.');
    const donors=full.donors.filter(d=>d!==omitted);
    if (donors.length<8) throw Error('At least eight donors must remain after omission.');
    if (full.blocks.get(omitted.condition).length<=2)
        throw Error('At least two donors must remain in each condition.');
    const blocks=new Map();
    donors.forEach(({condition},i)=>{
        if (!blocks.has(condition)) blocks.set(condition,[]);
        blocks.get(condition).push(i);
    });
    // Recheck every input pair, independent of the active plot and result filters.
    const original=[...full.rows,...full.excluded];
    const pairs=original.map(({gene,region,values})=>({gene,region,values}));
    const fit=await fitPaired({donors,blocks,pairs},task,pause,report);
    task.throwIfAborted();
    const key=r=>r.gene+'\t'+r.region;
    const index=new Map([...fit.rows,...fit.excluded].map(r=>[key(r),r]));
    const rows=original.map(before=>{
        const after=index.get(key(before));
        const delta=before.reason||after.reason?null:after.rho-before.rho;
        const change=after.reason?(before.reason?'Excluded in both':'No longer eligible'):
            before.reason?'Newly eligible':(before.fdr<.05)===(after.fdr<.05)?
                (after.fdr<.05?'Below in both':'Neither below'):after.fdr<.05?'Below only after':'Below only before';
        const crossed=delta!==null&&(before.fdr<.05)!==(after.fdr<.05);
        return {before,after,delta,change,crossed};
    });
    rows.sort((a,b)=>Number(b.crossed)-Number(a.crossed)||
        (b.delta===null?-1:Math.abs(b.delta))-(a.delta===null?-1:Math.abs(a.delta)));
    return {rows,omitted,fullSize:full.rows.length,keptSize:fit.rows.length,donors:donors.length};
}

function comparisonNumber(value,threshold=false) {
    if (value==null) return 'NA';
    const rounded=Number(value.toPrecision(5));
    if (threshold&&rounded===.05&&value!==.05) return value<.05?'<0.05':'>0.05';
    return String(rounded);
}

function pairedComparisonTSV(result,source,rows) {
    const lines=[['source','gene','region','omitted_donor','condition','donors_full','donors_remaining',
        'tested_full','tested_remaining','rho_full','rho_remaining','delta_rho','p_full','p_remaining',
        'fdr_full','fdr_remaining','fdr_0.05','excluded_full','excluded_remaining','permutations','seed']];
    for (const {before:a,after:b,delta,change} of rows) {
        lines.push([source,a.gene,a.region,result.omitted.id,result.omitted.condition,result.donors+1,
            result.donors,result.fullSize,result.keptSize,a.rho,b.rho,delta,a.p,b.p,a.fdr,b.fdr,change,
            a.reason,b.reason,9999,20261203]);
    }
    return lines.map(row=>row.map(x=>x??'NA').join('\t')).join('\n')+'\n';
}

module.exports = {
    comparisonNumber,
    pairedAnalysis,
    pairedComparisonTSV,
    pairedCounts,
    pairedExample,
    pairedPermutations,
    pairedRerun
};
