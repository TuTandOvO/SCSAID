'use strict';
// Reference calculations for offline validation only.
async function readMotifLibrary(file, task, progress) {
    if (file.size>256*1024*1024) throw Error('Use a TSV up to 256 MiB.');
    const seen=new Set(), peaks=[];
    let cells, motifs, hits, depths, total=0, draws=0, maxBackground=0, line=0, largest=0;
    function names(fields, label, minimum, maximum) {
        if (fields.shift()!==label || fields.length<minimum || fields.length>maximum ||
            new Set(fields).size!==fields.length || fields.some(id=>!/^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$/.test(id)))
            throw Error('Check the '+label+' header and use unique identifiers.');
        return fields;
    }
    function index(s, limit) {
        const n=Number(s);
        if (!/^[1-9][0-9]{0,9}$/.test(s) || n>limit) throw Error('Invalid index or count on line '+line+'.');
        return n;
    }
    function add(row) {
        const fields=row.split('\t');
        line++;
        if (line===1) {
            cells=names(fields,'cells',2,20000);
            depths=new Float64Array(cells.length);
        } else if (line===2) {
            motifs=names(fields,'motifs',1,5000);
            hits=motifs.map(()=>[]);
        } else if (line===3) {
            if (row!=='index\tpeak\tmotifs\tbackground\tfragments') throw Error('Incorrect peak header.');
        } else {
            const [position,name,matched,indices,counts]=fields;
            if (fields.length!==5 || peaks.length>=300000 || position!==String(peaks.length+1) ||
                !/^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$/.test(name) || seen.has(name))
                throw Error('Check peak ID, row order and columns on line '+line+'.');
            seen.add(name);
            const order=indices.split(',');
            if (!draws) draws=order.length;
            if (draws<2 || draws>100 || draws!==order.length) throw Error('Use 2–100 background draws per peak and the same number throughout.');
            const background=new Uint32Array(draws);
            for (let i=0;i<draws;i++) {
                const n=index(order[i],300000);
                maxBackground=Math.max(maxBackground,n);
                background[i]=n-1;
            }
            if (matched!=='-') {
                for (const v of matched.split(',')) {
                    const list=hits[index(v,motifs.length)-1];
                    if (list[list.length-1]===peaks.length) throw Error('Duplicate motif on line '+line+'.');
                    list.push(peaks.length);
                }
            }
            const entries=counts.split(',');
            const sparse=new Uint32Array(entries.length*2);
            let sum=0, last=0;
            for (let j=0;j<entries.length;j++) {
                const pair=entries[j].split(':');
                if (pair.length!==2) throw Error('Invalid fragment entry on line '+line+'.');
                const id=index(pair[0],cells.length), count=index(pair[1],2147483647);
                if (id<=last) throw Error('Use increasing cell indices without duplicates on line '+line+'.');
                last=id;
                sparse[j*2]=id-1;
                sparse[j*2+1]=count;
                depths[id-1]+=count;
                sum+=count;
            }
            peaks.push({background,sparse,sum});
            largest=Math.max(largest,sum);
            total+=sum;
        }
    }
    // Read bounded chunks so a full library can be parsed without a second copy of the table.
    const chunk=512*1024;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let partial='';
    for (let start=0;start<file.size;start+=chunk) {
        task.throwIfAborted();
        const block=await file.slice(start,start+chunk).arrayBuffer();
        task.throwIfAborted();
        const rows=(partial+decoder.decode(block,{stream:true})).split(/\r?\n/);
        partial=rows.pop();
        if (partial.length>4*1024*1024) throw Error('Line too long. Use the R helper to format the library.');
        for (const row of rows) add(row);
        progress(Math.min(file.size,start+chunk)/file.size);
    }
    partial+=decoder.decode();
    if (partial) add(partial);
    if (peaks.length<2 || maxBackground>peaks.length) throw Error('Missing peaks or a background index outside the peak table.');
    if (depths.some(v=>v===0)) throw Error('Remove cells with no fragment assignments.');
    if (hits.some(list=>list.length<2)) throw Error('Each motif needs at least two matching peaks.');
    if (!Number.isSafeInteger(largest*peaks.length)) throw Error('Counts exceed the supported numerical range.');
    return {cells,motifs,hits,peaks,depths,total,draws};
}

async function motifScores(library, motif, task, pause) {
    const {peaks,hits,cells,draws,depths,total}=library;
    const target=hits[motif], n=cells.length;
    const observed=new Float64Array(n), mean=new Float64Array(n), m2=new Float64Array(n);
    let expected, foreground, signal;
    let tick=performance.now();
    for (let d=0;d<=draws;d++) {
        task.throwIfAborted();
        observed.fill(0);
        let pool=0;
        for (let j=0;j<target.length;j++) {
            // Repeated indices in a background draw must contribute with their multiplicity.
            const hit=peaks[target[j]];
            const p=d===0 ? hit : peaks[hit.background[d-1]];
            pool+=p.sum;
            const x=p.sparse;
            for (let k=0;k<x.length;k+=2) observed[x[k]]+=x[k+1];
            if (j%512===0 && performance.now()-tick>25) {
                await pause(d,draws);
                task.throwIfAborted();
                tick=performance.now();
            }
        }
        if (d===0) {
            expected=depths.map(depth=>depth*pool/total);
            foreground=observed.slice();
            signal=observed.map((v,i)=>v/expected[i]-1);
        } else {
            for (let i=0;i<n;i++) {
                const raw=observed[i]/(depths[i]*pool/total)-1;
                const delta=raw-mean[i];
                mean[i]+=delta/d;
                m2[i]+=delta*(raw-mean[i]);
            }
        }
    }
    return cells.map((cell,i)=>{
        const deviation=expected[i]<1 ? null : signal[i]-mean[i];
        const sd=Math.sqrt(m2[i]/(draws-1));
        const z=deviation===null || !(sd>0) ? null : deviation/sd;
        return {cell,depth:depths[i],observed:foreground[i],expected:expected[i],deviation,z,
            reason:deviation===null?'Expected below 1':z===null?'No background variation':'Scored'};
    });
}


async function rankMotifs(library, signal, update, score=motifScores) {
    const ranked=[];
    await eachMotif(library,signal,update,score,(rows,i)=>{
        let n=0,mean=0,m2=0;
        for (const {z} of rows) {
            if (z===null) continue;
            const delta=z-mean;
            mean+=delta/++n;
            m2+=delta*(z-mean);
        }
        ranked.push({index:i,name:library.motifs[i],hits:library.hits[i].length,
            n,missing:rows.length-n,mean:n?mean:null,sd:n>1?Math.sqrt(m2/(n-1)):null});
    });
    ranked.sort((a,b)=>(b.sd??-1)-(a.sd??-1)||a.index-b.index);
    let rank=null;
    for (let j=0;j<ranked.length;j++) {
        const item=ranked[j];
        if (item.sd!==null && item.sd!==ranked[j-1]?.sd) rank=j+1;
        item.rank=item.sd===null?null:rank;
    }
    return ranked;
}

// Keep only one motif's cell scores in memory for either summary.
async function eachMotif(library,signal,update,score,collect) {
    let last=performance.now();
    for (let i=0;i<library.motifs.length;i++) {
        signal.throwIfAborted();
        const yieldControl=async()=>{
            await update(i);
            signal.throwIfAborted();
            last=performance.now();
        };
        const rows=await score(library,i,signal,yieldControl);
        signal.throwIfAborted();
        collect(rows,i);
        if (performance.now()-last>25) await yieldControl();
    }
    signal.throwIfAborted();
}

function parseMotifGroups(text,cells) {
    const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n+$/,'').split('\n');
    if (lines.shift()!=='cell\tgroup') throw Error('Use a TSV with the header cell and group.');
    const positions=new Map(cells.map((id,i)=>[id,i])),seen=new Set(),sizes=new Map();
    const labels=Array(cells.length).fill('');
    for (const [i,line] of lines.entries()) {
        const parts=line.split('\t'),[id,name]=parts;
        if (parts.length!==2||!positions.has(id)||seen.has(id))
            throw Error('Check the cell ID and two columns on line '+(i+2)+'. Each library cell can appear once.');
        seen.add(id);
        if (name==='') continue;
        if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._:+()/-]{0,99}$/u.test(name)||name!==name.trim())
            throw Error('Check the group on line '+(i+2)+'. Start with a letter or digit and use up to 100 characters.');
        labels[positions.get(id)]=name;
        sizes.set(name,(sizes.get(name)||0)+1);
    }
    if (sizes.size<2) throw Error('Assign cells to at least two groups. Leave unassigned cells blank.');
    return {labels,sizes,unassigned:labels.filter(s=>!s).length};
}

function groupMoments(rows,labels,a,b) {
    const left={total:0,n:0,mean:0,m2:0},right={...left},depthBands=new Map();
    for (let i=0;i<rows.length;i++) {
        const group=labels[i]===a?left:labels[i]===b?right:null;
        if (!group) continue;
        group.total++;
        const z=rows[i].z;
        if (z===null) continue;
        const delta=z-group.mean;
        group.mean+=delta/++group.n;
        group.m2+=delta*(z-group.mean);
        if (rows[i].depth>0) {
            const half=Math.floor(2*Math.log2(rows[i].depth));
            if (!depthBands.has(half)) depthBands.set(half,[0,0,0,0]);
            const band=depthBands.get(half),offset=group===left?0:2;
            band[offset]++;band[offset+1]+=z;
        }
    }
    const stat=g=>({total:g.total,n:g.n,mean:g.n?g.mean:null,sd:g.n>1?Math.sqrt(g.m2/(g.n-1)):null});
    return {depthBands,first:stat(left),second:stat(right),delta:left.n&&right.n?right.mean-left.mean:null};
}

// Retain sums and counts only. Adjacent half-octaves can be pooled without rescoring cells.
function motifDepthCheck(row,resolution,minimum) {
    const bands=new Map();
    for (const [half,counts] of row.depthBands) {
        const id=resolution===2?half:Math.floor(half/2);
        if (!bands.has(id)) bands.set(id,[0,0,0,0]);
        const band=bands.get(id);
        for (let i=0;i<4;i++) band[i]+=counts[i];
    }
    let count=0,a=0,b=0,weight=0,total=0;
    for (const [na,sa,nb,sb] of bands.values()) {
        const w=Math.min(na,nb);
        if (w<minimum) continue;
        a+=na;b+=nb;count++;weight+=w;
        total+=w*(sb/nb-sa/na);
    }
    const delta=weight?total/weight:null;
    const state=delta===null?'Insufficient support':delta===0||row.delta===0?'Zero difference':
        Math.sign(delta)===Math.sign(row.delta)?'Same direction':'Direction changed';
    return {delta,state,count,a,b,weight};
}

const motifDepthHeader=['source','motif','group_a','group_b','bands_per_doubling','minimum_per_group',
        'raw_b_minus_a','weighted_b_minus_a','direction','shared_bands','included_a','included_b','total_weight'];
function motifDepthTSV(data,source,checks,resolution,minimum) {
    const header=motifDepthHeader;
    const rows=data.results.map(r=>{
        const d=checks.get(r);
        return [source,r.name,data.a,data.b,resolution,minimum,r.delta,d.delta,d.state,d.count,d.a,d.b,d.weight]
            .map(x=>x===null?'NA':x).join('\t');
    });
    return [header.join('\t'),...rows].join('\n')+'\n';
}

async function compareMotifGroups(library,groups,a,b,signal,update,score=motifScores) {
    if (!a||!b||a===b||!groups.sizes.has(a)||!groups.sizes.has(b)||groups.labels.length!==library.cells.length)
        throw Error('Choose two different cell groups in this library.');
    const results=[];
    await eachMotif(library,signal,update,score,(rows,index)=>{
        results.push({name:library.motifs[index],index,hits:library.hits[index].length,
            ...groupMoments(rows,groups.labels,a,b)});
    });
    const magnitude=r=>r.delta===null?-1:Math.abs(r.delta);
    results.sort((x,y)=>magnitude(y)-magnitude(x)||x.index-y.index);
    return {a,b,unassigned:groups.unassigned,draws:library.draws,cells:library.cells.length,results};
}

function compareMotifRanks(reference,current) {
    if (reference.origin!==current.origin)
        throw Error('Use two local libraries or two synthetic examples.');
    if (reference.draws!==current.draws)
        throw Error('Use the same number of background draws in both libraries.');
    const a=new Map(reference.rows.map(row=>[row.name,row]));
    const b=new Map(current.rows.map(row=>[row.name,row]));
    const rows=[];
    for (const name of new Set([...a.keys(),...b.keys()])) {
        const first=a.get(name),second=b.get(name);
        const state=!first?'Current only':!second?'Reference only':
            first.sd===null||second.sd===null?'Insufficient scores':'Comparable';
        const delta=state==='Comparable'?second.sd-first.sd:null;
        rows.push({name,first,second,state,delta});
    }
    return rows.sort((x,y)=>Number(x.delta===null)-Number(y.delta===null)||
        Math.abs(y.delta)-Math.abs(x.delta)||(x.name<y.name?-1:x.name>y.name?1:0));
}

function motifComparisonTSV(rows,origin,draws) {
    const fields=r=>r?[r.sd,r.rank,r.mean,r.n,r.missing,r.hits].map(x=>x===null?'NA':x):Array(6).fill('Absent');
    const names=['sd_z','rank','mean_z','scored_cells','unscored_cells','matching_peaks'];
    const header=['source','motif','status','current_minus_reference_sd_z','background_draws',
        ...['reference','current'].flatMap(prefix=>names.map(name=>prefix+'_'+name))];
    const lines=[header.join('\t')];
    for (const r of rows) lines.push([origin,r.name,r.state,r.delta??'NA',draws,
        ...fields(r.first),...fields(r.second)].join('\t'));
    return lines.join('\n')+'\n';
}

function motifWriter() {
    return String.raw`# Run in R with Matrix installed. Use one QC-filtered library.
# counts = peaks x cells, nonnegative fragment assignments
# matches = peaks x motifs, logical or 0/1 incidence
# background = peaks x draws from chromVAR::getBackgroundPeaks(counts)
# All rows and background indices refer to the same ordered peak set.
# Example: write_motif_input(counts, matches, background, "library.tsv")
write_motif_input <- function(counts, matches, background, path) {
  ids <- function(x) !is.null(x) && !anyNA(x) && !anyDuplicated(x) &&
    all(grepl("^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$", x))
  n <- nrow(counts)
  stopifnot(!file.exists(path), n >= 2, n <= 300000, ncol(counts) >= 2,
            ncol(counts) <= 20000, ncol(matches) >= 1, ncol(matches) <= 5000,
            ids(rownames(counts)), ids(colnames(counts)), ids(colnames(matches)),
            identical(rownames(counts), rownames(matches)),
            nrow(background) == n, ncol(background) >= 2, ncol(background) <= 100,
            is.null(rownames(background)) || identical(rownames(counts), rownames(background)),
            all(is.finite(background)), all(background == floor(background)),
            all(background >= 1 & background <= n))
  rows <- function(x) {
    mat <- Matrix::Matrix(x, sparse = TRUE)
    methods::as(Matrix::drop0(Matrix::t(mat) * 1.0), "dgCMatrix")
  }
  a <- rows(counts)
  b <- rows(matches)
  stopifnot(all(is.finite(a@x)), all(a@x == floor(a@x)), all(a@x > 0 & a@x <= 2147483647),
            all(diff(a@p) > 0), all(Matrix::rowSums(a) > 0), all(b@x == 1),
            all(Matrix::rowSums(b) >= 2), sum(a@x) <= 2^53 - 1)
  f <- file(path, "wt")
  on.exit(close(f))
  emit <- function(...) writeLines(paste(..., sep = "\t"), f)
  emit("cells", paste(colnames(counts), collapse = "\t"))
  emit("motifs", paste(colnames(matches), collapse = "\t"))
  emit("index", "peak", "motifs", "background", "fragments")
  for (i in seq_len(n)) {
    ix <- (a@p[i] + 1L):a@p[i+1L]
    hits <- if (b@p[i] == b@p[i+1L]) "-" else
      paste(b@i[(b@p[i]+1L):b@p[i+1L]] + 1L, collapse = ",")
    emit(i, rownames(counts)[i], hits, paste(as.integer(background[i,]), collapse = ","),
         paste(a@i[ix]+1L, as.integer(a@x[ix]), sep = ":", collapse = ","))
  }
  invisible(path)
}
`;
}

function parseDonorDepth(text) {
    const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n+$/,'').split('\n');
    if (lines.shift()!==motifDepthHeader.join('\t')||!lines.length||lines.length>5000)
        throw Error('Choose an Export depth TSV file with 1–5,000 motif rows.');
    const motifs=new Map();
    let design;
    const numeric=s=>s==='NA'?null:/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(s)&&Math.abs(Number(s))<=1e100?Number(s):NaN;
    const group=s=>/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._:+()/-]{0,99}$/u.test(s)&&s===s.trim();
    for (const [i,line] of lines.entries()) {
        const f=line.split('\t'),[source,id,a,b,width,minimum]=f;
        const bad=()=>{throw Error('Check motif, groups, settings and support on row '+(i+2)+'.');};
        if (f.length!==13||!['synthetic','local'].includes(source)||!group(a)||!group(b)||a===b||
            !/^[a-zA-Z0-9][a-zA-Z0-9._:+-]{0,149}$/.test(id)||motifs.has(id)||
            !['1','2'].includes(width)||!['5','10','20'].includes(minimum)) bad();
        const settings=[source,a,b,width,minimum];
        if (!design) design=settings;
        if (settings.some((s,k)=>s!==design[k])) bad();
        const raw=numeric(f[6]),delta=numeric(f[7]);
        if (Number.isNaN(raw)||Number.isNaN(delta)||!f.slice(9).every(s=>/^(0|[1-9]\d{0,4})$/.test(s))) bad();
        const [bands,left,right,weight]=f.slice(9).map(Number);
        if (delta===null) {
            if (f[8]!=='Insufficient support'||bands||left||right||weight) bad();
        } else {
            const state=!delta||!raw?'Zero difference':Math.sign(delta)===Math.sign(raw)?'Same direction':'Direction changed';
            if (f[8]!==state||raw===null||!bands||left+right>20000||weight<bands*Number(minimum)||
                weight>Math.min(left,right)||(bands===1&&weight!==Math.min(left,right))) bad();
        }
        motifs.set(id,{raw,delta,weight,bands,left,right});
    }
    return {design,motifs};
}

function donorSignTest(positive,negative) {
    const n=positive+negative;
    if (n<2) return null;
    let term=1,tail=1;
    for (let k=1;k<=Math.min(positive,negative);k++) {
        term=term*(n-k+1)/k;
        tail+=term;
    }
    return Math.min(1,2*tail/2**n);
}

function summarizeDonors(name,donors) {
    const values=donors.map(d=>d.motifs.get(name));
    const included=values.filter(v=>v?.delta!=null),n=included.length;
    const absent=values.filter(v=>!v).length;
    const positive=included.filter(v=>v.delta>0).length,negative=included.filter(v=>v.delta<0).length;
    const mean=(items,key)=>items.reduce((s,v)=>s+v[key],0)/items.length;
    const raw=n>=2?mean(included,'raw'):null,delta=n>=2?mean(included,'delta'):null;
    const ordered=included.map(v=>v.delta).sort((a,b)=>a-b);
    const median=n<2?null:(ordered[Math.floor(n/2)]+ordered[Math.floor((n-1)/2)])/2;
    // Recompute without subtraction to avoid cancellation when a donor dominates.
    const omissions=values.map(v=>n>=3&&v?.delta!=null?mean(included.filter(w=>w!==v),'delta'):null);
    const valid=omissions.filter(x=>x!==null);
    return {name,values,n,absent,unsupported:values.length-absent-n,raw,delta,median,positive,negative,
        zero:n-positive-negative,p:donorSignTest(positive,negative),q:null,omissions,
        low:valid.length?Math.min(...valid):null,high:valid.length?Math.max(...valid):null,
        changed:valid.length?valid.filter(v=>Math.sign(v)!==Math.sign(delta)).length:null};
}

async function compareDonorDepth(files,active,pause) {
    if (files.length<2||files.length>32||files.some(f=>f.size>8*1024**2)||
        files.reduce((s,f)=>s+f.size,0)>64*1024**2)
        throw Error('Choose 2–32 depth exports up to 8 MiB each and 64 MiB combined.');
    const donors=[],names=new Set(),identities=new Set();
    for (const [index,file] of files.entries()) {
        active.throwIfAborted();
        const contents=await file.text();
        active.throwIfAborted();
        let d;
        try {d=parseDonorDepth(contents);}
        catch(e) {throw Error('Donor '+(index+1)+' · '+e.message);}
        if (donors.length&&d.design.some((s,k)=>s!==donors[0].design[k]))
            throw Error('Use the same group order, depth settings and source type for every donor.');
        const ids=[...d.motifs.keys()].sort();
        const identity=JSON.stringify(ids.map(id=>[id,d.motifs.get(id)]));
        if (identities.has(identity)) throw Error('Duplicate results for donor '+(index+1)+'. Use one export per independent donor.');
        identities.add(identity);
        for (const id of ids) names.add(id);
        if (names.size>5000) throw Error('Use at most 5,000 distinct motif IDs across donors.');
        donors.push(d);await pause();
    }
    const rows=[];
    for (const name of names) {
        if (rows.length%128===0) await pause();
        active.throwIfAborted();
        rows.push(summarizeDonors(name,donors));
    }
    // Benjamini–Hochberg uses the full union, including untestable motifs in the family size.
    const tested=rows.filter(r=>r.p!==null).sort((a,b)=>a.p-b.p);
    let q=1;
    for(let i=tested.length-1;i>=0;i--) {
        q=Math.min(q,tested[i].p*rows.length/(i+1));
        tested[i].q=q;
    }
    rows.sort((a,b)=>(b.n>=2?Math.abs(b.delta):-1)-(a.n>=2?Math.abs(a.delta):-1)||
        (a.name<b.name?-1:1));
    return {design:donors[0].design,count:donors.length,rows};
}

function donorExample(i) {
    const effects=[1+i/20,-0.9,-0.2+(i===0?2:0),i%2===0?-0.4:0.55,0,0.24,i<2?null:0.16,i===0?0.08:null];
    const data={a:'Early',b:'Late',results:[]},checks=new Map();
    for (const [j,effect] of effects.entries()) {
        if (j===5&&i>=6) continue;
        const raw=j===1?0.42:effect===null?0.3:effect+0.05*(i-3);
        const r={name:'Demo-'+String(j+1).padStart(2,'0'),delta:raw};
        data.results.push(r);
        const count=effect===null?0:1;
        checks.set(r,{delta:effect,count,a:count*(20+i),b:count*20,weight:count*20,
            state:!count?'Insufficient support':!effect||!raw?'Zero difference':
                Math.sign(effect)===Math.sign(raw)?'Same direction':'Direction changed'});
    }
    return motifDepthTSV(data,'synthetic',checks,1,10);
}

async function donorExport(data,individual,active,pause) {
    const head=['source','group_a','group_b','bands_per_doubling','minimum_per_group','donors','motif'];
    const fields=individual?['donor','status','raw_b_minus_a','weighted_b_minus_a','shared_bands',
        'included_a','included_b','total_weight','mean_without_donor']:
        ['supported','absent','unsupported','mean_raw','mean_weighted','median_weighted','positive','negative',
            'zero','sign_p','sign_bh','omission_min','omission_max','omission_sign_changes'];
    const parts=[[...head,...fields].join('\t')+'\n'];
    let buffer=[];
    for (const [i,r] of data.rows.entries()) {
        const prefix=[...data.design,data.count,r.name];
        const write=values=>buffer.push([...prefix,...values].map(v=>v??'NA').join('\t')+'\n');
        if (individual) {
            r.values.forEach((v,j)=>write([j+1,!v?'Absent':v.delta===null?'Insufficient support':'Included',
                v?.raw,v?.delta,v?.bands,v?.left,v?.right,v?.weight,r.omissions[j]]));
        } else write([r.n,r.absent,r.unsupported,r.raw,r.delta,r.median,r.positive,r.negative,r.zero,
            r.p,r.q,r.low,r.high,r.changed]);
        if (i%128===0) {
            parts.push(buffer.join(''));buffer=[];
            await pause();active.throwIfAborted();
        }
    }
    parts.push(buffer.join(''));
    return new Blob(parts,{type:'text/tab-separated-values;charset=utf-8'});
}

module.exports = {
    compareDonorDepth,
    compareMotifGroups,
    compareMotifRanks,
    donorExample,
    donorExport,
    donorSignTest,
    groupMoments,
    motifComparisonTSV,
    motifDepthCheck,
    motifDepthTSV,
    motifScores,
    motifWriter,
    parseDonorDepth,
    parseMotifGroups,
    rankMotifs,
    readMotifLibrary
};
