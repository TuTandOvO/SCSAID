'use strict';
// Reference calculations for offline validation only.
const referenceLimit=8*1024*1024;
const referenceName=/^[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,249}$/;
const refText=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
function referenceEntry(map,name,length,md5='') {
    if (!referenceName.test(name)||!/^\d+$/.test(length)||+length<1||+length>2147483647||
        (md5&&!/^[0-9a-f]{32}$/i.test(md5))) throw Error('Invalid contig name, length or M5 checksum.');
    if (map.has(name)) throw Error('Duplicate contig '+name+'.');
    if (map.size>=50000) throw Error('Use a dictionary with at most 50,000 contigs.');
    map.set(name,{length:+length,md5:md5.toLowerCase()});
}
function referenceDictionary(text,allowIndex) {
    const lines=text.split(/\r?\n/).filter(Boolean),sam=lines[0]?.startsWith('@');
    if (!sam&&!allowIndex) throw Error('Choose a BAM or a SAM header with @SQ records.');
    const result=new Map();
    for (const line of lines) {
        if (sam) {
            if (/^@(HD|RG|PG|CO)(\t|$)/.test(line)) continue;
            if (!line.startsWith('@SQ\t')) throw Error('Provide header lines only, without SAM alignment records.');
            const tags=new Map();
            for (const field of line.split('\t').slice(1)) {
                const key=field.slice(0,2);
                if (field[2]!==':'||!field.slice(3)||tags.has(key)) throw Error('Invalid or duplicate @SQ field.');
                tags.set(key,field.slice(3));
            }
            if (!tags.has('SN')||!tags.has('LN')) throw Error('Each @SQ needs SN and LN.');
            referenceEntry(result,tags.get('SN'),tags.get('LN'),tags.get('M5'));
        } else {
            const fields=line.split('\t');
            const [name,size,offset,bases,width]=fields;
            if (fields.length!==5||fields.slice(1).some(s=>!/^\d+$/.test(s)||!Number.isSafeInteger(+s))||
                +offset<1||+bases<1||+bases>+size||+width<+bases||+width>+bases+2)
                throw Error('Choose a five-column FASTA index (.fai) or a sequence dictionary (.dict).');
            referenceEntry(result,name,size);
        }
    }
    if (!result.size) throw Error('No contigs found in the sequence dictionary.');
    return result;
}
async function referenceInflate(blob,limit,active) {
    if (typeof DecompressionStream==='undefined') throw Error('Open plain text dictionaries in this browser.');
    const reader=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks=[];
    let total=0;
    try {
        while (true) {
            active.throwIfAborted();
            const {done,value}=await reader.read();
            if (done) break;
            total+=value.length;
            if (total>limit) throw Error('Decompressed file exceeds the allowed size.');
            chunks.push(value);
        }
        return new Uint8Array(await new Blob(chunks).arrayBuffer());
    } finally {reader.cancel().catch(()=>{});}
}
// Read only BGZF blocks needed for the BAM header, even for multi-gigabyte files.
async function bamDictionary(file,active) {
    const buf=new Uint8Array(referenceLimit),view=new DataView(buf.buffer);
    let offset=0,available=0;
    async function need(end) {
        active.throwIfAborted();
        if (end>referenceLimit) throw Error('BAM header exceeds 8 MiB.');
        while (available<end) {
            if (offset>=file.size||offset>referenceLimit*2) throw Error('Truncated or oversized BAM header.');
            const block=file.slice(offset,offset+65536);
            const prefix=new Uint8Array(await block.arrayBuffer());
            const u16=i=>prefix[i]+256*prefix[i+1];
            if (prefix.length<26||prefix[0]!==31||prefix[1]!==139||prefix[2]!==8||prefix[3]!==4)
                throw Error('Expected a BGZF-compressed BAM header.');
            const stop=12+u16(10);
            if (stop>prefix.length-8) throw Error('Truncated BGZF fields.');
            let size=0;
            for (let i=12;i<stop;) {
                if (i+4>stop||i+4+u16(i+2)>stop) throw Error('Invalid BGZF field.');
                if (prefix[i]===66&&prefix[i+1]===67) {
                    if (size||u16(i+2)!==2) throw Error('Invalid BGZF block length.');
                    size=1+u16(i+4);
                }
                i+=4+u16(i+2);
            }
            if (size<stop+8||size>prefix.length) throw Error('Truncated or invalid BGZF block.');
            const raw=await referenceInflate(new Blob([prefix.subarray(0,size)]),65536,active);
            active.throwIfAborted();
            if (!raw.length) throw Error('BAM ended before the sequence dictionary was complete.');
            buf.set(raw.subarray(0,referenceLimit-available),available);
            available=Math.min(referenceLimit,available+raw.length);
            offset+=size;
        }
    }
    await need(8);
    if (view.getUint32(0,true)!==0x014d4142) throw Error('Invalid BAM signature.');
    let pos=8+view.getUint32(4,true);
    await need(pos+4);
    const text=refText(buf.subarray(8,pos));
    const header=/^@SQ\t/m.test(text)?referenceDictionary(text,false):null;
    const count=view.getUint32(pos,true);
    pos+=4;
    if (!count||count>50000) throw Error('BAM requires 1–50,000 contigs.');
    const rows=new Map(),expected=header?.keys();
    for (let i=0;i<count;i++) {
        await need(pos+4);
        const len=view.getUint32(pos,true);
        pos+=4;
        if (len<2||len>251) throw Error('Invalid BAM contig name length.');
        await need(pos+len+4);
        if (buf[pos+len-1]!==0) throw Error('Unterminated BAM contig name.');
        const name=refText(buf.subarray(pos,pos+len-1)),length=view.getInt32(pos+len,true);
        pos+=len+4;
        if (header&&(expected.next().value!==name||header.get(name)?.length!==length))
            throw Error('BAM binary dictionary disagrees with its @SQ header.');
        referenceEntry(rows,name,String(length),header?.get(name)?.md5);
    }
    if (header&&header.size!==count) throw Error('BAM dictionary counts disagree.');
    return rows;
}
// SAM v1 section 1.3.2 uses MD5 for M5 interoperability, never for authentication.
const m5Round=Int32Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*4294967296));
const m5Rotate=[7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21];
class SequenceM5 {
    constructor() {
        this.state=new Int32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476]);
        this.block=new Uint8Array(64);
        this.words=new Int32Array(16);
        this.size=0;
    }
    compress() {
        const s=this.state,x=this.words,p=this.block;
        for(let j=0;j<64;j+=4) x[j>>2]=p[j]|p[j+1]<<8|p[j+2]<<16|p[j+3]<<24;
        let a=s[0],b=s[1],c=s[2],d=s[3];
        for(let i=0;i<64;i++){
            let f,g;
            if(i<16){f=(b&c)|(~b&d);g=i;}
            else if(i<32){f=(d&b)|(~d&c);g=(5*i+1)&15;}
            else if(i<48){f=b^c^d;g=(3*i+5)&15;}
            else {f=c^(b|~d);g=(7*i)&15;}
            const v=(a+f+x[g]+m5Round[i])|0,k=m5Rotate[((i>>4)<<2)+(i&3)];
            a=d;d=c;c=b;b=(b+((v<<k)|(v>>>(32-k))))|0;
        }
        s[0]+=a;s[1]+=b;s[2]+=c;s[3]+=d;
    }
    push(byte) {
        this.block[this.size++&63]=byte;
        if(!(this.size&63)) this.compress();
    }
    finish() {
        const length=this.size;
        this.push(128);
        while((this.size&63)!==56) this.push(0);
        const tail=new DataView(this.block.buffer);
        tail.setUint32(56,length*8,true);
        tail.setUint32(60,Math.floor(length/536870912),true);
        this.compress();
        let hex='';
        for(const word of this.state) for(let i=0;i<32;i+=8)
            hex+=((word>>>i)&255).toString(16).padStart(2,'0');
        return hex;
    }
}
// Keep only the current header and a single hash block per sequence.
async function fastaDictionary(file,gzip,active,progress) {
    const max=8*1024**3;
    if (file.size>max) throw Error('Use a FASTA file up to 8 GiB.');
    let stream=file.stream();
    if(gzip) {
        if(typeof DecompressionStream==='undefined') throw Error('Use plain FASTA in this browser.');
        stream=stream.pipeThrough(new DecompressionStream('gzip'));
    }
    const reader=stream.getReader(),map=new Map();
    const allowed=new Uint8Array(128);
    for(const c of 'ACGTURYSWKMBDHVN') allowed[c.charCodeAt(0)]=1;
    let header=null,name='',hash=null,bol=true,total=0,last=0;
    function finish(){
        if(!hash) return;
        if(!hash.size) throw Error('Empty FASTA sequence for '+name+'.');
        referenceEntry(map,name,hash.size,hash.finish());
    }
    const cancel=()=>reader.cancel().catch(()=>{});
    active.addEventListener('abort',cancel,{once:true});
    try {
        while(true){
            active.throwIfAborted();
            const {value,done}=await reader.read();
            active.throwIfAborted();
            if(done)break;
            total+=value.length;
            if(total>max) throw Error('FASTA exceeds 8 GiB after decompression.');
            for(let i=0;i<value.length;i++) {
                const c=value[i];
                if(c===10||c===13) {
                    if(header!==null) {
                        name=refText(new Uint8Array(header)).split(/[ \t]/,1)[0];
                        if(!referenceName.test(name))throw Error('Invalid or missing FASTA sequence name.');
                        header=null;
                        hash=new SequenceM5();
                    }
                    bol=true;continue;
                }
                if(bol&&c===62) {
                    finish();hash=null;header=[];bol=false;continue;
                }
                bol=false;
                if(header!==null){
                    if(header.length>=8192)throw Error('FASTA header exceeds 8 KiB.');
                    header.push(c);continue;
                }
                if(c===32||c===9)continue;
                if(!hash)throw Error('Expected a FASTA header starting with >.');
                const base=c>=97&&c<=122?c-32:c;
                if(!allowed[base])throw Error('Invalid FASTA base in '+name+'. Use ungapped IUPAC sequences.');
                if(hash.size>=2147483647)throw Error('FASTA contig exceeds the SAM length limit.');
                hash.push(base);
            }
            if(total-last>=1024*1024){
                last=total;
                progress?.(total,map.size);
                await new Promise(resolve=>setTimeout(resolve,0));
            }
        }
        if(header!==null||!hash)throw Error('Missing or incomplete FASTA sequence.');
        finish();
        progress?.(total,map.size);
        return map;
    } finally {
        active.removeEventListener('abort',cancel);
        cancel();
    }
}
async function referenceInput(file,kind,active,progress) {
    active.throwIfAborted();
    if (!file?.size) throw Error('Choose both an alignment header and a reference file.');
    const start=new Uint8Array(await file.slice(0,2).arrayBuffer());
    const gzip=start[0]===31&&start[1]===139;
    if (kind==='bam'&&gzip) return bamDictionary(file,active);
    if (kind==='ref'&&(start[0]===62||/\.(fa|fna|fasta)(\.gz)?$/i.test(file.name||'')))
        return fastaDictionary(file,gzip,active,progress);
    if (file.size>referenceLimit) throw Error('Text files must be at most 8 MiB.');
    const bytes=gzip?await referenceInflate(file,referenceLimit,active):new Uint8Array(await file.arrayBuffer());
    active.throwIfAborted();
    const text=refText(bytes);
    return kind==='aliases'?text:referenceDictionary(text,kind==='ref');
}
function referenceComparison(bam,ref,aliasText='') {
    const aliases=new Map(),used=new Set(),rows=[];
    for (const line of aliasText.split(/\r?\n/)) {
        if (!line||line.startsWith('#')) continue;
        const fields=line.split('\t'),[name,target]=fields;
        if (![2,3].includes(fields.length)||!name||!target) throw Error('Use tab-separated alias and reference names.');
        if (!bam.has(name)) continue;
        if (!referenceName.test(target)||aliases.has(name)&&aliases.get(name)!==target)
            throw Error('Conflicting or invalid aliases for '+name+'.');
        if (ref.has(name)&&name!==target) throw Error('An alias cannot override an exact match for '+name+'.');
        aliases.set(name,target);
    }
    for (const [name,x] of bam) {
        const target=aliases.get(name)||name;
        const y=ref.get(target);
        if (y&&used.has(target)) throw Error('Multiple alignment contigs map to '+target+'.');
        if (y) used.add(target);
        const md5=!x.md5||!y?.md5?'Unavailable':x.md5===y.md5?'Equal':'Different';
        const state=!y?'Alignment only':x.length!==y.length?'Length differs':md5==='Different'?'M5 differs':
            name!==target?'Alias':'Exact';
        rows.push([name,x.length,y?target:'',y?.length??'',state,md5,x.md5,y?.md5||'']);
    }
    for (const [name,y] of ref) if (!used.has(name))
        rows.push(['','',name,y.length,'Reference only','Unavailable','',y.md5]);
    return rows;
}

module.exports = {
    referenceComparison,
    referenceDictionary,
    referenceInput
};
