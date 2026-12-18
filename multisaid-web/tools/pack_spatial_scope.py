"""Build public denominator notes from the same reviewed sources as the browser.
Arguments: audit root, model crosswalk, output directory containing svg/.
"""
import csv
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import sys


def models(audit, crosswalk):
    with crosswalk.open() as f:
        titles = {r['contrast']: r['title'] for r in csv.DictReader(f, delimiter='\t')}
    out = {}
    with (audit / 'validation/models.tsv').open() as f:
        rows = csv.reader(f, delimiter='\t')
        next(rows)
        for study, name, _, design, a, b, _, status, *_ in rows:
            assert int(a) > 0 and int(b) > 0
            if design == '配对':
                assert a == b
                text = f'{a} matched pairs.'
            else:
                assert design == '独立组'
                text = f'{a} vs {b} independent biological units.'
            if status == '仅描述':
                text += ' Effect sizes only. No significance test.'
            if study == 'GSE314158':
                group = name.split('__')[1]
                text += ' ' + {
                    'QC_all_skin': 'Preferred skin analysis after QC (42,581 cells).',
                    'QC_Keratinocyte': 'QC skin subset (17,802 keratinocytes).',
                    'QC_Fibroblast': 'QC skin subset (7,751 fibroblasts).',
                    'all_skin': 'Sensitivity only. The earlier skin set contains 44,516 cells.',
                }.get(group, 'Study-defined group. The letter is not a cell type annotation.')
            elif study == 'GSE206391':
                text += ' The expanded and original designs overlap. They are not independent replications.'
            elif study == 'GSE220998|GSE221000':
                text += ' Joint analysis of GSE220998 and GSE221000. Count this comparison once.'
            elif study == 'GSE241124':
                text += ' Shared controls across time points.'
            elif study == 'GSE202011':
                text += ' Technical replicates are grouped by donor.'
            out[titles[name]] = dict(contrast=name, design_summary=text)
    assert len(out) == len(titles) == 53
    return out


def main(audit, crosswalk, output):
    source = Path(__file__).resolve().parents[1] / 'shared_web/assets'
    data = json.loads(subprocess.check_output(['node', '-e', """
      global.window = {};
      require('./spatial-scope-metadata.js');
      require('./spatial-scope.js');
      const {revision, describe, svgSeparate} = window.STScope;
      const records = Object.fromEntries(Object.entries(window.STScopeData).map(
        ([id,counts])=>[id,{counts,notes:describe(counts),historical:svgSeparate(counts)}]));
      process.stdout.write(JSON.stringify({revision,records}));
    """], cwd=source))
    assert len(data['records']) == 406
    data['models'] = models(audit, crosswalk)
    expected = set()
    for dataset, r in data['records'].items():
        if not r['historical']:
            continue
        path = output / 'svg' / (hashlib.sha256(dataset.encode()).hexdigest()[:20] + '.json.gz')
        expected.add(path)
        with gzip.open(path) as f:
            item = json.load(f)
        n = r['counts']['svg']
        assert item['dataset'] == dataset and len(set(item['ids'])) == n
        assert all(len(item[k]) == n for k in ('ids', 'x', 'y'))
        assert all(len(values) == n for values in item['values'].values())
        r['digest'] = hashlib.sha256(path.read_bytes()).hexdigest()
    assert len(expected) == 34 and expected == set((output / 'svg').iterdir())
    raw = json.dumps(data, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()
    (output / 'st-scope.json.gz').write_bytes(gzip.compress(raw, mtime=0))


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:]))
