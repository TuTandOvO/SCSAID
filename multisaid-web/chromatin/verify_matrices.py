"""Reconcile the paginated service with the independently exported top-ranking tables."""
import argparse
import json
import math
from pathlib import Path

from matrix_api import Matrices


def verify(root, evidence):
    matrices = Matrices(root)
    checked = set()
    libraries = gene_checks = 0
    for study in sorted(evidence.glob('GSE*.json')):
        for key, experiment in json.loads(study.read_text())['experiments'].items():
            assert key not in checked, key
            checked.add(key)

            def query(kind, **filters):
                return matrices.query({'experiment': key, 'kind': kind, **filters})

            page = query('regions')
            assert page['total'] == experiment['regionCount'] and len(page['rows']) == 50, key
            genes = query('genes', offset=50)
            assert genes['total'] == experiment['geneCount'] and len(genes['rows']) == 50, key
            for lib in experiment['libraries']:
                region = lib['regions'][0]
                subset = query('regions', chrom=region['chrom'], start=region['start'], end=region['end'])
                col = subset['columns'].index(lib['gsm'] + ' counts')
                span = [region['chrom'], region['start'], region['end']]
                hits = [row for row in subset['rows'] if row[1:4] == span]
                assert len(hits) == 1 and hits[0][col] == region['count'], (key, span)
                assert math.isclose(hits[0][col + 1], region['cpm'], rel_tol=1e-6), (key, span)
                libraries += 1
            if experiment['genes']:
                gene = experiment['genes'][0]
                subset = query('genes', q=gene['id'])
                assert subset['total'] == 1, (key, gene['id'])
                row = subset['rows'][0]
                assert row[:6] == [gene[k] for k in ('id','symbol','chrom','start','end','strand')], key
                assert math.isclose(row[6], gene['promoterSignal'], rel_tol=1e-6), key
                assert math.isclose(row[7], gene['distanceScore'], rel_tol=1e-6), key
                gene_checks += 1
    assert checked == set(matrices.experiments)
    print(f'{len(checked)} experiment matrices verified, {libraries} count/CPM checks, {gene_checks} promoter-gene score checks.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root', type=Path)
    cli.add_argument('--evidence', type=Path, default=Path(__file__).resolve().parents[1] / 'assets/chip-evidence')
    args = cli.parse_args()
    verify(args.root, args.evidence)
