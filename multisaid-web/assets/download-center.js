(() => {
    'use strict';

    const main = document.querySelector('main.download-page#main-content');
    if (!main) return;

    const files = new Map([
        ['browse', 'browse-size'], ['all', 'all-size'], ['integrate', 'integrate-size'], ['csv', 'csv-size'],
    ]);
    const units = ['Bytes', 'KB', 'MB', 'GB'];
    const cards = new Map();
    for (const [key, id] of files) {
        const size = main.querySelector(`#${id}`);
        if (!size) continue;
        const card = size.closest('.download-card');
        const link = card?.querySelector('a.download-card__btn[href]');
        const params = new URLSearchParams(link?.search);
        const nativeLink = link?.origin === location.origin && link.pathname === '/download-file' &&
            params.size === 1 && params.get('file') === key && !link.hash ? link : null;
        const title = card?.querySelector('.download-card__title')?.textContent.trim();
        if (nativeLink && title) nativeLink.setAttribute('aria-label', `Download ${title}`);
        size.setAttribute('aria-live', 'polite');
        cards.set(key, {size, nativeLink});
    }
    if (!cards.size) return;

    function formatSize(bytes) {
        const unit = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
        return `${Number((bytes / 1024 ** unit).toFixed(1))} ${units[unit]}`;
    }

    function showSize(card, availability, value = 'Size unavailable') {
        card.size.dataset.downloadAvailability = availability;
        card.size.textContent = value;
    }

    function updateFiles(entries) {
        for (const [key, card] of cards) {
            const matches = entries.filter(item => item?.key === key);
            const [file] = matches;
            if (!matches.length) {
                showSize(card, 'absent');
            } else if (matches.length !== 1 || typeof file.available !== 'boolean') {
                showSize(card, 'malformed');
            } else if (!file.available) {
                showSize(card, 'unavailable', 'Unavailable');
                if (card.nativeLink) {
                    card.nativeLink.removeAttribute('href');
                    card.nativeLink.setAttribute('role', 'link');
                    card.nativeLink.setAttribute('aria-disabled', 'true');
                    card.nativeLink.classList.add('download-card__btn--disabled');
                }
            } else if (Number.isSafeInteger(file.size) && file.size > 0) {
                showSize(card, 'available', formatSize(file.size));
            } else {
                showSize(card, 'malformed');
            }
        }
    }

    const finishLoading = window.MultiSAIDLoading?.start('Loading download availability…');
    fetch('/download-file', {headers: {Accept: 'application/json'}, redirect: 'error'})
        .then(async response => {
            if (!response.ok) throw new Error();
            const manifest = await response.json().catch(() => null);
            if (Array.isArray(manifest?.files)) updateFiles(manifest.files);
            else for (const card of cards.values()) showSize(card, 'malformed');
        })
        .catch(() => {
            for (const card of cards.values()) showSize(card, 'outage');
        })
        .finally(() => finishLoading?.());
})();
