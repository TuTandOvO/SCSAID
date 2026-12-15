// Exercise the same comparison functions as the Histone viewer without a server.
'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm'),path=require('node:path'),fs=require('node:fs');
const file=path.join(__dirname,'../shared_web/assets/chromatin-states.js');
const code=fs.readFileSync(file,'utf8');
const window={};
vm.runInNewContext(code.replace('    window.mountChromatinStates =', '    window.test = {compare,validate}; window.mountChromatinStates ='),{window});
const {compare,validate}=window.test;
const catalog={assembly:'GRCh38',states:{A:'Active',B:'Other'}};
let seed=1873;
function rand(n){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed%n;
}
function make(track,locus){
    const bases=[],r={...locus,track,assembly:catalog.assembly,segments:[],unmapped_bases:0,ambiguous_bases:0};
    for(let start=locus.start;start<locus.end;){
        const end=Math.min(locus.end,start+rand(37)+1);
        const states=[[],['A'],['B'],['B','A'],['A','B']][rand(5)];
        if(!states.length) r.unmapped_bases+=end-start;
        if(states.length>1) r.ambiguous_bases+=end-start;
        r.segments.push({start,end,states});
        for(let k=start;k<end;k++) bases.push(states.join(''));
        start=end;
    }
    return {bases,r:validate(r,track,locus,catalog)};
}
let count=0;
for(let test=0;test<500;test++){
    const start=rand(900000),locus={chrom:'chr1',start,end:start+rand(3000)+1};
    const a=make('E057',locus),b=make('E058',locus);
    const {rows,totals}=compare(a.r,b.r);
    const expected={Same:0,Different:0,Ambiguous:0,Unmapped:0};
    let i=0;
    for(const row of rows){
        assert.equal(row.start,start+i);
        assert(row.end>row.start);
        for(;i<row.end-start;i++){
            const x=a.bases[i],y=b.bases[i];
            const type=x===''||y===''?'Unmapped':x.length+y.length>2?'Ambiguous':x===y?'Same':'Different';
            assert.equal(row.kind,type);
            assert.equal(row.first.join(''),x);
            assert.equal(row.second.join(''),y);
            expected[type]++;
        }
    }
    assert.equal(i,locus.end-start);count+=i;
    assert.deepEqual({...totals},expected);
    assert.deepEqual({...compare(b.r,a.r).totals},expected);
    for(const patch of [{chrom:'chr2'},{assembly:'mm10'},{track:'E058'},{segments:[]},
        {unmapped_bases:-1},{ambiguous_bases:-1},
        ...[['A','A'],['bad'],[0],null].map(states=>({segments:[{start,end:locus.end,states}]}))]){
        assert.throws(()=>validate({...a.r,...patch},'E057',locus,catalog));
    }
}
console.log('Verified 500 pairs of tracks,',count,'individual bases, reversed inputs and 5,000 invalid responses.');
