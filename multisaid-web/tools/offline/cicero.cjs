'use strict';
// Reference calculations for offline validation only.
async function fitCiceroWindow(peaks, count, penalty, pause) {
    const n=peaks.length;
    const matrix=size=>Array.from({length:size},()=>new Float64Array(size));
    const s=matrix(n),rho=matrix(n),w=matrix(n);
    const centered=peaks.map(p=>{
        const row=new Float64Array(count);
        let sum=0;
        for (let j=0;j<p.data.length;j+=2) {
            row[p.data[j]]=p.data[j+1];
            sum+=p.data[j+1];
        }
        const mean=sum/count;
        for (let k=0;k<count;k++) row[k]-=mean;
        return row;
    });
    for (let i=0;i<n;i++) {
        if (pause && i%8===0) await pause();
        for (let j=0;j<=i;j++) {
            let v=0;
            for (let k=0;k<count;k++) v+=centered[i][k]*centered[j][k];
            s[i][j]=s[j][i]=v/(count-1)+(i===j?0.0001:0);
            const dist=Math.abs(peaks[i].mid-peaks[j].mid);
            rho[i][j]=rho[j][i]=dist<=1000?0:penalty*(1-Math.pow(1000/dist,0.75));
        }
        w[i][i]=s[i][i];
    }
    // Disconnected covariance blocks have exact zero cross-block scores.
    const unseen=new Set(peaks.keys());
    while (unseen.size) {
        const ids=[unseen.values().next().value];
        unseen.delete(ids[0]);
        for (const i of ids) for (const j of unseen) {
            if (Math.abs(s[i][j])>rho[i][j]) {ids.push(j);unseen.delete(j);}
        }
        const size=ids.length;
        if (size<2) continue;
        let scale=0;
        for (const i of ids) for (const j of ids) {
            w[i][j]=s[i][j];
            if (i!==j) scale+=Math.abs(s[i][j]);
        }
        const tol=scale*1e-4/(size-1),beta=matrix(n);
        let converged=false;
        for (let pass=0;pass<10000;pass++) {
            let maxChange=0;
            for (const col of ids) {
                const rest=ids.filter(j=>j!==col),b=beta[col],residual=s[col].slice();
                let norm=0;
                for (const i of rest) for (const j of rest) {
                    residual[i]-=w[i][j]*b[j];
                    norm+=Math.abs(w[i][j]);
                }
                // Solve a weighted lasso for this column by coordinate descent.
                let step=0;
                do {
                    if (pause && step%32===0) await pause();
                    let largest=0;
                    for (const i of rest) {
                        const z=residual[i]+w[i][i]*b[i];
                        const next=Math.sign(z)*Math.max(0,Math.abs(z)-rho[col][i])/w[i][i];
                        const delta=next-b[i];
                        if (delta===0) continue;
                        b[i]=next;
                        largest=Math.max(largest,Math.abs(delta));
                        for (const j of rest) residual[j]-=w[j][i]*delta;
                    }
                    if (largest<tol/norm) break;
                    if (++step>=100000) throw Error('A window failed to converge. Check aggregate scaling and penalty.');
                } while (true);
                let change=0;
                for (const j of rest) {
                    const v=s[col][j]-residual[j];
                    change+=Math.abs(w[col][j]-v);
                    w[col][j]=w[j][col]=v;
                }
                maxChange=Math.max(maxChange,change);
            }
            if (maxChange<tol) {converged=true;break;}
        }
        if (!converged) throw Error('A covariance model failed to converge.');
    }
    for (let i=0;i<n;i++) for (let j=i+1;j<n;j++) {
        const r=w[i][j]/Math.sqrt(w[i][i]*w[j][j]);
        if (!Number.isFinite(r)||Math.abs(r)>1+1e-10) throw Error('Unstable covariance. Check aggregate values.');
        w[i][j]=Math.max(-1,Math.min(1,r));
    }
    return w;
}

async function fitCiceroFile(file, progress, active) {
    let last=performance.now();
    async function pause() {
        if (performance.now()-last>20) {
            await new Promise(resolve=>setTimeout(resolve,0));
            last=performance.now();
        }
        active?.throwIfAborted();
    }
    if (file.size>160*1024*1024) throw Error('Use a TSV up to 160 MiB.');
    const peaks=[],seen=new Set(),groups=new Map();
    const decimal=/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
    let count,width,cap,assembly,penalty,nonzero=0,depth,line=0;
    function parse(row) {
        line++;
        const f=row.split('\t');
        if (line===1) {
            if (f.length!==6 || f[0]!=='cicero-v1' || !['GRCh38','GRCh37','GRCm38','GRCm39'].includes(f[1]) ||
                !f.slice(2,5).every(v=>/^[1-9]\d*$/.test(v)) || !decimal.test(f[5]))
                throw Error('Check the cicero-v1 header, assembly and model parameters.');
            assembly=f[1];
            [count,width,cap,penalty]=f.slice(2).map(Number);
            if (count<2||count>20000||width<2000||width>5000000||width%2||cap<2||cap>200||penalty>1e12)
                throw Error('Check the aggregate count, even window size, peak limit and penalty.');
            depth=new Uint8Array(count);
            return;
        }
        if (line===2) {
            if (row!=='peak\taggregates') throw Error('Expected peak and aggregates columns.');
            return;
        }
        const id=f[0],m=/^(chr(?:[1-9]\d?|X|Y|M))_([1-9]\d{0,9})_([1-9]\d{0,9})$/.exec(id);
        if (f.length!==2||!m||+m[1].slice(3)>(assembly.startsWith('GRCh')?22:19)||
            +m[2]>+m[3]||+m[3]>2147483647||seen.has(id)||seen.size>=100000)
            throw Error('Check peak coordinates, uniqueness and columns on line '+line+'.');
        seen.add(id);
        if (f[1].length>2000000) throw Error('Peak row too long.');
        const entries=f[1].split(',');
        nonzero+=entries.length;
        if (nonzero>10000000||entries.length>count) throw Error('Too many entries. Use at most 10 million nonzero values.');
        const data=new Float64Array(2*entries.length);
        let last=0;
        for (let j=0;j<entries.length;j++) {
            const pair=entries[j].split(':'),pos=Number(pair[0]),v=Number(pair[1]);
            if (pair.length!==2||!/^[1-9]\d*$/.test(pair[0])||pos<=last||pos>count||
                !decimal.test(pair[1])||!(v>0&&v<=1e12))
                throw Error('Use increasing aggregate indices and positive values on line '+line+'.');
            data[2*j]=pos-1;data[2*j+1]=v;last=pos;depth[pos-1]=1;
        }
        const start=+m[2],end=+m[3],index=peaks.length;
        peaks.push({id,data,mid:(start+end)/2});
        // Each 1-based endpoint can fall strictly inside two half-stepped windows.
        const membership=new Set();
        for (const bp of [start,end]) {
            const left=1+Math.floor((bp-1)/(width/2))*(width/2);
            for (const at of [left-width/2,left])
                if (at>=1&&at<bp&&bp<at+width-1) membership.add(m[1]+'_'+at);
        }
        for (const key of membership) {
            if (!groups.has(key)) groups.set(key,[]);
            groups.get(key).push(index);
        }
    }
    let remainder='';
    const decoder=new TextDecoder('utf-8',{fatal:true}),step=524288;
    for (let pos=0;pos<file.size;pos+=step) {
        await pause();
        const chunk=await file.slice(pos,pos+step).arrayBuffer();
        const rows=(remainder+decoder.decode(chunk,{stream:true})).split(/\r?\n/);
        remainder=rows.pop();
        if (remainder.length>2000000) throw Error('Peak row too long.');
        for (let i=0;i<rows.length;i++) {
            if (i%32===0) await pause();
            parse(rows[i]);
        }
        progress(.45*Math.min(file.size,pos+step)/file.size);
    }
    remainder+=decoder.decode();
    if (remainder) parse(remainder);
    if (peaks.length<2||depth.includes(0)) throw Error('Supply at least two peaks and remove empty aggregates.');
    const pairs=new Map();
    let windows=0,skipped=0,done=0,excluded=0,work=0;
    for (const ids of groups.values()) {
        if (++done%50===0) progress(.45+.55*done/groups.size);
        if (ids.length<2) continue;
        if (ids.length>cap) {skipped++;continue;}
        work+=ids.length*ids.length*count;
        if (work>3000000000) throw Error('Library exceeds the browser compute limit. Fit smaller chromosome sets separately.');
        const model=await fitCiceroWindow(ids.map(i=>peaks[i]),count,penalty,pause);
        windows++;
        for (let a=0;a<ids.length;a++) for (let b=a+1;b<ids.length;b++) {
            const i=ids[a],j=ids[b],key=i*100000+j,r=model[a][b];
            if (!pairs.has(key)) {
                if (pairs.size>=100000) throw Error('Use a smaller library with at most 100,000 modeled pairs.');
                pairs.set(key,{i,j,sum:0,n:0,min:r,max:r});
            }
            const p=pairs.get(key);
            p.sum+=r;p.n++;p.min=Math.min(p.min,r);p.max=Math.max(p.max,r);
        }
    }
    const rows=[];
    for (const p of pairs.values()) {
        if (rows.length%1000===0) await pause();
        const a=peaks[p.i],b=peaks[p.j],distance=Math.abs(a.mid-b.mid);
        if (distance>width) {excluded++;continue;}
        const score=p.min<0&&p.max>0?null:p.sum/p.n;
        rows.push({a:a.id,b:b.id,distance,score,windows:p.n});
    }
    if (!rows.length) throw Error('No eligible pairs. Check peak spacing and the peak limit per window.');
    rows.sort((a,b)=>(b.score===null?-1:Math.abs(b.score))-(a.score===null?-1:Math.abs(a.score)));
    return {assembly,count,width,cap,penalty,windows,skipped,excluded,peaks:peaks.length,rows};
}

function ciceroExample(seed=1567) {
    const rows=['cicero-v1\tGRCh38\t32\t500000\t200\t0.42','peak\taggregates'];
    const draw=n=>{
        seed=(Math.imul(1664525,seed)+1013904223)>>>0;
        return Math.floor(seed*n/4294967296);
    };
    for (let i=0;i<22;i++) {
        const start=90001+i*58000;
        const entries=[];
        for (let j=1;j<=32;j++) {
            const value=draw(5)+(i%4===0?0:((i%4===1)===(j<16)?4:0));
            if (value>0) entries.push(j+':'+value);
        }
        rows.push('chr1_'+start+'_'+(start+299)+'\t'+entries.join(','));
    }
    return rows.join('\n')+'\n';
}

function ciceroWriter() {
    return String.raw`# Use one size-factor-normalized make_cicero_cds result per file.
# The penalty is the mean of estimate_distance_parameter on that same object.
write_cicero_aggregates <- function(cds, penalty, assembly, path, window=500000L, max_elements=200L) {
  stopifnot(!file.exists(path),length(penalty)==1L,is.finite(penalty),penalty>=0,
            length(assembly)==1L,assembly %in% c("GRCh38","GRCh37","GRCm38","GRCm39"),
            window>=2000,window<=5000000,window%%2==0,max_elements>=2,max_elements<=200,
            max_elements==floor(max_elements))
  x <- SummarizedExperiment::assay(cds,"counts")
  info <- as.data.frame(SummarizedExperiment::rowData(cds))
  stopifnot(all(c("chr","bp1","bp2") %in% names(info)))
  ids <- paste0("chr",sub("^chr","",info$chr),"_",info$bp1,"_",info$bp2)
  stopifnot(!anyDuplicated(ids),identical(ids,rownames(x)),ncol(x)>=2,ncol(x)<=20000)
  a <- methods::as(Matrix::drop0(Matrix::t(x)*1.0),"dgCMatrix")
  keep <- which(diff(a@p)>0L)
  stopifnot(length(keep)>=2,length(keep)<=100000,all(is.finite(a@x)),all(a@x>0),
            all(Matrix::rowSums(a)>0))
  f <- file(path,"wt")
  on.exit(close(f))
  emit <- function(...) writeLines(paste(...,sep="\t"),f)
  emit("cicero-v1",assembly,ncol(x),as.integer(window),as.integer(max_elements),sprintf("%.17g",penalty))
  emit("peak","aggregates")
  for(i in keep){
    ix <- (a@p[i]+1L):a@p[i+1L]
    emit(ids[i],paste(a@i[ix]+1L,sprintf("%.17g",a@x[ix]),sep=":",collapse=","))
  }
  invisible(path)
}
`;
}

async function ciceroTable(file, mode, build, task, large=false, remaining=1000000) {
    const max=large?1000000:400000,mb=large?96:32;
    if (file.size>mb*1024**2) throw Error('Use a TSV up to '+mb+' MiB.');
    const fields=line=>line.split('\t').map(s=>s.trim().replace(/^"([^"]*)"$/, '$1'));
    const result=new Map();
    let line=0,header,columns,buildIndex,sourceIndex,synthetic;
    function consume(row) {
        line++;
        if (!header) {
            header=fields(row).map(v=>v.toLowerCase());
            columns=['peak1','peak2','coaccess'].map(k=>header.indexOf(k));
            if (columns.some(i=>i<0)||new Set(header).size!==header.length)
                throw Error('Use a tab-separated header with Peak1, Peak2 and coaccess.');
            buildIndex=header.indexOf('assembly');sourceIndex=header.indexOf('source');
            return;
        }
        if (line>max+1) throw Error('Use up to '+max.toLocaleString('en-US')+' rows per file.');
        if (!row.trim()) return;
        const values=fields(row);
        if (values.length!==header.length) throw Error('Check the number of columns on line '+line+'.');
        if (buildIndex>=0 && values[buildIndex]!==build)
            throw Error('The assembly on line '+line+' does not match '+build+'.');
        const isDemo=values[sourceIndex]?.toLowerCase()==='synthetic';
        if (synthetic!==undefined && synthetic!==isDemo) throw Error('Mixed synthetic and local rows on line '+line+'.');
        synthetic=isDemo;
        const [first,second,text]=columns.map(j=>values[j]);
        const key=ciceroPairKey(first,second,mode,build,line);
        let value=null;
        if (text!=='' && text!=='NA') {
            value=Number(text);
            if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(value) || Math.abs(value)>1)
                throw Error('Use a score from −1 to 1 or NA on line '+line+'.');
        }
        if (result.has(key) && result.get(key)!==value)
            throw Error('Conflicting scores for the same pair on line '+line+'.');
        result.set(key,value);
        if (!large && result.size>remaining) throw Error('Compare up to 1,000,000 pair entries across all runs.');
    }
    // Decode bounded chunks. Keep the last partial record for the next chunk.
    const decoder=new TextDecoder('utf-8',{fatal:true}),chunk=512*1024;
    let tail='';
    for (let i=0;i<file.size;i+=chunk) {
        task.throwIfAborted();
        const bytes=await file.slice(i,i+chunk).arrayBuffer();
        task.throwIfAborted();
        const rows=(tail+decoder.decode(bytes,{stream:i+chunk<file.size})).split('\n');
        tail=rows.pop();
        if (tail.length>2**20) throw Error('A row exceeds 1 MiB.');
        for (const row of rows) {
            if (line%4000===0) {
                await new Promise(resolve=>setTimeout(resolve,0));
                task.throwIfAborted();
            }
            consume(row);
        }
    }
    if (tail) consume(tail);
    if (!result.size) throw Error('The file contains no peak pairs.');
    return {scores:result,synthetic};
}

function ciceroPairKey(first,second,mode,build,line) {
    function peak(text, line) {
        const match = mode==='closed' ? /^(chr(?:[1-9]\d?|X|Y|M))_(\d{1,10})_(\d{1,10})$/.exec(text)
            : /^(chr(?:[1-9]\d?|X|Y|M)):(\d{1,10})-(\d{1,10})$/.exec(text);
        const start = match && Number(match[2]) - (mode==='closed' ? 1 : 0);
        if (!match || Number(match[1].slice(3))>(build.startsWith('GRCh')?22:19) ||
                start<0 || start>=Number(match[3]) || Number(match[3])>2147483647)
            throw Error('Check peak coordinates and format on line '+line+'.');
        return {chrom:match[1], start, end:Number(match[3])};
    }
    let a=peak(first,line), b=peak(second,line);
    if (a.chrom!==b.chrom || (a.start===b.start && a.end===b.end))
        throw Error('Use two distinct peaks on one chromosome on line '+line+'.');
    if (a.start>b.start || (a.start===b.start && a.end>b.end)) [a,b]=[b,a];
    return a.chrom+':'+a.start+'-'+a.end+'\t'+b.chrom+':'+b.start+'-'+b.end;
}

async function readCiceroRun(input,mode,build,task,large=false,remaining=1000000) {
    if (!input.rows) return ciceroTable(input,mode,build,task,large,remaining);
    if (input.assembly!==build || mode!=='closed') throw Error('Check the assembly and 1-based coordinates.');
    const scores=new Map();
    for (const [i,{a,b,score}] of input.rows.entries()) {
        if (i%4000===0) {
            await new Promise(resolve=>setTimeout(resolve,0));
            task.throwIfAborted();
        }
        scores.set(ciceroPairKey(a,b,mode,build,i+2),score);
    }
    return {scores,synthetic:input.source==='synthetic'};
}

const retentionKeys=['retained','opposite','below','zero','unscored','absent'];
function retentionStatus(reference,x,min) {
    return x===undefined?'absent':x===null?'unscored':x===0?'zero':Math.abs(x)<min?'below':
        Math.sign(reference)===Math.sign(x)?'retained':'opposite';
}

async function ciceroRetention(inputs,mode,build,ref,min,example,active,update) {
    if (!Number.isInteger(ref)||ref<0||ref>=inputs.length||inputs.length<2||inputs.length>32||
        inputs.some(x=>!x)||!build) throw Error('Choose 2–32 runs, a reference and a shared assembly.');
    if (!Number.isFinite(min)||min<0||min>1) throw Error('Enter a cutoff from 0 to 1.');
    if (inputs.reduce((sum,f)=>sum+(f.size||0),0)>256*1024**2) throw Error('Choose up to 256 MiB combined.');
    const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));active.throwIfAborted();};
    const rows=[],totals=[],targets=inputs.map((_,i)=>i).filter(i=>i!==ref);
    let source,referenceSize;
    // One complete run at a time. Each reference pair stays in the denominator even when absent later.
    for (const i of [ref,...targets]) {
        update(i);
        await pause();
        let run;
        try {run=await readCiceroRun(inputs[i],mode,build,active,true);}
        catch(e) {active.throwIfAborted();throw Error('Run '+(i+1)+' · '+e.message);}
        active.throwIfAborted();
        if (i===ref) {
            source=example||run.synthetic?'synthetic':'local';
            referenceSize=run.scores.size;
            let k=0;
            for (const [key,score] of run.scores) {
                if (++k%10000===0) await pause();
                if (!score||Math.abs(score)<min) continue;
                if (rows.length>=200000) throw Error('Over 200,000 qualifying reference pairs. Split every run by chromosome.');
                rows.push({key,score,values:[],kept:0});
            }
        } else {
            if ((example||run.synthetic?'synthetic':'local')!==source) throw Error('Keep synthetic and local runs separate.');
            const counts=Object.fromEntries(retentionKeys.map(k=>[k,0]));
            let identical=rows.length>0;
            for (const [j,r] of rows.entries()) {
                if (j%10000===0) await pause();
                const score=run.scores.get(r.key);
                const kind=retentionStatus(r.score,score,min);
                counts[kind]++;
                if (kind==='retained') r.kept++;
                if (score!==r.score) identical=false;
                r.values.push(score);
            }
            totals.push({index:i,size:run.scores.size,counts,identical});
        }
    }
    const all=rows.reduce((n,r)=>n+(r.kept===targets.length),0);
    return {source,build,ref,min,rows,referenceSize,targets,totals,all};
}

async function retentionExport(result,pairs,active) {
    const {source,build,ref,min,rows,referenceSize,targets,totals,all}=result;
    const columns=pairs?['peak1','peak2','reference_score','runs_retained','retained_in_all',
        ...targets.flatMap(i=>['run_'+(i+1)+'_score','run_'+(i+1)+'_status'])]:
        ['target_run','target_pairs',...retentionKeys,'retained_in_all','identical_on_reference'];
    const parts=[['source','assembly','coordinates','reference_run','minimum_abs_score','reference_pairs',
        'qualifying_pairs',...columns].join('\t')+'\n'];
    const prefix=[source,build,'BED0',ref+1,min,referenceSize,rows.length].join('\t')+'\t';
    const records=pairs?rows:totals;
    let buffer='';
    for (const [i,r] of records.entries()) {
        if (i%2000===0) {
            await new Promise(resolve=>setTimeout(resolve,0));
            active.throwIfAborted();
            if (buffer) {parts.push(buffer);buffer='';}
        }
        const fields=pairs?[r.key,r.score,r.kept,Number(r.kept===targets.length),
            ...r.values.flatMap(x=>[x??'NA',retentionStatus(r.score,x,min)])]:
            [r.index+1,r.size,...retentionKeys.map(k=>r.counts[k]),all,Number(r.identical)];
        buffer+=prefix+fields.join('\t')+'\n';
    }
    parts.push(buffer);
    return new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'});
}

// Store one value per observed run and pair, including explicit NA.
// A zero index ends a chain. Absent runs consume no score slots.
function ciceroCohort() {
    const chunks=[];
    let length=0;
    function append(row,run,value,candidates) {
        const id=++length;
        if(id>1000000) throw Error('Compare up to 1,000,000 pair entries across all runs.');
        for(const index of candidates) {
            let j=row.head;
            while(j && chunks[j>>>14].run[j&16383]>index) j=chunks[j>>>14].next[j&16383];
            if(!j || chunks[j>>>14].run[j&16383]!==index) candidates.delete(index);
            else {
                const v=chunks[j>>>14].value[j&16383];
                if((Number.isNaN(v)?null:v)!==value) candidates.delete(index);
            }
        }
        const part=id>>>14,at=id&16383;
        const block=chunks[part]??={run:new Uint8Array(16384),next:new Uint32Array(16384),value:new Float64Array(16384)};
        block.run[at]=run;
        block.value[at]=value===null?NaN:value;
        block.next[at]=row.head;
        row.head=id;
    }
    function scores(row,n) {
        const values=new Array(n);
        for(let j=row.head;j;) {
            const block=chunks[j>>>14],at=j&16383,v=block.value[at];
            values[block.run[at]]=Number.isNaN(v)?null:v;
            j=block.next[at];
        }
        return values;
    }
    function support(row,min) {
        let positive=0,negative=0;
        for(let j=row.head;j;) {
            const block=chunks[j>>>14],at=j&16383,v=block.value[at];
            if(v>0 && v>=min) positive++;
            if(v<0 && -v>=min) negative++;
            j=block.next[at];
        }
        return [positive,negative];
    }
    return {append,scores,support};
}

function ciceroSupported(positive,negative,k,direction) {
    if(direction==='positive') return positive>=k;
    if(direction==='negative') return negative>=k;
    if(direction==='unopposed' && positive && negative) return false;
    if(direction==='opposed' && !(positive && negative)) return false;
    return Math.max(positive,negative)>=k;
}

module.exports = {
    ciceroCohort,
    ciceroExample,
    ciceroRetention,
    ciceroSupported,
    ciceroTable,
    ciceroWriter,
    fitCiceroFile,
    retentionExport
};
