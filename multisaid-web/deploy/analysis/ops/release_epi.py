"""Project results may be published. Do not redistribute KEGG reference content."""
import re

CREDIT = ("Gene Ontology enrichment adapted from MSigDB 2025.1 C5/M5, "
          "© Broad Institute, MIT and Regents of the University of California. "
          "https://www.gsea-msigdb.org/gsea/msigdb_license_terms.jsp "
          "https://creativecommons.org/licenses/by/4.0/")
KEGG = ("KEGG identifiers link to Kanehisa Laboratories. Only project statistics "
        "and identifiers are distributed. https://www.kegg.jp/kegg/legal.html")
_FIELDS = {
    'wgbs': 'contrast feature rule direction resource term_id size hits expected p chrom '
            'window_start window_end tss_hits_in_window n_background_removed n_query_removed '
            'n_term_removed n_hit_removed remaining_hits expected_drop p_drop p_stress q '
            'q_stress q_resource q_stress_resource',
    'chromatin': 'term N n K k fold p BH degree_p degree_BH',
}


def _restricted(module, params):
    if module not in _FIELDS:
        raise ValueError('Unknown assay')
    if params.get('view') != 'terms':
        return False
    if module == 'wgbs':
        return params.get('resource', 'GO_BP') == 'KEGG'
    return params.get('set', '').endswith('_KEGG')


def prepare(module, params):
    # The archive searches membership and descriptions. Never forward a user
    # query on those fields, even if its result rows would later be redacted.
    if _restricted(module, params) and params.get('q', '').strip():
        raise PermissionError('Use the public pathway identifier search')
    return dict(params)


def publish(module, params, data):
    result = dict(data, scope='public')
    if params.get('view') != 'terms':
        return result
    restricted = _restricted(module, params)
    resource = (data.get('group') or {}).get('resource') if module == 'wgbs' else (
        data.get('summary') or {}).get('collection')
    if resource and (resource == 'KEGG') != restricted:
        raise ValueError('Collection mismatch')
    result['credit'] = KEGG if restricted else CREDIT
    if restricted:
        allowed = _FIELDS[module].split()
        rows = []
        for source in data.get('rows', []):
            row = {k: source[k] for k in allowed if k in source}
            key = row['term_id' if module == 'wgbs' else 'term']
            if not re.fullmatch(r'(?:mmu|hsa)\d{5}', key):
                raise ValueError('Invalid pathway identifier')
            row['pathway_url'] = 'https://www.kegg.jp/pathway/' + key
            if module == 'wgbs':
                row['term'] = key
            else:
                row['description_or_URL'] = row['pathway_url']
            rows.append(row)
        result.update(rows=rows, identifier_only=True)
    return result


def search(module, params, fetch):
    """Filter only the public identifiers, preserving archive order and pagination."""
    q = params.get('q', '').strip().lower()
    if not (_restricted(module, params) and q):
        return publish(module, params, fetch(prepare(module, params)))
    if len(q) > 80 or not q.isprintable() or not re.fullmatch(r'[0-9]{1,8}', params.get('offset', '0')):
        raise ValueError('Invalid search')
    offset = int(params.get('offset', 0))
    pos, matches = 0, []
    while True:
        request = prepare(module, dict(params, q='', offset=str(pos)))
        page = publish(module, request, fetch(request))
        if not pos:
            result = page
        rows = page.get('rows', [])
        matches.extend(row for row in rows if q in row['pathway_url'].lower())
        pos += len(rows)
        if not rows or pos >= page['total']:
            break
        if pos > 1000:
            raise ValueError('Unexpected pathway count')
    size = int(result.get('limit', result.get('pageSize', 50)))
    result.update(total=len(matches), rows=matches[offset:offset + size], offset=offset)
    if module == 'wgbs' and not matches and result.get('state') == 'available':
        result['state'] = 'empty_filter'
    return result
