(() => {
    'use strict';

    const facets = ['species', 'study', 'platform'];
    const maxOffset = 100_000;
    const viewerError = 'The registered tissue viewer catalog is unavailable.';
    const inventoryError = 'The spatial inventory returned incomplete or inconsistent results.';

    function field(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= 360 &&
            value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
    }

    function identity(record) {
        const fields = [record?.species, record?.study, record?.sample];
        return fields.every(field) ? JSON.stringify(fields) : null;
    }

    function viewerIndex(payload) {
        if (!Array.isArray(payload?.slides)) throw new Error(viewerError);
        const index = new Map();
        const sampleIds = new Set();
        for (const slide of payload.slides) {
            const key = identity(slide);
            if (!key || sampleIds.has(slide.sample) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(slide.sample) ||
                (slide.platform != null && !field(slide.platform))) {
                throw new Error(viewerError);
            }
            sampleIds.add(slide.sample);
            index.set(key, slide);
        }
        return index;
    }

    function waitForCatalog(request, signal) {
        if (!signal) return request;
        signal.throwIfAborted();
        return new Promise((resolve, reject) => {
            const abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, {once: true});
            request.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
        });
    }

    function matchingSlide(index, record) {
        const slide = index?.get(identity(record));
        return slide && (!slide.platform || !record.platform || slide.platform === record.platform) ? slide : null;
    }

    window.createSpatialAtlas = function createSpatialAtlas({list, pageSize}) {
        if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new TypeError('Invalid spatial page size.');
        let catalogRequest;
        let catalog;

        function loadCatalog(signal) {
            signal?.throwIfAborted();
            // The small shared catalog can satisfy the next search if the current caller is canceled.
            catalogRequest ??= fetch('/api/review/spatial/catalog', {
                headers: {Accept: 'application/json'}, redirect: 'error',
            }).then(async response => {
                if (!response.ok) throw new Error(viewerError);
                catalog = viewerIndex(await response.json());
                return catalog;
            }).catch(() => {
                catalogRequest = null;
                throw new Error(viewerError);
            });
            return waitForCatalog(catalogRequest, signal);
        }

        async function readPage(filters, signal) {
            signal?.throwIfAborted();
            const data = await list(filters, signal);
            signal?.throwIfAborted();
            const {offset} = filters;
            if (!Array.isArray(data?.rows) || data.offset !== offset || !Number.isSafeInteger(data.total) ||
                !Number.isSafeInteger(data.matches) || data.matches < 0 || data.matches > data.total ||
                !facets.every(key => Array.isArray(data.facets?.[key]))) {
                throw new Error(inventoryError);
            }

            const end = offset + pageSize;
            const next = end < data.matches && end <= maxOffset ? end : null;
            if (data.next_offset !== next || data.rows.length !== Math.min(pageSize, Math.max(0, data.matches - offset)) ||
                !data.rows.every(row => field(row?.id))) {
                throw new Error(inventoryError);
            }
            return data;
        }

        async function search(filters, viewerOnly, signal) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading atlas expression…");
            try {
                const {offset = 0, q = '', species = '', study = '', platform = ''} = filters;
                const criteria = {q, species, study, platform};
                signal?.throwIfAborted();
                if (!Number.isSafeInteger(offset) || offset < 0 || offset > maxOffset) throw new Error(inventoryError);
                if (!viewerOnly) {
                    const [page, index] = await Promise.all([
                        readPage({...criteria, offset}, signal),
                        loadCatalog(signal).catch(() => {
                            signal?.throwIfAborted();
                            return null;
                        }),
                    ]);
                    signal?.throwIfAborted();
                    return index ? page : {...page, viewerUnavailable: true};
                }

                const index = await loadCatalog(signal);
                const compatible = [...index.values()].filter(slide =>
                    facets.every(key => !criteria[key] || !slide[key] || criteria[key] === slide[key]));
                const narrowed = {...criteria};
                for (const key of facets) {
                    const shared = compatible[0]?.[key];
                    if (!narrowed[key] && shared && compatible.every(slide => slide[key] === shared)) narrowed[key] = shared;
                }

                const first = await readPage({...narrowed, offset: 0}, signal);
                const eligible = [];
                if (compatible.length) {
                    const seen = new Set();
                    let page = first;
                    for (;;) {
                        if (page.total !== first.total || page.matches !== first.matches) throw new Error(inventoryError);
                        for (const row of page.rows) {
                            if (seen.has(row.id)) throw new Error(inventoryError);
                            seen.add(row.id);
                            if (matchingSlide(index, row)) eligible.push(row);
                        }
                        if (page.next_offset === null) break;
                        page = await readPage({...narrowed, offset: page.next_offset}, signal);
                    }
                    if (seen.size !== first.matches) throw new Error(inventoryError);
                }

                const end = offset + pageSize;
                return {...first, rows: eligible.slice(offset, end), matches: eligible.length, offset,
                    next_offset: end < eligible.length && end <= maxOffset ? end : null};
            } finally {
                finishLoading?.();
            }
        }

        function href(record) {
            const slide = matchingSlide(catalog, record);
            return slide ? `/review/spatial/?${new URLSearchParams({dataset: slide.sample})}` : null;
        }

        return {search, href};
    };
})();
