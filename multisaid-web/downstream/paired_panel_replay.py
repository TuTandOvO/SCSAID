"""Private reconstruction of the published eight-gene paired observations."""
import argparse
import csv
import json
import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy import sparse

from cicero_hc_inputs import digest, require, tsv
from paired_archive import chromosome_archives
from cicero_shared_counts import Chromosomes
from cicero_shared_verify import check_counts, read_matrix
from paired_fragment_replay import REPORT, compare_public, replay, selected_cells
from paired_links_build import DIGEST, PAIRED
from paired_pilot_replay import load, permutations, residuals
from paired_rna_readback import GENES

SCHEMA = 'multisaid-private-paired-panel-v1'


def coordinates(path, pairs):
    targets = {(r['chr'], r['start'], r['end']): r['region'] for r in pairs}
    found = {}
    with path.open() as stream:
        reader = csv.reader(stream, delimiter='\t')
        require(next(reader) == ['chrom', 'start0', 'end0'], 'Invalid coordinate header')
        for j, (chrom, a, b) in enumerate(reader):
            name = targets.get((chrom, int(a), int(b)))
            if name:
                require(name not in found, 'Repeated target in feature axis')
                found[name] = j
    require(len(found) == len(pairs) == len(targets), 'Missing or ambiguous coordinates')
    return found


def pooled(x, keep, columns):
    require(keep.dtype == np.bool_ and keep.shape == (x.shape[0],) and keep.any(), 'Invalid paired mask')
    selected = x[:, list(columns.values())]
    all_cells = selected.sum(axis=0, dtype=np.int64).A1
    passed = selected[keep].sum(axis=0, dtype=np.int64).A1
    require(np.all(passed >= 0) and np.all(passed <= all_cells), 'Invalid paired insertion total')
    library = int(x.sum(axis=1, dtype=np.int64).A1[keep].sum())
    return library, {name: (int(a), int(b)) for name, a, b in zip(columns, all_cells, passed, strict=True)}


def cached(folder, pin, accession, fragment_pin):
    path = folder/'verified.json'
    require(digest(path) == pin, 'Unrecognized verification receipt')
    v = json.loads(path.read_text())
    receipt, x = read_matrix(folder, v['matrix_sha256'])
    require(v['schema'] == 'multisaid-ccre-replay-v1' and v['scientific_status'] == 'HOLD' and
            v['release_eligible'] is False and receipt['archive_sha256'] == fragment_pin and
            receipt['accession'] == v['library'] == accession and
            v['verifier_source'] == digest(Path(__file__).with_name('cicero_shared_verify.cpp')) and
            v['protocol_sha256'] == receipt['protocol_sha256'], 'Inconsistent verified source')
    return x, v['totals'], dict(verification_sha256=pin)


class StreamCheck:
    """Run the same independent verifier on each complete chromosome before discarding it."""
    def __init__(self, folder, blocks, accession, counter):
        self.folder = folder
        self.blocks = blocks
        self.accession = accession
        self.counter = counter
        self.totals = {}

    def parts(self, source, pin, axes, labels):
        for chrom, part in chromosome_archives(source, pin, axes, self.folder):
            yield part
            left, right, x = self.blocks.parts[chrom]
            folder = part.parent
            tsv(folder/'elements.tsv', 'chrom start0 end0',
                ((chrom, a, b) for a, b in zip(left, right, strict=True)))
            tsv(folder/'cells.tsv', 'cell_id source_barcode',
                ((self.accession+'::'+bc, bc) for bc in labels))
            checked = check_counts(folder, x, self.accession, part, self.counter)
            for key, value in checked.items():
                if key == 'cells':
                    require(value == len(labels), 'Inconsistent cell count')
                    self.totals[key] = value
                else:
                    self.totals[key] = self.totals.get(key, 0)+value
            (folder/'elements.tsv').unlink()
            (folder/'cells.tsv').unlink()
            print('Verified', self.accession, chrom, checked['source_rows'], 'records', file=sys.stderr, flush=True)


def rebuild(args, folder, item):
    require(digest(args.counter) == args.binary_pin, 'Unrecognized verifier')
    blocks = Chromosomes()
    streamed = StreamCheck(folder, blocks, args.accession, args.counter) if args.stream else None
    source = sys.stdin.buffer if streamed else args.fragments
    replay(args.reference, source, args.proof, args.native, args.pilot, args.aggregate,
           args.accession, args.public, capture=blocks.capture, streamed=streamed)
    blocks.write(folder, args.accession, item)
    totals = streamed.totals if streamed else None
    del blocks, streamed
    x = sparse.load_npz(folder/'counts.npz')
    if totals is None:
        totals = check_counts(folder, x, args.accession, args.fragments, args.counter)
    return x, totals, dict(binary_sha256=args.binary_pin, counts_sha256=digest(folder/'counts.npz'))


def reconstruct(args):
    inventory = args.reference/'atac-GRCh38-ccre-expansion.json'
    require(digest(inventory) == REPORT and digest(args.proof) == DIGEST[PAIRED+'/summary.json'],
            'Inventory or pairing receipt changed')
    name = args.accession
    item, = [r for r in json.loads(inventory.read_text())['libraries'] if r['sample'] == name]
    proof, = [r for r in json.loads(args.proof.read_text())['libraries'] if r['sample'] == name]
    pin, = [v for f, v in item['inputs_sha256'].items() if f.endswith('_atac_fragments.tsv.gz')]
    design, = [r for r in load(args.pilot/'donor-design.tsv.gz') if r['gex_gsm'] == name]
    require(item['study'] == 'GSE312129' and design['atac_sha256'] == item['matrix_sha256'] and
            design['rna_sha256'] == proof['paired_matrix_sha256'], 'Mismatched library')
    pairs = load(args.aggregate)
    labels, keep, summary = selected_cells(args.native, proof, item)
    require(all(summary[k] == int(design[k]) for k in ('cells','retained','rna_library')), 'RNA QC changed')
    with TemporaryDirectory(dir=args.output.parent) as temp:
        folder = args.verified or Path(temp)
        if args.verified:
            x, totals, evidence = cached(folder, args.receipt_pin, name, pin)
        else:
            x, totals, evidence = rebuild(args, folder, item)
        for key, field in [('cells','cells'), ('elements','features'), ('nonzero_entries','nonzero_entries'),
                           ('insertions','assigned_ccre_insertions'), ('retained_rows','source_nuclear_fragments')]:
            require(totals[key] == item[field], 'Independent check differs in '+key)
        require(x.shape == (len(labels), item['features']) and x.nnz == totals['nonzero_entries'] and
                x.sum() == totals['insertions'], 'Matrix dimensions or totals changed')
        cells = (folder/'cells.tsv').read_text().splitlines()
        require(cells == ['cell_id\tsource_barcode']+[name+'::'+bc+'\t'+bc for bc in labels], 'Cell axis mismatch')
        depth, observed = pooled(x, keep, coordinates(folder/'elements.tsv', pairs))
    require(depth == int(design['atac_library']) and
            compare_public(args.public, pairs, name, item, observed) == 637, 'Whole-library or paired mismatch')
    pilot = [r for r in load(args.pilot/'donor-values.tsv.gz') if r['donor'] == design['donor']]
    require(len(pilot) == 357 and all(int(r['atac_insertions']) == observed[r['region']][1] and
            int(r['rna_umi']) == summary['rna_counts'][r['gene']] for r in pilot), 'Pilot observations disagree')
    return dict(schema=SCHEMA, scientific_status='HOLD', release_eligible=False, accession=name,
                fragment_sha256=pin, evidence=evidence, cells=summary['cells'], rna_library=summary['rna_library'],
                rna_counts=summary['rna_counts'], atac_library=depth, atac_counts={k:v[1] for k,v in observed.items()})

def verify_statistics(samples, pairs, groups):
    shuffle = permutations(groups)
    errors = dict.fromkeys(('p', 'rho', 'loo_min', 'loo_max', 'fdr'), 0.)
    pvalues = []
    omissions = 0
    for row in pairs:
        atac = [r['atac_counts'][row['region']]/r['atac_library'] for r in samples]
        rna = [r['rna_counts'][row['gene']]/r['rna_library'] for r in samples]
        x, y = residuals(atac, groups), residuals(rna, groups)
        require(x is not None and y is not None and min(np.count_nonzero(atac), np.count_nonzero(rna)) >= 8,
                'Published pair fails eligibility')
        rho = math.fsum(x*y)
        null = np.einsum('ij,j->i', y[shuffle], x)
        p = (1+int(np.count_nonzero(abs(null) >= abs(rho)-1e-12)))/(len(shuffle)+1)
        pvalues.append(p)
        loo = []
        for j in range(len(groups)):
            u, v = residuals(atac, groups, j), residuals(rna, groups, j)
            if u is not None and v is not None:
                loo.append(math.fsum(u*v))
        require(loo, 'All omissions undefined')
        omissions += len(loo)
        for key, value in dict(p=p, rho=rho, loo_min=min(loo), loo_max=max(loo)).items():
            errors[key] = max(errors[key], abs(row[key]-value))
    q = 1.
    for rank, i in reversed(list(enumerate(sorted(range(len(pairs)), key=pvalues.__getitem__), 1))):
        q = min(q, pvalues[i]*len(pairs)/rank)
        errors['fdr'] = max(errors['fdr'], abs(pairs[i]['fdr']-q))
    require(max(errors.values()) < 1e-12, 'Expanded panel statistics disagree')
    return dict(pairs=len(pairs), permutations=len(shuffle), omissions=omissions, maximum_errors=errors)


def validate(args):
    require(digest(args.manifest) == args.pin, 'Unexpected manifest')
    pins = json.loads(args.manifest.read_text())
    design = load(args.pilot/'donor-design.tsv.gz')
    pairs = load(args.aggregate)
    groups = [r['condition'] for r in design]
    require(len(pairs) == 637 and len(design) == len(pins) == 14 and groups.count('HC') == 4 and
            groups.count('SSc') == 10 and set(pins) == {r['gex_gsm'] for r in design} and
            sum(int(r['cells']) for r in design) == 39493, 'Expected the entire paired cohort')
    samples = []
    for row in design:
        name = row['gex_gsm']
        path = args.manifest.parent/(name+'.json')
        require(digest(path) == pins[name], 'Donor record changed')
        sample = json.loads(path.read_text())
        require(sample['schema'] == SCHEMA and sample['accession'] == name and
                sample['scientific_status'] == 'HOLD' and sample['release_eligible'] is False and
                all(sample[k] == int(row[k]) for k in ('cells','rna_library','atac_library')), 'Wrong donor')
        for kind, keys in [('atac', {r['region'] for r in pairs}), ('rna', set(GENES))]:
            counts = sample[kind+'_counts']
            require(set(counts) == keys and all(type(n) is int and n >= 0 for n in counts.values()) and
                    sum(counts.values()) <= sample[kind+'_library'], 'Invalid donor counts')
        samples.append(sample)
    return dict(scientific_status='HOLD', release_eligible=False, scope='published pairs only',
                cells=39493, donors=14, **verify_statistics(samples, pairs, groups))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest='mode', required=True)
    donor = modes.add_parser('donor')
    for field in ('reference', 'proof', 'native', 'pilot', 'aggregate', 'public', 'output'):
        donor.add_argument(field, type=Path)
    donor.add_argument('accession')
    inputs = donor.add_mutually_exclusive_group(required=True)
    inputs.add_argument('--verified', type=Path)
    inputs.add_argument('--fragments', type=Path)
    inputs.add_argument('--stream', action='store_true', help='Read a full gzip fragment archive on stdin')
    donor.add_argument('--receipt-pin')
    donor.add_argument('--counter', type=Path)
    donor.add_argument('--binary-pin')
    panel = modes.add_parser('panel')
    for field in ('pilot','aggregate','manifest'):
        panel.add_argument(field, type=Path)
    panel.add_argument('pin')
    args = parser.parse_args()
    if args.mode == 'panel':
        print(json.dumps(validate(args), indent=2))
        return
    if args.verified and not args.receipt_pin or not args.verified and not (args.counter and args.binary_pin):
        parser.error('Specify --receipt-pin or both --counter and --binary-pin for the selected mode')
    require(not args.output.exists(), 'Output exists')
    result = reconstruct(args)
    with args.output.open('x') as out:
        out.write(json.dumps(result, sort_keys=True, allow_nan=False)+'\n')
    print(args.accession, result['cells'], 'paired cells, 637 whole-library checks, 357 pilot checks,',
          len(result['atac_counts']), 'reconstructed paired observations', digest(args.output))


if __name__ == '__main__':
    main()
