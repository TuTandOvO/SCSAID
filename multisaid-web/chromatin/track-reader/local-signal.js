// The footprint panels only read the selected local file. No URLs or zoom summaries.
import {BigWig} from '@gmod/bbi';

function requireTrack(ok,reason) {
    if (!ok) throw new Error(reason);
}

export async function readSignal(file,{chrom,start,end},signal) {
    signal.throwIfAborted();
    requireTrack(Number.isInteger(start)&&Number.isInteger(end)&&start>=30&&end<=2147483617&&
        end-start>=51&&end-start<=20000,'Select 51 to 20,000 bases with room for 30 bases on each side.');
    const left=start-30,right=end+30;
    // Restrict each query to bounded slices, even if the file has a malformed index.
    let budget=64*1024**2;
    const filehandle={
        async read(length,position) {
            signal.throwIfAborted();
            requireTrack(Number.isSafeInteger(position)&&position>=0&&Number.isSafeInteger(length)&&length>=0&&
                length<=16*1024**2&&position<file.size,'Invalid or oversized BigWig index block.');
            const end=Math.min(file.size,position+length);
            budget-=end-position;
            requireTrack(budget>=0,'BigWig index is too large for a local region query.');
            const chunk=new Uint8Array(await file.slice(position,end).arrayBuffer());
            signal.throwIfAborted();
            return chunk;
        }
    };
    const signature=await filehandle.read(4,0);
    requireTrack(signature.length===4&&new DataView(signature.buffer).getUint32(0,true)===0x888ffc26,
        'Choose a valid BigWig file with corrected signal.');
    const track=new BigWig({filehandle});
    const header=await track.getHeader({signal});
    signal.throwIfAborted();
    requireTrack(header.fileType==='bigwig'&&Object.hasOwn(header.refsByName,chrom),
        'Chromosome not found. Check the spelling and the chr prefix.');
    const ref=header.refsByNumber[header.refsByName[chrom]];
    requireTrack(ref&&Number.isSafeInteger(ref.length)&&right<=ref.length,
        'The interval and 30 bases on each side must fit on this chromosome.');
    const features=await track.getFeatures(chrom,left,right,{scale:100,signal});
    signal.throwIfAborted();
    const values=new Float32Array(right-left).fill(NaN);
    for(const row of features) {
        requireTrack(!row.summary&&Number.isSafeInteger(row.start)&&Number.isSafeInteger(row.end)&&
            row.start>=0&&row.start<row.end&&row.end<=ref.length&&Number.isFinite(row.score)&&Math.abs(row.score)<=1e20,
            'Expected finite, full-resolution BigWig values.');
        const lo=Math.max(left,row.start),hi=Math.min(right,row.end);
        for(let i=lo;i<hi;i++) {
            requireTrack(Number.isNaN(values[i-left]),'Multiple signal values cover the same base.');
            values[i-left]=row.score;
        }
    }
    const gap=values.findIndex(Number.isNaN);
    requireTrack(gap<0,'Missing BigWig signal at '+chrom+':'+(left+gap)+'. Include all bases and both 30 bp flanks, with explicit zeros.');
    return {values,length:ref.length};
}

window.readATACSignal=readSignal;
