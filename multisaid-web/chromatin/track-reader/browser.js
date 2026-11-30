// Browser entry point. Rebuild chip-bigwig.js using the pinned package and lockfile.
import {BigWig} from '@gmod/bbi';

const release = '/data/20261125-chromatin-v1/';
const blockSize = 65536;
const files = new Map();
const blocks = new Map();
let catalogPromise;
let active = 0;
const waiting = [];

async function limitedFetch(url, range) {
    if (active >= 2) await new Promise(resolve => waiting.push(resolve));
    else active++;
    try {
        const response = await fetch(url, {headers: {Range: range}, redirect: 'error'});
        if (response.status !== 206) {
            await response.body?.cancel();
            throw new Error('The archived track did not return the requested byte range.');
        }
        return {range: response.headers.get('Content-Range'), data: new Uint8Array(await response.arrayBuffer())};
    } finally {
        const next = waiting.shift();
        if (next) next();
        else active--;
    }
}

async function trackCatalog() {
    const response = await fetch(release + 'release-manifest.json', {redirect:'error'});
    if (!response.ok) throw new Error('The archived signal track manifest is unavailable.');
    const manifest = await response.json();
    if (manifest.release !== '20261125-chromatin-v1' || manifest.source_release !== 'chip-cut-v1.0.0-20260919')
        throw new Error('The archived track release changed.');
    const tracks = new Map();
    for (const item of manifest.artifacts) {
        if (item.kind !== 'bigWig') continue;
        const species = {GRCh38: 'human', GRCm38: 'mouse'}[item.assembly];
        const expected = 'artifacts/chromatin/cataloged/data/tracks/bigwig/' + species + '/' + item.sample + '/' + item.sample + '.CPM.bw';
        if (!species || !/^GSM\d+$/.test(item.sample) || item.path !== expected || !Number.isSafeInteger(item.bytes)
            || item.bytes <= 0 || tracks.has(item.sample)) throw new Error('Ambiguous track in the release manifest.');
        tracks.set(item.sample, item);
    }
    return tracks;
}

function block(track, start) {
    const key = track.path + ':' + start;
    let bytes = blocks.get(key);
    if (bytes) {
        blocks.delete(key);
        blocks.set(key, bytes);
        return bytes;
    }
    const end = Math.min(start + blockSize, track.bytes) - 1;
    bytes = limitedFetch(release + track.path, 'bytes=' + start + '-' + end).then(result => {
        if (result.range !== 'bytes ' + start + '-' + end + '/' + track.bytes || result.data.length !== end - start + 1)
            throw new Error('Signal bytes do not match the released track bounds.');
        return result.data;
    });
    blocks.set(key, bytes);
    if (blocks.size > 128) blocks.delete(blocks.keys().next().value);
    bytes.catch(() => { if (blocks.get(key) === bytes) blocks.delete(key); });
    return bytes;
}

function reader(track) {
    if (!files.has(track.path)) {
        const filehandle = {
            async read(length, position, opts = {}) {
                opts.signal?.throwIfAborted();
                const end = Math.min(position + length, track.bytes);
                if (end <= position) return new Uint8Array();
                const data = new Uint8Array(end - position);
                for (let offset = position; offset < end;) {
                    const start = Math.floor(offset / blockSize) * blockSize;
                    const buffer = await block(track, start);
                    const stop = Math.min(end, start + buffer.length);
                    data.set(buffer.subarray(offset - start, stop - start), offset - position);
                    offset = stop;
                    opts.signal?.throwIfAborted();
                }
                return data;
            }
        };
        if (files.size >= 8) files.delete(files.keys().next().value);
        files.set(track.path, new BigWig({filehandle}));
    }
    return files.get(track.path);
}

// Full-resolution bedGraph intervals. Missing bases are excluded from the denominator.
function summarize(features, start, end, count) {
    const span = end - start;
    const bins = Array.from({length:count}, (_, i) => ({
        start: start + Math.floor(i * span / count), end: start + Math.floor((i + 1) * span / count),
        value:null, covered:0, sum:0
    }));
    for (const feature of features) {
        if (feature.summary || !Number.isFinite(feature.score)) throw new Error('Invalid native track record.');
        const left = Math.max(start, feature.start), right = Math.min(end, feature.end);
        if (left >= right) continue;
        const firstBin = Math.ceil((left - start + 1) * count / span) - 1;
        for (let i = firstBin; i < count && bins[i].start < right; i++) {
            const bin = bins[i];
            const width = Math.min(bin.end, right) - Math.max(bin.start, left);
            bin.sum += feature.score * width;
            bin.covered += width;
        }
    }
    return bins.map(({start, end, covered, sum}) => {
        if (covered > end - start) throw new Error('Overlapping measurements in native track.');
        return {start, end, covered, value:covered ? sum / covered : null};
    });
}

window.readChipSignal = async function ({experiment, sample, chrom, start, end, bins = 100, signal}) {
    if (!experiment?.replicates?.includes(sample) || (typeof chrom !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(chrom))) throw new Error('Sample or chromosome does not belong to this experiment.');
    if (![start,end,bins].every(Number.isSafeInteger) || start < 0 || end <= start || end - start > 500000 || bins < 1 || bins > 256)
        throw new Error('Use a genomic interval of 1–500,000 bases.');
    const tracks = await (catalogPromise ??= trackCatalog().catch(error => { catalogPromise = undefined; throw error; }));
    signal?.throwIfAborted();
    const track = tracks.get(sample);
    if (!track || track.assembly !== experiment.assembly) throw new Error('No released track matches this sample and assembly.');
    const file = reader(track);
    const header = await file.getHeader({signal});
    const ref = header.refsByNumber[header.refsByName[chrom]];
    if (!ref || start >= ref.length) throw new Error('Interval lies outside this track chromosome.');
    end = Math.min(end, ref.length);
    // Request native (unzoomed) features, even for broad display windows.
    const features = await file.getFeatures(chrom,start,end,{scale:100,signal});
    signal?.throwIfAborted();
    return {sample, assembly:track.assembly, chrom, start, end,
        bins:summarize(features, start, end, Math.min(bins,end-start))};
};
