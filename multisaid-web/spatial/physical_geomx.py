"""Source-aware QC of complete GeoMx areas. No synthetic point geometry."""
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
from zipfile import ZipFile

import numpy as np
from scipy import sparse


# SHA-256 of deposited study supplements. Never transfer one panel's probes to
# another study, even if they have overlapping reporter identifiers.
PKC = {
    'GSE166120': '7bf37b5b501b7c0f05b54c60ec67eec0ab68cf69a865d0c831201b4354c2fca5',
    'GSE182825': '692cc5b5b9bc63fdff4267dcffe7f936b9bb3b564062d216a2ac4ee87f492fd1',
    'GSE294009': '773f2588f60149f7574d99804ffc2a8d23d0cc011a2dade01876f305e09f1094',
}
PLATFORM = 'a7a336b2d49253d4025f660f2084f849709616028e39d2df670c414168814c4a'
METADATA = '7a9e7700f7ea437320b67e489ba7933babfc113b9b8c1707a203876eacee7256'
SERIES = {
    'targeted_1k': ('GSE168013-GPL15520','652baf5aef9fedea5e81b5ab024765a71ecadbd98d0cae28a565b00d34f3c26a'),
    'expanded': ('GSE168013-GPL20301','45a496d1688095d76ba689acc5dcd3ceb984a4b1aa36ec7012a3ec4ea355f86c'),
    'all': ('GSE182825','a2f7c606f4aef29e0b2412bdce973bdc443dd91c0336b600ad60bfd3c18fe028'),
}


def confirmed(path, checksum):
    if sha256(path.read_bytes()).hexdigest()!=checksum:
        raise ValueError('GeoMx source mismatch')
    return path


def geo_attribute(root, sample, name):
    prefix, checksum = SERIES[sample]
    path = root / 'st_issue_resolution_20261201_01/design/provenance' / (prefix+'_series_matrix.txt.gz')
    with gzip.open(confirmed(path, checksum),'rt') as handle:
        for row in csv.reader(handle,delimiter='\t'):
            if not row:
                continue
            if row[0]=='!Sample_geo_accession':
                ids = row[1:]
            if row[0]=='!Sample_characteristics_ch1' and row[1].startswith(name):
                if len(row)-1!=len(set(ids)) or not all(v.startswith(name) for v in row[1:]):
                    raise ValueError('Invalid GEO characteristics')
                return dict(zip(ids,[float(v[len(name):]) for v in row[1:]]))
    raise ValueError('Missing GEO measurement')


def platform_lookup(folder):
    """Study workbook columns A/C contain reporter IDs and display names."""
    source = folder / 'GSE168013_200825_CTA_Dev_platform_file.xlsx'
    namespace = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    with ZipFile(confirmed(source, PLATFORM)) as sheet:
        strings = [''.join(t.text for t in item.iter(namespace+'t'))
                   for item in ET.fromstring(sheet.read('xl/sharedStrings.xml')).iter(namespace+'si')]
        rows = ET.fromstring(sheet.read('xl/worksheets/sheet1.xml')).iter(namespace+'row')
        names = {}
        for row in rows:
            cells = {cell.attrib['r'].rstrip('0123456789'):strings[int(cell.findtext(namespace+'v'))]
                     for cell in row.iter(namespace+'c') if cell.get('t')=='s'}
            key = cells['A']
            if key in names:
                raise ValueError('Duplicate study reporter')
            names[key] = cells['C']
    if names.pop('ID')!='Display Name' or len(names)!=5050:
        raise ValueError('GeoMx platform columns')
    return names


def reporter_labels(folder, study, sample, probes):
    if study in PKC:
        path, = folder.glob('*.pkc*')
        names = {}
        with gzip.open(confirmed(path, PKC[study]),'rt') as source:
            for target in json.load(source)['Targets']:
                name = target['DisplayName'] if target['CodeClass'].startswith('Endogenous') else None
                for p in target['Probes']:
                    key = p['RTS_ID']
                    if key in names:
                        raise ValueError('Duplicate PKC reporter')
                    names[key] = name
        return [names[p] for p in probes]
    if study!='GSE168013' or sample not in ('targeted_1k','expanded'):
        raise ValueError('Unknown GeoMx panel')
    names = platform_lookup(folder)
    labels = []
    for p in probes:
        if sample=='targeted_1k':
            name = names[p]
        else:
            # The expanded panel also contains reporters outside the workbook.
            # Read embedded target names, checking every overlapping reporter.
            key, label = p.split('_',1)
            name = label.split('.')[1] if label.startswith('V2tl.') else label.split('_')[0]
            if key in names and name!=names[key] and not (name.startswith('NegProbe') and names[key].startswith('NegProbe')):
                raise ValueError('GeoMx target mismatch')
        labels.append(None if name.startswith('NegProbe') else name)
    return labels


def pool_probes(counts, labels):
    """A target counts once if any probe is nonzero. Keep all counts on accepted probes."""
    targets = {name:i for i,name in enumerate(sorted(set(labels)-{None}))}
    if not targets or '' in targets or counts.shape[1]!=len(labels):
        raise ValueError('Invalid reporter axis')
    src = [i for i,name in enumerate(labels) if name is not None]
    dst = [targets[labels[i]] for i in src]
    mask = sparse.csr_matrix((np.ones(len(src),dtype=np.int64),(src,dst)), shape=(len(labels),len(targets)))
    matrix = (counts @ mask).tocsr()
    if not np.array_equal(matrix.sum(axis=1),counts[:,src].sum(axis=1)):
        raise ValueError('AOI count conservation')
    return matrix


def read_source(root, meta, summary):
    import h5py
    source = json.loads(summary.read_text())
    if (source['dataset_id']!=meta['dataset_id'] or source['input_sha256']!=meta['frozen_source_sha256']
            or source['unit']!='ROI/AOI'):
        raise ValueError('Area identity')
    study = meta['study']
    folder = root / 'geomx_strict_release_20261115/objects' / study
    obj = folder / Path(source['input']).name
    is_q3 = study in ('GSE220998','GSE221000')
    with h5py.File(confirmed(obj,source['input_sha256'])) as data:
        obs, var = data['obs'], data['var']
        ids = obs[obs.attrs['_index']].asstr()[:]
        targets = var[var.attrs['_index']].asstr()[:]
        x = data['layers/source_q3' if is_q3 else 'layers/counts']
        if x.attrs['encoding-type']!='csr_matrix':
            raise ValueError('Unknown area matrix format')
        data = sparse.csr_matrix((x['data'][:],x['indices'][:],x['indptr'][:]),shape=x.attrs['shape'])
        if (data.shape!=(len(set(ids)),len(set(targets))) or data.shape!=(len(ids),len(targets))
                or not data.has_canonical_format or not np.isfinite(data.data).all() or np.any(data.data<0)):
            raise ValueError('Malformed AOI matrix')
        data.eliminate_zeros()
        if is_q3:
            return ids, targets, data.astype(np.float64)
        if np.any(data.data!=np.rint(data.data)):
            raise ValueError('Fractional AOI counts')
        return ids, targets, data.astype(np.int64)


def measurements(root, meta, summary, axis):
    """Return QC metrics in source units, along with the verified AOI sequence."""
    study, sample = meta['study'], meta['sample']
    ids, targets, matrix = read_source(root,meta,summary)
    if len(ids)!=axis['map']:
        raise ValueError('AOI population')
    folder = root / study / '_series'
    evidence = dict(sequence=sha256('\n'.join(ids).encode()).hexdigest())
    if study in ('GSE220998','GSE221000'):
        # Deposited Q3 values are strictly positive. Counting nonzero features
        # would return the panel size for every area. Use a descriptive signal
        # above the deposited negative control, never molecular detections.
        j, = np.flatnonzero(targets=='NegProbe-WTX')
        control = matrix[:,j].toarray()
        matrix = matrix[:,targets!='NegProbe-WTX']
        genes = np.sum(matrix.toarray()>control,axis=1)
        scale = 'area_q3'
    elif study=='GSE319968':
        # Positive floor and filtered panel. Preserve the study's own detection
        # statistic on the full assay, separately from retained target counts.
        source = folder / 'GSE319968_21019220628_metadata.csv.gz'
        with gzip.open(confirmed(source,METADATA),'rt') as stream:
            records = {r['Sample_ID']:r for r in csv.DictReader(stream)}
        if len(records)!=len(ids) or np.any(matrix.getnnz(axis=1)!=len(targets)):
            raise ValueError('Filtered GeoMx target axis')
        rows = [records[i.split('::')[1]] for i in ids]
        genes = np.array([int(r['GenesDetected']) for r in rows])
        evidence['median_area'] = float(np.median([float(r['area']) for r in rows]))
        scale = 'area_filtered'
    else:
        matrix = pool_probes(matrix,reporter_labels(folder,study,sample,targets))
        genes = matrix.getnnz(axis=1)
        scale = 'area'
        if study=='GSE168013':
            diameters = geo_attribute(root,sample,'roi diameter (um): ')
            if set(diameters.values())!={200}:
                raise ValueError('Inconsistent GeoMx ROI diameter')
            evidence['diameter'] = 200
        elif study=='GSE182825':
            sizes = geo_attribute(root,sample,'area: ')
            path = root / 'st_analysis_compute_20261201_01/comparison/objects' / meta['dataset_key'] / 'aoi_units.tsv.gz'
            with gzip.open(path,'rt') as stream:
                units = list(csv.DictReader(stream,delimiter='\t'))
            if list(ids)!=[r['obs_id'] for r in units]:
                raise ValueError('Area metadata axis')
            evidence['median_area'] = float(np.median([sizes[r['source_sample_accessions']] for r in units]))
    total = np.asarray(matrix.sum(axis=1)).ravel()
    if np.any(total<=0) or np.any(genes<0) or evidence.get('median_area',1)<=0:
        raise ValueError('Invalid area measurement')
    return scale, evidence, ids, np.column_stack((genes,total))
