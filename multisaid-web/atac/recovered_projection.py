"""Verify additional ATAC objects against retained counts and GEO, then export
small bounded peak blocks for the browser. Run on the processing host in a new
output directory. No modification of frozen inputs or export of source barcodes.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np
from scipy import sparse, io
from sklearn.decomposition import TruncatedSVD
from sklearn.manifold import trustworthiness
from sklearn.preprocessing import normalize

PINS = {
    "GSM7244926": ("GSE230842", "1e8a25b0949a2384dcf8593d099c30f41e8dd134dbd90b001824f48de1125e81"),
    "GSM7108146": ("GSE227783", "27c6f0165f70df79f2420fb7d36bc10705f45a6ea7110a6a40e61dc3a82d0a56"),
    "GSM5397136": ("GSE178758", "683e7cf447b6a717bb9902dbff9a428edc1d02098c661b3828b4192f4dc932a2"),
    "GSM5696149": ("GSE189210", "a8555f92337dd20092950589884e11ae5495b670bc30c4c1a578fcc641663874"),
    "GSM8539203": ("GSE278069", "38540fba4beb3304e42af1580cf62964bb75fc4560f84a9af1425a0539f6d564"),
    "GSM8539201": ("GSE278069", "28db61f2e19725bd6925a930257660fffdca090e4467f6f829a81a92521c3e69"),
    "GSM8539202": ("GSE278069", "6aa8918c5f9c9a32875b28df8ef319c2436eae918665e6fa6d60dcee521cc9bf"),
    "GSM8539204": ("GSE278069", "8c563f855b45254c5fd143af70c3e6a372804cfd739c16743e5bcea92068e6d7"),
}


def require(test, message):
    if not test:
        raise ValueError(message)


def digest(path):
    sha = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b''):
            sha.update(chunk)
    return sha.hexdigest()


def names(h, dim):
    return h[dim][h[dim].attrs['_index']].asstr()[:].tolist()


def counts(h):
    raw = h['X']
    require(raw.attrs['encoding-type'] == 'csr_matrix', 'CSR expected')
    x = sparse.csr_matrix((raw['data'][:], raw['indices'][:], raw['indptr'][:]), shape=tuple(raw.attrs['shape']))
    x.check_format(full_check=True)
    x.sum_duplicates()
    x.eliminate_zeros()
    require(x.dtype.kind in 'iu' and 0 < x.data.min() <= x.data.max() < 65536, 'Non-count matrix')
    return x


HUMAN_COUNTS = {
    'GSM7244926': (103354, 17864141, 37408154),
}
GEO_PREFIXES = {
    'GSM7108146': '_12month_Ctrl_',
    'GSM5696149': '_',
    'GSM5397136': '_POD7-I_',
    'GSM8539201': '_UW_filtered_peak_',
    'GSM8539202': '_D12_filtered_peak_',
    'GSM8539203': '_D21_filtered_peak_',
    'GSM8539204': '_D28_filtered_peak_',
}
RECOVERY_20261219 = ('GSM5696149','GSM8539201','GSM8539203','GSM7108146')


def verify(root, gsm):
    study, pin = PINS[gsm]
    if __package__:
        from .verify_roster import HUMAN_QC, followup, table
    else:
        from verify_roster import HUMAN_QC, followup, table
    human = gsm in HUMAN_QC
    species, build, assembly = ('human', 'hg38', 'GRCh38') if human else ('mouse', 'mm10', 'GRCm38')
    sample = gsm + '_12month_Ctrl_matrix.mtx_processed' if gsm == 'GSM7108146' else gsm
    if human:
        sample = HUMAN_QC[gsm]['sample']
    if human or gsm in ('GSM5696149', 'GSM7108146'):
        original = table(root,'unified_release_20261123_v6/held_objects.tsv')[study,sample]
        verified = followup(root,gsm,study,sample,original)
        require(verified['matrix'] == pin, 'Unexpected author recovery')
    if human or gsm in RECOVERY_20261219:
        recovery = root/'ai_minutes_recovery_20261219_01'
        if human or gsm == 'GSM7108146':
            recovery = recovery/'long'
        src = recovery/gsm/'strict_qc'/'singlets'/study/sample/'receipt.json'
    else:
        src, = (root/'held_recovery_20261121').glob('**/singlets/'+study+'/'+gsm+'*/receipt.json')
    record = json.loads(src.read_text())
    name = record['sample']
    h5 = Path(record['release_object'])
    require(h5.parent == src.parent and h5.stat().st_size == record['bytes'] and
            digest(h5) == record['sha256'] == pin and record['gse'] == study and
            name.split('_')[0] == gsm and record['status'] == 'PASS' and
            record['species'] == species and record['assembly'] == build, 'Receipt mismatch')
    qc = json.loads((src.parents[3]/'fragment_qc_result.json').read_text())
    require(qc['gse'] == study and qc['sample'] == name and qc['reference_build'] == build and
            qc['matched_barcodes'] == qc['matrix_barcodes'] == record['cells_before'], 'Incomplete barcode match')
    if human or gsm in RECOVERY_20261219:
        require(name == sample and qc['input_status'] == 'fragment_metrics_completed' and
                qc['reference_status'] == 'verified_source_metadata' and
                qc['path'] == record['source_object'] and qc['qc_table'] == record['fragment_qc_table'],
                'New QC and singlet receipts disagree')
    require(record['depth_tss_eligible_cells'] == record['cells_scored'] ==
            record['cells_after'] + record['doublets_removed'], 'Doublet count mismatch')
    with h5py.File(h5, 'r') as h:
        ids, peaks, x = names(h, 'obs'), names(h, 'var'), counts(h)
        require(len(ids) == len(set(ids)) == record['cells_after'] and len(set(peaks)) == len(peaks)
                and x.shape == (len(ids), len(peaks)), 'Axis mismatch')
        obs = h['obs']
        calls = obs['qc_doublet_call']
        codes = calls['codes'][:]
        require((codes >= 0).all() and (calls['categories'].asstr()[:][codes] == 'singlet').all(),
                'Non-singlet label')
        score = obs['qc_doublet_score'][:]
        require(((score >= 0) & (score <= .5)).all(), 'Doublet score')
        depth = obs['qc_nuclear_records'][:]
        tss = obs['qc_TSS_101bp_over_distal_200bp'][:]
        require((depth >= 1000).all() and np.isfinite(tss).all() and (tss >= 4).all(), 'Depth / TSS')
        require(np.array_equal(obs['total_peak_counts'][:], x.sum(axis=1).A1), 'Peak totals')
    with gzip.open(record['fragment_qc_table'], 'rt') as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
    q = {r['barcode_id']: r for r in rows}
    require(len(q) == len(rows) == record['cells_before'] and set(ids) <= set(q), 'QC labels')
    require(np.array_equal([int(q[i]['nuclear_records']) for i in ids], depth) and
            np.allclose([float(q[i]['TSS_101bp_over_distal_200bp']) for i in ids], tss), 'QC readback')
    print(gsm, 'QC and checksum verified', x.shape, x.nnz, flush=True)
    with h5py.File(record['source_object'], 'r') as source:
        rows = names(source, 'obs')
        ix = {k: i for i, k in enumerate(rows)}
        require(len(rows) == len(ix) and set(rows) == set(q) and names(source, 'var') == peaks, 'Standard axes')
        standard = counts(source)
        require((standard[[ix[k] for k in ids]] != x).nnz == 0, 'Standard counts')
        peak_depths = standard.sum(axis=1).A1
        del standard
    folder = src.parents[4] if gsm == 'GSM5696149' else root.parents[1]/'ATAC'/study/gsm
    suffixes = ('barcodes.tsv.gz','peaks.bed.gz','matrix.mtx.gz')
    if human:
        # GEO spells the GSM7244925 peak-file prefix NORMALl. Match exact filenames by suffix.
        inputs = json.loads(Path(__file__).with_name('matrix_inputs.json').read_bytes())[gsm]
        original_files = inputs['geo_sha256']
        require(inputs['study'] == study and inputs['assembly'] == build and
                inputs['input_sha256'] == original['source_sha256'] and
                len(original_files) == 3 and all(Path(n).name == n and n.startswith(gsm+'_')
                                                for n in original_files), 'GSE230842 inputs')
        files = []
        for suffix in suffixes:
            name, = [n for n in original_files if n.endswith('_'+suffix)]
            files.append(folder/name)
        require({p.name:digest(p) for p in files} == original_files, 'Changed GSE230842 GEO inputs')
    else:
        prefix = gsm + GEO_PREFIXES[gsm]
        files = [folder/(prefix+s) for s in suffixes]
    with gzip.open(files[0],'rt') as f:
        barcodes = [gsm+'::'+r.strip() for r in f]
    with gzip.open(files[1],'rt') as f:
        intervals = [f'{a}:{b}-{c}' for a,b,c,*_ in csv.reader(f,delimiter='\t')]
    require(barcodes == rows and intervals == peaks, 'GEO axes')
    if human or gsm in ('GSM5696149', 'GSM7108146'):
        expected_peaks = HUMAN_COUNTS[gsm][0] if human else (172155 if gsm == 'GSM7108146' else 92285)
        require(len(peaks) == expected_peaks and list(q) == barcodes and
                all(key == gsm+'::'+r['source_barcode'] for key,r in q.items()), 'Author IDs')
        require(all(int(q[i]['tss_flank_insertions']) >= 10 for i in ids) and
                (x.sum(axis=1).A1 >= 10).all(), 'Strict flank or peak depth')
    if gsm == 'GSM7108146':
        expected = {
            'GSM7108146_12month_Ctrl_barcodes.tsv.gz': '90a1ff016901dbce4f6654bc6a3d70384d8ed69d0c394b2c7c75b3484d7fe4d4',
            'GSM7108146_12month_Ctrl_matrix.mtx.gz': 'b3031a703b93efe9aa982df46d197ca4b46326a6289c5235496e8f4aa0ffbc3b',
            'GSM7108146_12month_Ctrl_peaks.bed.gz': '3c8d44dbd11f9588a751dea9891081193757fb7efb3087304a23c7517bdc2294',
        }
        require({p.name:digest(p) for p in files} == expected, 'Changed GSE227783 GEO inputs')
    if human or gsm == 'GSM7108146':
        with gzip.open(src.parent/'doublet_scores.tsv.gz', 'rt') as f:
            scores = list(csv.DictReader(f, delimiter='\t'))
        eligible = [i for i, n in zip(rows, peak_depths)
                    if n >= 10 and int(q[i]['nuclear_records']) >= 1000 and
                    int(q[i]['tss_flank_insertions']) >= 10 and float(q[i]['TSS_101bp_over_distal_200bp']) >= 4]
        probs = np.array([float(r['doublet_probability']) for r in scores])
        require(len(eligible) == record['cells_scored'] and [r['barcode_id'] for r in scores] == eligible and
                ((0 <= probs) & (probs <= 1)).all(), 'Scoring membership')
        require(ids == [i for i, p in zip(eligible, probs) if p <= .5] and
                np.allclose(score, probs[probs <= .5], rtol=1e-12, atol=1e-12) and
                (len(peaks), x.nnz, x.sum()) == (HUMAN_COUNTS[gsm] if human else (172155, 44456733, 107543968)),
                'Scored singlets')
    print(gsm, 'Checked all original GEO axes', flush=True)
    matrix = io.mmread(str(files[2])).T.tocsr()
    require(matrix.shape == (len(rows), len(peaks)) and (matrix[[ix[k] for k in ids]] != x).nnz == 0,
            'GEO counts')
    if human or gsm in ('GSM5696149', 'GSM7108146'):
        with h5py.File(record['source_object'], 'r') as source:
            require((counts(source) != matrix).nnz == 0, 'Full deposited peak matrix')
    print(gsm, 'All original GEO counts matched', flush=True)
    report = dict(library=gsm,study=study,assembly=assembly,sha256=pin,
                  originals={p.name:digest(p) for p in files},
                  cellsBefore=len(rows),eligible=record['cells_scored'],doublets=record['doublets_removed'],
                  cells=len(ids),peaks=len(peaks),nonzero=x.nnz,total=int(x.sum()),scope='recovered')
    return x, peaks, report


def embedding(x, report):
    from umap import UMAP
    present = x.getnnz(axis=1) > 0
    features = np.flatnonzero(x.getnnz(axis=0) >= 3)
    z = x[present][:,features].astype('f')
    require((z.getnnz(axis=1) > 0).all(), 'An empty row would enter the embedding')
    z = normalize(z, norm='l1')
    z = z.multiply(np.log1p(z.shape[0]/z.getnnz(axis=0)).astype('f')).tocsr()
    z.data = np.log1p(z.data * 10000)
    latent = TruncatedSVD(n_components=31, random_state=41).fit_transform(z)[:,1:]
    xy = UMAP(n_components=2, n_neighbors=15, metric='cosine', random_state=41, n_jobs=1).fit_transform(latent)
    require(np.isfinite(xy).all(), 'Nonfinite embedding')
    quality = float(trustworthiness(latent, xy, n_neighbors=15, metric='cosine'))
    require(quality > .5, 'Poor neighborhood agreement')
    report.update(features=len(features),trust15=quality,projected=len(xy))
    return [[int(i),float(a),float(b)] for i,(a,b) in zip(np.flatnonzero(present),xy)]


def write(path, payload):
    raw = json.dumps(payload,separators=(',',':'),allow_nan=False).encode()
    with path.open('xb') as f:
        f.write(gzip.compress(raw,compresslevel=6,mtime=0))
    require(gzip.decompress(path.read_bytes()) == raw, 'Bad compressed data')
    return hashlib.sha256(raw).hexdigest()


def project(root, out, gsm):
    x, peaks, report = verify(root,gsm)
    coords = embedding(x, report)
    export(x, peaks, report, coords, out)


def export(x, peaks, report, coords, out, step=2048):
    gsm = report['library']
    print(report,flush=True)
    out.mkdir(parents=True, exist_ok=False)
    peak_hash = write(out/'index.json.gz',dict(**report,coords=coords,axis=peaks))
    c = x.tocsc()
    c.sort_indices()
    require(c.shape[0] < 65536 and (c.tocsr() != x).nnz == 0, 'Transposed matrix mismatch')
    hashes = []
    for lo in range(0,c.shape[1],step):
        block = c[:,lo:lo+step]
        # Exact integer sparse columns, little-endian. Delta code row indices within the block.
        delta = np.diff(block.indices.astype('<u2'), prepend=np.zeros(1,dtype='<u2'))
        b = block.indptr.astype('<u4').tobytes()+delta.astype('<u2').tobytes()+block.data.astype('<u2').tobytes()
        path = out/f'{lo}.bin.gz'
        path.write_bytes(gzip.compress(b,compresslevel=6,mtime=0))
        r = gzip.decompress(path.read_bytes())
        p = np.frombuffer(r,'<u4',count=block.shape[1]+1)
        idx, val = np.frombuffer(r,'<u2',offset=p.nbytes).reshape(2,-1)
        check = sparse.csc_matrix((val,np.cumsum(idx,dtype='<u2'),p),shape=block.shape)
        require((check != block).nnz == 0,'Block readback')
        hashes.append(hashlib.sha256(b).hexdigest())
    (out/'manifest.json').write_text(json.dumps(dict(**report,step=step,blocks=hashes,index=peak_hash)))
    print('VERIFIED',gsm,len(hashes),'blocks, manifest SHA-256',digest(out/'manifest.json'),flush=True)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('atac',type=Path)
    cli.add_argument('out',type=Path)
    cli.add_argument('library',choices=PINS)
    args = cli.parse_args()
    project(args.atac.resolve(),args.out.resolve(),args.library)
