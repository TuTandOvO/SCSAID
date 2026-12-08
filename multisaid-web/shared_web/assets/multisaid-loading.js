(() => {
    'use strict';

    if (window.MultiSAIDLoading) return;

    const pending = new Set();
    const indicator = document.createElement('div');
    indicator.className = 'multisaid-loading';
    indicator.inert = true;
    indicator.setAttribute('aria-hidden', 'true');

    const ring = document.createElement('span');
    ring.className = 'multisaid-loading__ring';
    indicator.append(ring);

    const status = document.createElement('div');
    status.className = 'multisaid-loading-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');

    // A manual popover stays above an open search dialog without making the page modal.
    const usePopover = typeof indicator.showPopover === 'function';
    if (usePopover) indicator.popover = 'manual';
    else indicator.hidden = true;

    function update() {
        const visible = pending.size > 0;
        if (indicator.isConnected) {
            if (usePopover) {
                const open = indicator.matches(':popover-open');
                if (visible && !open) indicator.showPopover();
                else if (!visible && open) indicator.hidePopover();
            } else {
                const host = document.activeElement?.closest('dialog[open]') ?? document.body;
                if (indicator.parentElement !== host) host.append(indicator);
                indicator.hidden = !visible;
            }
        }

        const announcements = [...pending].filter(task => task.announce);
        const message = announcements.length > 1 ? 'Loading…' : announcements[0]?.label ?? '';
        if (status.textContent !== message) status.textContent = message;
    }

    function start(label = 'Loading…', {signal, announce = true} = {}) {
        if (signal?.aborted) return () => {};

        const task = {label, announce, finish};
        function finish() {
            if (!pending.delete(task)) return;
            signal?.removeEventListener('abort', finish);
            update();
        }

        pending.add(task);
        signal?.addEventListener('abort', finish, {once: true});
        update();
        return finish;
    }

    function track(promise, label, options) {
        const finish = start(label, options);
        return Promise.resolve(promise).finally(finish);
    }

    function mount() {
        document.body.append(indicator, status);
        update();
    }

    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, {once: true});

    window.addEventListener('pagehide', () => {
        for (const task of pending) task.finish();
    });

    window.MultiSAIDLoading = Object.freeze({start, track});
})();
