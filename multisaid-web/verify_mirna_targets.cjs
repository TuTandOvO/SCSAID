'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {parseArgs} = require('node:util');

const reviewPath = '/review/mirna/';
const apiPath = '/api/review/mirna/';
const evidencePath = '/data/mirna-targets/target-evidence-v4.json';
const sourceDoi = 'https://doi.org/10.5281/zenodo.19744622';
const sourceMd5 = '9cf63139dd8fcb66c3d327394e1b43a1';
const exclusions = [25, 26, 27, 28, 29, 38, 39, 40, 41, 42, 242, 592, 593, 788, 1576];
const returnPath = '/assays/mirna/?q=GSM893572&dataset=GSM893572';
const anchor = '#mirna-target-network';
const cluster199 = 'h_mirbase_00268';
const cluster211 = 'h_mirbase_02621';
const cluster211_3p = 'h_mirbase_01518';
const aliasA = 'MIMAT0000232';
const aliasB = 'MIMAT0004563';
const itga3 = 'ENSG00000005884';
const met = 'ENSG00000105976';
const matched = {cluster: cluster199, group: 'matched_2', library: 'SRR444048', target_mirna: aliasB, target_gene: itga3};

function publishedRows(file) {
    const original = readFileSync(file);
    assert.equal(createHash('md5').update(original).digest('hex'), sourceMd5, 'Verify the original versioned miRVerified CSV');
    const python = `
import csv, json, sys
with open(sys.argv[1], encoding='utf-8-sig', newline='') as handle:
    columns = ['miRNA', 'RNACentral ID', 'Target Gene', 'Ensembl ID', 'Species', 'Cell Type', 'Regulation', 'PMID', 'Seed pattern', 'Genomic Location (hg38)']
    json.dump([{column: row[column].strip() for column in columns} for row in csv.DictReader(handle)], sys.stdout)
`;
    return {rows: JSON.parse(execFileSync('python3', ['-c', python, file], {encoding: 'utf8'})),
        sha256: createHash('sha256').update(original).digest('hex')};
}

function checkArtifact(data, source) {
    assert.equal(data.schema, 1);
    assert.equal(data.source.name, 'miRVerified');
    assert.equal(data.source.version, 'v4');
    assert.equal(data.source.doi, sourceDoi.split('doi.org/')[1]);
    assert.equal(data.source.license, 'CC BY 4.0');
    assert.equal(data.source.md5, sourceMd5);
    assert.equal(data.source.sha256, source.sha256);
    assert.equal(data.source.assembly, 'GRCh38');
    assert.deepEqual([data.summary.sourceRows, data.summary.indexedRows, data.summary.excludedRows,
        data.summary.matureProfiles, data.summary.distinctTargetGenes, data.summary.profileTargetPairs],
    [1913, 1898, 15, 580, 808, 1633]);
    assert.equal(source.rows.length, 1913);
    assert.deepEqual(data.summary.exclusions.map(record => record.sourceRow), exclusions);
    const indexed = new Set();
    const distinctGenes = new Set();
    let pairs = 0;
    for (const [key, profile] of Object.entries(data.profiles)) {
        assert.equal(key, profile.name.toLowerCase());
        const ids = new Set();
        for (const target of profile.targets) {
            assert.ok(!ids.has(target.id));
            ids.add(target.id);
            distinctGenes.add(target.id);
            pairs += 1;
            for (const record of target.evidence) {
                assert.ok(!indexed.has(record.sourceRow) && !exclusions.includes(record.sourceRow));
                indexed.add(record.sourceRow);
                const original = source.rows[record.sourceRow - 2];
                assert.equal(original.Species, 'Homo sapiens');
                assert.equal(original['Ensembl ID'], target.id);
                assert.equal(original['RNACentral ID'], profile.rnaCentral);
                assert.equal(record.reportedMature.toLowerCase(), key);
                assert.deepEqual(record, {sourceRow: record.sourceRow, reportedMature: original.miRNA,
                    reportedTarget: original['Target Gene'], cellType: original['Cell Type'], regulation: original.Regulation,
                    pmids: original.PMID.split(',').map(id => id.trim()), seedPattern: original['Seed pattern'],
                    site: original['Genomic Location (hg38)']});
            }
        }
    }
    for (const rejected of data.summary.exclusions) {
        const original = source.rows[rejected.sourceRow - 2];
        assert.equal(rejected.name, original.miRNA);
        assert.equal(rejected.rnaCentral, original['RNACentral ID']);
        assert.equal(rejected.id, original['Ensembl ID']);
        assert.equal(rejected.reportedTarget, original['Target Gene']);
    }
    assert.equal(Object.keys(data.profiles).length, 580);
    assert.equal(distinctGenes.size, 808);
    assert.equal(pairs, 1633);
    assert.equal(indexed.size, 1898);
    assert.equal(data.profiles['hsa-mir-211-3p'], undefined);
}

function sourceTargets(rows, name) {
    const genes = new Map();
    for (const row of rows) {
        if (row.miRNA.toLowerCase() !== name.toLowerCase() || row.Species !== 'Homo sapiens' ||
            !/^ENSG\d{11}$/.test(row['Ensembl ID'])) continue;
        const geneId = row['Ensembl ID'];
        if (!genes.has(geneId)) genes.set(geneId, []);
        genes.get(geneId).push(row);
    }
    return genes;
}

function urlFor(origin, state) {
    const url = new URL(reviewPath, origin);
    url.search = new URLSearchParams({...state, return: returnPath});
    url.hash = anchor;
    return url.href;
}

function checkUrl(page, state) {
    const url = new URL(page.url());
    assert.equal(url.pathname, reviewPath);
    assert.equal(url.hash, anchor);
    assert.deepEqual(url.searchParams.getAll('return'), [returnPath]);
    for (const key of ['cluster', 'group', 'yield', 'library', 'target_mirna', 'target_gene']) {
        assert.deepEqual(url.searchParams.getAll(key), state[key] === undefined ? [] : [state[key]], key);
    }
}

function viewFor(page) {
    return {
        profile: Object.fromEntries(['form', 'query', 'result', 'feature', 'aliases', 'group', 'yield', 'rows']
            .map(id => [id, page.locator(`#mirna-${id}`)])),
        target: Object.fromEntries(['network', 'alias', 'gene', 'status', 'retry', 'content', 'summary', 'graph',
            'source-node', 'nodes', 'previous', 'next', 'page', 'pages', 'evidence', 'evidence-rows']
            .map(id => [id, page.locator(`#mirna-target-${id}`)])),
    };
}

function readApi(page, origin, path, params = {}) {
    return page.waitForResponse(candidate => {
        const url = new URL(candidate.url());
        return url.origin === origin.origin && url.pathname === path &&
            Object.entries(params).every(([key, value]) => url.searchParams.get(key) === value);
    }).then(async response => {
        assert.equal(response.status(), 200, response.url());
        return response.json();
    });
}

async function checkedProfile(view, profile, expected) {
    assert.equal(profile.id, expected);
    assert.equal(profile.values.length, 18);
    await view.profile.result.waitFor();
    assert.equal(await view.profile.feature.textContent(), profile.name);
    assert.deepEqual(await view.profile.aliases.locator('li').allTextContents(),
        profile.aliases.map(alias => `${alias.name} · ${alias.accession}`));
}

async function searchFor(page, origin, view, query) {
    const submit = async () => {
        await view.profile.query.fill(query);
        await view.profile.form.getByRole('button', {name: 'Find microRNA', exact: true}).click();
    };
    const [resolved, profile] = await Promise.all([
        readApi(page, origin, apiPath + 'search', {q: query}), readApi(page, origin, apiPath + 'profile'), submit(),
    ]);
    assert.equal(profile.id, resolved.matches[0].id);
    await checkedProfile(view, profile, profile.id);
    return profile;
}

async function expectedTargets(view, rows, alias) {
    const genes = sourceTargets(rows, alias.name);
    await view.target.graph.waitFor();
    assert.equal(await view.target.alias.inputValue(), alias.accession);
    assert.match(await view.target['source-node'].textContent(), new RegExp(alias.accession));
    const options = await view.target.gene.locator('option').evaluateAll(nodes => nodes.map(option => option.value));
    assert.deepEqual([...options].sort(), Array.from(genes.keys()).sort(), `${alias.name} target index`);
    return {genes, options};
}

function locationNumbers(value) {
    const match = /\b(chr[\dXYM]+)\s*:\s*(\d+)\s*[-–]\s*(\d+)/i.exec(value.replaceAll(',', ''));
    assert.ok(match, `Missing reported hg38 site in ${value}`);
    return [match[1], Number(match[2]), Number(match[3])];
}

function sourceEvidence(row) {
    return {
        reported: row['Target Gene'], location: locationNumbers(row['Genomic Location (hg38)']),
        cellModel: row['Cell Type'], regulation: row.Regulation, seed: row['Seed pattern'],
        urls: row.PMID.match(/\d+/g).map(id => `https://pubmed.ncbi.nlm.nih.gov/${id}/`).sort(),
    };
}

async function checkEvidence(view, expected, gene) {
    await view.target.evidence.waitFor();
    assert.equal(await view.target.gene.inputValue(), gene);
    const displayed = await view.target['evidence-rows'].locator('tr').evaluateAll(rows => rows.map(row => ({
        cells: Array.from(row.cells, cell => cell.textContent.trim()),
        urls: Array.from(row.querySelectorAll('a[href]'), link => link.href).sort(),
    })));
    const normalizeText = value => value.replace(/\s+/g, ' ').trim();
    const canonical = displayed.map(({cells, urls}) => {
        assert.equal(cells.length, 6);
        for (const url of urls) assert.ok(cells[5].includes(`PMID ${new URL(url).pathname.split('/')[1]}`));
        return {
            reported: cells[0], location: locationNumbers(cells[1]), cellModel: normalizeText(cells[2]),
            regulation: /\b(?:up|increased)\b/i.test(cells[3]) ? 'Up' : /\b(?:down|decreased)\b/i.test(cells[3]) ? 'Down' : cells[3],
            seed: cells[4], urls,
        };
    });
    const ordered = values => values.map(value => JSON.stringify(value)).sort();
    assert.deepEqual(ordered(canonical), ordered(expected.map(sourceEvidence)), `${gene} evidence against the pinned publication CSV`);
}

async function checkNodes(view, options, offset = 0, selected) {
    const nodes = await view.target.nodes.locator('button[data-mirna-target-gene]').evaluateAll(buttons => buttons.map(button => ({
        id: button.dataset.mirnaTargetGene, pressed: button.getAttribute('aria-pressed'), label: button.getAttribute('aria-label'),
    })));
    assert.deepEqual(nodes.map(node => node.id), options.slice(offset, offset + 12));
    for (const node of nodes) {
        assert.equal(node.pressed, String(node.id === selected));
        assert.ok(node.label.startsWith('Inspect ') && node.label.endsWith(`(${node.id})`));
    }
    assert.equal(await view.target.pages.isVisible(), options.length > 12);
    if (options.length > 12) {
        assert.equal(await view.target.previous.isDisabled(), offset === 0);
        assert.equal(await view.target.next.isDisabled(), offset + 12 >= options.length);
    }
}

function aliasFrom(profile, accession) {
    const alias = profile.aliases.find(row => row.accession === accession);
    assert.ok(alias, `${accession} must be an exact alias of ${profile.id}`);
    return alias;
}

async function loadDirect(page, origin, view, state, reload = false) {
    const [profile, artifact, navigation] = await Promise.all([
        readApi(page, origin, apiPath + 'profile', {cluster: state.cluster}), readApi(page, origin, evidencePath),
        reload ? page.reload() : page.goto(urlFor(origin, state)),
    ]);
    assert.equal(navigation.status(), 200);
    await checkedProfile(view, profile, state.cluster);
    return {profile, artifact};
}

async function checkAttribution(view) {
    const panel = view.target.network;
    await panel.getByRole('heading', {name: 'Regulatory Network', exact: true}).waitFor();
    const dataset = panel.getByRole('link', {name: 'miRVerified v4', exact: true});
    assert.equal(await dataset.getAttribute('href'), sourceDoi);
    const license = panel.getByRole('link', {name: 'CC BY 4.0', exact: true});
    assert.equal(await license.getAttribute('href'), 'https://creativecommons.org/licenses/by/4.0/');
    assert.match(await panel.textContent(), /Haddon, Mahal and Jabbari/);
    assert.match(await panel.textContent(), /experimental cell models/i);
}

async function checkAliasB(view, rows, profile) {
    assert.deepEqual(profile.aliases.map(alias => alias.accession), [aliasA, aliasB]);
    await checkAttribution(view);
    const {genes, options} = await expectedTargets(view, rows, aliasFrom(profile, aliasB));
    assert.deepEqual(options, [itga3]);
    assert.equal(genes.get(itga3).length, 1);
    await checkEvidence(view, genes.get(itga3), itga3);
    await checkNodes(view, options, 0, itga3);
}

async function changeAliasAndScope(page, view, rows, profile) {
    const requests = [];
    const record = request => {
        if ([evidencePath, apiPath + 'profile', apiPath + 'search'].includes(new URL(request.url()).pathname)) requests.push(request.url());
    };
    page.on('request', record);
    try {
        await view.target.alias.selectOption(aliasA);
        const {genes, options} = await expectedTargets(view, rows, aliasFrom(profile, aliasA));
        assert.equal(genes.size, 4);
        await view.target.nodes.getByRole('button', {name: `Inspect MET (${met})`, exact: true}).click();
        await checkEvidence(view, genes.get(met), met);
        await checkNodes(view, options, 0, met);
        const state = {...matched, target_mirna: aliasA, target_gene: met};
        checkUrl(page, state);

        await view.profile.yield.selectOption('clears_threshold');
        assert.equal(await view.profile.rows.locator('tr').count(), 0);
        await checkEvidence(view, genes.get(met), met);
        checkUrl(page, {...state, yield: 'clears_threshold', library: undefined});
        await view.profile.group.selectOption('matched_3');
        assert.deepEqual(await view.profile.rows.locator('tr[data-mirna-run]').evaluateAll(rows =>
            rows.map(row => row.dataset.mirnaRun)), ['SRR444059']);
        await checkEvidence(view, genes.get(met), met);
        checkUrl(page, {...state, group: 'matched_3', yield: 'clears_threshold', library: undefined});
        assert.deepEqual(requests, [], 'Library scope and exact node selection should reuse the loaded evidence');
    } finally {
        page.off('request', record);
    }
}

async function verifyFeatureChange(page, origin, view, source) {
    const profile = await searchFor(page, origin, view, 'hsa-miR-211-5p');
    assert.equal(profile.id, cluster211);
    const {genes, options} = await expectedTargets(view, source, aliasFrom(profile, 'MIMAT0000268'));
    assert.deepEqual([...options].sort(), ['ENSG00000105810', 'ENSG00000110092', 'ENSG00000149948']);
    for (const [gene, count] of [['ENSG00000110092', 2], ['ENSG00000105810', 2], ['ENSG00000149948', 1]]) {
        assert.equal(genes.get(gene).length, count);
        await view.target.gene.selectOption(gene);
        await checkEvidence(view, genes.get(gene), gene);
    }
    const missing = await searchFor(page, origin, view, 'hsa-miR-211-3p');
    assert.equal(missing.id, cluster211_3p);
    assert.equal(sourceTargets(source, missing.name).size, 0);
    await view.target.status.filter({hasText: /no.*(?:indexed|curated|reporter|record|target)/i}).waitFor();
    assert.equal(await view.target.content.isVisible(), false);
    assert.equal(await view.target.retry.isVisible(), false);
    assert.equal(await view.target['evidence-rows'].locator('tr').count(), 0);
    assert.equal(await view.profile.result.isVisible(), true);
    checkUrl(page, {cluster: cluster211_3p, group: 'matched_3', yield: 'clears_threshold'});
}

async function verifyPaging(page, origin, view, source) {
    const profile = await searchFor(page, origin, view, 'hsa-miR-34a-5p');
    const alias = profile.aliases.find(row => row.name === profile.name);
    const {genes, options} = await expectedTargets(view, source, alias);
    assert.equal(genes.size, 34);
    assert.equal(await view.target.gene.inputValue(), options[0]);
    await checkNodes(view, options, 0, options[0]);
    await view.target.next.click();
    await checkNodes(view, options, 12, options[0]);
    await checkEvidence(view, genes.get(options[0]), options[0]);
    await view.target.gene.selectOption(options.at(-1));
    await checkNodes(view, options, 24, options.at(-1));
    await checkEvidence(view, genes.get(options.at(-1)), options.at(-1));
    await view.target.previous.click();
    await checkNodes(view, options, 12, options.at(-1));
    await checkEvidence(view, genes.get(options.at(-1)), options.at(-1));
}

async function verifyUpRegulation(page, origin, view, source) {
    const profile = await searchFor(page, origin, view, 'hsa-miR-26a-5p');
    const alias = profile.aliases.find(row => row.name === profile.name);
    const {genes} = await expectedTargets(view, source, alias);
    const gene = 'ENSG00000115170';
    assert.ok(genes.get(gene).some(row => row.Regulation === 'Up' && row.PMID === '23227223'));
    await view.target.gene.selectOption(gene);
    await checkEvidence(view, genes.get(gene), gene);
}

async function verifyExcludedGene(page, origin, view, source) {
    const profile = await searchFor(page, origin, view, 'hsa-miR-127-5p');
    const alias = profile.aliases.find(row => row.name === 'hsa-miR-127-5p');
    const retained = source.filter((_, index) => !exclusions.includes(index + 2));
    const {genes, options} = await expectedTargets(view, retained, alias);
    assert.deepEqual(options, ['ENSG00000090013']);
    assert.ok(sourceTargets(source, alias.name).has('ENSG00000066336'));
    await checkEvidence(view, genes.get(options[0]), options[0]);
}

async function verifyInvalidAddress(page, origin, view) {
    const settings = [
        {cluster: cluster199, target_gene: itga3},
        {cluster: cluster199, target_mirna: aliasB, target_gene: met},
        {cluster: cluster199, target_mirna: 'MIMAT0000268'},
    ];
    for (const state of settings) {
        const [profile] = await Promise.all([
            readApi(page, origin, apiPath + 'profile', {cluster: cluster199}), page.goto(urlFor(origin, state)),
        ]);
        await checkedProfile(view, profile, cluster199);
        await view.target.status.filter({hasText: /invalid|unavailable|does not match|not available|not part/i}).waitFor();
        assert.equal(await view.target.content.isVisible(), false);
        assert.equal(await view.target.evidence.isVisible(), false);
        assert.equal(await view.target.nodes.locator('button').count(), 0);
    }
}

async function verifyRequestFailure(page, origin, view, source) {
    const route = new URL(evidencePath, origin).href;
    let attempts = 0;
    await page.route(route, request => {
        attempts += 1;
        return attempts === 1 ? request.fulfill({status: 503, json: {error: 'Temporary verifier outage'}}) : request.fallback();
    });
    try {
        const [profile] = await Promise.all([
            readApi(page, origin, apiPath + 'profile', {cluster: cluster199}), page.goto(urlFor(origin, matched)),
        ]);
        await checkedProfile(view, profile, cluster199);
        await view.target.retry.waitFor();
        assert.match(await view.target.status.textContent(), /unavailable|could not|unable/i);
        assert.doesNotMatch(await view.target.status.textContent(), /no.*(?:curated|indexed|target|target records)/i);
        assert.equal(await view.target.content.isVisible(), false);
        assert.equal(await view.profile.result.isVisible(), true);
        await Promise.all([readApi(page, origin, evidencePath), view.target.retry.click()]);
        await checkAliasB(view, source, profile);
        checkUrl(page, matched);
        assert.equal(attempts, 2);
    } finally {
        await page.unroute(route);
    }
}

async function checkViewport(browser, origin, source, privateInventory, width, height) {
    const context = await browser.newContext({viewport: {width, height}, locale: 'en-US'});
    try {
        if (privateInventory) {
            await context.route(`${origin.origin}/**`, async route => {
                const response = await route.fetch({
                    headers: {...route.request().headers(), host: 'skin-multisaid.com'}, maxRedirects: 0,
                });
                await route.fulfill({response});
            });
        }
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(30000);
        const view = viewFor(page);
        const initial = await loadDirect(page, origin, view, matched);
        const {rows} = source;
        await checkAliasB(view, rows, initial.profile);
        checkUrl(page, matched);
        if (width === 1440) {
            checkArtifact(initial.artifact, source);
            const restored = await loadDirect(page, origin, view, matched, true);
            await checkAliasB(view, rows, restored.profile);
        }
        await changeAliasAndScope(page, view, rows, initial.profile);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `MicroRNA target network overflows at ${width}px`);
        if (width === 1440) {
            await verifyFeatureChange(page, origin, view, rows);
            await verifyPaging(page, origin, view, rows);
            await verifyUpRegulation(page, origin, view, rows);
            await verifyExcludedGene(page, origin, view, rows);
            await verifyInvalidAddress(page, origin, view);
            await verifyRequestFailure(page, origin, view, rows);
        }
        assert.deepEqual(errors, []);
        console.log(`${width}px · miRVerified target network passed`);
    } finally {
        await context.unrouteAll({behavior: 'ignoreErrors'});
        await context.close();
    }
}

async function verify() {
    const {positionals, values} = parseArgs({allowPositionals: true,
        options: {'source-csv': {type: 'string'}, 'private-inventory': {type: 'boolean'}},
    });
    assert.equal(positionals.length, 1, 'Usage: verify_mirna_targets.cjs URL [--source-csv FILE] [--private-inventory]');
    const origin = new URL(positionals[0]);
    assert.equal(origin.hostname, '127.0.0.1', 'Use the loopback preview');
    const file = values['source-csv'] || '/private/tmp/multisaid-mirna-targets/miRVerified_2026_v4.csv';
    const source = publishedRows(file);
    const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, headless: true});
    try {
        for (const [width, height] of [[1440, 1120], [320, 760]]) {
            await checkViewport(browser, origin, source, values['private-inventory'], width, height);
        }
    } finally {
        await browser.close();
    }
}

verify().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
