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
    const links = {
        details:['sample-overview','spatial-map','metadata-qc','region-markers','study-information'],
        molecular:['deg','svg-go','pathways'], architecture:['domains','niches','cell-distribution'],
        interactions:['neighborhood','cci','gradients'], regions:['roi-selection','region-comparison'],
        'cross-study':['cross-study-comparison'],
    };
    const hash = source.hash.slice(1);
    const destination=Object.keys(links).find(key=>links[key].includes(hash));
    if (destination) [page,section]=[destination,hash];
    else if (!hash && !source.searchParams.has('compare') && ['gene','domain','cell','fine','niche','raw','normalized'].includes(layer))
        [page,section]=['details','spatial-map'];
    const target = new URL(`/assays/spatial/${page}.html`, source);
    target.search = source.search;
    if (!target.searchParams.has("dataset") && !target.searchParams.has("id") && target.searchParams.get("slide"))
        target.searchParams.set("dataset", target.searchParams.get("slide"));
    target.hash = section;
    location.replace(target.href);
})();
