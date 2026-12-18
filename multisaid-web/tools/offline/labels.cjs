'use strict';
// Reference calculations for offline validation only.
async function readLabelLibrary(file,task) {
    if (!file||!file.size||file.size>80*1024*1024) throw Error('Choose a nonempty TSV up to 80 MiB for each library.');
    const peaks=[],cells=[],ids=new Set(),paths=new Set();
    const clean=s=>s&&s.length<=120&&s.trim()===s&&!/^[=+@-]|[\x00-\x1f]/.test(s);
    let assembly,synthetic,line=0,entries=0;
    function consume(text) {
        line++;
        const fields=text.replace(/\r$/,'').split('\t');
        if (line===1) {
            assembly=fields[1];synthetic=fields[2]==='synthetic';
            if (fields[0]!=='assembly'||!['GRCh38','GRCh37','GRCm38','GRCm39'].includes(assembly)||
                fields.length!==(synthetic?3:2)) throw Error('Check the assembly header.');
        } else if (line===2) {
            if (fields.shift()!=='peaks'||!fields.length||fields.length>200000)
                throw Error('List 1–200,000 non-overlapping peaks on line 2.');
            for (const id of fields) {
                const m=/^chr([1-9]\d?|X|Y):(\d{1,10})-(\d{1,10})$/.exec(id);
                if (!m||+m[1]>(assembly.startsWith('GRCh')?22:19)||+m[2]>=+m[3]||+m[3]>2147483647)
                    throw Error('Check the 0-based primary chromosome intervals on line 2.');
                peaks.push({chr:m[1]==='X'?23:m[1]==='Y'?24:+m[1],a:+m[2],b:+m[3],id:peaks.length+1});
            }
            peaks.sort((x,y)=>x.chr-y.chr||x.a-y.a);
            if (peaks.some((p,i)=>i&&p.chr===peaks[i-1].chr&&p.a<peaks[i-1].b))
                throw Error('Remove duplicate or overlapping peaks within each library.');
        } else if (line===3) {
            if (fields.join('\t')!=='cell\tgroup\tsubtype\tdepth\topen_peaks') throw Error('Check the column names on line 3.');
        } else {
            const [id,group,sub,depth,indices]=fields;
            if (fields.length!==5||!clean(id)||ids.has(id)||!clean(group)||(sub&&!clean(sub))||
                !/^[1-9]\d{0,9}$/.test(depth)||+depth>2147483647)
                throw Error('Check cell ID, labels and depth on line '+line+'.');
            ids.add(id);paths.add(group+'\t');
            if (sub) paths.add(group+'\t'+sub);
            if (ids.size>20000||paths.size>64) throw Error('Use up to 20,000 cells and 64 label paths per library.');
            const tokens=indices?indices.split(','):[];
            entries+=tokens.length;
            if (entries>12000000) throw Error('Use at most 12 million open peak entries per library.');
            if (tokens.length>+depth) throw Error('Depth is smaller than the open peak count on line '+line+'.');
            const open=new Uint32Array(tokens.length);
            for (let k=0;k<tokens.length;k++) {
                const val=Number(tokens[k]);
                if (!Number.isInteger(val)||val<1||val>peaks.length||String(val)!==tokens[k]||(k&&val<=open[k-1]))
                    throw Error('Use increasing, unique peak indices starting at 1 on line '+line+'.');
                open[k]=val;
            }
            cells.push({group,sub,depth:+depth,open});
        }
    }
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let part='';
    for (let i=0;i<file.size;i+=524288) {
        const buf=await file.slice(i,i+524288).arrayBuffer();
        task.throwIfAborted();
        const lines=(part+decoder.decode(buf,{stream:true})).split('\n');
        part=lines.pop();
        if (part.length>8000000) throw Error('A line exceeds 8 million characters.');
        for (const text of lines) consume(text);
    }
    part+=decoder.decode();
    if (part) consume(part);
    if (!cells.length) throw Error('Include labeled cells after the three header lines.');
    return {assembly,synthetic,paths,cells,peaks};
}

function labelAxes(left,right,percent) {
    const maps=[new Uint32Array(left.length+1),new Uint32Array(right.length+1)];
    let i=0,j=0,n=0;
    while (i<left.length&&j<right.length) {
        const x=left[i],y=right[j];
        if (x.chr!==y.chr) {if (x.chr<y.chr) i++;else j++;continue;}
        const bp=Math.min(x.b,y.b)-Math.max(x.a,y.a);
        // Each axis is disjoint. A reciprocal majority guarantees uniqueness.
        if (100*bp>=percent*Math.max(x.b-x.a,y.b-y.a)) maps[0][x.id]=maps[1][y.id]=++n;
        if (x.b<=y.b) i++;
        if (x.b>=y.b) j++;
    }
    return {maps,n};
}

function labelAuc(cells,key,sign=1) {
    const ordered=cells.slice().sort((a,b)=>a[key]-b[key]);
    let area=0,neg=0;
    for (let i=0;i<ordered.length;) {
        let j=i,pos=0;
        while (j<ordered.length&&ordered[j][key]===ordered[i][key]) pos+=Number(ordered[j++].target);
        const other=j-i-pos;
        area+=pos*(neg+other/2);
        neg+=other;i=j;
    }
    const auc=area/(neg*(cells.length-neg));
    return sign===1?auc:1-auc;
}

function labelMetrics(cells,sign) {
    const bands=new Map();
    for (const cell of cells) {
        const k=Math.floor(Math.log2(cell.depth));
        if (!bands.has(k)) bands.set(k,[]);
        bands.get(k).push(cell);
    }
    let weight=0,count=0,used=0,total=0,control=0;
    for (const group of bands.values()) {
        const a=group.filter(x=>x.target).length,w=Math.min(a,group.length-a);
        if (w<5) continue;
        count++;weight+=w;used+=group.length;
        total+=w*labelAuc(group,'score');
        control+=w*labelAuc(group,'depth',sign);
    }
    return {auc:labelAuc(cells,'score'),depth_auc:labelAuc(cells,'depth',sign),depth_direction:sign,
        bands:count,band_cells:used,weight,within_band_auc:weight?total/weight:null,
        within_band_depth_auc:weight?control/weight:null};
}

async function labelComparison(libs,percent,task,report) {
    if (libs[0].synthetic!==libs[1].synthetic) throw Error('Keep synthetic and local libraries separate.');
    if (libs[0].assembly!==libs[1].assembly) throw Error('Choose libraries on the same assembly.');
    if (![80,90].includes(percent)) throw Error('Choose 80% or 90% reciprocal overlap.');
    const {maps,n}=labelAxes(libs[0].peaks,libs[1].peaks,percent);
    if (!n) throw Error('No peaks meet this overlap threshold.');
    const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));task.throwIfAborted();};
    const data=[[],[]],rows=[];
    for (const [side,lib] of libs.entries()) {
        const map=maps[side];
        for (const [i,c] of lib.cells.entries()) {
            if (i%500===0) await pause();
            const indices=new Uint32Array(c.open.length);
            let size=0;
            for (const id of c.open) if (map[id]) indices[size++]=map[id];
            if (size) data[side].push({...c,open:indices.subarray(0,size),scale:1/Math.sqrt(size)});
        }
    }
    const paths=Array.from(new Set(libs.flatMap(lib=>[...lib.paths]))).sort();
    for (const [i,path] of paths.entries()) {
        const [group,sub]=path.split('\t');
        const groups=data.map(cells=>{
            const yes=[],no=[];
            for (const c of cells) {
                if (sub&&(c.group!==group||!c.sub)) continue;
                ((sub?c.sub===sub:c.group===group)?yes:no).push(c);
            }
            return [yes,no];
        });
        report(i+1,paths.length);
        for (const train of [0,1]) {
            await pause();
            const [a,b]=groups[train],[u,v]=groups[1-train];
            const row={group,sub,train:train?'B':'A',test:train?'A':'B',train_target:a.length,train_other:b.length,
                test_target:u.length,test_other:v.length};
            rows.push(row);
            if (Math.min(a.length,b.length,u.length,v.length)<30) continue;
            function centroid(cells) {
                const vector=new Float64Array(n+1);
                let total=0,squared=0;
                for (const c of cells) {
                    total+=c.depth;
                    for (const k of c.open) vector[k]+=c.scale;
                }
                for (const x of vector) squared+=x*x;
                return {vector,norm:Math.sqrt(squared),depth:total/cells.length};
            }
            const pos=centroid(a),neg=centroid(b),scores=[];
            for (let k=1;k<=n;k++) pos.vector[k]=pos.vector[k]/pos.norm-neg.vector[k]/neg.norm;
            for (const side of [u,v]) for (const c of side) {
                let score=0;
                for (const k of c.open) score+=pos.vector[k];
                scores.push({target:side===u,score:score*c.scale,depth:c.depth});
            }
            Object.assign(row,labelMetrics(scores,pos.depth>=neg.depth?1:-1));
        }
    }
    return {rows,n,percent,assembly:libs[0].assembly,source:libs[0].synthetic?'synthetic':'local',
        omitted:libs.map((lib,i)=>lib.cells.length-data[i].length)};
}

module.exports = {
    labelAuc,
    labelComparison,
    labelMetrics,
    readLabelLibrary
};
