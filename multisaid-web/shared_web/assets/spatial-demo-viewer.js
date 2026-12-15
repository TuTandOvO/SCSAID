"use strict";

(() => {
    const source = new URL(location.href);
    const layer = source.searchParams.get("layer");
    let page = "molecular";
    let section = "svg-go";
    if (source.searchParams.has("compare")) {
        [page, section] = ["cross-study", "cross-study-comparison"];
    } else if (layer === "histology" || layer === "coverage") {
        [page, section] = ["architecture", "domains"];
    } else if (source.hash.startsWith("#spatial-region")) {
        [page, section] = ["regions", "roi-selection"];
    } else if (source.hash.startsWith("#spatial-pair")) {
        [page, section] = ["interactions", "neighborhood"];
    }
    const target = new URL(`/assays/spatial/${page}.html`, source);
    target.search = source.search;
    if (!target.searchParams.has("dataset") && !target.searchParams.has("id") && target.searchParams.get("slide"))
        target.searchParams.set("dataset", target.searchParams.get("slide"));
    target.hash = section;
    location.replace(target.href);
})();
