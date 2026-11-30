"""Render the homepage's discovery and data-access links."""

from html import escape

from concept_icons import icon


PUBLIC_GENE_SEARCH_URL = "https://skin-multisaid.com/cross-omics/"


def render_home_discovery(*, public, public_data):
    cards = [
        ("catalog", "specimen-card", "Study and sample records", "Browse assay catalogs",
         "Choose an assay to find its studies, measurements, and dataset details.", "#assays"),
    ]
    if public_data:
        cards.append(
            ("markers", "modified-strands", "Gene symbols", "Search across assays",
             "Find a gene and see which of the available assays have measurements for it.", PUBLIC_GENE_SEARCH_URL)
        )
    elif public:
        cards.append(
            ("markers", "cell-clusters", "Annotation hierarchy", "Trace cell labels",
             "See how MultiSAID records where its cell labels come from.", "/releases/#cell-annotations")
        )
    else:
        cards.append(
            ("markers", "cell-clusters", "Marker reference", "Find cell marker guidance",
             "Read how marker genes support the scRNA-seq cell type annotations.", "/help?topic=markers")
        )
    if public:
        cards.append(
            ("downloads", "library-stack", "R and Python", "Plan programmatic access",
             "See how the MultiSAID packages verify files when they become available.", "/releases/#programmatic-access")
        )
    else:
        cards.append(
            ("downloads", "library-stack", "Atlas files and exports", "Download scRNA-seq data",
             "Get atlas matrices, integrated reference data, or dataset-level exports.", "/download.jsp")
        )
    cards.append(
        ("provenance", "evidence-file", "Scientific evidence", "Check release provenance",
         "Review release scope, the underlying files, and quality-control decisions.",
         "/releases/#scientific-evidence")
    )
    links = "\n".join(
        f"""<li class="home-discovery-item">
            <a class="home-discovery-card" data-discovery-kind="{kind}" href="{escape(href, quote=True)}">
                <div class="home-discovery-art" aria-hidden="true">
                    <span>{icon(symbol, 60)}</span>
                    <small>{escape(label)}</small>
                </div>
                <div class="home-discovery-card-copy">
                    <h3>{escape(title)}</h3>
                    <p>{escape(description)}</p>
                    <span class="home-discovery-arrow" aria-hidden="true">↗</span>
                </div>
            </a>
        </li>"""
        for kind, symbol, label, title, description, href in cards
    )
    return f"""
    <section class="home-discovery" id="home-discovery" aria-labelledby="home-discovery-title">
        <div class="home-discovery-stage">
            <div class="wrap">
                <div class="home-discovery-heading">
                    <h2 id="home-discovery-title">Find and use atlas data</h2>
                    <p>Start with a study or a gene, then find the files and evidence behind the measurements.</p>
                </div>
                <div class="home-discovery-viewport" tabindex="0" role="region" aria-label="Atlas discovery and access links">
                    <ul class="home-discovery-rail" role="list">{links}</ul>
                </div>
                <div class="home-discovery-controls" hidden>
                    <span class="home-discovery-progress" aria-hidden="true"></span>
                    <button type="button" data-discovery-step="-1" aria-label="Previous atlas link"><span aria-hidden="true">←</span></button>
                    <button type="button" data-discovery-step="1" aria-label="Next atlas link"><span aria-hidden="true">→</span></button>
                </div>
            </div>
        </div>
    </section>"""
