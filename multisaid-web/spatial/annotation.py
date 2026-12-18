"""Explicit, study-scoped crosswalk to scSAID 20261117, L2 where supported.

The map vocabulary covers categorical labels only. Numerical model columns
and fitted values keep the original names and the original reporting units.
"""
from collections import defaultdict
from hashlib import sha256
import csv

TAXONOMY = 'bb3be919b5263c1ffa8b4b17526dc16514e67d7261cd9813b74ccd87a6da5db1'
L1 = ('Endothelial', 'Epithelial', 'Erythroid', 'Immune', 'Melanocytic', 'Mesenchymal', 'Neural')

# Each entry is scoped to its source. Preserve low confidence explicitly.
ALIASES = {
    'S-BIAD2376': {
        'Adipo':'Mesenchymal', 'Bas KC':'Keratinocyte', 'EC':'Endothelial',
        'Ecc Duct':'Sweat gland epithelium', 'Ecc Gland':'Sweat gland epithelium',
        'Fibro':'Fibroblast', 'Grn KC':'Keratinocyte', 'HFE':'Hair follicle epithelium',
        'LC':'Langerhans cell', 'LEC':'Lymphatic endothelial cell', 'Lym':'Immune',
        'Mac/DC':'Immune', 'Mast':'Mast cell', 'Peri':'Mesenchymal', 'Plasma':'Plasma cell',
        'Schwann':'Schwann cell', 'Seb':'Sebaceous epithelium', 'Spn KC':'Keratinocyte'
    },
    'E-MTAB-13084': {
        'BC':'B cell', 'Tc':'T cell', 'Th':'T cell', 'CD8+ T RM':'T cell',
        'DC1':'Immune', 'DC2':'Immune', 'IL8+ DC1':'Immune', 'ILC_NK':'Immune',
        'Melanocytes':'Melanocyte', 'MigDC':'Immune', 'Monocytes':'Monocyte',
        'PTGDS+ fibroblasts':'Fibroblast', 'RGS5+ pericytes':'Mesenchymal',
        'APOD+ fibroblasts':'Fibroblast', 'Basal keratinocytes':'Keratinocyte',
        'Chondrocytes':'Mesenchymal', 'LEC':'Lymphatic endothelial cell',
        'Macro1_2':'Macrophage', 'MastC':'Mast cell', 'NK':'Immune',
        'Neuronal_SchwannC':'Neural', 'POSTN+ fibroblasts':'Fibroblast',
        'PlasmaC':'Plasma cell', 'SFRP2+ fibroblasts':'Fibroblast',
        'SMC':'Smooth muscle cell', 'Skeletal muscle cells':'Skeletal muscle cell',
        'Suprabasal keratinocytes':'Keratinocyte', 'T reg':'T cell', 'TAGLN+ pericytes':'Mesenchymal',
        'VEC':'Blood vascular endothelial cell'
    },
    'GSE308952': {
        'Fibroblasts_1':'Fibroblast', 'Fibroblasts_2':'Fibroblast', 'Glia':'Neural',
        'Inflammatory_Fibroblasts':'Fibroblast', 'Macrophages':'Macrophage',
        'Myofibroblasts':'Mesenchymal'
    },
    'GSE314158': {'Leukocyte':'Immune', 'Mural':'Mesenchymal'},
    'GSE333479': {
        'basal cell of epidermis':'Epithelial', 'bulge keratinocyte':'Hair follicle epithelium',
        'epidermal cell':'Epithelial', 'keratinocyte stem cell':'Keratinocyte',
        'macrophage':'Macrophage'
    }
}
UNMAPPED = {
    'GSE308952': {'Stromal':'the source term spans multiple possible lineages'}
}


def crosswalk(taxonomy, records):
    if sha256(taxonomy.read_bytes()).hexdigest() != TAXONOMY:
        raise ValueError('The scSAID taxonomy has changed, review the mappings')
    with taxonomy.open() as f:
        table = list(csv.DictReader(f, delimiter='\t'))
    lineage = {r['level_2']: r['level_1'] for r in table if r['level_2']}
    lineage.update({x:x for x in L1})
    if set(lineage.values()) != set(L1):
        raise ValueError('Unexpected scSAID lineages')
    manual = {r['legacy_label']: r['level_2'] for r in table if r['level_2']}
    manual.update({name:name for name in lineage})
    manual.update({'Unknown':'Unknown', 'Unresolved':'unresolved', 'unresolved':'unresolved'})
    grouped = defaultdict(dict)
    for study, labels in records:
        for name in labels:
            target = ALIASES.get(study, {}).get(name, manual.get(name))
            if name in UNMAPPED.get(study, {}):
                target = 'Unmapped'
            if target not in lineage and target not in ('Unknown','unresolved','Unmapped'):
                raise ValueError(f'Unreviewed cell label {study} {name}')
            grouped[study][name] = target
    return dict(grouped), lineage
