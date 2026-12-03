(() => {
    "use strict";

    const loading = window.MultiSAIDLoading;
    if (!loading) return;

    let finishNavigation;

    function clearNavigation() {
        finishNavigation?.();
        finishNavigation = undefined;
    }

    function showNavigation(signal) {
        clearNavigation();
        finishNavigation = loading.start("Loading page…", {signal});
    }

    if (document.readyState !== "complete") {
        showNavigation();
        window.addEventListener("load", clearNavigation, {once: true});
    }
    window.addEventListener("pageshow", clearNavigation);
    window.addEventListener("pagehide", clearNavigation);

    function isPageDestination(url) {
        // Attachment responses leave this document active and do not report navigation completion.
        return url.origin === location.origin &&
            !(url.pathname === "/download-file" && url.searchParams.has("file")) &&
            !url.pathname.startsWith("/packages/");
    }

    if (window.navigation) {
        window.navigation.addEventListener("navigate", event => {
            const destination = new URL(event.destination.url);
            if (!event.destination.sameDocument && event.downloadRequest == null && isPageDestination(destination)) {
                showNavigation(event.signal);
            }
        });
        window.navigation.addEventListener("navigateerror", clearNavigation);
        return;
    }

    function isInternal(target) {
        const url = new URL(target, location.href);
        return isPageDestination(url) &&
            (url.pathname !== location.pathname || url.search !== location.search || !url.hash);
    }

    window.addEventListener("click", event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target instanceof Element && event.target.closest("a[href]");
        if (link && (!link.target || link.target === "_self") && !link.hasAttribute("download") &&
            !link.getAttribute("href").startsWith("#") && isInternal(link.href)) {
            showNavigation();
        }
    });

    window.addEventListener("submit", event => {
        const form = event.target;
        if (!event.defaultPrevented && form instanceof HTMLFormElement &&
            form.method !== "dialog" && (!form.target || form.target === "_self") && isInternal(form.action)) {
            showNavigation();
        }
    });
})();
