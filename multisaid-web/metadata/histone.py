"""Histone metadata, one library at a time. Never infer one GSM's arm from its peers.

The second element of each field is the audit category: 1 characteristic,
2 another structured field, 3 sample text or matched publication, 4 unresolved.
Source qualifiers on condition components are retained in the evidence.
"""
import re


_MARK = re.compile(r'H[234]A?K\d+(?:me[123]|ac|ub)', re.I)
_WT = {'wt', 'wild type', 'wildtype', 'wild-type'}
_AGE = re.compile(r'P(?:D)?(\d+(?:\.\d+)?)(?:-P?(\d+))?\Z', re.I)
# Independently checked records for contradictions/omissions that persist in GEO.
_BIOSAMPLE = {
    'GSM7074762': 'SAMN33560544', 'GSM7074763': 'SAMN33560543',
    'GSM7074764': 'SAMN33560542', 'GSM7074765': 'SAMN33560541',
    'GSM7074766': 'SAMN33560540', 'GSM9494003': 'SAMN55062616',
    'GSM4761824': 'SAMN15967164', 'GSM4761825': 'SAMN15967172',
}


def _characteristics(text):
    result = {}
    for item in text.split(' | '):
        key, _, value = item.partition(':')
        if value.strip():
            key = key.lower().strip()
            value = ' '.join(value.split())
            if key in result and result[key] != value:
                raise ValueError(f'Conflicting GEO characteristics for {key}')
            result[key] = value
    return result


def _age(value):
    value = re.sub(r'(?i)^post *natal day ', 'P', value)
    match = _AGE.fullmatch(value)
    if match:
        return 'P' + '-P'.join(x for x in match.groups() if x)
    return value


def curate(study, gsm, raw, series):
    if (raw['gsm'], raw['gse']) != (gsm, study):
        raise ValueError(f'Wrong GSM/GSE pair for {gsm} in {study}')
    row = {}
    c = _characteristics(raw['geo_characteristics'])
    title, source = raw['geo_sample_title'], raw['geo_source']
    cell = c.get('cell type', '')
    tissue = c.get('tissue', '')
    growth = raw.get('geo_growth_protocol', '')
    treatment = raw.get('geo_treatment_protocol', '')
    extract = raw.get('geo_extract_protocol', '')
    design = series.get('design', '')
    experiment = []

    def put(key, value, reason, evidence):
        if reason == 4 and gsm in _BIOSAMPLE and key in {'mark', 'stage', 'tissue'}:
            evidence += f' BioSample check: https://www.ncbi.nlm.nih.gov/biosample/{_BIOSAMPLE[gsm]}'
        record = value, reason, evidence
        if key == 'context':
            experiment.append(record)
        elif key in row and row[key] != record:
            raise ValueError(f'Conflicting {key} rules for {gsm}')
        else:
            row[key] = record

    def char(key, value, field, category=1):
        put(key, value, category, f'geo_characteristics {field}: {c[field]}')

    def named(key, value, field='geo_sample_title', note=''):
        put(key, value, 3, f'{field}: {raw[field]}' + (f' ({note})' if note else ''))

    def protocol(key, value, name, phrase):
        if phrase.lower() not in raw.get(name, '').lower():
            raise ValueError(f'Missing {name} evidence for {gsm}: {phrase}')
        put(key, value, 2, f'{name}: {phrase}')

    # Never replace a released assay/mark or re-label an analysis on a conflict.
    target = raw['target']
    for label, text in [('geo_sample_title', title)] + [
        ('geo_characteristics ' + k, v) for k, v in c.items()
        if 'antibody' in k or k == 'chip ab'
    ]:
        marks = {m.lower() for m in _MARK.findall(text)}
        if marks and marks != {target.lower()}:
            put('mark', None, 4, f'Release target {target} conflicts with {label}: {text}. '
                'Retain archived target only as an analysis identifier.')
            break

    # Preserve the tissue explicitly supplied, splitting site/diagnosis out of it.
    # More specific compartment names require an explicit sample-level source.
    if tissue:
        if tissue.lower() in {'skin', 'back skin', 'dorsal skin, healthy', 'skin cancer'}:
            char('tissue', 'Skin', 'tissue')
        elif re.search(r'epiderm(?:is|al)', tissue, re.I):
            char('tissue', 'Epidermis', 'tissue')
        elif tissue == 'Foreskin':
            char('tissue', tissue, 'tissue')
        else:
            raise ValueError(f'Unreviewed tissue for {gsm}: {tissue}')
    elif re.search(r'\bepiderm(?:is|al)\b', cell, re.I):
        char('tissue', 'Epidermis', 'cell type', 2)
    elif 'epidermis' in source.lower():
        named('tissue', 'Epidermis', 'geo_source')
    elif 'hair matrix' in cell.lower():
        char('tissue', 'Hair matrix', 'cell type', 2)
    elif 'dermal fibroblasts' in source.lower():
        named('tissue', 'Dermis', 'geo_source')
    elif 'skin fibroblast' in cell.lower():
        char('tissue', 'Skin', 'cell type', 2)
    elif source == 'Foreskin':
        named('tissue', 'Foreskin', 'geo_source')
    elif re.search(r'\bskins?\b', source, re.I):
        named('tissue', 'Skin', 'geo_source')
    elif study == 'GSE161076' and source.endswith('biopsies') and 'skin biopsies' in design:
        named('tissue', 'Skin', 'geo_source', 'GSE design identifies skin biopsies for all arms')
    elif study == 'GSE61316' and 'back skins' in growth:
        protocol('tissue', 'Skin', 'geo_growth_protocol', 'back skins')
    elif study == 'GSE157340' and source == 'Fibroblast':
        put('tissue', None, 4, 'geo_source: Fibroblast. GEO specifies cells and culture media '
            'but does not identify the donor tissue. Epidermal growth factor is a reagent.')

    if 'ear dermal' in cell:
        char('site', 'Ear', 'cell type', 2)
    elif 'dorsal dermal' in cell:
        char('site', 'Back', 'cell type', 2)
    elif 'tail epidermis' in tissue.lower():
        char('site', 'Tail', 'tissue', 2)
    elif tissue.lower().startswith(('dorsal skin', 'back skin')):
        char('site', 'Back', 'tissue', 2)
    elif 'back skin' in source.lower():
        named('site', 'Back', 'geo_source')
    elif source == 'Foreskin' or tissue == 'Foreskin':
        named('site', 'Foreskin', 'geo_source' if source == 'Foreskin' else 'geo_characteristics')
    elif study == 'GSE181394' and 'dermal fibroblasts' in source and 'mouse back skin' in design:
        named('site', 'Back', 'geo_source', 'GSE design specifies mouse back skin for the PD series')
    elif study == 'GSE302477' and 'adult mouse dorsal epidermis' in design and tissue == 'Epidermis':
        named('site', 'Back', note='GSE design specifies adult mouse dorsal epidermis for both arms')
    elif study == 'GSE226425':
        put('site', None, 4, 'GSE design lists alternative surgical sites per arm without a GSM-to-site map.')
    else:
        # Some protocols include unrelated arms. Restrict anatomical extraction to
        # phrases referring to the sampled material and avoid the shared WT-only text.
        for field, text in [('geo_extract_protocol', extract), ('geo_growth_protocol', growth),
                            ('geo_treatment_protocol', treatment)]:
            match = re.search(r'\b(?:back *skins?|dorsal (?:back|skin))\b', text, re.I)
            if match and not (study == 'GSE279014' and 'PRC1-null' in title):
                protocol('site', 'Back', field, match[0])
                break

    diagnosis = c.get('disease state', c.get('diagnosis'))
    if diagnosis:
        if diagnosis.startswith('Hurley') and ' HS ' in title and 'Hidradenitis Suppurativa' in series['title']:
            put('disease', f'Hidradenitis suppurativa ({diagnosis})', 3,
                f'geo_characteristics diagnosis: {diagnosis}, geo_sample_title: {title}, '
                'GSE design identifies HS subjects with Hurley staging.')
        else:
            normal = {'healthy': 'Healthy control', 'healthy skin': 'Healthy control', 'psoriasis lesion': 'Psoriasis (lesional)',
                      'psoriasis non-lesion': 'Psoriasis (non-lesional)'}
            char('disease', normal[diagnosis], 'disease state' if 'disease state' in c else 'diagnosis')
    elif tissue.lower() == 'dorsal skin, healthy':
        char('disease', 'Healthy', 'tissue', 2)
    elif study == 'GSE118633':
        if title.startswith('HGPS') and 'Hutchinson-Gilford progeria syndrome (HGPS)' in design:
            named('disease', 'Hutchinson-Gilford progeria syndrome', note='HGPS as defined in GSE design')
        elif source == 'normal control fibroblasts':
            named('disease', 'Healthy control', 'geo_source')
    elif study == 'GSE305083':
        if tissue == 'skin cancer' and 'SCC' in cell:
            char('disease', 'Cutaneous squamous cell carcinoma', 'cell type', 2)
            if title.startswith('A431') and 'A431 transplant tumors' in design:
                named('context', 'A431 transplant', note='GSE design identifies A431 transplant tumors')
        elif title.startswith('Epi') and 'normal human skin' in design and tissue == 'Skin epidermis':
            named('disease', 'Normal skin', note='GSE design: normal human skin epidermal cells, Epi arm')

    # Keep strain, genotype, RNA interference and disease on separate axes.
    genotype = c.get('genotype')
    if genotype == 'Control':
        char('context', 'Control', 'genotype', 2)
        put('genotype', None, 4, 'geo_characteristics genotype: Control. Comparator label only. '
            'The exact alleles are unspecified.')
    elif genotype and not genotype.startswith('C57BL'):
        label = 'Wild type' if genotype.lower() in _WT else genotype
        label = {'Wt/Wt': 'WT/WT', 'Wt/Koa': 'WT/Koa', 'K14Cre,Ash2lF/+': 'K14Cre, Ash2lF/+'}.get(label, label)
        char('genotype', label, 'genotype')
    elif study == 'GSE135145' and title.startswith(('NFI-dKO_', 'WT_')):
        named('genotype', 'NFI double knockout' if title.startswith('NFI-dKO_') else 'Wild type',
              note='experimental genotype label, original floxed alleles preserved in strain')
    elif study == 'GSE181394' and '_WT_' in title:
        named('genotype', 'Wild type')
    elif study == 'GSE227262' and 'WT skin' in source:
        named('genotype', 'Wild type', 'geo_source')
    elif study == 'GSE78749' and 'CD1 x FVB wild-type' in extract:
        protocol('genotype', 'Wild type', 'geo_extract_protocol', 'CD1 x FVB wild-type')

    # A submitter may use 'treatment' for the histone antibody or 'condition'
    # for IP, neither of which is a biological perturbation.
    drug = c.get('treatment')
    if drug and not (_MARK.match(drug) or re.search('antibody|^IP$', drug, re.I)):
        if drug == 'Nutlin3A (5 uM)' and '5 mM' in treatment:
            put('treatment', 'Nutlin-3A', 1, 'geo_characteristics treatment: Nutlin3A (5 uM) vs '
                'geo_treatment_protocol: Nutlin-3A (5 mM final). Dose unresolved. Report agent only.')
        else:
            label = {'control vanicream for 6 days': 'Vanicream control (6 days)',
                     'Imiquimod for 6 days': 'Imiquimod (6 days)', 'ionizing radiation': 'Ionizing radiation',
                     'Corn Oil': 'Corn oil'}.get(drug, drug)
            char('treatment', label, 'treatment')
    elif 'agent' in c:
        char('treatment', c['agent'], 'agent')
    elif 'knockdown' in c:
        char('treatment', 'Control siRNA' if c['knockdown'] == 'control' else c['knockdown'] + ' knockdown',
             'knockdown', 2)
    elif study == 'GSE84657' and 'genotype/variation' in c:
        if not title.endswith('siRNA'):
            raise ValueError(f'Unconfirmed siRNA identity for {gsm}')
        named('treatment', title.split(' - ')[-1], note='siRNA knockdown is a treatment')
    elif study == 'GSE143519' and 'cyclic uniaxial stretch' in treatment:
        percent = re.search(r'\b(0|40)%', title)
        if percent:
            named('treatment', percent[0] + ' cyclic stretch', note='geo_treatment_protocol: cyclic uniaxial stretch')
    elif study == 'GSE157340' and source == 'Fibroblast' and 'growth media' in treatment:
        protocol('treatment', 'Growth medium', 'geo_treatment_protocol',
                 'Fibroblasts and hiDP samples were treatred with growth media')
    elif study == 'GSE68257' and 'NHEK-D' in title:
        protocol('treatment', 'Calcium chloride (1.8 mM, 24 h)', 'geo_treatment_protocol',
                 '1.8mM Calcium Chloride was added to the medium, and cells were collected 24 hours later')
    elif study == 'GSE261527' and '1.4mM CaCl2' in growth:
        protocol('treatment', 'Calcium chloride (1.4 mM, 6 days)', 'geo_growth_protocol',
                 '1.4mM CaCl2 and cells were grown for six days')
    elif treatment == 'No treatment':
        protocol('treatment', 'Untreated', 'geo_treatment_protocol', treatment)

    # Developmental timing is distinct from treatment duration, hair-cycle phase,
    # differentiation time in culture, and chronological ageing.
    stage = c.get('developmental stage')
    age = c.get('age', '')
    # P1–P4 are psoriasis patient labels in GSE161076, not postnatal days.
    token = raw['species'] == 'mouse' and re.search(
        r'(?<![A-Za-z0-9])(?:E|PD?)\d+(?:\.\d+)?(?![A-Za-z0-9.])', title)
    if stage:
        if token and _age(token[0]) != _age(stage):
            put('stage', None, 4, f'geo_characteristics developmental stage: {stage} conflicts with '
                f'geo_sample_title: {title}. Series design cannot resolve a GSM discrepancy.')
        else:
            char('stage', _age(stage), 'developmental stage')
    elif token:
        named('stage', _age(token[0]))
    elif age in {'Young', 'Old'}:
        char('context', age, 'age')
    elif age and _AGE.fullmatch(_age(age)):
        char('stage', _age(age), 'age', 2)
    elif study == 'GSE214436' and source.startswith('P0.5 '):
        named('stage', 'P0.5', 'geo_source')
    elif study == 'GSE245773' and tissue.endswith(',P0'):
        char('stage', 'P0', 'tissue', 2)
    elif study == 'GSE306498' and title.startswith('Newborn_'):
        named('stage', 'Neonatal')
    elif study == 'GSE206556' and 'suprabasal' in source and 'suprabasal cells in mouse neonate' in design:
        named('stage', 'Neonatal', 'geo_source', 'GSE design identifies neonatal suprabasal histone profiling')
    elif study == 'GSE226578' and cell == 'anagen hair follicle cells' and 'P30 anagen' in growth:
        protocol('stage', 'P30', 'geo_growth_protocol', 'P30 anagen')
    elif study == 'GSE261527' and c.get('cell line') == 'Neonatal keratinocytes':
        char('stage', 'Neonatal', 'cell line', 2)
    elif study == 'GSE67382' and 'neonatal' in cell:
        char('stage', 'Neonatal', 'cell type', 2)
    elif study in {'GSE302477', 'GSE302483'} and 'adult mouse dorsal epidermis' in design:
        named('stage', 'Adult', note='GSE design identifies adult mouse dorsal epidermis for both arms')

    if study == 'GSE64298' and source == 'DK' and '27050947' in series['pmids']:
        # The local protocol gives neonatal age for progenitors only.
        proof = ('PMID 27050947 Cell Culture: primary keratinocytes from healthy foreskin donors '
                 'underwent induced differentiation. Matched geo_source: DK, sample type: Differentiated '
                 'Keratinocytes. https://pmc.ncbi.nlm.nih.gov/articles/PMC4834057/')
        put('site', 'Foreskin', 3, proof)
        put('tissue', 'Foreskin', 3, proof)
        put('disease', 'Healthy', 3, proof)
    elif study in {'GSE133560', 'GSE143519', 'GSE64298', 'GSE65838', 'GSE67382'} and 'foreskin' in growth:
        support = 'geo_growth_protocol: ' + growth.split(' and ')[0][:132]
        if 'site' not in row:
            put('site', 'Foreskin', 2, support)
        if 'tissue' not in row:
            put('tissue', 'Foreskin', 2, support)
        if 'neonatal' in growth and 'stage' not in row:
            put('stage', 'Neonatal', 2, support)
        if 'healthy neonatal donors' in growth:
            put('disease', 'Healthy', 2, support)
        if 'pooled neonatal human foreskin' in growth:
            put('composition', 'Pooled neonatal foreskin biopsies (donor count unspecified)', 2, support)

    # Restrict literature additions to the deposited cell line or experiment
    # and exact tested sample set. A study title is never a disease assignment.
    if (study == 'GSE98483' and c.get('cell line') == 'Dombi23' and source == 'keratinocytes'
            and '30566872' in series['pmids']):
        proof = ('PMID 30566872 Methods: Dombi23 is a healthy volunteer skin biopsy control. '
                 'Matched geo_characteristics cell line: Dombi23. https://doi.org/10.1016/j.celrep.2018.11.039')
        put('disease', 'Healthy control', 3, proof)
        put('tissue', 'Skin', 3, proof)
    if (study == 'GSE226567' and re.fullmatch('GSM707895[4-7]', gsm)
            and source == 'Fibroblasts' and target == 'H3K27me3' and '37602956' in series['pmids']):
        if not re.fullmatch('Kdm6b(KO_[34]|WT_[79])', title):
            raise ValueError(f'Unexpected Kdm6b arm: {gsm}')
        named('genotype', 'Kdm6b knockout' if 'KO_' in title else 'Wild type')
        proof = (f'PMID 37602956 Fig. 6 and data availability identify GSE226567 as E18.5 WT and '
                 f'Kdm6b-cKO dermal fibroblast H3K27me3 ChIP. geo_sample_title: {title}. '
                 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10548174/ '
                 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226567')
        put('tissue', 'Dermis', 3, proof)
        put('stage', 'E18.5', 3, proof)

    # Add experiment-specific context to the composite condition, without
    # copying it into diagnosis, developmental stage or treatment.
    if study == 'GSE148619':
        match = re.search(r'\b(old|young)\b', title)
        if match:
            named('context', match[0].capitalize())
    elif study == 'GSE288574':
        char('context', c['age at_time_of_sample_collection'], 'age at_time_of_sample_collection', 2)
    elif study == 'GSE171596':
        match = re.match(r'D(6|30)_', title)
        if match:
            named('context', 'Day ' + match[1])
    elif study == 'GSE165840':
        match = re.search(r'-(T0|6h)_', title)
        if match:
            named('context', match[1].replace('6h', '6 h'))
    elif study == 'GSE64298':
        char('context', c['sample type'].capitalize(), 'sample type', 2)
    elif study == 'GSE65838' and source == 'Differentiated Keratinocytes':
        named('context', 'Differentiated keratinocytes', 'geo_source')
    elif study == 'GSE84657':
        char('context', c['differentiation state'].capitalize(), 'differentiation state')
    elif study == 'GSE98483':
        char('context', c['stage'].replace('day', 'Day '), 'stage')
    elif study == 'GSE78749':
        phase = {'EA': 'Early anagen', 'LC': 'Late catagen',
                 'nEA': 'Early anagen (non-HFSC)', 'nLC': 'Late catagen (non-HFSC)'}
        code = title.partition('-')[0]
        if code in phase and code + '-HFSCs' in design:
            named('context', phase[code], note='GSE design defines EA, LC and n-prefixed populations')
    elif study == 'GSE31239':
        states = {'qHF-SC': 'Quiescent HFSC', 'aHF-SC': 'Activated HFSC', 'HF-TAC': 'Transit-amplifying matrix cells'}
        group = title.partition('_')[0]
        if group in states and group in design:
            named('context', states[group], note='GSE design defines cell states by abbreviation')
    elif study == 'GSE61316':
        states = {'Tel Bulge_': 'Telogen bulge', 'TAC_': 'Transit-amplifying cells', 'HFSC_invitro_': 'Cultured HFSC'}
        for prefix, state in states.items():
            if title.startswith(prefix):
                named('context', state, note='GSE design identifies telogen HFSCs, TACs and cultured HFSCs')
    elif study == 'GSE279014' and title.startswith('Telogen HFSC'):
        named('context', 'Telogen')
        if 'C57BL6/J (wild type)' in design and genotype == 'C57BL6/J':
            put('genotype', 'Wild type', 3, 'geo_characteristics genotype: C57BL6/J. GSE design: C57BL6/J (wild type).')
            if 'aged till P56' in design:
                named('stage', 'P56', note='GSE design specifies P56 for C57BL6/J wild type only')
    elif study == 'GSE226578' and cell.startswith('anagen'):
        char('context', 'Anagen', 'cell type', 2)
    elif study == 'GSE135145' and 'P70 2nd telogen' in extract:
        protocol('context', 'Second telogen', 'geo_extract_protocol', 'P70 2nd telogen')

    if 'number of_mice_pooled' in c:
        count = int(c['number of_mice_pooled'])
        char('composition', f'{count} mice pooled' if count > 1 else '1 mouse', 'number of_mice_pooled', 2)
    elif study == 'GSE116721' and 'merged_ChIPseq' in title:
        put('composition', None, 4, f'geo_sample_title: {title}. "Merged" does not distinguish '
            'technical runs from biological replicates. Keep this GSM separate.')
    elif study == 'GSE133560' and 'both *4624 and *4625 replicates' in design:
        match = re.search(r' (462[45])$', title)
        if match:
            named('composition', f'Replicate {match[1]} (GEO processed data combine 4624 and 4625)',
                  note='GSE design: paired processed files linked to 4624 only. Retain each GSM separately')
    elif study == 'GSE214436' and 'pooled from three sequencing run' in raw.get('geo_description', ''):
        protocol('composition', 'Three sequencing runs combined', 'geo_description',
                 'pooled from three sequencing run')
    elif study == 'GSE171596' and treatment.startswith('2-3 postnatal day 60'):
        put('composition', None, 4, f'geo_treatment_protocol: {treatment}. The cohort size does not '
            'establish pooling within one library.')
    elif study == 'GSE78749' and extract.startswith('15-20 mice'):
        put('composition', None, 4, 'geo_extract_protocol: 15-20 mice across two listed age ranges. '
            'Number contributing to this library unspecified.')

    components = [row[k] for k in ('disease', 'genotype', 'treatment', 'stage') if k in row and row[k][0]]
    components.extend(experiment)
    if components:
        labels = ' · '.join(dict.fromkeys(item[0] for item in components))
        basis = ' / '.join(dict.fromkeys(item[2] for item in components))
        put('condition', labels, max(item[1] for item in components), basis)
    return row
