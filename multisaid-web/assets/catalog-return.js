(() => {
    'use strict';

    const back = document.querySelector('.review-page a.back-link[href]');
    if (!back) return;

    const current = new URL(location.href);
    const datasets = current.searchParams.getAll('dataset');
    const returns = current.searchParams.getAll('return');
    if (datasets.length !== 1 || !datasets[0].trim() || returns.length !== 1) return;

    const path = new URL(back.href, current).pathname;
    const value = returns[0];
    if (!value.startsWith(`${path}?`) || value.includes('#')) return;

    const target = new URL(value, current);
    const selected = target.searchParams.getAll('dataset');
    if (target.origin !== current.origin || target.pathname !== path || selected.length !== 1 || !selected[0].trim()) return;

    back.href = target.pathname + target.search;
})();
