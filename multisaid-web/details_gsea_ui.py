"""Attach the MultiSAID-only sample-comparison GSEA controls to native Details."""

import re
from textwrap import indent


PANEL_ID = "detailsGsea"

PANEL = """<section id="detailsGsea" class="section-stack" aria-labelledby="detailsGseaTitle">
    <h3 id="detailsGseaTitle" class="panel-label">Comparison GSEA</h3>
    <p>Exploratory analysis of one archived sample per side. Pathway results describe differences between these samples.</p>
    <p class="info-bar" data-gsea-pair>Run a pairwise comparison in <a href="#DEGResults">DEG Results</a> to choose a shared cell type.</p>
    <div class="control-row toolbar-row">
        <div class="control-group">
            <label class="panel-label" for="detailsGseaCellType">Cell type</label>
            <select id="detailsGseaCellType" class="form-select elegant-select" disabled>
                <option value="">Select a cell type</option>
            </select>
        </div>
        <div class="control-group control-group--wide">
            <label class="panel-label" for="detailsGseaLibrary">Registered GMT library</label>
            <select id="detailsGseaLibrary" class="form-select elegant-select" disabled>
                <option value="">Select a library</option>
            </select>
        </div>
        <button class="btn-primary" data-gsea-run type="button" aria-disabled="true">Run GSEA</button>
        <button class="btn-outline" data-gsea-stop type="button" aria-disabled="true">Stop waiting</button>
        <button class="btn-outline" data-gsea-retry type="button" hidden>Retry library list</button>
    </div>
    <p data-gsea-status role="status"></p>
    <p class="status-error" data-gsea-error role="alert" hidden></p>
    <div class="section-stack" data-gsea-results hidden>
        <p data-gsea-provenance></p>
        <div class="table-wrapper hb-table-shell" tabindex="0" role="region" aria-label="Comparison GSEA results">
            <table class="elegant-table hb-table">
                <caption>Pathways ordered by absolute normalized enrichment score</caption>
                <thead>
                    <tr>
                        <th scope="col">Pathway</th><th scope="col">ES</th><th scope="col">NES</th>
                        <th scope="col">Nominal p-value</th><th scope="col">FDR</th>
                        <th scope="col">Set size</th><th scope="col">Leading-edge genes</th>
                    </tr>
                </thead>
                <tbody></tbody>
            </table>
        </div>
        <button class="btn-outline" data-gsea-more type="button" hidden>Show more pathways</button>
    </div>
</section>"""

SCRIPT = r"""
let detailsComparisonAttempt = null;
const detailsGsea = (() => {
    const panel = document.getElementById('detailsGsea');
    const byRole = (role) => panel.querySelector('[data-gsea-' + role + ']');
    const cellType = document.getElementById('detailsGseaCellType');
    const library = document.getElementById('detailsGseaLibrary');
    const pair = byRole('pair');
    const initialPair = [...pair.childNodes];
    const status = byRole('status');
    const error = byRole('error');
    const runButton = byRole('run');
    const stopButton = byRole('stop');
    const retryButton = byRole('retry');
    const results = byRole('results');
    const provenance = byRole('provenance');
    const moreButton = byRole('more');
    const rowsBody = results.querySelector('tbody');
    const link = document.getElementById('detailsGseaLink');
    const comparisonSelect = document.getElementById('degCompareSelect');
    const comparisonRetry = document.getElementById('detailsCompareRetry');
    const comparisonError = document.getElementById('detailsCompareError');
    const pageSize = 25;
    let comparison = null;
    let comparisonRequest = null;
    let comparisonOptionsReady = false;
    let libraryRequest = null;
    let libraries = null;
    let run = null;
    let rows = [];
    let displayed = 0;

    function alert(message) {
        error.textContent = message;
        error.hidden = !message;
    }

    function updateButtons() {
        runButton.setAttribute('aria-disabled', String(!comparison || !cellType.value || !library.value || !!run));
        stopButton.setAttribute('aria-disabled', String(!run));
    }

    function updateRetry(button, available) {
        button.setAttribute('aria-disabled', String(!available));
        button.hidden = !available && document.activeElement !== button;
    }

    function populate(select, placeholder, options) {
        const selected = select.value;
        select.replaceChildren(new Option(placeholder, ''),
            ...options.map(({value, label}) => new Option(label, value)));
        if (options.some(({value}) => value === selected)) select.value = selected;
    }

    function pause(ms, signal) {
        signal.throwIfAborted();
        return new Promise((resolve, reject) => {
            const stop = () => {
                window.clearTimeout(timer);
                reject(signal.reason);
            };
            const timer = window.setTimeout(() => {
                signal.removeEventListener('abort', stop);
                resolve();
            }, ms);
            signal.addEventListener('abort', stop, {once: true});
        });
    }

    async function read(url, signal, body) {
        const headers = {Accept: 'application/json'};
        if (body) headers['Content-Type'] = 'application/json';
        const request = {
            method: body ? 'POST' : 'GET', headers, signal,
            body: body && JSON.stringify(body),
        };
        let response = await fetch(url, request);
        if (!body) {
            for (const delay of [4000, 12000]) {
                if (![429, 502, 503, 504].includes(response.status)) break;
                await response.body?.cancel();
                await pause(delay, signal);
                response = await fetch(url, request);
            }
        }
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            throw new Error(data?.message || data?.error || 'The analysis request failed (' + response.status + ').');
        }
        if (!data || typeof data !== 'object') throw new Error('The analysis service returned an unexpected response.');
        return data;
    }

    async function loadCompareOptions() {
        if (comparisonRequest || comparisonOptionsReady) return;
        const controller = comparisonRequest = new AbortController();
        const finish = window.MultiSAIDLoading?.start('Loading comparison samples…', {signal: controller.signal});
        updateRetry(comparisonRetry, false);
        comparisonError.hidden = true;
        try {
            const source = contextPath + '/datasets?' + new URLSearchParams({species, exclude: said});
            const data = await read(source, controller.signal);
            if (!Array.isArray(data)) throw new Error('The sample catalog returned an unexpected response.');
            const options = data.map((item) => {
                const label = [item.gsm, item.tissue || '—', item.condition || '—'].join(' · ');
                const option = new Option(label, item.said);
                option.dataset.label = label;
                return option;
            });
            comparisonSelect.replaceChildren(comparisonSelect.options[0], ...options);
            comparisonOptionsReady = true;
        } catch (failure) {
            if (controller.signal.aborted) return;
            comparisonError.textContent = 'Could not load comparison samples. ' + failure.message;
            comparisonError.hidden = false;
            updateRetry(comparisonRetry, true);
        } finally {
            comparisonRequest = null;
            finish?.();
        }
    }

    async function loadLibraries() {
        if (!comparison || libraryRequest || libraries) return;
        const controller = libraryRequest = new AbortController();
        const finish = window.MultiSAIDLoading?.start('Loading gene-set libraries…', {signal: controller.signal});
        updateRetry(retryButton, false);
        alert('');
        status.textContent = 'Loading gene-set libraries…';
        try {
            const data = await read('/gmt-catalog?' + new URLSearchParams({species}), controller.signal);
            if (libraryRequest !== controller) return;
            const options = (Array.isArray(data.libraries) ? data.libraries : [])
                .filter((item) => item && typeof item.file === 'string' && item.file)
                .map((item) => ({value: item.file, label: item.label || item.file}));
            libraries = [...new Map(options.map((option) => [option.value, option])).values()];
            populate(library, 'Select a library', libraries);
            library.disabled = !libraries.length;
            status.textContent = libraries.length ? '' : 'No registered libraries are available for this species.';
        } catch (failure) {
            if (libraryRequest !== controller) return;
            status.textContent = '';
            alert(failure.message);
            updateRetry(retryButton, true);
        } finally {
            if (libraryRequest === controller) libraryRequest = null;
            finish?.();
            updateButtons();
        }
    }

    function stop() {
        if (!run) return;
        const active = run;
        run = null;
        active.abort();
        updateButtons();
    }

    function setComparison(next) {
        stop();
        if (libraryRequest) {
            const request = libraryRequest;
            libraryRequest = null;
            request.abort();
        }
        comparison = next;
        results.hidden = true;
        updateRetry(retryButton, false);
        status.textContent = '';
        alert('');
        const options = (next?.types || []).map((value) => ({value, label: value}));
        populate(cellType, 'Select a cell type', options);
        cellType.disabled = !options.length;
        library.disabled = !options.length || !libraries?.length;
        link.hidden = !options.length;
        if (next) {
            pair.textContent = next.saidA + ' vs ' + next.saidB + '. Positive NES favors ' + next.saidA + '.';
            if (options.length) loadLibraries();
            else status.textContent = 'The comparison returned no shared cell type.';
        } else {
            pair.replaceChildren(...initialPair);
        }
        updateButtons();
    }

    function score(value) {
        return Number.isFinite(value) ? value.toFixed(3) : '—';
    }

    function probability(value) {
        if (!Number.isFinite(value)) return '—';
        return value > 0 && value < 0.001 ? value.toExponential(2) : String(value);
    }

    function showMore() {
        const page = rows.slice(displayed, displayed + pageSize);
        for (const row of page) {
            const tr = rowsBody.insertRow();
            for (const value of [row.term, score(row.es), score(row.nes), probability(row.pval),
                probability(row.fdr), row.size]) {
                tr.insertCell().textContent = value;
            }
            const lead = tr.insertCell();
            if (Array.isArray(row.leading) && row.leading.length) {
                const list = lead.appendChild(document.createElement('details'));
                const count = row.leading.length;
                list.appendChild(document.createElement('summary')).textContent = count + (count === 1 ? ' gene' : ' genes');
                list.appendChild(document.createElement('p')).textContent = row.leading.join(', ');
            } else {
                lead.textContent = '—';
            }
        }
        displayed += page.length;
        status.textContent = 'Showing ' + displayed + ' of ' + rows.length + ' pathways.';
        moreButton.hidden = rows.length <= pageSize;
        moreButton.setAttribute('aria-disabled', String(displayed >= rows.length));
        moreButton.textContent = displayed >= rows.length ? 'All pathways shown' : 'Show more pathways';
    }

    function showResult(data, input) {
        const source = data.provenance;
        if (!source || source.source_job_id !== input.comparisonJobId || source.said_a !== input.saidA
                || source.said_b !== input.saidB || source.cell_type !== input.cellType
                || source.gmt?.file !== input.gmtFile) {
            throw new Error('The returned result does not match this comparison and library.');
        }
        if (data.status === 'insufficient_overlap') {
            status.textContent = data.reason === 'too_few_ranked_genes'
                ? 'Too few ranked genes were available for ' + input.cellType + '.'
                : 'The ' + input.gmtFile + ' library has insufficient overlap for ' + input.cellType + '.';
            return;
        }
        if (data.status !== 'completed' || !Array.isArray(data.rows) || !data.rows.length) {
            throw new Error('The analysis service did not return any pathways.');
        }
        rows = data.rows;
        displayed = 0;
        rowsBody.replaceChildren();
        provenance.textContent = input.saidA + ' vs ' + input.saidB + ' · ' + input.cellType + ' · ' + input.gmtFile;
        results.hidden = false;
        showMore();
    }

    async function runAnalysis() {
        if (run || !comparison || !cellType.value || !library.value) return;
        const input = {
            comparisonJobId: comparison.jobId, saidA: comparison.saidA, saidB: comparison.saidB,
            cellType: cellType.value, gmtFile: library.value,
        };
        const controller = run = new AbortController();
        const {signal} = controller;
        const finish = window.MultiSAIDLoading?.start('Running comparison GSEA…', {signal, announce: false});
        results.hidden = true;
        alert('');
        status.textContent = 'Submitting comparison GSEA…';
        updateButtons();
        try {
            const job = await read('/details-gsea', signal, input);
            if (run !== controller) return;
            if (typeof job.jobId !== 'string' || !job.jobId) throw new Error('The analysis service did not return a job ID.');
            const query = '?' + new URLSearchParams({jobId: job.jobId});
            while (run === controller) {
                const progress = await read('/details-gsea/status' + query, signal);
                if (run !== controller) return;
                if (progress.state === 'done') {
                    const data = await read('/details-gsea/result' + query, signal);
                    if (run === controller) showResult(data, input);
                    return;
                }
                if (progress.state === 'error') throw new Error(progress.message || 'Comparison GSEA failed.');
                if (!['queued', 'running'].includes(progress.state)) throw new Error('The analysis returned an unknown job state.');
                status.textContent = progress.state === 'queued' ? 'Comparison GSEA is queued…' : 'Running comparison GSEA…';
                await pause(1500, signal);
            }
        } catch (failure) {
            if (run !== controller) return;
            status.textContent = '';
            alert(failure.message);
        } finally {
            if (run === controller) run = null;
            finish?.();
            updateButtons();
        }
    }

    cellType.addEventListener('change', updateButtons);
    library.addEventListener('change', updateButtons);
    comparisonSelect.addEventListener('focus', loadCompareOptions);
    comparisonRetry.addEventListener('click', loadCompareOptions);
    retryButton.addEventListener('click', loadLibraries);
    for (const button of [comparisonRetry, retryButton]) {
        button.addEventListener('blur', () => {
            if (button.getAttribute('aria-disabled') === 'true') button.hidden = true;
        });
    }
    moreButton.addEventListener('click', () => { if (displayed < rows.length) showMore(); });
    runButton.addEventListener('click', runAnalysis);
    stopButton.addEventListener('click', () => {
        if (!run) return;
        stop();
        status.textContent = 'Stopped waiting for this result.';
    });
    window.addEventListener('pagehide', () => {
        if (comparisonRequest) comparisonRequest.abort();
        if (libraryRequest) libraryRequest.abort();
        stop();
    });
    return {loadCompareOptions, setComparison};
})();
""".strip("\n")

ENRICH_SOURCE = re.compile(r"^ {16}function updateEnrichSource\(\) \{\n(?: {20}.*\n|\n)+ {16}\}", re.M)
COMPARE_OPTIONS_SOURCE = re.compile(r"^ {16}function loadCompareOptions\(\) \{\n(?: {20}.*\n|\n)+ {16}\}", re.M)

# Pin the Details closure, the pairwise job lifecycle, and both existing enrichment routes.
# A changed upstream template remains usable without this optional panel.
EDITS = (
    ('<div id="enrichChart"></div>', '<div id="enrichChart"></div>\n' + indent(PANEL, ' ' * 20)),
    ('<div id="degCompareStatus" class="info-bar" style="display:none;"></div>',
     '<div id="degCompareStatus" class="info-bar" style="display:none;"></div>\n'
     '                    <p id="detailsCompareError" class="status-error" role="alert" hidden></p>\n'
     '                    <button id="detailsCompareRetry" class="btn-outline" type="button" hidden>Retry sample list</button>\n'
     '                    <a id="detailsGseaLink" class="btn-ghost" href="#detailsGsea" hidden>Open comparison GSEA</a>'),
    ('<label class="panel-label">Method</label>\n                            <select id="enrichMethod"',
     '<label class="panel-label" for="enrichMethod">Sample method</label>\n                            <select id="enrichMethod"'),
    ("                var legacyReady = false;\n\n                function loadCompareOptions()",
     "                var legacyReady = false;\n\n" + indent(SCRIPT, ' ' * 16) + "\n\n                function loadCompareOptions()"),
    ("function pollCompareStatus(jobId) {\n                    $.getJSON(contextPath + '/deg-compare/status', { jobId: jobId })\n"
     "                        .done(function(s){",
     "function pollCompareStatus(jobId, attempt) {\n                    if (detailsComparisonAttempt !== attempt) return;\n"
     "                    $.getJSON(contextPath + '/deg-compare/status', { jobId: jobId })\n"
     "                        .done(function(s){\n                            if (detailsComparisonAttempt !== attempt) return;"),
    ("currentComparisonJobId = jobId;\n                                populateCellTypeSelect",
     "currentComparisonJobId = jobId;\n                                comparisonSaidB = attempt.saidB;\n"
     "                                comparisonLabelB = attempt.label;\n                                populateCellTypeSelect"),
    ("                                updateEnrichSource();\n                                loadDEG();\n"
     "                                if (typeof loadEnrichData === 'function') loadEnrichData();",
     "                                detailsGsea.setComparison({jobId: jobId, saidA: said, saidB: attempt.saidB,\n"
     "                                    types: comparisonCellTypes});\n                                loadDEG();"),
    ("setTimeout(function(){ pollCompareStatus(jobId); }, 2000);",
     "setTimeout(function(){ pollCompareStatus(jobId, attempt); }, 2000);"),
    ("                            $('#degProgress').hide();\n                            $('#degError').show().text('Status poll failed",
     "                            if (detailsComparisonAttempt !== attempt) return;\n"
     "                            $('#degProgress').hide();\n                            $('#degError').show().text('Status poll failed"),
    ("                    comparisonSaidB = saidB;\n"
     "                    comparisonLabelB = $('#degCompareSelect option:selected').data('label') || saidB;",
     "                    const attempt = {saidB: saidB, label: $('#degCompareSelect option:selected').data('label') || saidB};\n"
     "                    detailsComparisonAttempt = attempt;\n                    detailsGsea.setComparison(null);"),
    ("                    .done(function(resp){ pollCompareStatus(resp.jobId); })\n"
     "                    .fail(function(xhr){",
     "                    .done(function(resp){ pollCompareStatus(resp.jobId, attempt); })\n"
     "                    .fail(function(xhr){\n                        if (detailsComparisonAttempt !== attempt) return;"),
    ("                function clearComparison() {\n                    currentComparisonJobId = null;",
     "                function clearComparison() {\n                    detailsComparisonAttempt = null;\n"
     "                    detailsGsea.setComparison(null);\n                    currentComparisonJobId = null;"),
    ("                    updateEnrichSource();\n                    loadDEG();\n"
     "                    if (typeof loadEnrichData === 'function') loadEnrichData();",
     "                    loadDEG();"),
    ("if (!v && currentComparisonJobId) clearComparison();",
     "if (!v && (currentComparisonJobId || detailsComparisonAttempt)) clearComparison();"),
    ("                    var enrichParams = { gene_set: geneSet, filter: filter };\n"
     "                    if (currentComparisonJobId) {\n"
     "                        enrichParams.jobId = currentComparisonJobId;\n"
     "                        var ect = $('#enrichCellTypeSelect').val();\n"
     "                        if (ect) enrichParams.cellType = ect;\n"
     "                    } else {\n"
     "                        enrichParams.said = said;\n"
     "                    }",
     "                    var enrichParams = { said: said, gene_set: geneSet, filter: filter };"),
    ("                                source: currentComparisonJobId ? 'condition_comparison' : 'cluster_markers',\n"
     "                                cell_type: $('#enrichCellTypeSelect').val() || 'all'",
     "                                source: 'cluster_markers', cell_type: 'all'"),
)


def patch_details_gsea(html):
    """Patch a recognized restored Details document before the CSP nonce is added."""
    if f'id="{PANEL_ID}"' in html or 'id="DEGResults"' not in html or 'id="EnrichmentAnalysis"' not in html:
        return html
    if (len(ENRICH_SOURCE.findall(html)) != 1 or len(COMPARE_OPTIONS_SOURCE.findall(html)) != 1
            or any(html.count(before) != 1 for before, _ in EDITS)):
        return html
    html = ENRICH_SOURCE.sub("", html, count=1)
    for before, after in EDITS:
        html = html.replace(before, after, 1)
    return COMPARE_OPTIONS_SOURCE.sub(
        "                function loadCompareOptions() {\n                    detailsGsea.loadCompareOptions();\n                }",
        html, count=1,
    )
