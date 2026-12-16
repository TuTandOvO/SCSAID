"""Build private shared-coordinate ATAC matrices after replaying the archived counts."""
import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy import sparse

from cicero_hc_inputs import digest, require, tsv
from paired_fragment_replay import CHROMS, replay, update

PROTOCOL = '67d50992d3be68b91e630b31467eb44aa293f06fb97ebbb272b3db18367c9ca6'
COHORT = 'f59cedffbf01b8364099fbca7f925b1b4a7bfcc7932eb560ac38fc537f4cac2a'


def extension():
    path = Path(__file__).with_name('cicero_cohort_protocol.json')
    require(digest(path) == COHORT, 'Unexpected cohort extension')
    extra = json.loads(path.read_text())
    require(extra['base_sha256'] == PROTOCOL and extra['scientific_status'] == 'HOLD' and
            extra['release_eligible'] is False, 'Unverified cohort extension')
    return extra


def design(pin=PROTOCOL):
    path = Path(__file__).with_name('cicero_shared_protocol.json')
    require(digest(path) == PROTOCOL and pin in (PROTOCOL, COHORT), 'Unexpected shared-coordinate design')
    plan = json.loads(path.read_text())
    if pin == COHORT:
        extra = extension()
        plan['libraries'] = extra['libraries']
        plan['partition'] = extra['partition']
        plan['qc'] = extra['qc']
    return dict(plan, protocol_sha256=pin)


def donor_plan(donor):
    base = design()
    if donor in base['libraries']:
        return base
    cohort = design(COHORT)
    require(donor in cohort['libraries'], 'Donor outside the approved input sets')
    return cohort


class Chromosomes:
    def __init__(self):
        self.parts = {}
        self.labels = None

    def capture(self, chrom, starts, ends, labels, unique, counts):
        require(chrom in CHROMS and chrom not in self.parts, 'Unexpected or repeated chromosome')
        if self.labels is None:
            self.labels = np.array(labels)
        require(np.array_equal(labels, self.labels), 'Barcode order changed')
        require(len(starts) == len(ends) > 0 and np.all(ends > starts) and np.all(ends[:-1] <= starts[1:]),
                'Invalid shared coordinates')
        require(np.all(counts > 0) and np.all(counts <= np.iinfo(np.int32).max) and
                len(unique) == len(counts) and np.all(np.diff(unique) > 0), 'Invalid sparse counts')
        i, j = np.divmod(unique, len(starts))
        x = sparse.csr_matrix((counts.astype(np.int32), (i, j)), shape=(len(labels), len(starts)))
        require(x.nnz == len(counts) and x.has_canonical_format, 'Noncanonical sparse block')
        self.parts[chrom] = (starts, ends, x)

    def write(self, folder, accession, report):
        require(set(self.parts) == CHROMS, 'Missing chromosome')
        labels = self.labels
        require(len(set(labels)) == len(labels) == report['cells'], 'Ambiguous retained labels')
        axis = hashlib.sha256()
        def rows():
            for chrom, (starts, ends, _) in sorted(self.parts.items()):
                for a, b in zip(starts, ends, strict=True):
                    update(axis, f'{chrom}:{a}-{b}')
                    yield chrom, a, b
        tsv(folder/'elements.tsv', 'chrom start0 end0', rows())
        require(axis.hexdigest() == report['ordered_features_sha256'] == design()['feature_axis'],
                'Incorrect genomic feature order')
        tsv(folder/'cells.tsv', 'cell_id source_barcode', ((accession+'::'+b, b) for b in labels))
        x = sparse.hstack([self.parts[chrom][2] for chrom in sorted(self.parts)], format='csr')
        require(x.shape == (len(labels), report['features']) and x.nnz == report['nonzero_entries'] and
                x.sum() == report['assigned_ccre_insertions'] and x.has_canonical_format,
                'Unexpected sparse matrix shape, entries or insertion total')
        sparse.save_npz(folder/'counts.npz', x, compressed=True)


def build(args):
    plan = donor_plan(args.donor)
    accession = plan['libraries'][args.donor]
    require(not args.output.exists(), 'Output exists')
    blocks = Chromosomes()
    checked = replay(args.reference, args.fragments, args.proof, args.native, args.pilot, args.aggregate,
                     accession, args.public, capture=blocks.capture)
    inventory = json.loads((args.reference/'atac-GRCh38-ccre-expansion.json').read_text())
    report, = [r for r in inventory['libraries'] if r['sample'] == accession]
    with TemporaryDirectory(dir=args.output.parent) as tmp:
        folder = Path(tmp)/'matrix'
        folder.mkdir()
        blocks.write(folder, accession, report)
        receipt = dict(schema='multisaid-ccre-reconstruction-v1', scientific_status='HOLD', release_eligible=False,
                       donor=args.donor, accession=accession, assembly='GRCh38', protocol_sha256=plan['protocol_sha256'],
                       archive_sha256=digest(args.fragments), aggregate_checks=checked,
                       files={p.name:digest(p) for p in sorted(folder.iterdir())})
        (folder/'matrix.json').write_text(json.dumps(receipt, indent=2)+'\n')
        folder.rename(args.output)
    print(accession, 'matrix receipt', digest(args.output/'matrix.json'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('reference','fragments','proof','native','pilot','aggregate','public','output'):
        parser.add_argument(field, type=Path)
    parser.add_argument('donor', choices=sorted(set(design()['libraries']) | set(design(COHORT)['libraries'])))
    build(parser.parse_args())
