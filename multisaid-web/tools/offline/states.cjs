'use strict';
// Reference calculations for offline validation only.
function readStateModel(text) {
    const lines=text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
    const [s,m,prefix]=lines.shift().split('\t');
    const n=Number(s), marks=Number(m);
    if (!/^[1-9]\d?$/.test(s) || !/^[1-9]\d?$/.test(m) || n>40 || marks>64 ||
        !/^[A-Za-z]$/.test(prefix||'')) throw Error('Use a ChromHMM model with up to 40 states and 64 marks.');
    const initial=new Float64Array(n).fill(NaN);
    const transitions=new Float64Array(n*n).fill(NaN);
    const emissions=new Float64Array(n*marks*2).fill(NaN);
    const names=Array(marks).fill(null);
    function index(value,size,base) {
        const i=Number(value)-base;
        if (!/^\d+$/.test(value) || i<0 || i>=size) throw Error('Invalid state, mark or symbol in model.');
        return i;
    }
    for (const line of lines) {
        const [key,id,...fields]=line.split('\t');
        const row=index(id,n,1);
        const value=fields.pop();
        let matrix, pos;
        if (key==='probinit' && fields.length===0) {
            matrix=initial;pos=row;
        } else if (key==='transitionprobs' && fields.length===1) {
            matrix=transitions;pos=row*n+index(fields[0],n,1);
        } else if (key==='emissionprobs' && fields.length===3) {
            const col=index(fields[0],marks,0);
            const name=fields[1];
            if (!name.trim() || (names[col]!==null && names[col]!==name)) throw Error('Inconsistent mark names in model.');
            names[col]=name;
            matrix=emissions;pos=(row*marks+col)*2+index(fields[2],2,0);
        } else throw Error('Unrecognized model parameter.');
        if (!Number.isNaN(matrix[pos]) || !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ||
            !Number.isFinite(+value) || +value>1) throw Error('Repeated or invalid model probability.');
        matrix[pos]=+value;
    }
    for (const [matrix,width] of [[initial,n],[transitions,n],[emissions,2]]) {
        for (let i=0;i<matrix.length;i+=width) {
            let sum=0;
            for (let k=0;k<width;k++) sum+=matrix[i+k];
            if (!Number.isFinite(sum) || Math.abs(sum-1)>1e-8) throw Error('Missing or non-normalized model probabilities.');
        }
    }
    if (new Set(names).size!==marks) throw Error('Repeated mark name in model.');
    return {n,marks,prefix,names,initial,transitions,emissions};
}

const stateIdentifier=/^[A-Za-z0-9][A-Za-z0-9._:+-]{0,149}$/;
const stateLimit=model=>Math.min(2500000,Math.floor(800000000/model.n/model.n));

// BinarizeBed -peaks -e 1. Use a difference array so nested calls and
// repeated intervals do not require revisiting every overlapping base.
async function markCoverage(file,chrom,size,width,changes,task) {
    const limit=128*1024*1024;
    if (!file || !file.size || file.size>limit) throw Error('Supply a nonempty BED or narrowPeak file up to 128 MiB.');
    const signature=new Uint8Array(await file.slice(0,2).arrayBuffer());
    task.throwIfAborted();
    let stream=file.stream();
    if (signature[0]===31 && signature[1]===139) {
        if (typeof DecompressionStream==='undefined') throw Error('Unzip the peaks before opening them in this browser.');
        stream=stream.pipeThrough(new DecompressionStream('gzip'));
    } else if (/\.gz$/i.test(file.name)) throw Error('Invalid gzip header.');
    const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    const cancel=()=>reader.cancel().catch(()=>{});
    task.addEventListener('abort',cancel,{once:true});
    let partial='',line=0,bytes=0,rows=0,hits=0;
    function parse(raw) {
        line++;
        if (raw.length>65536) throw Error('Peak line too long at line '+line+'.');
        if (!raw.trim() || /^(?:#|(?:track|browser) )/.test(raw)) return;
        const [ref,a,b]=raw.split('\t',3);
        if (!ref || /\s/.test(ref) || !/^\d+$/.test(a) || !/^\d+$/.test(b) || +a>=+b || +b>2147483647)
            throw Error('Expected tab-separated BED coordinates on line '+line+'.');
        rows++;
        if (ref!==chrom) return;
        if (+b>size) throw Error('Peak on line '+line+' exceeds the supplied chromosome length.');
        hits++;
        changes[Math.floor(+a/width)]++;
        changes[Math.min(Math.ceil(+b/width),changes.length-1)]--;
    }
    try {
        while (true) {
            task.throwIfAborted();
            const {done,value}=await reader.read();
            task.throwIfAborted();
            if (done) break;
            bytes+=value.length;
            if (bytes>limit) throw Error('Uncompressed peaks exceed 128 MiB.');
            const lines=(partial+decoder.decode(value,{stream:true})).split(/\r?\n/);
            partial=lines.pop();
            if (partial.length>65536) throw Error('Peak line too long.');
            for (const row of lines) parse(row);
            await new Promise(resolve=>setTimeout(resolve,0));
        }
        parse(partial+decoder.decode());
        if (!rows) throw Error('No peak records in this file.');
        return hits;
    } finally {
        task.removeEventListener('abort',cancel);
        cancel();
    }
}

async function buildPeakBins(model,{sample,chrom,size,width,files,allowAbsent},task) {
    task.throwIfAborted();
    if (!stateIdentifier.test(sample) || !stateIdentifier.test(chrom)) throw Error('Enter a sample and chromosome without spaces.');
    if (!Number.isInteger(width) || width<1 || width>1000000 || !Number.isInteger(size) || size<width || size>2147483647)
        throw Error('Enter a whole chromosome length covering at least one bin.');
    const count=Math.floor(size/width),stride=model.marks*2;
    const header=new Blob([sample+'\t'+chrom+'\n'+model.names.join('\t')+'\n']);
    if (count>stateLimit(model) || header.size+stride*count>128*1024*1024)
        throw Error('Too many bins for this model or binary table. Check the bin size.');
    if (files.length!==model.marks || files.some(f=>!f)) throw Error('Choose one peak file for each model mark.');
    const rows=new Uint8Array(stride*count),changes=new Int32Array(count+1);
    const summary=[];
    for (let i=0;i<model.marks;i++) {
        task.throwIfAborted();
        const name=model.names[i];
        changes.fill(0);
        let hits;
        try { hits=await markCoverage(files[i],chrom,size,width,changes,task); }
        catch (error) {
            task.throwIfAborted();
            throw Error(name+' · '+error.message);
        }
        if (!hits && !allowAbsent)
            throw Error(name+' has no peaks on '+chrom+'. Check the chromosome name or confirm absence for missing marks.');
        let depth=0,present=0;
        for (let j=0;j<count;j++) {
            depth+=changes[j];
            const offset=j*stride+i*2;
            rows[offset]=depth>0?49:48;
            rows[offset+1]=i===model.marks-1?10:9;
            if (depth>0) present++;
        }
        summary.push({name,present,hits});
    }
    if (!summary.some(s=>s.hits)) throw Error('No file contains '+chrom+'. Check the exact chromosome name.');
    return {table:new Blob([header,rows]),summary,remainder:size%width};
}

async function readStateBins(file,model,task) {
    const {marks,n,names,emissions}=model;
    if (!file.size || file.size>128*1024*1024) throw Error('Use an uncompressed binary text table up to 128 MiB.');
    const maxBins=stateLimit(model);
    const codes=new Uint32Array(Math.min(maxBins,Math.ceil(file.size/(marks*2))));
    const patterns=new Map(), weights=[];
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let sample,chrom,partial='',line=0,length=0,missing=0;
    function add(row) {
        line++;
        if (line===1) {
            const pair=row.split('\t');
            if (pair.length!==2 || !pair.every(x=>stateIdentifier.test(x)))
                throw Error('Expected a sample and chromosome separated by a tab.');
            [sample,chrom]=pair;
        } else if (line===2) {
            if (row!==names.join('\t')) throw Error('Mark names and order must match the fitted model.');
        } else {
            if (length>=codes.length) throw Error('This chromosome exceeds '+maxBins.toLocaleString('en-US')+' bins for this model.');
            if (row.length!==marks*2-1) throw Error('Incorrect mark count on line '+line+'.');
            let code=patterns.get(row);
            if (code===undefined) {
                if (patterns.size>=100000) throw Error('More than 100,000 distinct observation patterns.');
                const factors=new Float64Array(n).fill(1);
                for (let j=0;j<marks;j++) {
                    const bit=row.charCodeAt(2*j)-48;
                    if (bit<0 || bit>2 || (j>0 && row[2*j-1]!=='\t')) throw Error('Use tab-separated 0, 1 or 2 on line '+line+'.');
                    if (bit!==2) for (let k=0;k<n;k++) factors[k]*=emissions[(k*marks+j)*2+bit];
                }
                code=weights.length;
                weights.push(factors);
                patterns.set(row,code);
            }
            if (row.includes('2')) missing++;
            codes[length++]=code;
        }
    }
    const chunk=512*1024;
    for (let i=0;i<file.size;i+=chunk) {
        task.throwIfAborted();
        const block=await file.slice(i,i+chunk).arrayBuffer();
        task.throwIfAborted();
        const lines=(partial+decoder.decode(block,{stream:true})).split(/\r?\n/);
        partial=lines.pop();
        if (partial.length>65536) throw Error('Line too long for a ChromHMM binary table.');
        for (const row of lines) add(row);
    }
    partial+=decoder.decode();
    if (partial) add(partial);
    if (!length) throw Error('No genomic bins in this file.');
    return {sample,chrom,codes:codes.subarray(0,length),weights,missing,
        patterns:model.training?Array.from(patterns.keys()):null};
}

// Checkpoints bound memory to one block of forward probabilities plus the output.
async function decodeStateBins(model,bins,task,pause,stats=null) {
    const {n,initial,transitions}=model;
    const {codes,weights}=bins;
    const size=codes.length, span=4096;
    const labels=stats?null:new Uint8Array(size), confidence=stats?null:new Float64Array(size);
    const occupancy=stats?new Float64Array(n*weights.length):null;
    const checkpoints=[],forward=new Float64Array(n*span),previous=new Float64Array(n);
    let beta=new Float64Array(n).fill(1),temp=new Float64Array(n);
    let checkpointTime=performance.now();
    function advance(begin,end,collect=false) {
        for (let i=begin;i<end;i++) {
            const at=(i-begin)*n, likelihood=weights[codes[i]];
            let sum=0;
            for (let j=0;j<n;j++) {
                let value=0;
                if (!i) value=initial[j];
                else for (let k=0;k<n;k++) value+=previous[k]*transitions[k*n+j];
                forward[at+j]=value*likelihood[j];
                sum+=forward[at+j];
            }
            if (!(sum>0)) throw Error('Zero likelihood at bin '+(i+1)+'. Check model and observations.');
            if (collect) stats.logLikelihood+=Math.log(sum);
            for (let j=0;j<n;j++) previous[j]=forward[at+j]/=sum;
        }
    }
    for (let start=0;start<size;start+=span) {
        task.throwIfAborted();
        checkpoints.push(previous.slice());
        advance(start,Math.min(start+span,size),Boolean(stats));
        if (performance.now()-checkpointTime>30) {await pause();checkpointTime=performance.now();}
    }
    for (let b=checkpoints.length-1;b>=0;b--) {
        task.throwIfAborted();
        const start=b*span, end=Math.min(start+span,size);
        previous.set(checkpoints[b]);
        advance(start,end);
        for (let i=end-1;i>=start;i--) {
            const at=(i-start)*n, likelihood=weights[codes[i]];
            let mode=0, best=-1, total=0;
            for (let j=0;j<n;j++) {
                const v=forward[at+j]*beta[j];
                total+=v;
                if (v>best) {best=v;mode=j;}
            }
            if (!(total>0)) throw Error('Cannot normalize the posterior for bin '+(i+1)+'.');
            if (stats) {
                for (let j=0;j<n;j++) {
                    const gamma=forward[at+j]*beta[j]/total;
                    occupancy[codes[i]*n+j]+=gamma;
                    if (!i) stats.initial[j]+=gamma;
                }
            } else {
                labels[i]=mode+1;
                confidence[i]=best/total;
            }
            if (!i) break;
            let sum=0;
            for (let j=0;j<n;j++) {
                let v=0;
                for (let k=0;k<n;k++) v+=transitions[j*n+k]*likelihood[k]*beta[k];
                sum+=v;
                temp[j]=v;
            }
            if (!(sum>0)) throw Error('Cannot normalize the backward pass.');
            if (stats) {
                // The previous alpha comes from the checkpoint at a block boundary.
                const prior=at?forward:checkpoints[b],offset=at?at-n:0;
                let denom=0;
                for (let j=0;j<n;j++) denom+=prior[offset+j]*temp[j];
                if (!(denom>0)) throw Error('Could not normalize the expected transitions.');
                for (let j=0;j<n;j++) {
                    const factor=prior[offset+j]/denom;
                    for (let k=0;k<n;k++)
                        stats.transitions[j*n+k]+=factor*transitions[j*n+k]*likelihood[k]*beta[k];
                }
            }
            for (let j=0;j<n;j++) temp[j]/=sum;
            const swap=beta;beta=temp;temp=swap;
        }
        if (performance.now()-checkpointTime>30) {await pause();checkpointTime=performance.now();}
    }
    task.throwIfAborted();
    if (stats) {
        for (let p=0;p<bins.patterns.length;p++) {
            for (let m=0;m<model.marks;m++) {
                const bit=Number(bins.patterns[p][2*m]);
                if (bit===2) continue;
                for (let j=0;j<n;j++) stats.emissions[(j*model.marks+m)*2+bit]+=occupancy[p*n+j];
            }
        }
        return;
    }
    const boundaries=new Uint32Array(size+1);
    let segments=1;
    for (let i=1;i<size;i++) if (labels[i]!==labels[i-1]) boundaries[segments++]=i;
    boundaries[segments]=size;
    return {labels,confidence,boundaries:boundaries.subarray(0,segments+1)};
}

// Independent Bernoulli emissions and batch Baum-Welch across complete chromosomes.
function stateWeights(model,sequence) {
    const {n,marks,emissions}=model;
    for (const [p,row] of sequence.patterns.entries()) {
        const w=sequence.weights[p].fill(1);
        for (let m=0;m<marks;m++) {
            const bit=Number(row[2*m]);
            if (bit!==2) for (let j=0;j<n;j++) w[j]*=emissions[(j*marks+m)*2+bit];
        }
    }
}

function stateModelText(model,trace) {
    const {n,marks,prefix,names,initial,transitions,emissions}=model;
    const lines=[[n,marks,prefix,trace.at(-1),trace.length-1]];
    for (let i=0;i<n;i++) lines.push(['probinit',i+1,initial[i]]);
    for (let i=0;i<n;i++) for (let j=0;j<n;j++) lines.push(['transitionprobs',i+1,j+1,transitions[i*n+j]]);
    for (let i=0;i<n;i++) for (let m=0;m<marks;m++) for (let b=0;b<=1;b++)
        lines.push(['emissionprobs',i+1,m,names[m],b,emissions[(i*marks+m)*2+b]]);
    return lines.map(row=>row.join('\t')).join('\n')+'\n';
}

function initializeStates(model,sequences) {
    const {n,marks}=model;
    const counts=new Map(),observed=new Set();
    for (const seq of sequences) {
        const frequencies=new Uint32Array(seq.patterns.length);
        for (const p of seq.codes) frequencies[p]++;
        for (const [i,row] of seq.patterns.entries()) {
            for (let m=0;m<marks;m++) if (row[2*m]!=='2') observed.add(m);
            if (/[01]/.test(row)) counts.set(row,(counts.get(row)||0)+frequencies[i]);
        }
    }
    if (observed.size!==marks) throw Error('Each mark needs observed bins. Remove completely unmeasured marks.');
    const seeds=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||(a<b?-1:1));
    if (seeds.length<n) throw Error('Choose fewer states. Only '+seeds.length+' distinct patterns contain measurements.');
    for (let j=0;j<n;j++) {
        model.initial[j]=1/n;
        for (let k=0;k<n;k++) model.transitions[j*n+k]=j===k?0.9:0.1/(n-1);
        for (let m=0;m<marks;m++) {
            const prob=[0.1,0.9,0.5][Number(seeds[j][2*m])];
            model.emissions[(j*marks+m)*2]=1-prob;
            model.emissions[(j*marks+m)*2+1]=prob;
        }
    }
}

function updateStateModel(model,stats) {
    for (const [key,width] of [['initial',model.n],['transitions',model.n],['emissions',2]]) {
        const values=model[key],counts=stats[key];
        for (let i=0;i<values.length;i+=width) {
            let total=0;
            for (let j=0;j<width;j++) total+=counts[i+j];
            if (!total) continue;
            for (let j=0;j<width;j++) values[i+j]=(counts[i+j]+1e-12)/(total+width*1e-12);
        }
    }
}

// Read each mark once. Keep chromosome boundaries separate throughout binning and fitting.
async function peakTrainingTables({sample,sizes,names,files,allowAbsent},width,n,iterations,task,report,sampleCount=1) {
    task.throwIfAborted();
    if (!stateIdentifier.test(sample)) throw Error('Enter a sample name without spaces.');
    if (!sizes?.size||sizes.size>65536) throw Error('Choose a chromosome sizes file up to 64 KiB.');
    if (!names.length||names.length>24||new Set(names).size!==names.length||!names.every(x=>stateIdentifier.test(x)))
        throw Error('Enter 1–24 unique mark names starting with a letter or number.');
    if (files.length!==names.length||files.some(f=>!f)) throw Error('Choose one peak file for each mark.');
    if (!Number.isInteger(width)||width<1||width>1000000||!Number.isInteger(n)||n<2||n>12||
        !Number.isInteger(iterations)||iterations<1||iterations>100) throw Error('Check bin size, states and iterations.');
    const chromosomes=new Map(),stride=names.length*2;
    let total=0;
    const lines=(await sizes.text()).split(/\r?\n/);
    task.throwIfAborted();
    for (const line of lines) {
        if (!line.trim()||line.startsWith('#')) continue;
        const fields=line.split('\t'),[chrom,length]=fields,size=+length;
        if (fields.length!==2||!stateIdentifier.test(chrom)||!/^\d+$/.test(length)||size<width||size>2147483647)
            throw Error('Use two tab-separated columns, chromosome and length in bp, with at least one complete bin.');
        if (chromosomes.has(chrom)) throw Error('Duplicate chromosome in sizes file. Check '+chrom+'.');
        const count=Math.floor(size/width);
        total+=count;
        const bins=total*sampleCount;
        if ((chromosomes.size+1)*sampleCount>64||count>stateLimit({n})||bins>16000000||bins*stride>128*1024**2||
            bins*n*n*(iterations+1)>6000000000)
            throw Error('Training limit exceeded. Use at most 64 sample and chromosome combinations. Try larger bins, fewer states or fewer iterations.');
        chromosomes.set(chrom,{size,count,remainder:size%width,summary:[]});
    }
    if (!total) throw Error('No chromosomes in the sizes file.');
    const changes=new Int32Array(total+chromosomes.size);
    let offset=0;
    for (const entry of chromosomes.values()) {
        entry.rows=new Uint8Array(entry.count*stride);
        entry.offset=offset;offset+=entry.count+1;
    }
    for (const [i,file] of files.entries()) {
        task.throwIfAborted();
        const name=names[i];
        report(name);
        changes.fill(0);
        try {
            if (/\.gz$/i.test(file.name)) {
                const magic=new Uint8Array(await file.slice(0,2).arrayBuffer());
                if (magic[0]!==31||magic[1]!==139) throw Error('Invalid gzip header.');
            }
            await stateBedLines(file,task,(chrom,a,b,label,line)=>{
                const entry=chromosomes.get(chrom);
                if (!entry) throw Error('Missing length for '+chrom+' at line '+line+'.');
                if (b>entry.size) throw Error('Peak exceeds '+chrom+' length at line '+line+'.');
                changes[entry.offset+Math.floor(a/width)]++;
                changes[entry.offset+Math.min(entry.count,Math.ceil(b/width))]--;
            });
        } catch (error) {task.throwIfAborted();throw Error(name+' · '+error.message);}
        let covered=0;
        for (const [chrom,entry] of chromosomes) {
            const {rows,count,offset}=entry;
            let depth=0,present=0;
            for (let j=0;j<count;j++) {
                if (j%262144===0) {
                    await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();
                }
                depth+=changes[offset+j];
                rows[j*stride+2*i]=depth>0?49:48;
                rows[j*stride+2*i+1]=i===names.length-1?10:9;
                if (depth>0) present++;
            }
            if (!present&&!allowAbsent) throw Error(name+' has no complete bins with peaks on '+chrom+'. Check names or confirm absence.');
            entry.summary.push({name,present});
            covered+=present;
        }
        if (!covered) throw Error(name+' has no peaks in complete bins across the supplied chromosomes.');
    }
    for (const [chrom,entry] of chromosomes) {
        entry.table=new Blob([sample+'\t'+chrom+'\n'+names.join('\t')+'\n',entry.rows]);
        delete entry.rows;
    }
    return chromosomes;
}

// All samples share one chromosome axis and mark order. Keep each BED in its assigned slot.
async function preparePeakSamples({samples,names,sizes,allowAbsent},width,n,iterations,task,report) {
    task.throwIfAborted();
    if (!samples.length||samples.length>64) throw Error('Use 1–64 samples.');
    const ids=new Set();
    for (const [i,{sample,files}] of samples.entries()) {
        if (!stateIdentifier.test(sample)||ids.has(sample))
            throw Error('Enter a unique sample name without spaces for sample '+(i+1)+'.');
        ids.add(sample);
        if (files.length!==names.length||files.some(f=>!f))
            throw Error(sample+' needs one peak file for each mark.');
    }
    // A chromosome name alone is ambiguous in a joint model. Group by sample first.
    const generated=new Map();
    for (const {sample,files} of samples) {
        task.throwIfAborted();
        try {
            const entries=await peakTrainingTables({sample,sizes,names,files,allowAbsent},width,n,iterations,
                task,name=>report(sample+' · '+name),samples.length);
            generated.set(sample,entries);
        } catch (error) {
            task.throwIfAborted();
            throw Error(sample+' · '+error.message);
        }
    }
    return generated;
}

function jointPeakExample() {
    const samples=['SampleA','SampleB','SampleC'].map((sample,i)=>{
        const files=[0,1].map(k=>{
            const rows=[];
            for (const [j,chrom] of ['chrExample','chrSecond'].entries()) {
                const offset=200*(i*12+j*23+k*8);
                rows.push([chrom,offset+1,offset+3975],[chrom,25750+offset,28200+offset]);
            }
            return new Blob([rows.map(row=>row.join('\t')).join('\n')+'\n']);
        });
        return {sample,files};
    });
    return {samples,names:['MarkA','MarkB'],sizes:new Blob(['chrExample\t48015\nchrSecond\t48000\n'])};
}

// Each sample/chromosome is an independent sequence with shared model parameters.
function matchedStateSamples(sequences,marks) {
    const samples=new Map(),lengths=new Map();
    for (const seq of sequences) {
        const {sample,chrom,codes}=seq;
        if (!samples.has(sample)) samples.set(sample,new Map());
        const byChrom=samples.get(sample);
        if (byChrom.has(chrom)) throw Error('Duplicate chromosome for '+sample+'.');
        if (lengths.has(chrom)&&lengths.get(chrom)!==codes.length)
            throw Error('Bin counts differ for '+chrom+'. Check the assembly, bin width and chromosome extent.');
        byChrom.set(chrom,seq);
        lengths.set(chrom,codes.length);
    }
    if (samples.size<2) throw Error('Joint fitting requires at least two sample names on line 1.');
    for (const [sample,byChrom] of samples) {
        if (byChrom.size!==lengths.size) throw Error('Include the same chromosomes for every sample. Check '+sample+'.');
        const seen=new Set();
        for (const seq of byChrom.values()) {
            for (const row of seq.patterns) {
                for (let m=0;m<marks;m++) if (row[2*m]!=='2') seen.add(m);
            }
        }
        if (seen.size!==marks) throw Error('Each mark needs measured bins in '+sample+'.');
    }
    return samples;
}

async function compareJointStates(fit,left,right,active,pause) {
    const {model,samples}=fit,n=model.n;
    if (left===right||!samples.has(left)||!samples.has(right)) throw Error('Choose two different samples from this fit.');
    const totals={counts:new Uint32Array(n*n),measured:0,same:0,omitted:0};
    const rows=[];
    for (const [chrom,a] of samples.get(left)) {
        const b=samples.get(right).get(chrom);
        const counts=new Uint32Array(n*n);
        let measured=0,same=0;
        for (const seq of [a,b]) {
            active.throwIfAborted();
            // Keep one byte per bin for repeated comparisons. Zero marks incomplete observations.
            if (!seq.measuredLabels) {
                const {labels}=await decodeStateBins(model,seq,active,pause);
                const missing=seq.patterns.map(row=>row.includes('2'));
                for (let i=0;i<labels.length;i++) if (missing[seq.codes[i]]) labels[i]=0;
                seq.measuredLabels=labels;
            }
        }
        for (let i=0;i<a.codes.length;i++) {
            if (i%262144===0) {await pause();active.throwIfAborted();}
            const x=a.measuredLabels[i],y=b.measuredLabels[i];
            if (!x||!y) continue;
            counts[(x-1)*n+y-1]++;
            measured++;
            if (x===y) same++;
        }
        const omitted=a.codes.length-measured;
        for (let i=0;i<counts.length;i++) totals.counts[i]+=counts[i];
        totals.measured+=measured;totals.same+=same;totals.omitted+=omitted;
        rows.push({chrom,counts,measured,same,omitted});
    }
    return {left,right,rows,totals};
}

function jointStateText(fit,pair) {
    const {source,build,bin,model:{n,prefix}}=fit;
    const lines=[['source','assembly','bin_bp','sample_a','sample_b','chrom','state_a','state_b','bins','bp',
        'comparable_bins_on_chrom','excluded_bins_on_chrom']];
    for (const row of pair.rows) {
        for (let i=0;i<n;i++) for (let j=0;j<n;j++) {
            const count=row.counts[i*n+j];
            lines.push([source,build,bin,pair.left,pair.right,row.chrom,prefix+(i+1),prefix+(j+1),
                count,count*bin,row.measured,row.omitted]);
        }
    }
    return lines.map(r=>r.join('\t')).join('\n')+'\n';
}

function jointExample() {
    const first=stateExample().observations.trimEnd().split('\n');
    const observations=first.slice(2);
    return ['SampleA','SampleB','SampleC'].flatMap((sample,i)=>['chrExample','chrSecond'].map((chrom,j)=>{
        const rows=observations.map((_,k)=>{
            const shifted=(k+i*8+j*23)%observations.length;
            return observations[j?observations.length-1-shifted:shifted];
        });
        return [sample+'\t'+chrom,first[1],...rows].join('\n')+'\n';
    }));
}


async function fitStateModel(files,n,limit,bin,task,pause,report,joint=false) {
    if (!Number.isInteger(n)||n<2||n>12||!Number.isInteger(limit)||limit<1||limit>100)
        throw Error('Use 2–12 states and 1–100 training iterations.');
    if (!files.length||files.length>64||files.reduce((s,f)=>s+f.size,0)>128*1024*1024)
        throw Error('Select 1–64 chromosome tables up to 128 MiB combined.');
    const first=await files[0].slice(0,65536).text();
    task.throwIfAborted();
    const names=first.split(/\r?\n/,3)[1]?.split('\t')||[],marks=names.length;
    if (!marks||marks>24||new Set(names).size!==marks||!names.every(s=>stateIdentifier.test(s)))
        throw Error('Use 1–24 unique mark names on line 2. Begin each with a letter or number.');
    const model={n,marks,names,prefix:'E',training:true,initial:new Float64Array(n),
        transitions:new Float64Array(n*n),emissions:new Float64Array(n*marks*2).fill(0.5)};
    const sequences=[];
    let size=0,patterns=0;
    for (const file of files) {
        const seq=await readStateBins(file,model,task);
        if (!joint&&sequences.length&&seq.sample!==sequences[0].sample) throw Error('Use one sample per fit or choose Fit samples jointly.');
        if (!joint&&sequences.some(s=>s.chrom===seq.chrom)) throw Error('Duplicate chromosome. Use one complete table per chromosome.');
        if (seq.codes.length*bin>2147483647) throw Error('Check chromosome length and bin size.');
        size+=seq.codes.length;patterns+=seq.patterns.length;
        if (size>16000000||patterns>150000||size*n*n*(limit+1)>6000000000)
            throw Error('Training limit exceeded. Use fewer iterations, states or complete chromosomes.');
        if (joint) seq.table=file;
        sequences.push(seq);
    }
    if (size===sequences.length) throw Error('Include adjacent bins to learn transitions.');
    sequences.sort((a,b)=>a.sample!==b.sample?(a.sample<b.sample?-1:1):a.chrom<b.chrom?-1:a.chrom===b.chrom?0:1);
    const samples=joint?matchedStateSamples(sequences,marks):null;
    initializeStates(model,sequences);
    const trace=[];
    for (let step=0;step<=limit;step++) {
        task.throwIfAborted();
        report(step,limit);
        await pause();
        const stats={logLikelihood:0,initial:new Float64Array(n),transitions:new Float64Array(n*n),
            emissions:new Float64Array(n*marks*2)};
        for (const seq of sequences) {
            stateWeights(model,seq);
            await decodeStateBins(model,seq,task,pause,stats);
        }
        task.throwIfAborted();
        const gain=step?(stats.logLikelihood-trace.at(-1))/size:Infinity;
        if (!Number.isFinite(stats.logLikelihood)||gain < -1e-8) throw Error('The fit became unstable. Try fewer states.');
        trace.push(stats.logLikelihood);
        if (step===limit||gain<1e-7) return {model,sequences,samples,trace,size,converged:gain<1e-7};
        updateStateModel(model,stats);
    }
}

function stateExample() {
    const model=['3\t2\tE\t-120.0\t10'];
    const markNames=['MarkA','MarkB'];
    const emission=[[0.04,0.03],[0.91,0.08],[0.72,0.93]];
    for (let j=1;j<=3;j++) model.push(['probinit',j,[0.8,0.12,0.08][j-1]].join('\t'));
    for (let j=1;j<=3;j++) for (let k=1;k<=3;k++)
        model.push(['transitionprobs',j,k,j===k?'0.9':'0.05'].join('\t'));
    for (let j=1;j<=3;j++) for (let m=0;m<2;m++) for (let v=0;v<=1;v++)
        model.push(['emissionprobs',j,m,markNames[m],v,v?emission[j-1][m]:1-emission[j-1][m]].join('\t'));
    const bins=['Demo\tchrExample',markNames.join('\t')];
    const patterns=['0\t0','1\t0','1\t1','0\t1','2\t1','2\t2'];
    for (let i=0;i<240;i++) {
        const k=[0,1,2,3,0,2,1,0,1,2,0,3,2,0,1,0,2,1,0,1,2,0,2,0][Math.floor(i/10)];
        bins.push(patterns[i%47===0?5:i%23===0?4:k]);
    }
    return {model:model.join('\n')+'\n',observations:bins.join('\n')+'\n'};
}

// Compare partitions by their bin memberships. State names are local to each model.
function stateAgreement(counts,m,n) {
    const rows=Array(m).fill(0),cols=Array(n).fill(0);
    let total=0;
    counts.forEach((v,i)=>{rows[Math.floor(i/n)]+=v;cols[i%n]+=v;total+=v;});
    // The cross-products of pair counts exceed the safe integer range for whole genomes.
    const pairs=list=>list.reduce((sum,c)=>sum+BigInt(c)*BigInt(c-1)/2n,0n);
    const size=pairs([total]),a=pairs(rows),b=pairs(cols),den=(a+b)*size-2n*a*b;
    const ari=den===0n?null:Number(2n*(pairs(counts)*size-a*b))/Number(den);
    return {counts,rows,cols,total,ari};
}

async function stateBedLines(file,task,visit) {
    if (!file.size||file.size>128*1024**2) throw Error('Use nonempty BED files up to 128 MiB each.');
    const signature=new Uint8Array(await file.slice(0,2).arrayBuffer());
    task.throwIfAborted();
    let stream=file.stream();
    if (signature[0]===31&&signature[1]===139) {
        if (typeof DecompressionStream==='undefined') throw Error('Unzip the BED files first.');
        stream=stream.pipeThrough(new DecompressionStream('gzip'));
    }
    const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    const cancel=()=>reader.cancel().catch(()=>{});
    task.addEventListener('abort',cancel,{once:true});
    let tail='',bytes=0,i=0,rows=0,next=0;
    function consume(s) {
        i++;
        if (s.length>65536) throw Error('BED line too long.');
        if (!s.trim()||/^(?:#|(?:track|browser) )/.test(s)) return;
        const [chrom,a,b,label]=s.split('\t',4);
        if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(chrom)||!/^\d+$/.test(a)||!/^\d+$/.test(b)||
            +a>=+b||+b>2147483647) throw Error('Check BED coordinates at line '+i+'.');
        visit(chrom,+a,+b,label,i);rows++;
    }
    try {
        while (true) {
            task.throwIfAborted();
            const {done,value}=await reader.read();
            task.throwIfAborted();
            if (done) break;
            bytes+=value.length;
            if (bytes>128*1024**2) throw Error('Uncompressed BED exceeds 128 MiB.');
            const lines=(tail+decoder.decode(value,{stream:true})).split(/\r?\n/);
            tail=lines.pop();
            if (tail.length>65536) throw Error('BED line too long.');
            for (const s of lines) consume(s);
            if (bytes>=next) {
                await new Promise(resolve=>setTimeout(resolve,0));
                next=bytes+256*1024;
            }
        }
        consume(tail+decoder.decode());
        if (!rows) throw Error('No BED records in a selected file.');
    } finally {task.removeEventListener('abort',cancel);cancel();}
}

async function stateAxis(files,width,name,task) {
    const tracks=new Map(),states=new Set();
    let segments=0;
    for (const file of files) {
        await stateBedLines(file,task,(chrom,start,end,state,line)=>{
            if (!/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,79}$/.test(state||''))
                throw Error('Check the fourth BED column in '+name+' at line '+line+'.');
            if (start%width||end%width)
                throw Error(name+' has a segment off the '+width+' bp grid at line '+line+'.');
            if (!tracks.has(chrom)) tracks.set(chrom,{ends:[],labels:[],end:0});
            const t=tracks.get(chrom);
            if (start!==t.end) throw Error(name+' needs continuous, ordered segments from zero on '+chrom+' at line '+line+'.');
            states.add(state);
            if (++segments>1000000||tracks.size>64||states.size>40)
                throw Error('Each model supports up to 1 million segments, 64 chromosomes and 40 states.');
            t.end=end;t.ends.push(end);t.labels.push(state);
        });
    }
    const labels=[...states].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})||(a<b?-1:1));
    return {tracks,labels,index:new Map(labels.map((s,i)=>[s,i]))};
}

async function compareStateMaps({first,second,peaks,a,b,build,example=false},task,update) {
    if (!build||!first.length||!second.length) throw Error('Choose both segmentations and their shared assembly.');
    if (![a,b].every(x=>Number.isInteger(x)&&x>=1&&x<=1000000)||Math.max(a,b)%Math.min(a,b))
        throw Error('Use bin widths from 1 to 1,000,000 bp. The larger must be a multiple of the smaller.');
    if ([first,second,peaks].some(f=>f.length>64)||[...first,...second,...peaks].reduce((t,f)=>t+f.size,0)>256*1024**2)
        throw Error('Choose up to 64 files per input and 256 MiB combined.');
    const step=Math.min(a,b),wide=Math.max(a,b);
    update('Reading model A…');
    const left=await stateAxis(first,a,'Model A',task);
    update('Reading model B…');
    const right=await stateAxis(second,b,'Model B',task);
    const m=left.labels.length,n=right.labels.length;
    const tracks=new Map();
    let total=0,skipped=0,outside=0;
    if (left.tracks.size!==right.tracks.size) throw Error('Both models need the same chromosomes.');
    for (const [chrom,t] of left.tracks) {
        const u=right.tracks.get(chrom);
        if (!u) throw Error('Model B is missing '+chrom+'.');
        const full=Math.max(t.end,u.end),end=Math.min(t.end,u.end);
        if (Math.floor(full/wide)*wide!==end)
            throw Error('Model spans disagree on '+chrom+'. Use full chromosomes from the same assembly.');
        const size=end/step;
        total+=size;skipped+=(full-end)/step;
        if (total>32000000) throw Error('Choose up to 32 million shared bins.');
        tracks.set(chrom,{end,size,gap:(full-end)/step,mask:peaks.length?new Int32Array(size+1):null});
    }
    if (peaks.length) {
        update('Checking peak coverage…');
        let seen=0;
        for (const file of peaks) {
            let hits=0;
            await stateBedLines(file,task,(chrom,start,end)=>{
                if (++seen>5000000) throw Error('Choose up to 5 million peak intervals.');
                const t=tracks.get(chrom);
                if (!t||start>=t.end) {outside++;return;}
                t.mask[Math.floor(start/step)]++;
                t.mask[Math.min(t.size,Math.ceil(end/step))]--;
                hits++;
            });
            if (!hits) throw Error('One peak file has no overlap with the compared chromosomes. Check the assembly and names.');
        }
    }
    const scopes=[],sum=Array(m*n).fill(0),marked=Array(m*n).fill(0);
    function finish(chrom,gap,counts,hit) {
        const group={chrom,gap,all:stateAgreement(counts,m,n)};
        if (peaks.length) {
            group.peak=stateAgreement(hit,m,n);
            group.other=stateAgreement(counts.map((x,k)=>x-hit[k]),m,n);
        }
        return group;
    }
    for (const [chrom,t] of tracks) {
        update('Comparing '+chrom+'…');
        const x=left.tracks.get(chrom),y=right.tracks.get(chrom);
        const counts=Array(m*n).fill(0),hit=Array(m*n).fill(0);
        let i=0,j=0,k=0,depth=0,next=0;
        while (k<t.size) {
            if (k>=next) {
                await new Promise(resolve=>setTimeout(resolve,0));
                task.throwIfAborted();next=k+100000;
            }
            const stop=Math.min(x.ends[i],y.ends[j])/step;
            const id=left.index.get(x.labels[i])*n+right.index.get(y.labels[j]);
            counts[id]+=stop-k;
            if (t.mask) {
                for (;k<stop;k++) {
                    depth+=t.mask[k];
                    if (depth>0) hit[id]++;
                }
            } else k=stop;
            if (x.ends[i]===stop*step) i++;
            if (y.ends[j]===stop*step) j++;
        }
        t.mask=null;
        for (let p=0;p<m*n;p++) {sum[p]+=counts[p];marked[p]+=hit[p];}
        scopes.push(finish(chrom,t.gap,counts,hit));
    }
    scopes.unshift(finish(null,skipped,sum,marked));
    return {a,b,step,build,source:example?'synthetic':'local',outside,scopes,left:left.labels,right:right.labels};
}

function stateMapExample() {
    const bed=s=>new Blob([s.trim().replaceAll(' ','\t')+'\n']);
    return {a:200,b:400,build:'Synthetic',example:true,first:[bed(
        'chr1 0 2400 E1\nchr1 2400 3000 E2\nchr1 3000 3600 E3\nchr1 3600 4200 E1\n'+
        'chr2 0 2000 E1\nchr2 2000 2400 E3\nchr2 2400 2800 E2\nchr2 2800 4000 E1')],
        second:[bed('chr1 0 2400 E3\nchr1 2400 3200 E1\nchr1 3200 3600 E2\nchr1 3600 4000 E3\n'+
            'chr2 0 2000 E3\nchr2 2000 2800 E1\nchr2 2800 4000 E3')],
        peaks:[bed('chr1 2401 3510\nchr1 2600 2800\nchr2 2000 2800')]};
}

async function exportStateAgreement(data,cells,task) {
    const header=['source','assembly','model_a_bp','model_b_bp','unit_bp','scope','chromosome','excluded_end_bins',
        'subset','bins','adjusted_rand'];
    if (cells) header.push('state_a','state_b','shared_bins','row_bins','fraction_of_a','column_bins','fraction_of_b');
    const parts=[header.join('\t')+'\n'];
    for (const s of data.scopes) {
        await new Promise(resolve=>setTimeout(resolve,0));
        task.throwIfAborted();
        const lines=[];
        for (const subset of ['all','peak','other']) {
            const t=s[subset];
            if (!t) continue;
            const prefix=[data.source,data.build,data.a,data.b,data.step,s.chrom?'chromosome':'combined',s.chrom??'NA',
                s.gap,subset,t.total,t.ari??'NA'];
            if (!cells) lines.push(prefix.join('\t'));
            else t.counts.forEach((count,k)=>{
                const i=Math.floor(k/data.right.length),j=k%data.right.length;
                const a=t.rows[i],b=t.cols[j];
                lines.push([...prefix,data.left[i],data.right[j],count,a,a?count/a:'NA',b,b?count/b:'NA'].join('\t'));
            });
        }
        parts.push(lines.join('\n')+'\n');
    }
    return new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'});
}

module.exports = {
    buildPeakBins,
    compareJointStates,
    compareStateMaps,
    decodeStateBins,
    exportStateAgreement,
    fitStateModel,
    jointExample,
    jointPeakExample,
    jointStateText,
    peakTrainingTables,
    preparePeakSamples,
    readStateBins,
    readStateModel,
    stateAgreement,
    stateExample,
    stateMapExample,
    stateModelText
};
