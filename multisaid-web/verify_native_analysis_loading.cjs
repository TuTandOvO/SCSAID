// Pass the deployed scSAID JS files as fixtures. All network responses below are mocked.
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');

function transformed(kind, path) {
    const result = spawnSync('python3', [
        '-c',
        `import sys; from scrna_navigate import ${kind}_script; print(${kind}_script(sys.stdin.read()))`,
    ], {cwd: __dirname, input: readFileSync(path), encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
}

function testGatewayDispatch() {
    const result = spawnSync('python3', ['-B', '-c', `
from scrna_gateway import RequestError, Response
from scrna_navigate import ANALYSIS_LOADING_VERSION, PSOSPOTTER_LOADING_VERSION, native_scripts
from scrna_public import PublicCatalog

path = '/JS/page-loading.js'
legacy = b'window.originalPageLoading = true;'

class FixtureCatalog(PublicCatalog):
    def read(self, resource, query, kinds, **kwargs):
        assert resource == path and not query and 'application/javascript' in kinds
        return Response(200, 'application/javascript', legacy)

catalog = FixtureCatalog(0, None)
assert catalog.get(path, '', {}, {}).body == legacy
assert catalog.get(path, 'v=legacy', {'v': 'legacy'}, {}).body == legacy
version = ANALYSIS_LOADING_VERSION
result = catalog.get(path, f'v={version}', {'v': version}, {})
assert result.status == 200 and legacy in result.body
assert b'MultiSAIDCompareUsesSharedLoading' in result.body
try:
    catalog.get(path, f'v={version}&extra=1', {'v': version, 'extra': '1'}, {})
except RequestError as error:
    assert error.status == 400
else:
    raise AssertionError('Resource accepted an unexpected parameter')
paths = ('/JS/compare.js', '/JS/page-loading.js', '/JS/psospotter.js')
tags = ''.join(f'<script src="{resource}"></script>' for resource in paths)
versioned = native_scripts(tags, allow_inline=False, versioned=paths)
assert f'/JS/compare.js?v={version}' in versioned
assert f'/JS/page-loading.js?v={version}' in versioned
assert f'/JS/psospotter.js?v={PSOSPOTTER_LOADING_VERSION}' in versioned
assert f'/JS/psospotter.js?v={version}' not in versioned
`], {cwd: __dirname, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
}

function runtime() {
    const active = new Set();
    const timers = new Map();
    const handlers = {};
    let timerId = 0;
    const context = {
        AbortController,
        URLSearchParams,
        location: {search: ''},
        setTimeout: (callback) => timers.set(++timerId, callback) && timerId,
        clearTimeout: (id) => timers.delete(id),
        addEventListener: (name, callback) => { handlers[name] = callback; },
        MultiSAIDLoading: {
            start(label, {signal, announce}) {
                assert.equal(announce, false);
                const token = {label};
                const finish = () => active.delete(token);
                active.add(token);
                signal?.addEventListener('abort', finish);
                return finish;
            },
        },
    };
    context.window = context;
    function nextPoll() {
        assert.equal(timers.size, 1);
        const [id, callback] = timers.entries().next().value;
        timers.delete(id);
        callback();
    }
    return {context, active, nextPoll, handlers};
}

function testCompare(source) {
    const {context, active, nextPoll, handlers} = runtime();
    const requests = [];
    const elements = new Map();
    function request(path) {
        const item = {
            path,
            done(fn) { this.resolve = fn; return this; },
            fail(fn) { this.reject = fn; return this; },
        };
        requests.push(item);
        return item;
    }
    function selector(key) {
        if (typeof key === 'function') return;
        if (elements.has(key)) return elements.get(key);
        const element = {
            length: 0, props: {}, attrs: {},
            prop(name, value) { this.props[name] = value; return this; },
            attr(name, value) { this.attrs[name] = value; return this; },
            removeAttr(name) { delete this.attrs[name]; return this; },
            val() {
                return { '#conditionA': 'First', '#conditionB': 'Second', '#gseaCellTypeSelect': 'Keratinocyte',
                    '#gseaGmtSelect': 'go.gmt', '#pvalSlider': '0.05', '#fcSlider': '1' }[key];
            },
            empty() { return this; },
            append() { return this; },
            find() { return this; },
            text() { return this; },
            html() { return ''; },
            is() { return false; },
        };
        elements.set(key, element);
        return element;
    }
    selector.ajax = (options) => request(options.url);
    selector.getJSON = (path) => request(path);
    context.$ = selector;
    runInNewContext(source.replace(/\}\)\(\);\s*$/, `
        renderSummary = function () {};
        window.scenario = {
            runCompare, runGsea, clearGseaLoad, loadGmtCatalog, state,
        };
    })();`), context);
    const {runCompare, runGsea, clearGseaLoad, loadGmtCatalog, state} = context.scenario;
    function latest(path) {
        const request = requests.at(-1);
        assert.equal(request.path, path);
        return request;
    }
    loadGmtCatalog();
    latest('gmt-catalog').reject({status: 500});
    assert.equal(active.size, 0);
    runCompare();
    runCompare();
    assert.equal(requests.length, 2);
    const token = [...active][0];
    assert.equal(selector('#runBtn').attrs['aria-disabled'], 'true');
    assert.equal(selector('#runBtn').props.disabled, undefined);
    latest('condition-compare').resolve({jobId: 'mock-deg'});
    latest('condition-compare/status').resolve({state: 'running'});
    assert(active.has(token));
    nextPoll();
    latest('condition-compare/status').reject({status: 500});
    assert(active.has(token));
    nextPoll();
    latest('condition-compare/status').resolve({state: 'done', cellTypes: []});
    assert.equal(active.size, 1);
    assert.equal(selector('#runBtn').attrs['aria-disabled'], undefined);
    const result = latest('condition-compare/result');

    runGsea();
    latest('condition-gsea').resolve({jobId: 'mock-gsea'});
    latest('condition-gsea/status').resolve({state: 'running'});
    assert.equal(active.size, 2);
    nextPoll();
    latest('condition-gsea/status').resolve({state: 'done'});
    assert.equal(active.size, 2);
    latest('condition-gsea/result').reject({status: 500});
    assert.equal(active.size, 1);
    result.reject({status: 500});
    assert.equal(active.size, 0);

    runGsea();
    const canceled = latest('condition-gsea');
    clearGseaLoad();
    runGsea();
    const replacement = latest('condition-gsea');
    canceled.resolve({jobId: 'stale'});
    assert.equal(state.gseaJobId, null);
    assert.equal(active.size, 1);
    assert.equal(latest('condition-gsea'), replacement);
    replacement.reject({status: 400});
    assert.equal(active.size, 0);
    runCompare();
    const staleSubmit = latest('condition-compare');
    handlers.pagehide();
    staleSubmit.resolve({jobId: 'stale'});
    assert.equal(state.degJobId, null);
    assert.equal(active.size, 0);
}

async function testPsoSpotter(source) {
    const {context, active, nextPoll} = runtime();
    const requests = [];
    const nodes = new Map();
    context.FormData = FormData;
    context.summaries = [];
    context.fetch = (path, {signal, body}) => new Promise((resolve) => requests.push({path, signal, body, resolve}));
    context.document = { getElementById(key) {
        if (nodes.has(key)) return nodes.get(key);
        const element = {
            attrs: {}, handlers: {}, value: '', files: [], disabled: false,
            setAttribute(name, value) { this.attrs[name] = value; },
            querySelectorAll() { return []; },
            addEventListener(name, callback) { this.handlers[name] = callback; },
        };
        nodes.set(key, element);
        return element;
    }};
    runInNewContext(source.replace('    restoreState();\n    bindEvents();', `
        validate = function () { return null; };
        resetResults = function () {};
        setProgress = function () {};
        showMessage = function () {};
        renderSummary = function (payload, run) { summaries.push({payload, run}); };
        renderSingle = function () {};
        updateGeneCount = function () {};
        bindEvents();`), context);
    const submit = nodes.get('psospotterForm').handlers.submit;
    const clear = nodes.get('clearBtn').handlers.click;
    const button = nodes.get('runBtn');
    const event = {preventDefault() {}};
    const response = (payload) => ({
        ok: true,
        async json() { return payload; },
        async text() { return JSON.stringify(payload); },
    });
    const flush = () => new Promise(setImmediate);
    submit(event);
    submit(event);
    assert.equal(requests.length, 1);
    assert.equal(button.attrs['aria-disabled'], 'true');
    assert.equal(button.disabled, false);
    assert.equal(nodes.get('psospotterForm').attrs['aria-busy'], undefined);
    for (const name of ['singleSpecies', 'crossDirection', 'panelK', 'geneList', 'singleH5ad',
        'trainH5ad', 'testH5ad', 'quickstartBtn', 'clearBtn']) {
        assert.equal(nodes.get(name).disabled, false, name);
    }
    const stale = requests.at(-1);
    clear();
    assert(stale.signal.aborted);
    assert.equal(active.size, 0);
    nodes.get('singleSpecies').value = 'mouse';
    nodes.get('geneList').value = 'Krt14';
    submit(event);
    nodes.get('singleSpecies').value = 'human';
    nodes.get('geneList').value = 'COL1A1';
    stale.resolve(response({jobId: 'stale'}));
    await flush();
    assert.equal(requests.length, 2);
    const current = requests.at(-1);
    assert.equal(current.body.get('species'), 'mouse');
    assert.equal(current.body.get('genes'), 'Krt14');
    current.resolve(response({jobId: 'current'}));
    await flush();
    assert.equal(requests.at(-1).path, 'psospotter/status?jobId=current');
    requests.at(-1).resolve(response({status: 'running'}));
    await flush();
    assert.equal(active.size, 1);
    nextPoll();
    requests.at(-1).resolve(response({status: 'succeeded'}));
    await flush();
    assert.equal(requests.at(-1).path, 'psospotter/result?jobId=current');
    assert.equal(active.size, 1);
    requests.at(-1).resolve(response({mode: 'single'}));
    await flush();
    assert.equal(active.size, 0);
    assert.equal(context.summaries[0].run.species, 'mouse');
    assert.equal(button.attrs['aria-disabled'], 'false');
    assert.equal(nodes.get('downloadJsonBtn').disabled, false);
    submit(event);
    requests.at(-1).resolve({ok: false, status: 400, async json() { return {}; }});
    await flush();
    assert.equal(active.size, 0);
}

async function main() {
    const [compareFixture, psoSpotterFixture] = process.argv.slice(2);
    assert(compareFixture && psoSpotterFixture, 'Pass the Compare and psoSpotter JS fixtures');
    testGatewayDispatch();
    testCompare(transformed('compare', compareFixture));
    await testPsoSpotter(transformed('psospotter', psoSpotterFixture));
    console.log('Shared analysis loading verified across submission, polling, results, failures, and cancellation');
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
