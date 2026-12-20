#!/usr/bin/env python3
"""Build the standalone MultiSAID site with a shared assay navigation."""

import argparse
from hashlib import sha256
from html import escape
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory

from concept_icons import ASSAY_ICONS, icon, write_sprite
from home_atac import render_home_atac
from home_discovery import PUBLIC_GENE_SEARCH_URL, render_home_discovery
from home_evidence import render_home_evidence
from downstream.histone_overlap_preview import (
    MOUNT as HISTONE_OVERLAP_MOUNT, PAGE as HISTONE_OVERLAP_PAGE, VERSION as HISTONE_OVERLAP_VERSION,
)


ROOT = Path(__file__).resolve().parent
HEADER_VERSION = "20261203-inter-r3"
FONT_VERSION = "20261203-inter-r2"
UX_ASSET_VERSION = "20261203-ux"
FAVICON_URL = "/assets/multisaid-logo.svg"
WORDMARK_URL = "/assets/multisaid-wordmark.svg"
# Frozen reference-only JSON indexes (schema 1) produced by the two miRNA builders.
MIRNA_REFERENCES = {
    "target-evidence-v4.json": ("mirna-targets", "1b10e900acab95a056720e87e8e6ee58bfcdf78033fb1923dbbbd2e4cec7c63f"),
    "target-enrichment-v98.json": ("mirna-enrichment", "08660dcd05bdc18b221bb2946da8b1bbbe1a55d6d13dc6b5ab5f72d9418fdcee"),
}
REVIEW_ROUTES = {
    "accessibility": ("atac", "Open ATAC reviewer"),
    "spatial": ("spatial", "Open Visium reviewer"),
    "methylation": ("wgbs", "Open methylation reviewer"),
    "mirna": ("mirna", "Open microRNA reviewer"),
    "chromatin": ("chromatin", "Open chromatin reviewer"),
}
REVIEW_FEATURES = {
    "accessibility": (
        "Compare accessibility across reviewed GRCh38 libraries at shared regulatory elements.",
        "Inspect insertion counts and normalized signal. Review broad and fine scSAID call totals where available.",
    ),
    "spatial": (
        "Select a Visium slide and display gene expression over its registered tissue image.",
        "Inspect measured spots and distinguish an off-panel gene from zero expression.",
    ),
    "methylation": (
        "Inspect methylated and unmethylated calls and depth in 10 kb CpG bins.",
        "Compare preprocessing profiles for the same methylome on common or profile-specific CpG support.",
    ),
    "mirna": (
        "Search by mature miRNA name, accession or sequence-cluster ID.",
        "Inspect raw counts, normalized expression and mature yield for the selected library.",
    ),
    "chromatin": (
        "Inspect native peaks in the selected experiment’s genome assembly.",
        "Compare matched-input or same-library control profiles where evidence is available.",
    ),
}
PUBLIC_DATA_FEATURES = {
    "accessibility": (
        "Browse native peak measurements by library, species and assembly.",
        "Compare fragment endpoints in the 22 human GRCh38 libraries with shared cCRE counts. Inspect scSAID label summaries where available.",
    ),
    "spatial": (
        "Search gene and feature summaries for each specimen in its native measurement units.",
        "Inspect gene expression and registered histology in the ten GSE312129 Visium sections.",
    ),
    "methylation": (
        "Inspect methylated and unmethylated calls and coverage in 10 kb bins.",
        "Compare preprocessing profiles for three focused libraries on common or profile-specific CpG support.",
    ),
    "mirna": (
        "Browse mature microRNA counts, expression and run-level QC by sample.",
        "Search exact-canonical mature profiles across the 18 focused GSE36236 libraries by name, accession or sequence-cluster ID.",
    ),
    "chromatin": (
        "Inspect the archived native peaks in each experiment’s genome assembly.",
        "Compare matched-input or same-library control peak sets where those profiles are available.",
    ),
}
ASSAYS = (
    ("accessibility", "Chromatin accessibility", "Single-cell ATAC-seq", "Nuclei, fragments and regulatory elements",
     "Locate accessible regulatory elements within a reference genome and compare libraries on a shared coordinate system.",
     ("Browse libraries by species, study and assembly.", "Inspect accessibility in a genomic interval.",
      "Explore cell populations with validated scSAID labels."),
     "Fragment and peak counts, coverage tracks and same-assembly feature matrices are prepared offline."),
    ("spatial", "Spatial transcriptomics", "Spatial RNA profiling", "Spots, bins, cells and areas of interest",
     "Explore RNA expression in its tissue context using the native measurement units and coordinates of each platform.",
     ("Find specimens by species, platform and study.", "Inspect a gene on the tissue map.",
      "View reviewed cell labels or spot compositions where supported."),
     "Eligibility masks, image tiles and expression views are prepared offline. The browser requests only the selected feature or viewport."),
    ("methylation", "DNA methylation", "Whole-genome bisulfite sequencing", "Samples, CpG sites and regional summaries",
     "Inspect the fraction of methylated calls and the contributing coverage around genes and genomic intervals.",
     ("Browse methylomes by species, reference assembly and study.", "Inspect methylation and coverage side by side.",
      "Review qualified region comparisons when available."),
     "Read-end bias, masked CpG calls and coverage-aware region summaries are assessed offline before release."),
    ("mirna", "MicroRNA expression", "Small RNA sequencing", "Samples and mature microRNA clusters",
     "Explore mature microRNA expression across samples with documented assay compatibility, quantification and quality control.",
     ("Browse studies by species.", "Find a mature microRNA by name or accession.",
      "View raw counts and sample-normalized expression for eligible libraries."),
     "The analysis release pins the mature reference, preprocessing policy and count denominator."),
    ("chromatin", "Chromatin profiling", "ChIP-seq, CUT&Tag and CUT&RUN", "Experiments, targets and genomic peaks",
     "Find target-specific enrichment and inspect genomic evidence for histone marks and chromatin-associated proteins.",
     ("Find experiments by assay, target, species and tissue.", "Inspect an indexed peak or signal track.",
      "Review source controls and qualified replicate groups."),
     "Target-specific peak calls, annotations and control or replicate assessments are prepared offline."),
)


def site_header(active, *, catalog_search=False, multiomics=False, parent_assay=None, native_scrna=False):
    def current(page):
        if active == page:
            return ' aria-current="page"'
        if multiomics and parent_assay == page:
            return ' aria-current="location"'
        return ''

    def assay_link(slug, label):
        return (f'<a href="/assays/{slug}/" data-assay="{slug}"{current(slug)}>'
                f'{icon(ASSAY_ICONS[slug])}{escape(label)}</a>')

    if multiomics:
        epigenomics = "".join(assay_link(slug, label) for slug, label in (
            ("methylation", "WGBS"), ("accessibility", "ATAC-seq"), ("chromatin", "Histone ChIP/CUT")))
        options = (assay_link("spatial", "Spatial Transcriptomics") +
                   f'<div class="inventory-omics-group" role="group" aria-label="Epigenomics">'
                   f'<span class="inventory-omics-label" aria-hidden="true">{icon("modified-strands")}Epigenomics</span>{epigenomics}</div>' +
                   assay_link("mirna", "microRNA"))
        dropdown = "<summary>Multi-omics</summary>"
    else:
        options = "".join(assay_link(slug, label) for slug, label, *_ in ASSAYS)
        dropdown = '<summary aria-label="Navigate multi-omics assays">Navigate</summary>'
    download_link = (f'<a class="inventory-nav-download" href="/download.jsp"{current("download")}>scRNA-seq Downloads</a>'
                     if multiomics else "")
    scrna_icon = icon(ASSAY_ICONS["scrna"])
    scrna_link = (f'<a class="inventory-nav-browse" href="/browse.jsp" data-assay="scrna"'
                  f'{current("scrna")}>{scrna_icon}scRNA-seq</a>')
    about_menu = ""
    if native_scrna:
        navigate_links = "".join(f'<a href="{path}">{label}</a>' for path, label in (
            ("/gene-search.jsp", "Search Marker"), ("/deg-search.jsp", "Search DEG"),
            ("/compare.jsp", "Compare conditions"), ("/featureplot.jsp", "Expression"),
            ("/psospotter.jsp", "psoSpotter"),
        ))
        scrna_link = (f'<details class="inventory-assay-menu inventory-scrna-menu">'
                      f'<summary data-assay="scrna">{scrna_icon}scRNA-seq</summary>'
                      f'<div class="inventory-assay-options"><a href="/browse.jsp"{current("scrna")}>Browse</a>'
                      f'<div class="inventory-omics-group" role="group" aria-label="Navigate">'
                      f'<span class="inventory-omics-label" aria-hidden="true">Navigate</span>{navigate_links}</div></div></details>')
        about_links = "".join(f'<a href="{path}">{label}</a>' for path, label in (
            ("/cite.jsp", "How to Cite"), ("/whats-new.jsp", "What’s New"),
            ("/feedback", "Feedback"), ("/subscribe", "Subscribe to updates"),
        ))
        about_menu = (f'<details class="inventory-assay-menu inventory-about-menu"><summary>About</summary>'
                      f'<div class="inventory-assay-options">{about_links}</div></details>')
    help_menu = ""
    if multiomics:
        topics = (("faq", "FAQ"), ("methods", "Methods"), ("markers", "Markers"),
                  ("pipeline", "Pipeline"), ("usage", "Usage"))
        topic_links = "".join(f'<a href="/help?topic={key}">{label}</a>' for key, label in topics)
        help_menu = (f'<details class="inventory-assay-menu inventory-help-menu"><summary>scRNA-seq Help</summary>'
                     f'<div class="inventory-assay-options">{topic_links}<a href="/releases/#programmatic-access">Programmatic data access</a></div></details>')
    links = f"""
            <a class="inventory-nav-home" href="/"{current('Overview')}>Home</a>
            {scrna_link}
            <details class="inventory-assay-menu">
                {dropdown}
                <div class="inventory-assay-options">{options}</div>
            </details>
            {download_link}
            {help_menu}
            {about_menu}
            <a class="inventory-nav-releases" href="/releases/"{current('Releases')}>Releases</a>"""
    search_dialog = "" if catalog_search else """
        <dialog class="header-search-dialog" id="header-search-dialog" aria-labelledby="header-search-title">
            <div class="header-search-heading">
                <h2 id="header-search-title">Search scRNA-seq datasets</h2>
                <button type="button" data-close-header-search>Close</button>
            </div>
            <form action="/site-search" method="get" role="search">
                <label for="header-search-input">scRNA-seq accession</label>
                <div class="header-search-controls">
                    <input id="header-search-input" type="search" name="q" maxlength="128" placeholder="SAID, GSM or GSE" required>
                    <button type="submit">Search</button>
                </div>
            </form>
            <p class="header-search-status" role="status"></p>
            <ul class="header-search-results"></ul>
        </dialog>"""
    dialog_attributes = '' if catalog_search else ' aria-haspopup="dialog" aria-controls="header-search-dialog"'
    header_class = ' inventory-topbar--multiomics' if multiomics else ''
    drawer_attributes = ' id="multiomics-mobile-navigation"' if multiomics else ''
    menu_attributes = ' aria-controls="multiomics-mobile-navigation"' if multiomics else ''
    drawer_title = ('''
                    <div class="inventory-drawer-heading"><span>Menu</span>
                        <button type="button" data-close-navigation aria-label="Close navigation menu"><span aria-hidden="true">&times;</span></button>
                    </div>''' if multiomics else '')
    backdrop = ('<button type="button" data-navigation-backdrop aria-label="Close navigation menu" tabindex="-1"></button>'
                if multiomics else '')
    return f"""<header class="topbar inventory-topbar{header_class}">
        <div class="header-inner">
            <a class="brand" href="/" aria-label="MultiSAID home"><img class="brand-logo" src="{WORDMARK_URL}" width="108" height="38" alt=""></a>
            <nav class="inventory-primary-nav" aria-label="Main navigation">{links}
            </nav>
            <button id="inventory-find-dataset" class="inventory-quick-search" type="button"{dialog_attributes}>{'Search datasets' if catalog_search else 'Search scRNA-seq'}</button>
            <details id="inventory-menu-toggle" class="inventory-mobile-menu">
                <summary aria-label="Menu"{menu_attributes}></summary>
                {backdrop}
                <nav aria-label="Main navigation"{drawer_attributes}>{drawer_title}{links}
                </nav>
            </details>
        </div>{search_dialog}
    </header>"""


def frame(title, active, body, *, script=None, public=False, public_data=False, locus_navigation=False,
          catalog=False, asset_version=None, extra_scripts=(), extra_styles=(), parent_assay=None):
    scripts = ["/assets/catalog-return.js"] if active == "review" else []
    if locus_navigation:
        scripts.append("/assets/genome-navigation.js")
    scripts.extend(extra_scripts)
    if script:
        scripts.append(script)
    script_version = "20261128-browse" if catalog else "20261125-public-data" if public_data else "20261125"
    script_tags = "\n    ".join(
        f'<script defer src="{escape(path, quote=True)}?v={asset_version or script_version}'
        f'{"-vellum" if path in {"/assets/full-inventory.js", "/assets/dataset-browser.js"} else ""}"></script>'
        for path in scripts)
    style_tags = "\n    ".join(f'<link rel="stylesheet" href="{escape(path, quote=True)}?v={asset_version or HEADER_VERSION}">'
                              for path in extra_styles)
    robots_tag = '' if public or public_data else '<meta name="robots" content="noindex, nofollow">'
    preview_label = '' if public or public_data else '<span>Staging preview</span>'
    release_attribute = ' data-release="public-data"' if public_data else ''
    header = site_header(active, catalog_search=catalog, multiomics=not public,
                         parent_assay=parent_assay, native_scrna=public_data)
    body_class = ' class="inventory-page"' if catalog else ''
    font_preload = (
        f'<link rel="preload" href="/assets/inter-variable.woff2?v={FONT_VERSION}" as="font" type="font/woff2" crossorigin>\n    '
        if active == "Overview" else ""
    )
    return f"""<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    {robots_tag}
    <title>{escape(title)} | MultiSAID</title>
    <link rel="icon" type="image/svg+xml" sizes="any" href="{FAVICON_URL}">
    {font_preload}<link rel="stylesheet" href="/assets/site.css?v={HEADER_VERSION}{f'-{asset_version}' if asset_version else ''}-vellum-home-hero">
    <link rel="stylesheet" href="/assets/concept-icons.css">
    {style_tags}
    <link rel="stylesheet" href="/assets/multisaid-loading.css?v={UX_ASSET_VERSION}">
    <script defer src="/assets/multisaid-loading.js?v={UX_ASSET_VERSION}"></script>
    <script defer src="/assets/multisaid-loading-navigation.js?v={UX_ASSET_VERSION}"></script>
    <script defer src="/assets/site-header.js?v={UX_ASSET_VERSION}"></script>
    {script_tags}
</head>
<body{release_attribute}{body_class}>
    <a class="skip" href="#main">Skip to main content</a>
    {header}
    <main id="main">{body}</main>
    <footer class="wrap footer"><span>MultiSAID · Skin and appendages multi-omics</span>{preview_label}</footer>
</body>
</html>
"""


def overview(*, public=False, public_data=False, review=False, spatial_review=False):
    entries = [("scrna", "Single-cell RNA sequencing", "scRNA-seq",
                "Gene expression and cell annotations", "/browse.jsp")]
    entries += [(slug, name, method, unit, f"/assays/{slug}/")
                for slug, name, method, unit, *_ in ASSAYS]
    cards = []
    for slug, name, method, unit, href in entries:
        scrna_class = " home-scrna-entry" if slug == "scrna" else ""
        cards.append(f"""<a class="assay home-assay{scrna_class}" data-assay="{slug}" href="{href}">
            <span class="assay-icon" aria-hidden="true">{icon(ASSAY_ICONS[slug], 22)}</span>
            <span class="home-assay-copy"><small>{escape(method)}</small><strong>{escape(name)}</strong>
                <span class="assay-unit">{escape(unit)}</span></span>
            <span class="assay-arrow" aria-hidden="true">↗</span>
        </a>""")
    omics_names = (
        ("scrna", "Single-Cell Transcriptomics"),
        ("spatial", "Spatial Transcriptomics"),
        ("mirna", "MicroRNA-Omics"),
        ("methylation", "DNA Methylation"),
        ("chromatin", "Histone Modifications"),
        ("accessibility", "Chromatin Accessibility"),
    )
    assay_urls = {slug: href for slug, _, _, _, href in entries}
    omics_image = ('<img src="/assets/home-omics.png" alt="" width="3600" height="1359" '
                  'loading="lazy" decoding="async" fetchpriority="low">')
    omics_links = "\n".join(
        f"""<li class="home-omics-item home-omics-item--{slug}">
            <a class="home-omics-link" data-assay="{slug}" href="{assay_urls[slug]}">
                <span class="home-omics-mark">
                    <span class="home-omics-icon home-omics-sprite">{omics_image}</span>
                    <span class="home-omics-name home-omics-sprite">{omics_image}<span>{escape(name)}</span></span>
                </span>
            </a>
        </li>"""
        for slug, name in omics_names
    )
    if public_data:
        spatial_href = "/assays/spatial/molecular.html?dataset=SSC1#svg-go"
    else:
        spatial_href = "/review/spatial/?dataset=SSC1" if spatial_review else "/assays/spatial/"
    spatial_label = "Open section in the atlas" if spatial_review else "Explore spatial transcriptomics"
    release_label = "Public datasets" if public_data else "Scientific review" if public else "Staging preview"
    cross_link = (f'<a class="home-text-link" href="{PUBLIC_GENE_SEARCH_URL}">Cross-omics search <span aria-hidden="true">↗</span></a>'
                  if public_data else '')
    assay_catalog = f"""
    <section class="wrap home-index" id="assays" aria-labelledby="assay-title">
        <div class="home-index-head">
            <h2 id="assay-title">Explore by assay</h2>
            <div>
                <p>Browse studies, inspect measurements and find cell annotations mapped to scSAID where validated.</p>
                {cross_link}
            </div>
        </div>
        <div class="home-assays">{''.join(cards)}</div>
    </section>"""
    hero = f"""
    <section class="home-hero" data-home-hero aria-labelledby="home-title">
        <div class="home-hero-field" aria-hidden="true"></div>
        <div class="wrap home-hero-layout">
            <div class="home-hero-copy">
                <p class="home-kicker">Skin Multi-Omics Atlas</p>
                <h1 id="home-title">Skin at<br>every scale.</h1>
                <p class="home-hero-lead">Explore human and mouse skin and its appendages, from tissue architecture to gene expression and regulation.</p>
                <div class="home-hero-actions">
                    <a class="primary" href="#assays">Browse assays <span aria-hidden="true">↗</span></a>
                    <a class="secondary" href="#atlas-story">Explore a tissue section <span aria-hidden="true">↗</span></a>
                </div>
            </div>
            <figure class="home-hero-visual">
                <div class="home-hero-reticle" aria-hidden="true"></div>
                <img class="home-hero-specimen" src="/assets/home-skin-cutaway.webp" alt="" fetchpriority="high" width="1200" height="800">
                <figcaption>Skin cross-section · Illustration</figcaption>
            </figure>
        </div>
        <div class="wrap home-hero-meta">
            <span>Human &amp; mouse</span>
            <span>{len(entries)} assay types</span>
        </div>
    </section>"""
    tissue_story = f"""
    <section class="home-story" id="atlas-story" aria-labelledby="home-story-title">
        <div class="home-atlas-stage">
            <div class="wrap home-atlas-layout">
                <header class="home-atlas-copy">
                    <p class="home-kicker">Spatial transcriptomics · Visium</p>
                    <h2 id="home-story-title">See where genes are expressed.</h2>
                    <p>Follow a registered skin section from H&amp;E to its measured KRT14 expression. Both views share the same tissue coordinates.</p>
                    <p class="home-story-scale"><span aria-hidden="true"></span>Log1p(UMIs per 10,000 panel UMIs), low to high</p>
                    <a class="home-text-link" href="{spatial_href}">{spatial_label} <span aria-hidden="true">↗</span></a>
                </header>
                <figure class="home-atlas-figure">
                    <div class="home-atlas-board">
                        <figure class="home-atlas-plate home-atlas-lead">
                            <div class="home-atlas-image">
                                <img src="/assets/home-ssc1-histology.webp" alt="Registered H&amp;E image of SSC1" loading="lazy" width="960" height="938">
                                <img class="home-atlas-overlay" src="/assets/home-ssc1-krt14.webp" alt="" loading="lazy" width="960" height="938">
                            </div>
                            <figcaption>Registered H&amp;E</figcaption>
                        </figure>
                        <figure class="home-atlas-plate home-atlas-result">
                            <div class="home-atlas-image">
                                <img src="/assets/home-ssc1-krt14.webp" alt="KRT14 expression at retained locations over the registered tissue" loading="lazy" width="960" height="938">
                            </div>
                            <figcaption>KRT14 expression</figcaption>
                        </figure>
                        <div class="home-atlas-metric home-atlas-result">
                            <strong>737</strong>
                            <span>Retained Visium spots</span>
                        </div>
                        <div class="home-atlas-metric home-atlas-result">
                            <strong>364</strong>
                            <span>Spots with detected KRT14</span>
                        </div>
                    </div>
                    <figcaption class="home-atlas-caption"><span>GSE312129 · SSC1</span><span data-home-atlas-caption>Registered tissue and expression</span></figcaption>
                </figure>
            </div>
        </div>
    </section>"""
    return frame("Skin multi-omics atlas", "Overview", f"""
    {hero}
    <section class="home-omics" aria-labelledby="home-omics-title">
        <div class="home-omics-frame">
            <h2 class="home-omics-heading home-omics-sprite" id="home-omics-title">
                {omics_image}<span>Standardized Processing</span>
            </h2>
            <ul class="home-omics-list" role="list">{omics_links}</ul>
            <div class="home-omics-footer home-omics-sprite" aria-hidden="true">
                {omics_image}<span>multiSAID</span>
            </div>
        </div>
    </section>
    {assay_catalog}
    {tissue_story}
    {render_home_evidence(public_data=public_data)}
    {render_home_atac(review=review)}
    {render_home_discovery(public=public, public_data=public_data)}
    <section class="wrap home-release" aria-labelledby="home-release-title">
        <div>
            <p class="home-kicker">{release_label}</p>
            <h2 id="home-release-title">Data releases</h2>
            <p>Check release scope and how MultiSAID applies the scSAID annotation hierarchy.</p>
        </div>
        <a class="secondary" href="/releases/">Release status <span aria-hidden="true">↗</span></a>
    </section>""", script="/assets/home.js",
                 extra_scripts=("/assets/home-atac.js", "/assets/home-discovery.js"),
                 extra_styles=("/assets/home.css", "/assets/home-evidence.css", "/assets/home-atac.css",
                               "/assets/home-discovery.css", "/assets/home-omics.css"),
                 asset_version="20261130-home-omics-wide",
                 public=public, public_data=public_data)


def mirna_sample_page(*, public_data, targets, enrichment):
    scripts = ["mirna-sample-metadata", "mirna-demo-catalog", "mirna-sample-comparison"]
    templates = []
    flags = []
    if targets:
        scripts.append("mirna-target-network")
        templates.append(f'<template id="mirna-network-template">{mirna_target_panel()}</template>')
        flags.append("data-mirna-targets")
    if enrichment:
        scripts.append("mirna-target-enrichment")
        templates.append(f'<template id="mirna-enrichment-template">{mirna_enrichment_panel()}</template>')
        flags.append("data-mirna-enrichment")
    scripts.extend(("mirna-demo-panels", "mirna-sample-detail"))
    nav = (("overview", "Overview", "specimen-card"), ("expression", "Expression Results", "expression-bars"),
           ("enrichment", "Enrichment Analysis", "quality-check"), ("network", "Regulatory Network", "peak-overlap"))
    links = "".join(f'<a href="#{key}">{icon(symbol, 16)}{label}</a>' for key, label, symbol in nav)
    return frame("Browse microRNA Datasets", "mirna", f"""
    <div data-mirna-catalog></div>
    <div id="mirna-detail" hidden>
        <aside class="mi-index" aria-label="Sample navigation">
            <a class="mi-back" href="/assays/mirna/">← &nbsp; Sample Browser</a>
            <p>Analyses</p><nav aria-label="Sample analyses">{links}</nav>
        </aside>
        <div id="overview" class="mi-hero"><div class="mi-inner" id="mi-hero-summary"></div></div>
        <div class="mi-content">
            <div id="mi-overview-body"></div>
            <section id="expression" class="mirna-data-panel" {" ".join(flags)}></section>
            <section id="enrichment" class="mirna-data-panel"></section>
            <section id="network" class="mirna-data-panel"></section>
        </div>
    </div>
    {"".join(templates)}
    <noscript>Enable JavaScript to browse microRNA samples and read their measurements.</noscript>""",
                 catalog=True, public_data=public_data, asset_version="20261130-mirna-html-3",
                 extra_styles=("/assets/mirna-demo-catalog.css", "/assets/mirna-samples.css", "/assets/mirna-demo-panels.css"),
                 extra_scripts=tuple(f"/assets/{name}.js" for name in scripts))


def downstream_entry(enabled, module, public_atac_results=False):
    if not enabled:
        return ""
    if module == "ATAC":
        exposure = ' data-exposure="detailed"' if public_atac_results else ''
        return f'<div data-downstream-module="ATAC"{exposure} hidden></div>'
    return (f'<div data-downstream-module="{module}" class="downstream-entry">'
            '<a href="?analysis=downstream">Downstream analysis</a></div>')


DOWNSTREAM_ASSET_VERSION = "20261203-analysis-navigation-2"
HISTONE_CATALOG_MOUNT = '<div data-chip-browser data-chip-matrices data-chip-annotations></div>'
HISTONE_OVERLAP_ENTRY = f'<p class="wrap"><a href="{HISTONE_OVERLAP_PAGE}">Compare Histone peak sets</a></p>'


def atac_sample_page(*, public_data, matrices=False, downstream=False, public_atac_results=False):
    flag = " data-atac-matrices" if matrices else ""
    return frame("Browse Chromatin Accessibility Datasets", "accessibility", f"""
    {downstream_entry(downstream, "ATAC", public_atac_results)}
    <div data-atac-browser{flag}></div>
    <noscript>Enable JavaScript to browse ATAC-seq samples and chromatin accessibility.</noscript>""",
                 catalog=True, public_data=public_data, asset_version=("20261204-atac-public-results" if public_atac_results
                     else DOWNSTREAM_ASSET_VERSION if downstream else "20261202-library-qc"),
                 extra_styles=("/assets/mirna-demo-catalog.css", "/assets/mirna-samples.css", "/assets/atac-samples.css")
                              + (("/assets/downstream.css",) if downstream else ()),
                 extra_scripts=(("/assets/downstream.js",) if downstream else ()) +
                               ("/assets/mirna-demo-catalog.js", "/assets/paper-review.js", "/assets/atac-analysis.js", "/assets/atac-samples.js"))


def wgbs_sample_page(*, public_data):
    return frame("Browse DNA Methylation Datasets", "methylation", """
    <div data-wgbs-browser></div>
    <noscript>Enable JavaScript to browse WGBS libraries and CpG methylation.</noscript>""",
                 catalog=True, public_data=public_data, asset_version="20261201-wgbs-samples",
                 extra_styles=("/assets/mirna-demo-catalog.css", "/assets/mirna-samples.css",
                               "/assets/wgbs-samples.css", "/assets/wgbs-qc.css"),
                 extra_scripts=("/assets/mirna-demo-catalog.js", "/assets/wgbs-source-check.js", "/assets/wgbs-qc.js",
                                "/assets/wgbs-analysis.js", "/assets/wgbs-samples.js"))


def chromatin_sample_page(*, public_data, matrices=False, annotations=False, downstream=False, public_overlap=False):
    flags = (" data-chip-matrices" if matrices else "") + (" data-chip-annotations" if annotations else "")
    overlap = "\n    " + HISTONE_OVERLAP_ENTRY if public_overlap else ""
    return frame("Browse Histone ChIP/CUT Datasets", "chromatin", f"""
    {downstream_entry(downstream, "Histone")}{overlap}
    <div data-chip-browser{flags}></div>
    <noscript>Enable JavaScript to browse ChIP-seq, CUT&amp;Tag and CUT&amp;RUN experiments.</noscript>""",
                 catalog=True, public_data=public_data, asset_version=DOWNSTREAM_ASSET_VERSION if downstream else "20261202-library-qc",
                 extra_styles=("/assets/mirna-demo-catalog.css", "/assets/mirna-samples.css",
                               "/assets/chip-samples.css", "/assets/chip-analysis.css")
                              + (("/assets/downstream.css",) if downstream else ()),
                 extra_scripts=(("/assets/downstream.js",) if downstream else ()) +
                               tuple("/assets/" + name + ".js" for name in
                                     ("mirna-demo-catalog", "chip-bigwig", "paper-review", "chip-analysis", "chip-samples")))


def histone_overlap_page():
    return frame("Histone peak-set overlap", "chromatin", HISTONE_OVERLAP_MOUNT,
                 catalog=True, public_data=True, asset_version=HISTONE_OVERLAP_VERSION,
                 extra_styles=("/assets/mirna-demo-catalog.css", "/assets/mirna-samples.css",
                               "/assets/chip-analysis.css", "/assets/histone-overlap-preview.css"),
                 extra_scripts=("/assets/histone-overlap-preview.js",))


def assay_page(assay, *, review=False, spatial_review=False, mirna_review=False, chromatin_review=False,
               wgbs_review=False, public=False, full_inventory=False, public_data=False):
    slug, name, method, unit, summary, actions, preparation = assay
    options = "".join(f'<a href="/assays/{other}/" data-assay="{other}"'
                      + (' aria-current="page"' if other == slug else "")
                      + f'>{icon(ASSAY_ICONS[other])}{escape(title)}</a>' for other, title, *_ in ASSAYS)
    reviews = {"accessibility": review, "spatial": spatial_review, "mirna": mirna_review,
               "chromatin": chromatin_review, "methylation": wgbs_review}
    reviewer, action_label = REVIEW_ROUTES[slug]
    workflow_title = "Analysis in this preview" if reviews[slug] else "Planned analysis"
    workflow = REVIEW_FEATURES[slug] if reviews[slug] else actions
    release_status = "Scientific review"
    if public_data:
        workflow = PUBLIC_DATA_FEATURES[slug]
        workflow_title = "Available analyses"
        release_status = "Public dataset access"
    items = "".join(f"<li>{escape(action)}</li>" for action in workflow)
    dataset = (
        f'<section class="dataset-browser" id="datasets" data-dataset-browser="{reviewer}">'
        '<div class="dataset-section-head"><h2>Dataset explorer</h2>'
        f'<a class="secondary" href="/review/{reviewer}/">{action_label} <span aria-hidden="true">→</span></a></div>'
        '<p>Find a dataset, inspect its provenance and open the corresponding analysis.</p>'
        '<noscript><p>Enable JavaScript to browse available datasets.</p></noscript>'
        '</section>' if reviews[slug] else
        '<section class="dataset-availability" aria-labelledby="catalog-title">'
        '<h2 id="catalog-title">Dataset availability</h2>'
        '<p>The dataset catalog will open after scientific approval.</p>'
        '<a href="/releases/">View release status <span aria-hidden="true">→</span></a>'
        '</section>' if public else
        '<section class="dataset-availability" aria-labelledby="catalog-title">'
        '<h2 id="catalog-title">Dataset availability</h2>'
        '<p>The dataset reviewer is unavailable in this preview.</p>'
        '</section>'
    )
    dataset_script = "/assets/dataset-browser.js" if reviews[slug] else None
    if full_inventory:
        spatial_atlas = slug == "spatial" and spatial_review
        mirna_focused = slug == "mirna" and mirna_review and not public_data
        focused_attribute = " data-mirna-focused" if mirna_focused else ""
        reviewer_link = (
            f'<a class="primary" href="/review/{reviewer}/">{action_label} <span aria-hidden="true">→</span></a>'
            if reviews[slug] and not spatial_atlas else ""
        )
        dataset_intro = (
            "Select a dataset to inspect its measurements, processing evidence and archived quality checks."
            if public_data else
            "Select a dataset to inspect its measurements and source evidence. These results are under scientific review."
        )
        tools_label = "dataset tools" if public_data else "private dataset tools"
        dataset = (
            f'<section class="dataset-browser" id="datasets" data-full-inventory="{reviewer}"{focused_attribute}>'
            f'<div class="dataset-section-head"><h2>Dataset Preview</h2>{reviewer_link}</div>'
            f'<noscript><p>Enable JavaScript to open the {tools_label}.</p></noscript>'
            '</section>'
        )
        dataset_script = "/assets/full-inventory.js"
    metadata = (f'<dl class="assay-meta"><div><dt>Measurement unit</dt><dd>{escape(unit)}</dd></div>'
                f'<div><dt>Release status</dt><dd>{release_status}</dd></div></dl>')
    if full_inventory:
        catalog_description = (
            "Explore spatial transcriptomics datasets and inspect gene expression in the context of skin tissue."
            if slug == "spatial" else f"{name}. {summary}"
        )
        return frame(name, slug, f"""
    <section class="wrap assay-heading inventory-browse-hero" data-assay="{slug}">
        <p class="eyebrow ruled">{icon(ASSAY_ICONS[slug], 20)}Data Explorer</p>
        <h1>Browse Datasets</h1>
        <p class="lead">{escape(catalog_description)}</p>
    </section>
    <section class="wrap workspace inventory-workspace">
        <article class="assay-main" data-assay="{slug}">
            {dataset}
            {metadata}
            <section class="workflow">
                <h2>{workflow_title}</h2>
                <p>{dataset_intro}</p>
                <ul>{items}</ul>
                <details><summary>Data preparation</summary><p>{escape(preparation)}</p></details>
            </section>
        </article>
    </section>""", public=public, public_data=public_data, script=dataset_script, catalog=True,
                     asset_version=("20261129-spatial-atlas" if spatial_atlas else
                                    "20261129-mirna-expression" if mirna_focused else None),
                     extra_scripts=("/assets/spatial-atlas.js",) if spatial_atlas else ())
    return frame(name, slug, f"""
    <section class="wrap assay-heading" data-assay="{slug}">
        <p class="eyebrow ruled">{icon(ASSAY_ICONS[slug], 20)}{escape(method)}</p>
        <h1>{escape(name)}</h1>
        <p class="lead">{escape(summary)}</p>
    </section>
    <section class="wrap workspace">
        <aside class="assay-navigation"><p class="eyebrow">Browse by assay</p><nav aria-label="Assay navigation">{options}</nav></aside>
        <article class="assay-main" data-assay="{slug}">
            {metadata}
            {dataset}
            <section class="workflow">
                <h2>{workflow_title}</h2>
                <ul>{items}</ul>
                <details><summary>Data preparation</summary><p>{escape(preparation)}</p></details>
            </section>
        </article>
    </section>""", public=public, public_data=public_data, script=dataset_script)


ATAC_MANIFEST = "/data/20261204-atac-downstream-v1/release-manifest.json"


def atac_result_instructions():
    origin = "https://skin-multisaid.com"
    manifest = origin + ATAC_MANIFEST
    wheel = origin + "/packages/multisaid-0.1.0-py3-none-any.whl"
    r_source = origin + "/packages/multisaid_0.1.1.tar.gz"
    artifact = "paired/GSE312129/donor-values"
    filename = "GSE312129-donor-values.tsv.gz"
    python_install = f'python -m pip install "{wheel}"'
    python_code = (f'from multisaid import list_artifacts, download\n\n'
                   f'manifest = "{manifest}"\n'
                   f'tables = list_artifacts(manifest)\n'
                   f'download(manifest, "{artifact}", "{filename}")')
    r_code = ('install.packages(c("curl", "digest", "jsonlite"), repos = "https://cloud.r-project.org")\n'
              f'install.packages("{r_source}", repos = NULL, type = "source")\n'
              f'library(multisaid)\n\n'
              f'manifest <- "{manifest}"\n'
              f'tables <- list_artifacts(manifest)\n'
              f'download_artifact(manifest, "{artifact}", "{filename}")')
    def code(value):
        return f'<pre><code>{escape(value)}</code></pre>'
    return f"""<section class="workflow" id="atac-result-tables" aria-labelledby="atac-tables-heading">
        <h2 id="atac-tables-heading">ATAC-seq result tables</h2>
        <p>Use the <a href="{ATAC_MANIFEST}">ATAC release manifest</a> to list the full result tables.
        The examples download the GSE312129 paired RNA and ATAC measurements for each donor.
        Exploratory analyses retain their scientific review status.</p>
        <details><summary>Python</summary><p>Install the package in your terminal.</p>{code(python_install)}
        <p>Run in Python.</p>{code(python_code)}</details>
        <details><summary>R</summary>{code(r_code)}</details>
    </section>"""


def release_page(*, public=False, public_data=False, release_manifest=None, public_atac_results=False):
    lead = "The first public MultiSAID release is awaiting scientific approval."
    evidence = "The internal evidence release records the metadata, matrices, genomic files, quality checks and validation reports for each assay."
    download_heading = "Programmatic access"
    access = "Use the MultiSAID R or Python package to retrieve files once their public release manifest is available. Both packages verify the file size and SHA-256 checksum."
    manifest = ""
    if public_data:
        lead = "Browse the public MultiSAID dataset catalog and run the analyses available for each assay."
        evidence = "Dataset records include source and processing details. Archived QC decisions preserve the findings for the uses evaluated in the corresponding QC release."
        download_heading = "Downloads"
        staged = "Spatial transcriptomics" if public_atac_results else "ATAC-seq, spatial transcriptomics"
        browser_only = f"{staged}, WGBS and microRNA are available to browse and analyze. Their downloadable source files are being staged."
        if release_manifest:
            access = "Chromatin downloads include peaks, their indexes and counts-per-million (CPM) signal tracks. Use the manifest with the MultiSAID R or Python package. Both packages verify each file’s size and SHA-256 checksum."
            manifest = (
                f'<p><a href="{escape(release_manifest, quote=True)}">Chromatin download manifest (JSON)</a></p>'
                '<p><a href="/packages/multisaid-0.1.0-py3-none-any.whl">Python package (.whl)</a> · '
                '<a href="/packages/multisaid_0.1.1.tar.gz">R package (.tar.gz)</a></p>'
                f'<p>{browser_only}</p>'
            )
        else:
            access = f"The chromatin download manifest is being staged. {browser_only}"
    return frame("Release status", "Releases", f"""
    <section class="wrap release-page">
        <p class="eyebrow">Scientific release</p>
        <h1>Release status</h1>
        <p class="lead">{lead}</p>
        <div class="workflow" id="scientific-evidence"><h2>{icon('evidence-file', 20)}Scientific evidence</h2>
            <p>{evidence}</p>
        </div>
        <div class="workflow" id="programmatic-access"><h2>{icon('library-stack', 20)}{download_heading}</h2>
            <p>{access}</p>{manifest}
        </div>
        {atac_result_instructions() if public_atac_results else ""}
        <div class="workflow" id="cell-annotations"><h2>{icon('cell-clusters', 20)}Cell type annotations</h2>
            <p>Cell labels inherit scSAID’s <code>Gross_Map</code> and <code>Fine_Map</code> hierarchy. The release records label provenance and retains unresolved assignments.</p>
        </div>
        <a href="/#assays">Explore assay workflows <span aria-hidden="true">↗</span></a>
    </section>""", public=public, public_data=public_data,
                  extra_styles=("/assets/downstream.css",) if public_atac_results else ())


def atac_review_page(*, public_data=False):
    eyebrow = "Human GRCh38 · Shared regulatory elements" if public_data else "Private candidate review · Human GRCh38"
    lead = (
        "Compare fragment endpoints at shared ENCODE regulatory elements in the versioned set of 22 human libraries."
        if public_data else
        "Compare fragment endpoints at shared ENCODE regulatory elements. The reviewer uses versioned candidate counts."
    )
    return frame("ATAC reviewer", "review", f"""
    <section class="wrap review-page atac-review">
        <a class="back-link" href="/assays/accessibility/">← Chromatin accessibility</a>
        <div class="atac-viewer-hero">
            <p class="eyebrow ruled">{eyebrow}</p>
            <h1>{icon('accessibility-track', 24)}Accessibility by locus</h1>
            <p class="lead">{lead}</p>
        </div>
        <p class="notice" id="index-status" role="status">Loading library catalog…</p>
        <form class="review-form" id="review-form" aria-label="Query an ATAC locus" hidden>
            <div class="review-samples">
                <label>Library<select id="library" required></select></label>
                <label>Compare with <span class="muted">(optional)</span><select id="compare"></select></label>
            </div>
            <div class="review-coordinates">
                <label>Chromosome<select id="chrom" required></select></label>
                <label>Start<input id="region-start" type="number" min="0" max="999999999" step="1" required></label>
                <label>End<input id="region-end" type="number" min="1" max="999999999" step="1" required></label>
                <button class="primary review-submit" type="submit">View locus</button>
            </div>
            <p class="muted">Zero-based coordinates. Start is included and end is excluded. Maximum window 500 kb.</p>
        </form>
        <noscript><p>Enable JavaScript to query the reviewer.</p></noscript>
        <p id="results-status" role="status"></p>
        <section class="review-results" id="review-results" aria-labelledby="region-title" hidden>
            <h2 id="region-title"></h2>
            <dl class="library-summaries" id="library-summaries"></dl>
            <figure class="review-figure" id="locus-figure">
                <canvas id="locus-chart" role="img" aria-label="Accessibility across this page of regulatory elements" aria-describedby="atac-chart-note"></canvas>
                <figcaption id="atac-chart-note">Tracks share a scale for the cCREs on this results page, measured in fragment endpoints per million assigned cCRE insertions. Gray marks indicate zero insertions. Select a mark, use the picker below, or choose a cCRE in the table.</figcaption>
            </figure>
            <section class="atac-element-inspector" id="atac-element-inspector" aria-labelledby="atac-element-heading" hidden>
                <div class="atac-element-head">
                    <h3 id="atac-element-heading">{icon('regulatory-element', 20)}Regulatory element inspector</h3>
                    <div class="atac-element-control">
                        <label for="atac-element-select">cCRE on this page</label>
                        <select id="atac-element-select"></select>
                    </div>
                </div>
                <p id="atac-element-status" role="status"></p>
                <div id="atac-element-details" hidden>
                    <dl class="atac-element-meta" id="atac-element-meta"></dl>
                    <div class="atac-element-libraries" id="atac-element-libraries"></div>
                    <p class="muted" id="atac-element-note"></p>
                </div>
            </section>
            <div class="review-table-wrap" tabindex="0" role="region" aria-label="Regulatory element counts">
                <table class="review-table">
                    <thead><tr id="element-columns"><th scope="col">cCRE</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Class</th></tr></thead>
                    <tbody id="element-rows"></tbody>
                </table>
            </div>
            <nav class="review-pages" aria-label="Regulatory element pages">
                <button type="button" id="previous-page">Previous</button><span id="page-label"></span><button type="button" id="next-page">Next</button>
            </nav>
        </section>
    </section>""", script="/assets/atac-review.js", public_data=public_data, locus_navigation=True, parent_assay="accessibility",
                 asset_version="20261129-atac-element", extra_scripts=("/assets/atac-element-inspector.js",))


def spatial_review_page(*, public_data=False):
    return frame("Visium reviewer", "review", f"""
    <section class="wrap review-page spatial-review">
        <a class="back-link" href="/assays/spatial/">← Spatial transcriptomics</a>
        <div class="spatial-viewer-hero">
            <p class="eyebrow ruled">Human Visium · GSE312129</p>
            <h1>{icon('spotted-section', 24)}Expression in tissue</h1>
            <p class="lead">Inspect gene expression and select regions on registered skin sections from the systemic sclerosis cohort.</p>
        </div>
        <p class="notice" id="spatial-catalog" role="status">Loading slide catalog…</p>
        <form class="review-form" id="spatial-form" aria-label="Find a Visium gene" hidden>
            <div class="spatial-query">
                <label>Slide<select id="spatial-slide" required></select></label>
                <label>Gene symbol or feature ID<input id="spatial-query" type="search" value="KRT14" maxlength="64" required></label>
                <button class="primary review-submit" type="submit">Find gene</button>
            </div>
            <p class="muted" id="spatial-search-status" role="status"></p>
            <label class="spatial-matches" id="spatial-match-control" hidden>Matching features<select id="spatial-match"></select></label>
        </form>
        <noscript><p>Enable JavaScript to use the reviewer.</p></noscript>
        <p id="spatial-status" role="status"></p>
        <section class="spatial-result" id="spatial-result" aria-labelledby="spatial-gene" hidden>
            <div class="spatial-result-head">
                <div><h2 id="spatial-gene"></h2><p id="spatial-summary"></p><p id="spatial-feature-note" hidden></p></div>
                <a id="spatial-source" href="https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE312129">GEO slide record <span aria-hidden="true">↗</span></a>
            </div>
            <details class="spatial-patterns" id="spatial-patterns-panel" hidden>
                <summary>{icon('slide-pair', 20)}Spatial Molecular Patterns</summary>
                <div class="spatial-patterns-body">
                    <p>Compare the displayed gene across retained spots on two registered slides using a shared expression scale. Each map fits its own retained spots.</p>
                    <form class="spatial-patterns-controls" id="spatial-patterns-form" aria-label="Compare slide expression">
                        <label>Comparison slide<select id="spatial-patterns-slide" required></select></label>
                        <button class="primary" type="submit">Compare slides</button>
                        <label class="spatial-patterns-histology"><input id="spatial-patterns-histology" type="checkbox" checked> Show registered histology</label>
                    </form>
                    <p class="muted" id="spatial-patterns-status" role="status"></p>
                    <section id="spatial-patterns-results" aria-label="Two-slide expression maps" hidden>
                        <div class="spatial-map-legend spatial-patterns-legend">
                            <span class="spatial-ramp" id="spatial-patterns-ramp" aria-hidden="true"></span>
                            <span id="spatial-patterns-scale"></span>
                            <span class="spatial-zero" id="spatial-patterns-zero">Undetected retained spot</span>
                        </div>
                        <div class="spatial-patterns-grid">
                            <figure class="review-figure spatial-patterns-figure">
                                <figcaption>
                                    <h3 id="spatial-patterns-a-title"></h3>
                                    <dl class="spatial-patterns-stats" id="spatial-patterns-a-stats"></dl>
                                    <a id="spatial-patterns-a-source">GEO slide record <span aria-hidden="true">↗</span></a>
                                </figcaption>
                                <canvas id="spatial-patterns-a" role="img" aria-describedby="spatial-patterns-scale spatial-patterns-zero"></canvas>
                            </figure>
                            <figure class="review-figure spatial-patterns-figure">
                                <figcaption>
                                    <h3 id="spatial-patterns-b-title"></h3>
                                    <dl class="spatial-patterns-stats" id="spatial-patterns-b-stats"></dl>
                                    <a id="spatial-patterns-b-source">GEO slide record <span aria-hidden="true">↗</span></a>
                                </figcaption>
                                <canvas id="spatial-patterns-b" role="img" aria-describedby="spatial-patterns-scale spatial-patterns-zero"></canvas>
                            </figure>
                        </div>
                    </section>
                </div>
            </details>
            <details class="spatial-pair" id="spatial-pair-panel" hidden>
                <summary>{icon('spot-overlap', 20)}Spatial Co-detection</summary>
                <div class="spatial-pair-body">
                    <p>Compare the displayed gene with a second gene across the slide or within the selected region.</p>
                    <form class="spatial-pair-controls" id="spatial-pair-form" aria-label="Compare two genes">
                        <label>Second gene<input id="spatial-pair-query" type="search" value="KRT10" maxlength="64" required></label>
                        <button class="primary" type="submit">Compare genes</button>
                        <label id="spatial-pair-match-control" hidden>Matching features<select id="spatial-pair-match"></select></label>
                        <label>Scope
                            <select id="spatial-pair-scope">
                                <option value="slide">Whole slide</option>
                                <option value="region" disabled>Selected region</option>
                            </select>
                        </label>
                    </form>
                    <div class="spatial-pair-map-controls">
                        <label class="spatial-pair-overlay"><input id="spatial-pair-overlay" type="checkbox" disabled> Show co-detection on map</label>
                        <a class="secondary" id="spatial-pair-map-link" href="#spatial-map" hidden>View on map</a>
                    </div>
                    <p class="muted" id="spatial-pair-status" role="status"></p>
                    <dl class="spatial-pair-results" id="spatial-pair-results" aria-describedby="spatial-pair-method" hidden></dl>
                    <p class="muted" id="spatial-pair-method">Detection means at least one UMI in a retained spot. Adjacent pairs have centers within two spot diameters, with both spots in scope. A pair counts once when one spot detects gene A and the other detects gene B.</p>
                </div>
            </details>
            <div class="spatial-result-grid">
                <figure class="review-figure spatial-figure">
                    <div class="spatial-map-toolbar">
                        <div class="spatial-layer-control">
                            <label for="spatial-map-layer">Map layer</label>
                            <select id="spatial-map-layer">
                                <option value="analysis">Expression</option>
                                <option value="histology">Registered H&amp;E</option>
                                <option value="coverage">Stain coverage</option>
                            </select>
                        </div>
                        <button class="secondary" id="spatial-region-toggle" type="button" aria-pressed="false" aria-describedby="spatial-region-draw-hint">Draw on map</button>
                        <span id="spatial-region-draw-hint" hidden>Drag between opposite corners of the region.</span>
                    </div>
                    <p id="spatial-map-status" role="status"></p>
                    <canvas id="spatial-map" role="img" tabindex="-1" aria-describedby="spatial-legend-text"></canvas>
                    <figcaption id="spatial-legend-text">
                        <div class="spatial-map-legend" id="spatial-expression-legend">
                            <span class="spatial-ramp" aria-hidden="true"></span>
                            <span id="spatial-scale"></span>
                            <span class="spatial-zero" id="spatial-zero">Undetected retained spot</span>
                        </div>
                        <div class="spatial-map-legend spatial-pair-legend" id="spatial-pair-legend" hidden>
                            <span class="pair-marker pair-marker-both">Both detected</span>
                            <span class="pair-marker pair-marker-a" id="spatial-pair-legend-a"></span>
                            <span class="pair-marker pair-marker-b" id="spatial-pair-legend-b"></span>
                            <span class="pair-marker pair-marker-neither">Neither detected</span>
                            <span class="pair-marker pair-marker-outside" id="spatial-pair-legend-outside" hidden>Outside selected region</span>
                        </div>
                        <div class="spatial-map-legend" id="spatial-histology-legend" hidden>
                            Registered H&amp;E image in the spot coordinate system
                        </div>
                        <div class="spatial-map-legend spatial-coverage-legend" id="spatial-coverage-legend" hidden>
                            <span>Stain coverage per spot</span>
                            <span class="tissue-swatch tissue-bin-0">50–&lt;60%</span>
                            <span class="tissue-swatch tissue-bin-1">60–&lt;70%</span>
                            <span class="tissue-swatch tissue-bin-2">70–&lt;80%</span>
                            <span class="tissue-swatch tissue-bin-3">80–&lt;90%</span>
                            <span class="tissue-swatch tissue-bin-4">90–100%</span>
                        </div>
                    </figcaption>
                </figure>
                <aside class="spatial-inspect">
                    <fieldset>
                        <legend>Map view</legend>
                        <label><input id="spatial-histology" type="checkbox" checked> Show registered histology</label>
                        <label><input id="spatial-fit" type="checkbox" checked> Fit retained spots</label>
                    </fieldset>
                    <details class="spatial-tissue" id="spatial-tissue-panel">
                        <summary>{icon('tissue-layers', 20)}Tissue Architecture</summary>
                        <p>Stain coverage is the fraction of each capture spot footprint covered by registered stain.</p>
                        <dl class="spatial-tissue-facts" id="spatial-tissue-overview" aria-label="Slide retention"></dl>
                        <p id="spatial-tissue-scope" role="status"></p>
                        <dl class="spatial-tissue-facts" id="spatial-tissue-summary" aria-label="Stain coverage summary"></dl>
                        <dl class="spatial-tissue-bins" id="spatial-tissue-bins" aria-label="Stain coverage distribution"></dl>
                    </details>
                    <section class="spatial-region" aria-labelledby="spatial-region-title">
                        <h3 id="spatial-region-title">{icon('region-selection', 20)}Region Explorer</h3>
                        <p id="spatial-region-units">Coordinates are registered image pixels from the top-left corner. Spots count when their centers fall inside the region.</p>
                        <form id="spatial-region-form" aria-labelledby="spatial-region-title" aria-describedby="spatial-region-units">
                            <div class="spatial-region-coordinates">
                                <label>Left X<input id="spatial-region-x1" type="number" inputmode="decimal" min="0" step="any" required></label>
                                <label>Top Y<input id="spatial-region-y1" type="number" inputmode="decimal" min="0" step="any" required></label>
                                <label>Right X<input id="spatial-region-x2" type="number" inputmode="decimal" min="0" step="any" required></label>
                                <label>Bottom Y<input id="spatial-region-y2" type="number" inputmode="decimal" min="0" step="any" required></label>
                            </div>
                            <div class="spatial-region-actions">
                                <button class="primary" type="submit">Apply coordinates</button>
                                <button class="secondary" id="spatial-region-clear" type="button" disabled>Clear</button>
                            </div>
                        </form>
                        <p id="spatial-region-status" role="status">Draw a rectangle or enter its coordinates.</p>
                        <dl class="spatial-region-results" id="spatial-region-results" aria-describedby="spatial-region-mean" hidden></dl>
                        <p id="spatial-region-mean">The mean uses all selected spots, including measured zeros, in log(1 + UMI per 10,000 panel UMIs).</p>
                        <button class="secondary" id="spatial-region-download" type="button" disabled>Download spots (CSV)</button>
                    </section>
                    <div class="spatial-spot">
                        <label for="spatial-spot">Inspect a spot</label>
                        <select id="spatial-spot"><option value="">Choose a barcode</option></select>
                        <dl id="spatial-spot-details" aria-live="polite"><div><dt>Selection</dt><dd>Use the map or choose a barcode.</dd></div></dl>
                    </div>
                    <p class="muted">Each point is a capture spot. Retained spots have deposited tissue support, at least 50% registered stain coverage and nonzero counts.</p>
                </aside>
            </div>
        </section>
    </section>""", script="/assets/spatial-review.js", public_data=public_data, parent_assay="spatial",
                 asset_version="20261129-spatial-patterns",
                 extra_scripts=("/assets/spatial-pair.js", "/assets/spatial-tissue.js", "/assets/spatial-patterns.js"))


def mirna_target_panel():
    return f"""
            <section id="mirna-target-network" class="mirna-target-network" aria-labelledby="mirna-target-heading" hidden>
                <div class="mirna-target-heading">
                    <div><h3 id="mirna-target-heading">{icon('regulatory-network', 20)}Regulatory Network</h3>
                    <p class="muted">Literature targets supported by reporter assays. Experimental cell models are listed for each site.</p></div>
                    <label id="mirna-target-alias-label" hidden>Mature microRNA<select id="mirna-target-alias"></select></label>
                </div>
                <p id="mirna-target-status" class="muted" role="status"></p>
                <button id="mirna-target-retry" class="secondary" type="button" hidden>Retry target evidence</button>
                <div id="mirna-target-content" hidden>
                    <div class="mirna-target-control">
                        <p id="mirna-target-summary" class="muted" role="status"></p>
                        <label>Target gene<select id="mirna-target-gene"></select></label>
                    </div>
                    <figure class="mirna-target-figure" aria-labelledby="mirna-target-diagram">
                        <figcaption id="mirna-target-diagram">MicroRNA → reported target genes</figcaption>
                        <div id="mirna-target-graph">
                            <div id="mirna-target-source-node"></div>
                            <ul id="mirna-target-nodes" aria-label="Reported target genes"></ul>
                        </div>
                        <nav id="mirna-target-pages" class="review-pages" aria-label="Target network pages" hidden>
                            <button id="mirna-target-previous" type="button">Previous</button><span id="mirna-target-page" role="status"></span>
                            <button id="mirna-target-next" type="button">Next</button>
                        </nav>
                    </figure>
                    <section id="mirna-target-evidence" aria-labelledby="mirna-target-evidence-heading" hidden>
                        <h4 id="mirna-target-evidence-heading"></h4>
                        <div class="review-table-wrap" tabindex="0" role="region" aria-label="Published reporter evidence">
                            <table class="review-table mirna-target-table" role="table">
                                <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Reported target</th>
                                    <th scope="col" role="columnheader">Site (hg38)</th><th scope="col" role="columnheader">Reporter cell model</th>
                                    <th scope="col" role="columnheader">Regulation</th><th scope="col" role="columnheader">Seed pattern</th>
                                    <th scope="col" role="columnheader">Publications</th></tr></thead>
                                <tbody id="mirna-target-evidence-rows" role="rowgroup"></tbody>
                            </table>
                        </div>
                    </section>
                </div>
                <p class="mirna-target-source muted"><a href="https://doi.org/10.5281/zenodo.19744622">miRVerified v4</a> by Haddon, Mahal and Jabbari ·
                    <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. MultiSAID groups rows by Ensembl gene and omits records with unresolved identifiers or coordinates.</p>
            </section>"""


def mirna_enrichment_panel():
    return f"""
            <section id="mirna-target-enrichment" class="mirna-target-enrichment" aria-labelledby="mirna-enrich-heading" hidden>
                <div class="mirna-enrich-heading">
                    <h3 id="mirna-enrich-heading">{icon('pathway-enrichment', 20)}Enrichment Analysis</h3>
                    <p class="muted">Over-representation of published microRNA targets in Reactome human pathways.</p>
                </div>
                <div class="mirna-enrich-controls">
                    <label id="mirna-enrich-alias-label" hidden>Mature microRNA<select id="mirna-enrich-alias"></select></label>
                    <div id="mirna-enrich-controls" class="mirna-enrich-filters" hidden>
                        <label>Top<select id="mirna-enrich-top"><option value="10">10</option><option value="20">20</option><option value="30">30</option></select></label>
                        <label>Filter<select id="mirna-enrich-filter"><option value="all">All overlaps</option><option value="significant">FDR &lt; 0.05</option></select></label>
                    </div>
                </div>
                <p id="mirna-enrich-status" class="muted" role="status"></p>
                <button id="mirna-enrich-retry" class="secondary" type="button" hidden>Retry enrichment</button>
                <a id="mirna-enrich-example" href="/review/mirna/?cluster=h_mirbase_01910&amp;enrich_mirna=MIMAT0000681&amp;enrich_pathway=R-HSA-3000171#mirna-target-enrichment" hidden>View miR-29c-3p example</a>
                <p id="mirna-enrich-summary" class="muted"></p>
                <details id="mirna-enrich-unmapped" hidden><summary>Targets without a Reactome annotation</summary><ul id="mirna-enrich-unmapped-genes"></ul></details>
                <div id="mirna-enrich-content" hidden>
                    <figure class="mirna-enrich-figure" aria-labelledby="mirna-enrich-scale">
                        <figcaption id="mirna-enrich-scale"></figcaption>
                        <ul id="mirna-enrich-plot" aria-label="Ranked overlapping pathways"></ul>
                    </figure>
                    <section id="mirna-enrich-detail" aria-labelledby="mirna-enrich-pathway-label" hidden>
                        <div class="mirna-enrich-detail-head">
                            <h4 id="mirna-enrich-pathway-label"></h4>
                            <a id="mirna-enrich-pathway-link">Open in Reactome <span aria-hidden="true">↗</span></a>
                        </div>
                        <dl id="mirna-enrich-metrics"></dl>
                        <h5>Overlapping genes</h5><ul id="mirna-enrich-overlap"></ul>
                    </section>
                </div>
                <details class="mirna-enrich-method"><summary>Method and background</summary>
                    <p>The background is the set of distinct miRVerified v4 target genes annotated in any human Reactome v98 pathway. Each test uses the unique annotated targets for one mature accession. A pathway is tested when it contains 5–200 background genes and the accession has at least 5 mapped targets.</p>
                    <p>The one-sided hypergeometric test measures overlap. Benjamini–Hochberg adjustment includes every eligible pathway, with p = 1 for zero overlap. The plot shows pathways with one or more overlapping genes.</p>
                </details>
                <p class="mirna-enrich-source muted">Reactome pathway data · <a href="https://reactome.org/license">CC0</a>.
                    <a href="https://doi.org/10.5281/zenodo.24067822">Version 98 archive</a> by Adam Wright and Joel Weiser · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
                    Target evidence <a href="https://doi.org/10.5281/zenodo.19744622">miRVerified v4</a> by Haddon, Mahal and Jabbari · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
                    MultiSAID joins genes by Ensembl ID and computes enrichment offline.</p>
            </section>"""


def mirna_review_page(*, public_data=False, target_network=False, target_enrichment=False):
    eyebrow = "Human small RNA · GSE36236" if public_data else "Private candidate review · Human small RNA"
    library_label = "All focused libraries" if public_data else "All staged libraries"
    target_link = '<a href="#mirna-target-network">Regulatory Network</a>' if target_network else ""
    enrichment_link = '<a href="#mirna-target-enrichment">Enrichment Analysis</a>' if target_enrichment else ""
    scripts = ("/assets/mirna-expression.js",)
    if target_network:
        scripts += ("/assets/mirna-target-network.js",)
    if target_enrichment:
        scripts += ("/assets/mirna-target-enrichment.js",)
    asset_version = ("20261129-mirna-enrichment" if target_enrichment else
                     "20261129-mirna-targets-v2" if target_network else "20261129-mirna-expression")
    return frame("MicroRNA reviewer", "review", f"""
    <section class="wrap review-page mirna-review">
        <a class="back-link" href="/assays/mirna/">← MicroRNA expression</a>
        <div class="mirna-viewer-hero">
            <p class="eyebrow ruled">{eyebrow}</p>
            <h1>{icon('rna-hairpin', 24)}Mature microRNA profiles</h1>
            <p class="lead">Inspect mature microRNA expression in individual GSE36236 libraries and matched specimen sets.</p>
        </div>
        <p id="mirna-catalog" class="notice" role="status">Loading library evidence…</p>
        <form id="mirna-form" class="review-form" aria-label="Find a mature microRNA cluster" hidden>
            <div class="mirna-query">
                <label>Mature miRNA name, accession or cluster ID<input id="mirna-query" type="search" value="hsa-miR-211-5p" maxlength="64" required></label>
                <button type="submit" class="primary review-submit">Find microRNA</button>
            </div>
            <p id="mirna-search-status" class="muted" role="status"></p>
            <label class="mirna-matches" id="mirna-match-control" hidden>Matching sequence clusters<select id="mirna-match"></select></label>
        </form>
        <noscript><p>Enable JavaScript to use the reviewer.</p></noscript>
        <p id="mirna-status" role="status"></p>
        <section id="mirna-result" class="review-results" aria-labelledby="mirna-feature" hidden>
            <div class="mirna-result-head">
                <div><h2 id="mirna-feature"></h2><p id="mirna-summary" class="muted"></p></div>
                <div class="mirna-result-links">{target_link}{enrichment_link}<a href="https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE36236">GEO study record <span aria-hidden="true">↗</span></a></div>
            </div>
            <details class="mirna-aliases"><summary>Names and mature accessions in this sequence cluster</summary><ul id="mirna-aliases"></ul></details>
            <section id="mirna-expression" class="mirna-expression" aria-labelledby="mirna-expression-heading">
                <h3 id="mirna-expression-heading">{icon('expression-bars', 20)}Expression results</h3>
                <div class="mirna-view-options">
                    <label id="mirna-group-control">Specimen set<select id="mirna-group"><option value="all">All specimens</option></select></label>
                    <label>Library yield review<select id="mirna-yield"><option value="all">{library_label}</option><option value="clears_threshold">Clears review threshold</option><option value="below_threshold">Below review threshold</option></select></label>
                    <a id="mirna-matched-link" hidden>View matched specimen set</a>
                </div>
                <p id="mirna-filter-status" class="muted" role="status"></p>
                <figure id="mirna-expression-figure" class="review-figure mirna-expression-figure" aria-labelledby="mirna-expression-context">
                    <figcaption id="mirna-expression-context">
                        <span>Counts per million exact-canonical reads</span><span id="mirna-expression-scale"></span>
                    </figcaption>
                    <ul id="mirna-expression-rows"></ul>
                </figure>
                <section id="mirna-expression-inspector" aria-labelledby="mirna-expression-inspector-heading" hidden>
                    <h4 id="mirna-expression-inspector-heading">Library details</h4>
                    <p id="mirna-expression-inspector-status" class="muted" role="status"></p>
                    <div id="mirna-expression-details" hidden><dl id="mirna-expression-meta"></dl></div>
                </section>
            </section>
            <p id="mirna-normalization" class="muted">CPM uses the library's exact-canonical mature reads as the denominator. Broad mature yield uses the 15–35 nt reads. Exact-canonical yield uses the 18–30 nt reads.</p>
            <div class="review-table-wrap" tabindex="0" role="region" aria-label="Mature microRNA library profiles">
                <table class="review-table mirna-table" role="table" aria-describedby="mirna-normalization">
                    <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Library</th><th scope="col" role="columnheader">Source specimen</th>
                    <th scope="col" role="columnheader">Cluster reads</th><th scope="col" role="columnheader">CPM</th>
                    <th scope="col" role="columnheader">Library QC</th></tr></thead>
                    <tbody id="mirna-rows" role="rowgroup"></tbody>
                </table>
            </div>
            {mirna_target_panel() if target_network else ""}
            {mirna_enrichment_panel() if target_enrichment else ""}
        </section>
    </section>""", script="/assets/mirna-review.js", public_data=public_data, parent_assay="mirna",
                 asset_version=asset_version, extra_scripts=scripts)


def chromatin_review_page(*, public_data=False):
    notice = (
        "<strong>Archived peak sets.</strong> Check the control and duplicate policies for the selected profile."
        if public_data else
        "<strong>Public release on hold.</strong> Inspect archived peaks and same-library control comparisons where available."
    )
    return frame("Native chromatin peaks", "review", f"""
    <section class="wrap review-page chromatin-review">
        <a class="back-link" href="/assays/chromatin/">← Chromatin profiling</a>
        <div class="chromatin-viewer-hero">
            <p class="eyebrow ruled">ChIP-seq · CUT&amp;Tag · CUT&amp;RUN</p>
            <h1>{icon('peak-track', 24)}Native chromatin peaks</h1>
            <p class="lead">Inspect called peaks at a genomic interval and compare compatible peak sets from the same library.</p>
        </div>
        <p class="review-hold">{notice}</p>
        <p id="chromatin-catalog" class="notice" role="status">Loading the experiment archive…</p>
        <form id="chromatin-form" class="review-form" aria-label="Inspect chromatin peaks" hidden>
            <div class="chromatin-filters">
                <label>Species<select id="chromatin-species"><option value="all">All species</option><option value="human">Human</option><option value="mouse">Mouse</option></select></label>
                <label>Assay<select id="chromatin-assay"><option value="all">All assays</option></select></label>
                <label>Target, treatment or accession<input type="search" id="chromatin-query" maxlength="180" placeholder="H3K27ac, DMSO or GSE111009"></label>
            </div>
            <label class="chromatin-experiment">Experiment<select id="chromatin-experiment"></select></label>
            <p id="chromatin-match" class="muted" role="status"></p>
            <div class="chromatin-profile-controls">
                <label id="chromatin-peak-set-label" hidden>Peak set<select id="chromatin-peak-set">
                    <option value="archive">Archive · control-free</option>
                    <option value="matched_input">Matched input</option>
                </select></label>
                <label id="chromatin-compare-set-label" hidden>Compare with<select id="chromatin-compare-set">
                    <option value="">No comparison</option>
                </select></label>
            </div>
            <fieldset class="chromatin-locus" id="chromatin-locus">
                <legend>Genomic interval</legend>
                <p id="chromatin-coordinate-note" class="muted">Use zero-based start and exclusive end coordinates. Maximum interval 500,000 bp.</p>
                <div class="review-coordinates" aria-describedby="chromatin-coordinate-note">
                    <label>Chromosome<select id="chromatin-chrom" required></select></label>
                    <label>Start<input id="chromatin-start" required type="number" min="0" step="1"></label>
                    <label>End<input id="chromatin-end" required type="number" min="1" step="1"></label>
                    <button type="submit" class="primary review-submit">Inspect peaks</button>
                </div>
            </fieldset>
        </form>
        <section id="chromatin-details" class="review-results" aria-labelledby="chromatin-title" hidden>
            <h2 id="chromatin-title"></h2>
            <p id="chromatin-summary" class="muted"></p>
            <p id="chromatin-method" class="muted"></p>
            <p id="chromatin-control-evidence" class="muted" hidden></p>
            <p class="chromatin-id"><a id="chromatin-study">Source GEO study</a> <span id="chromatin-libraries" class="muted"></span></p>
        </section>
        <p id="chromatin-status" role="status"></p>
        <section id="chromatin-result" class="review-results" aria-labelledby="chromatin-region" hidden>
            <h2 id="chromatin-region"></h2>
            <section id="chromatin-overlap" class="chromatin-overlap" aria-labelledby="chromatin-overlap-heading" hidden>
                <h3 id="chromatin-overlap-heading">{icon('peak-overlap', 20)}Peak-set overlap</h3>
                <p id="chromatin-overlap-status" role="status"></p>
                <div id="chromatin-overlap-results" hidden>
                    <p id="chromatin-overlap-provenance" class="muted"></p>
                    <figure class="review-figure chromatin-overlap-figure">
                        <ul class="chromatin-overlap-legend" aria-label="Tracks from top to bottom">
                            <li id="chromatin-overlap-primary"></li>
                            <li id="chromatin-overlap-secondary"></li>
                            <li>Shared coverage</li>
                        </ul>
                        <canvas id="chromatin-overlap-chart" role="img" aria-label="Peak-covered bases across the interval" aria-describedby="chromatin-overlap-note"></canvas>
                        <figcaption id="chromatin-overlap-note">The tracks show bases within called peaks. Overlapping spans are merged within each set and clipped to the current interval for this comparison.</figcaption>
                    </figure>
                    <table class="chromatin-overlap-counts">
                        <thead><tr><th scope="col">Within interval</th><th scope="col">Primary</th><th scope="col">Comparison</th></tr></thead>
                        <tbody>
                            <tr><th scope="row">Peak records</th><td data-chromatin-overlap="primary-peaks"></td><td data-chromatin-overlap="secondary-peaks"></td></tr>
                            <tr><th scope="row">Covered bases</th><td data-chromatin-overlap="primary-bp"></td><td data-chromatin-overlap="secondary-bp"></td></tr>
                            <tr><th scope="row">Bases unique to set</th><td data-chromatin-overlap="primary-only"></td><td data-chromatin-overlap="secondary-only"></td></tr>
                        </tbody>
                    </table>
                    <dl class="chromatin-overlap-metrics">
                        <div><dt>Shared bases</dt><dd data-chromatin-overlap="shared-bp"></dd></div>
                        <div><dt>Bases in either set</dt><dd data-chromatin-overlap="union-bp"></dd></div>
                        <div><dt>Locus Jaccard <small>Shared ÷ either set</small></dt><dd data-chromatin-overlap="jaccard"></dd></div>
                    </dl>
                </div>
            </section>
            <p id="chromatin-peak-note" class="muted">Scores and signals come from the selected peak caller output. A dash indicates an unavailable value. Summits are zero-based positions.</p>
            <div id="chromatin-table" class="review-table-wrap" role="region" aria-label="Peak records" tabindex="0">
                <table class="review-table chromatin-table" aria-describedby="chromatin-peak-note">
                    <thead><tr><th scope="col">Peak</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Summit</th>
                        <th scope="col">Caller score</th><th scope="col">Signal</th><th scope="col">−log₁₀(p)</th><th scope="col">−log₁₀(q)</th></tr></thead>
                    <tbody id="chromatin-rows"></tbody>
                </table>
            </div>
            <div class="review-pages" id="chromatin-pages">
                <button id="chromatin-previous" type="button">Previous</button><span id="chromatin-page"></span><button id="chromatin-next" type="button">Next</button>
            </div>
        </section>
    </section>""", script="/assets/chromatin-review.js", public_data=public_data, locus_navigation=True, parent_assay="chromatin",
                 asset_version="20261129-chromatin-overlap-v2", extra_scripts=("/assets/chromatin-overlap.js",))


def wgbs_review_page(*, public_data=False):
    notice = (
        "<strong>Archived mask comparison.</strong> Three libraries have baseline and alternate read-end masks. "
        "Check coverage and the selected CpG support when interpreting methylation."
        if public_data else
        "<strong>Public release on hold.</strong> Per-library conversion and replicate evidence are under review."
    )
    return frame("DNA methylation by locus", "review", f"""
    <section class="wrap review-page wgbs-review">
        <a class="back-link" href="/assays/methylation/">← DNA methylation</a>
        <div class="wgbs-viewer-hero">
            <p class="eyebrow ruled">Whole-genome bisulfite sequencing · Mouse GRCm38</p>
            <h1>{icon('methylation-track', 24)}DNA methylation by locus</h1>
            <p class="lead">Compare methylation and coverage across read-end masks applied to the same library.</p>
        </div>
        <p class="review-hold">{notice}</p>
        <p id="wgbs-catalog" class="muted" role="status">Loading the WGBS review catalog…</p>
        <form id="wgbs-form" class="review-form" aria-label="Inspect DNA methylation at a locus" hidden>
            <div class="review-samples">
                <label>Library<select id="wgbs-sample"></select></label>
                <label>CpG positions<select id="wgbs-support"><option value="common">Shared across profiles</option>
                    <option value="profile">Eligible in each profile</option></select></label>
            </div>
            <div class="review-coordinates">
                <label>Chromosome<select id="wgbs-chrom" required></select></label>
                <label>Start<input id="wgbs-start" type="number" min="0" step="1" value="3000000" required></label>
                <label>End<input id="wgbs-end" type="number" min="1" step="1" value="3100000" required></label>
                <button type="submit" class="primary review-submit">View locus</button>
            </div>
            <p class="muted">Zero-based start and exclusive end. The interval expands to whole 10 kb bins, up to 100 bins per query.</p>
        </form>
        <p id="wgbs-status" role="status"></p>
        <section class="review-results" id="wgbs-result" aria-labelledby="wgbs-region" hidden>
            <h2 id="wgbs-region"></h2>
            <p id="wgbs-description" class="muted"></p>
            <p><a id="wgbs-geo"></a></p>
            <dl class="library-summaries wgbs-summaries" id="wgbs-summaries"></dl>
            <figure class="review-figure" id="wgbs-figure">
                <canvas id="wgbs-chart" role="img" aria-label="Binned methylation and mean depth by processing profile" aria-describedby="wgbs-chart-note"></canvas>
                <figcaption id="wgbs-chart-note">Select a bin on either track or use Inspect scope below. Mask values are trimmed bases at R1 5′, R2 5′ and R2 3′.</figcaption>
            </figure>
            <section class="wgbs-bin-inspector" id="wgbs-bin-inspector" aria-labelledby="wgbs-bin-title" hidden>
                <div class="wgbs-bin-head">
                    <h3 id="wgbs-bin-title">{icon('mask-comparison', 20)}Mask sensitivity</h3>
                    <div class="wgbs-bin-control">
                        <label for="wgbs-bin-scope">Inspect scope</label>
                        <select id="wgbs-bin-scope"></select>
                    </div>
                </div>
                <p id="wgbs-bin-locus" role="status"></p>
                <div class="wgbs-bin-profiles" id="wgbs-bin-profiles"></div>
                <p class="muted" id="wgbs-bin-note"></p>
            </section>
            <details class="wgbs-counts" open><summary>Bin counts</summary>
                <p class="muted" id="wgbs-table-note">Methylation is the fraction of calls that are methylated. Mean depth is total calls divided by the number of included CpG positions.</p>
                <div class="review-table-wrap" tabindex="0" role="region" aria-label="Methylated and unmethylated calls by bin">
                    <table class="review-table" aria-describedby="wgbs-table-note">
                        <thead><tr id="wgbs-columns"></tr></thead><tbody id="wgbs-rows"></tbody>
                    </table>
                </div>
            </details>
        </section>
    </section>""", script="/assets/wgbs-review.js", public_data=public_data, locus_navigation=True, parent_assay="methylation",
                 asset_version="20261129-wgbs-sensitivity", extra_scripts=("/assets/wgbs-bin-inspector.js",))


def copy_mirna_references(source, site):
    for name, (folder, expected) in MIRNA_REFERENCES.items():
        try:
            content = (source / name).read_bytes()
        except OSError as error:
            raise ValueError(f"Cannot read microRNA reference {name}: {error}") from error
        if sha256(content).hexdigest() != expected:
            raise ValueError(f"MicroRNA reference checksum mismatch for {name}")
        destination = site / "data" / folder
        destination.mkdir(parents=True, exist_ok=True)
        (destination / name).write_bytes(content)


def build(output, *, review=False, spatial_review=False, mirna_review=False, chromatin_review=False,
          wgbs_review=False, public=False, full_inventory=False, public_data=False, release_manifest=None,
          mirna_targets=False, mirna_enrichment=False, defer_mirna_evidence=False, public_mirna_evidence=None,
          chip_matrices=False, chip_annotations=False, atac_matrices=False, wgbs_sample_review=False, downstream_review=False,
          public_atac_results=False, public_histone_overlap=False):
    if public_atac_results and not public_data:
        raise ValueError("Public ATAC results require a public data build.")
    if public_histone_overlap and not public_data:
        raise ValueError("Public Histone overlap requires a public-data build.")
    if downstream_review and (public or not (public_data or (full_inventory and review and chromatin_review))):
        raise ValueError("Downstream review needs both ATAC and chromatin sample browsers.")
    if wgbs_sample_review and not (public_data or (full_inventory and wgbs_review)):
        raise ValueError("WGBS sample review needs the full inventory and the WGBS reviewer.")
    if atac_matrices and not (public_data or (full_inventory and review)):
        raise ValueError("ATAC matrix queries require the full catalog and ATAC reviewer.")
    if (chip_matrices or chip_annotations) and not (public_data or (full_inventory and chromatin_review)):
        raise ValueError("Chromatin data services require the full catalog and chromatin reviewer.")
    if mirna_enrichment and not mirna_targets:
        raise ValueError("MicroRNA target enrichment requires the private regulatory network.")
    if mirna_targets and (not mirna_review or public or public_data):
        raise ValueError("MicroRNA target evidence requires the private microRNA reviewer.")
    if public_mirna_evidence is not None:
        if not public_data or defer_mirna_evidence:
            raise ValueError("Public microRNA references require --public-data and verified inputs at build time.")
        mirna_targets = mirna_enrichment = True
    if public and any((review, spatial_review, mirna_review, chromatin_review, wgbs_review, full_inventory, public_data)):
        raise ValueError("Public builds cannot include private reviewers.")
    if release_manifest is not None:
        if not public_data:
            raise ValueError("A release manifest requires a public data build.")
        if (not re.fullmatch(r"/[A-Za-z0-9._/-]+", release_manifest)
                or any(part in {"", ".", ".."} for part in release_manifest[1:].split("/"))):
            raise ValueError("Use a site-relative path to a public release manifest.")
    if public_data:
        review = spatial_review = mirna_review = chromatin_review = wgbs_review = full_inventory = True
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    pages = {Path("index.html"): overview(public=public, public_data=public_data, review=review, spatial_review=spatial_review),
             Path("includes/multisaid-scrna-header.html"): site_header("scrna", multiomics=not public, native_scrna=public_data),
             Path("releases/index.html"): release_page(public=public, public_data=public_data,
                                                     release_manifest=release_manifest, public_atac_results=public_atac_results)}
    if not public:
        pages[Path("includes/multisaid-download-header.html")] = site_header("download", multiomics=True, native_scrna=public_data)
        pages[Path("includes/multisaid-help-header.html")] = site_header("help", multiomics=True, native_scrna=public_data)
    if public_data:
        pages[Path("includes/multisaid-navigate-header.html")] = site_header("navigate", multiomics=True, native_scrna=True)
        pages[Path("includes/multisaid-about-header.html")] = site_header("about", multiomics=True, native_scrna=True)
    pages.update({Path(f"assays/{assay[0]}/index.html"): assay_page(
        assay, review=review, spatial_review=spatial_review, mirna_review=mirna_review,
        chromatin_review=chromatin_review, wgbs_review=wgbs_review, public=public,
        full_inventory=full_inventory, public_data=public_data) for assay in ASSAYS})
    if full_inventory and review:
        pages[Path("assays/accessibility/index.html")] = atac_sample_page(public_data=public_data, matrices=atac_matrices,
            downstream=downstream_review or public_atac_results, public_atac_results=public_atac_results)
    if wgbs_sample_review:
        pages[Path("assays/methylation/index.html")] = wgbs_sample_page(public_data=public_data)
    if full_inventory and chromatin_review:
        pages[Path("assays/chromatin/index.html")] = chromatin_sample_page(
            public_data=public_data, matrices=chip_matrices, annotations=chip_annotations,
            downstream=downstream_review, public_overlap=public_histone_overlap)
    if public_histone_overlap:
        pages[Path(HISTONE_OVERLAP_PAGE.lstrip("/")) / "index.html"] = histone_overlap_page()
    if full_inventory:
        pages[Path("assays/mirna/index.html")] = mirna_sample_page(public_data=public_data, targets=mirna_targets,
                                                                  enrichment=mirna_enrichment)
    if review:
        pages[Path("review/atac/index.html")] = atac_review_page(public_data=public_data)
    if spatial_review:
        pages[Path("review/spatial/index.html")] = spatial_review_page(public_data=public_data)
    if mirna_review:
        pages[Path("review/mirna/index.html")] = mirna_review_page(
            public_data=public_data, target_network=mirna_targets, target_enrichment=mirna_enrichment)
    if chromatin_review:
        pages[Path("review/chromatin/index.html")] = chromatin_review_page(public_data=public_data)
    if wgbs_review:
        pages[Path("review/wgbs/index.html")] = wgbs_review_page(public_data=public_data)
    with TemporaryDirectory(prefix=f".{output.name}.", dir=output.parent) as parent:
        staging = Path(parent) / "site"
        staging.mkdir()
        for path, content in pages.items():
            destination = staging / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(content, encoding="utf-8")
        excluded = [filename for enabled, filename in ((review, "atac-review.js"), (review, "atac-element-inspector.js"),
                    (spatial_review, "spatial-review.js"), (spatial_review, "spatial-pair.js"),
                    (spatial_review, "spatial-tissue.js"), (spatial_review, "spatial-patterns.js"),
                    (mirna_review, "mirna-review.js"), (mirna_review, "mirna-expression.js"),
                    (mirna_targets, "mirna-target-network.js"),
                    (mirna_enrichment, "mirna-target-enrichment.js"),
                    (chromatin_review, "chromatin-review.js"), (chromatin_review, "chromatin-overlap.js"),
                    (wgbs_review, "wgbs-review.js"),
                    (wgbs_review, "wgbs-bin-inspector.js")) if not enabled]
        reviewers_enabled = any((review, spatial_review, mirna_review, chromatin_review, wgbs_review))
        # The shared tree supplies the reviewed subset of nested ST styles.
        if not public_data:
            excluded.append("spatial-demo")
        if not reviewers_enabled:
            excluded.append("catalog-return.js")
        if public_data or not reviewers_enabled:
            excluded.append("dataset-browser.js")
        if public:
            excluded.extend(("download-center.js", "download-center.css", "help-center.js", "help-center.css"))
        if not any((review, chromatin_review, wgbs_review)):
            excluded.append("genome-navigation.js")
        if not (downstream_review or public_atac_results):
            excluded.extend(("downstream.js", "downstream.css"))
        if not full_inventory:
            excluded.extend(("full-inventory.js", "mirna-demo-*", "mirna-sample-*", "mirna-samples.css"))
        if not (full_inventory and chromatin_review):
            excluded.append("chip-*")
        if not (full_inventory and review):
            excluded.extend(("atac-samples.*","atac-analysis.*","atac-studies.json","atac-evidence","atac-embeddings","atac-native-qc-20261202"))
        if not (full_inventory and (review or chromatin_review)):
            excluded.extend(("paper-review.js", "paper-review-20261202"))
        if not wgbs_sample_review:
            excluded.extend(("wgbs-samples.*", "wgbs-analysis.js", "wgbs-qc.*", "wgbs-studies.json", "wgbs-evidence",
                             "wgbs-source-check.js"))
        if not (full_inventory and spatial_review):
            excluded.append("spatial-atlas.js")
        # Native evidence for the legacy sample explorers is staged only when a build
        # explicitly enables their data service, with large private archives kept external.
        if not (downstream_review or public_atac_results or atac_matrices):
            excluded.extend(("atac-evidence", "atac-embeddings", "atac-native-qc-20261202"))
        if not (downstream_review or atac_matrices or chip_matrices or chip_annotations):
            excluded.append("paper-review-20261202")
        if not (downstream_review or chip_matrices or chip_annotations or wgbs_sample_review or atac_matrices):
            excluded.append("chip-evidence")
            if not public_data:
                excluded.extend(("atac-studies.json", "chip-study-publications.json", "chip-library-qc-20261202.json"))
        shutil.copytree(ROOT / "assets", staging / "assets", ignore=shutil.ignore_patterns(*excluded))
        if wgbs_sample_review:
            shutil.copyfile(ROOT / "wgbs/paper_checks/measurements.json", staging / "assets/wgbs-paper-checks.json")
        if full_inventory and (atac_matrices or wgbs_sample_review) and not chromatin_review:
            reference = staging / "assets/chip-evidence"
            reference.mkdir()
            for assembly in ("GRCh38", "GRCm38"):
                name = f"{assembly}-genes.tsv.gz"
                shutil.copyfile(ROOT / "assets/chip-evidence" / name, reference / name)
        write_sprite(ROOT, staging / "assets/vellum-icons.svg")
        if public_mirna_evidence is not None:
            copy_mirna_references(public_mirna_evidence, staging)
        elif mirna_targets and not defer_mirna_evidence:
            data = staging / "data/mirna-targets"
            data.mkdir(parents=True)
            shutil.copyfile(ROOT / "mirna/data/target-evidence-v4.json", data / "target-evidence-v4.json")
            if mirna_enrichment:
                data = staging / "data/mirna-enrichment"
                data.mkdir(parents=True)
                shutil.copyfile(ROOT / "mirna/data/target-enrichment-v98.json", data / "target-enrichment-v98.json")
        source_styles = (ROOT / "assets/site.css").read_text(encoding="utf-8")
        header_styles = source_styles.split("/* Shared header start */", 1)[1].split("/* Shared header end */", 1)[0]
        icon_styles = (ROOT / "assets/concept-icons.css").read_text(encoding="utf-8")
        (staging / "assets/multisaid-header.css").write_text(
            f'@import url("multisaid-typography.css?v={HEADER_VERSION}");\n\n'
            f"{header_styles.strip()}\n\n{icon_styles}", encoding="utf-8")
        robots_rule = "Allow: /" if public or public_data else "Disallow: /"
        (staging / "robots.txt").write_text(f"User-agent: *\n{robots_rule}\n", encoding="utf-8")
        if public_data and not downstream_review:
            from deploy.overlay_review import install
            install(staging, private=False)
            from releases.supplements import install as install_supplements
            install_supplements(staging)
        if public_histone_overlap and not downstream_review:
            histone = staging / "assays/chromatin/index.html"
            contents = histone.read_text(encoding="utf-8")
            if contents.count(HISTONE_CATALOG_MOUNT) != 1:
                raise ValueError("Expected one sample browser in the Histone catalog.")
            histone.write_text(contents.replace(
                HISTONE_CATALOG_MOUNT, HISTONE_OVERLAP_ENTRY + HISTONE_CATALOG_MOUNT, 1
            ), encoding="utf-8")
        staging.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--public", action="store_true", help="Build the public informational site")
    modes.add_argument("--public-data", action="store_true", help="Build the public dataset catalog and assay analyses")
    parser.add_argument("--release-manifest", help="Public manifest path relative to the site root")
    parser.add_argument("--public-mirna-evidence", type=Path, metavar="DIR",
                        help="Include the pinned, licensed miRNA target and enrichment indexes in a public data build")
    parser.add_argument("--with-downstream", action="store_true", help="Enable the isolated ATAC and Histone downstream review panels")
    parser.add_argument("--with-public-atac-results", action="store_true", help="Enable public donor-level ATAC views and versioned package download instructions")
    parser.add_argument("--with-public-histone-overlap", action="store_true",
                        help="Enable the separately admitted public Histone peak overlap workspace")
    parser.add_argument("--with-atac-review", action="store_true")
    parser.add_argument("--with-spatial-review", action="store_true")
    parser.add_argument("--with-mirna-review", action="store_true")
    parser.add_argument("--with-mirna-targets", action="store_true", help="Enable the private microRNA regulatory network")
    parser.add_argument("--with-mirna-enrichment", action="store_true", help="Enable private microRNA target enrichment")
    parser.add_argument("--defer-mirna-evidence", action="store_true",
                        help="Let the private deployment receiver install the two microRNA evidence files")
    parser.add_argument("--with-chromatin-review", action="store_true")
    parser.add_argument("--with-atac-matrices", action="store_true", help="Enable the native ATAC count matrix service")
    parser.add_argument("--with-chip-matrices", action="store_true", help="Enable the verified full-matrix service")
    parser.add_argument("--with-chip-annotations", action="store_true", help="Enable the full native peak annotation service")
    parser.add_argument("--with-wgbs-review", action="store_true")
    parser.add_argument("--with-wgbs-sample-review", action="store_true",
                        help="Include the WGBS library QC explorer in the public data build")
    parser.add_argument("--with-full-inventory", action="store_true", help="Enable the private processed inventory")
    args = parser.parse_args()
    if args.with_wgbs_sample_review and not args.public_data:
        parser.error("--with-wgbs-sample-review requires --public-data")
    if args.public and any((args.with_atac_review, args.with_spatial_review, args.with_mirna_review,
                            args.with_chromatin_review, args.with_wgbs_review, args.with_full_inventory)):
        parser.error("--public cannot be combined with private inventory or reviewer flags")
    try:
        build(args.output, review=args.with_atac_review, spatial_review=args.with_spatial_review,
              mirna_review=args.with_mirna_review, chromatin_review=args.with_chromatin_review, wgbs_review=args.with_wgbs_review,
              public=args.public, full_inventory=args.with_full_inventory, public_data=args.public_data,
              release_manifest=args.release_manifest, mirna_targets=args.with_mirna_targets,
              mirna_enrichment=args.with_mirna_enrichment, defer_mirna_evidence=args.defer_mirna_evidence,
              public_mirna_evidence=args.public_mirna_evidence,
              chip_matrices=args.with_chip_matrices, chip_annotations=args.with_chip_annotations,
              atac_matrices=args.with_atac_matrices, wgbs_sample_review=args.with_wgbs_sample_review,
              downstream_review=args.with_downstream, public_atac_results=args.with_public_atac_results,
              public_histone_overlap=args.with_public_histone_overlap)
    except ValueError as error:
        parser.error(str(error))
