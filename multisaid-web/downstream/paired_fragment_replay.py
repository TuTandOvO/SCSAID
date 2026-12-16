"""Check the shared regulatory-element coordinates and paired insertions from public inputs."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

import h5py
import numpy as np

from cicero_hc_inputs import digest, require, strings, matrix
from paired_links_build import DIGEST, PAIRED
from paired_pilot_replay import load
from paired_rna_readback import GENES, rna_summary
from ssc1_fragment_verify import batches

REGISTRY = 'd53dd192912eee5ac8f37ab39daf0dde3e81d8b95d2d9b4d54edceb971872ebc'
BLACKLIST = '814c02c1a1ddbd869454c94cedda99693b5c18acb6baec517325ab024472dfe1'
REFERENCE = '2ee2a29f43a29d9d96bf1ee654ebcfbc285a10efd31cf333960d6a280ee7213c'
REPORT = 'e7132fc896f827fa9875ae6d6797cac9d9cf3c08a58e631a351d08c1c529dd28'
CHROMS = {'chr'+str(i) for i in (*range(1,23),'X','Y')}


def update(axis, item):
    raw = item.encode('ascii')
    axis.update(len(raw).to_bytes(8, 'big'))
    axis.update(raw)


def exclusions(file):
    result = defaultdict(list)
    require(digest(file) == BLACKLIST, 'Unexpected exclusion file')
    for line in file.read_text().splitlines():
        chrom, a, b, _reason = line.split('\t')
        result[chrom].append((int(a), int(b)))
    return result


def regions(path, excluded):
    # SCREEN repeats the chromosome sequence for several classes. Merge them before checking overlaps.
    index = 0
    last_chrom, last_end = '', 0
    features = defaultdict(list)
    with path.open() as stream:
        for line in stream:
            chrom, a, b, _, name, _classes = line.rstrip().split('\t')
            features[chrom].append((int(a), int(b), name))
    for chrom in sorted(features):
        for a, b, name in sorted(features.pop(chrom)):
            require(chrom in CHROMS and 0 <= a < b and
                    (chrom > last_chrom or (chrom == last_chrom and a >= last_end)), 'Unexpected coordinate order')
            if last_chrom != chrom:
                index = 0
            last_chrom, last_end = chrom, b
            intervals = excluded[chrom]
            while index < len(intervals) and intervals[index][1] <= a:
                index += 1
            if index == len(intervals) or intervals[index][0] >= b:
                yield chrom, a, b, name


def axes(root, wanted, report):
    registry = root/'GRCh38-cCREs.bed'
    require(digest(registry) == REGISTRY, 'Unexpected SCREEN input')
    blocked = exclusions(root/'hg38-blacklist.v2.bed')
    axis = hashlib.sha256()
    count, bases = 0, 0
    found = set()
    by_chr = defaultdict(lambda: ([], [], {}))
    for chrom, a, b, name in regions(registry, blocked):
        update(axis, f'{chrom}:{a}-{b}')
        starts, ends, subset = by_chr[chrom]
        if name in wanted:
            require(wanted[name] == (chrom, a, b) and name not in found, 'Ambiguous target')
            found.add(name)
            subset[len(starts)] = name
        starts.append(a)
        ends.append(b)
        bases += b-a
        count += 1
    require(found == set(wanted) and count == 1059763 and bases == 289057997 and
            axis.hexdigest() == report['ordered_features_sha256'], 'Shared feature axis changed')
    return {c:(np.array(a), np.array(b), subset) for c,(a,b,subset) in by_chr.items()}


def selected_cells(native, proof, report):
    name = proof['sample']
    source = native/'geo'/Path(proof['source_multiome_path']).name
    path = native/'native/human/GSE312129'/(name+'.h5ad')
    require(digest(path) == proof['canonical_atac_sha256'] and digest(source) == proof['source_multiome_sha256'],
            'Unexpected matrix')
    with h5py.File(path) as h:
        ids = strings(h['obs/_index'])
        labels = strings(h['obs/source_barcode'])
        require(np.array_equal(ids, [name+'::'+bc for bc in labels]) and len(set(labels)) == len(labels),
                'Invalid retained identities')
        axis = hashlib.sha256()
        for item in ids:
            update(axis, item)
        require(axis.hexdigest() == report['ordered_barcode_sha256'], 'Common barcode order changed')
    with h5py.File(source) as h:
        m = h['matrix']
        index = {bc:i for i,bc in enumerate(strings(m['barcodes']))}
        rna = strings(m['features/feature_type']) == 'Gene Expression'
        x = matrix(m, tuple(m['shape'][:][::-1]))
        keep, summary = rna_summary(x[[index[b] for b in labels]][:, rna], strings(m['features/id'])[rna],
                                    strings(m['features/name'])[rna], GENES)
    require(summary['cells'] == proof['rna_depth_and_mito_pass_cells'], 'Unexpected paired cohort')
    return labels, keep, summary


def endpoint_keys(starts, ends, cells, left, right):
    require(np.all(left >= 0) and np.all(right > left), 'Invalid fragment')
    for pos in (left, right-1):
        idx = np.searchsorted(starts, pos, side='right')-1
        hit = (idx >= 0) & (pos < ends[idx])
        yield cells[hit].astype(np.int64)*len(starts)+idx[hit]


def recount(path, labels, keep, by_chr, capture=None, *, parts=None):
    observed = {}
    total = np.zeros(len(labels), dtype=np.int64)
    depth = np.zeros_like(total)
    nonzero = detected = retained = 0
    buckets = []
    current = None
    closed = set()

    def finish():
        nonlocal nonzero, detected
        if current is None:
            return
        closed.add(current)
        if current not in by_chr:
            return
        starts, _, targets = by_chr[current]
        keys = np.concatenate(buckets)
        if capture is None:
            nonzero += len(np.unique(keys))
        else:
            unique, counts = np.unique(keys, return_counts=True)
            capture(current, starts, by_chr[current][1], labels, unique, counts)
            nonzero += len(unique)
        cells, positions = np.divmod(keys, len(starts))
        total[:] += np.bincount(cells, minlength=len(labels))
        whole = np.bincount(positions, minlength=len(starts))
        subset = np.bincount(positions[keep[cells]], minlength=len(starts))
        detected += np.count_nonzero(whole)
        for i,name in targets.items():
            observed[name] = (int(whole[i]), int(subset[i]))

    for part in parts if parts is not None else (path,):
        for chrom, n, cells, left, right, support in batches(part, labels):
            if chrom != current:
                finish()
                require(chrom not in closed, 'Noncontiguous contigs')
                buckets = []
                current = chrom
            retained += len(cells)
            if chrom in by_chr:
                require(np.all(support >= 1), 'Invalid read support')
                depth += np.bincount(cells, minlength=len(labels))
                starts, ends, _ = by_chr[chrom]
                buckets.extend(endpoint_keys(starts, ends, cells, left, right))
        finish()
        current = None
        buckets = []
    require(not (by_chr.keys()-closed) and (depth>0).all(), 'Missing primary contig or retained barcode')
    return observed, int(total[keep].sum()), dict(nonzero_entries=nonzero, detected_elements=detected,
        primary_nuclear_fragments=int(depth.sum()), source_nuclear_fragments=retained,
        assigned_ccre_insertions=int(total.sum()), median_cell_ccre_insertion_fraction=float(np.median(total/(2*depth))))


def compare_public(directory, pairs, accession, report, observed):
    """Read the unmodified JSON pages for each gene interval from the public reviewer."""
    found = set()
    for gene in GENES:
        targets = {x['region']: x for x in pairs if x['gene'] == gene}
        chrom, = {x['chr'] for x in targets.values()}
        lo = min(x['start'] for x in targets.values())
        hi = max(x['end'] for x in targets.values())
        pages = json.loads((directory/(gene+'.json')).read_text())
        require(isinstance(pages, list) and pages, 'Empty interval')
        offset = 0
        for page in pages:
            lib, = page['libraries']
            require(offset is not None and page['offset'] == offset and
                    (page['assembly'],page['chrom'],page['start0'],page['end0']) == ('GRCh38',chrom,lo,hi) and
                    lib['accession'] == accession and lib['study'] == 'GSE312129' and
                    lib['nuclei'] == report['cells'] and lib['ccre_insertions'] == report['assigned_ccre_insertions'],
                    'Public interval identity changed')
            for row in page['rows']:
                name = row['element']
                if name not in targets:
                    continue
                expected = targets[name]
                count, = row['insertions']
                rate, = row['per_million_ccre_insertions']
                require(name not in found and (row['start0'],row['end0']) == (expected['start'],expected['end']) and
                        type(count) is int and observed[name][0] == count and
                        abs(1e6*count/lib['ccre_insertions'] - rate) < 1e-6, 'Public region discrepancy')
                found.add(name)
            offset += len(page['rows'])
            require(page['next_offset'] is None or (page['rows'] and page['next_offset'] == offset),
                    'Invalid interval continuation')
            offset = page['next_offset']
        require(offset is None, 'Missing interval pages')
    require(found == set(observed), 'Missing public targets')
    return len(found)


def replay(root, source, proof_file, native, pilot, aggregate, name, public=None, *, capture=None, streamed=None):
    report = root/'atac-GRCh38-ccre-expansion.json'
    require(digest(report) == REPORT and digest(proof_file) == DIGEST[PAIRED+'/summary.json'],
            'Unexpected release or pairing proof')
    item, = [x for x in json.loads(report.read_text())['libraries'] if x['sample'] == name and
             x['study'] == 'GSE312129']
    proof, = [x for x in json.loads(proof_file.read_text())['libraries'] if x['sample'] == name]
    pins = {Path(path).name: pin for path,pin in item['inputs_sha256'].items()}
    fragment_pin, = [pin for path,pin in pins.items() if path.endswith('_atac_fragments.tsv.gz')]
    require((streamed is not None or digest(source) == fragment_pin) and pins['reference.json'] == REFERENCE and
            pins['analysis_ready.h5ad'] == proof['canonical_atac_sha256'], 'Incorrect input archive')
    sample, = [x for x in load(pilot/'donor-design.tsv.gz') if x['gex_gsm'] == name]
    require(sample['atac_sha256'] == item['matrix_sha256'] and sample['rna_sha256'] == proof['paired_matrix_sha256'],
            'Donor table uses other source matrices')
    labels, keep, summary = selected_cells(native, proof, item)
    require(all(summary[field] == int(sample[field]) for field in ('retained','cells','rna_library')),
            'RNA selection differs from the archived donor')
    pairs = load(aggregate)
    wanted = {r['region']:(r['chr'], r['start'], r['end']) for r in pairs}
    require(len(wanted) == len(pairs) == 637, 'Unexpected published panel')
    by_chr = axes(root, wanted, item)
    parts = streamed.parts(source, fragment_pin, by_chr, labels) if streamed is not None else None
    observed, denominator, info = recount(source, labels, keep, by_chr, capture, parts=parts)
    for k,v in info.items():
        require(abs(v-item[k]) < 1e-12 if isinstance(v,float) else v == item[k], 'Count mismatch in '+k)
    require(denominator == int(sample['atac_library']), 'Incorrect paired ATAC denominator')
    archived = [r for r in load(pilot/'donor-values.tsv.gz') if r['donor'] == sample['donor']]
    require(len(archived) == len({r['region'] for r in archived}) == 357, 'Incomplete donor observations')
    for row in archived:
        require(int(row['rna_umi']) == summary['rna_counts'][row['gene']] and
                int(row['atac_insertions']) == observed[row['region']][1] and
                int(row['atac_library']) == denominator and int(row['rna_library']) == summary['rna_library'],
                'Pilot donor observation mismatch')
    public_count = compare_public(public, pairs, name, item, observed) if public else 0
    return dict(accession=name, public_elements_checked=public_count, scientific_status='HOLD', release_eligible=False,
                ccre_features=item['features'], retained=len(labels), paired=int(keep.sum()),
                paired_observations_checked=len(archived), whole_library_checks=list(info),
                full_per_cell_matrix_checked=False, expanded_only_paired_counts_checked=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('reference', 'fragments', 'proof', 'native', 'pilot', 'aggregate'):
        parser.add_argument(field, type=Path)
    parser.add_argument('accession')
    parser.add_argument('--public', type=Path)
    args = parser.parse_args()
    print(json.dumps(replay(args.reference,args.fragments,args.proof,args.native,args.pilot,
                            args.aggregate,args.accession,args.public), indent=2))
