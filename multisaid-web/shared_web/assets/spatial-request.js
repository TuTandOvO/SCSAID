// Only retry read-only requests that the service explicitly rate-limits.
window.readSpatialResource = async function (url, options = {}) {
    for (let attempt = 0; ; attempt++) {
        const response = await fetch(url, options);
        if (response.status !== 429 || attempt >= 2) return response;
        const header = response.headers.get('Retry-After');
        const delay = header && !/^\d+$/.test(header)
            ? Date.parse(header) - Date.now() : Number(header) * 1000;
        if (delay > 15000) return response;
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, Math.max(900 * (attempt + 1), delay || 0)));
        options.signal?.throwIfAborted();
    }
};
