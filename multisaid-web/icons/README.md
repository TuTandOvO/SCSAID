# MultiSAID Vellum icons

## Placement audit

| Surface | Custom icons | Placement |
| --- | --- | --- |
| Home and assay navigation | scRNA-seq cell and transcript, spatial capture spots in a tissue section, scATAC-seq exposed linker DNA, WGBS marked DNA, microRNA stem-loop, histone ChIP/CUT tagged nucleosome, and an Epigenomics group mark | Home assay cards, desktop and mobile menus, and assay catalog headings |
| scRNA-seq Browse | Integrated UMAP | Integrated UMAP action |
| scRNA-seq Details | Overview, Cell Proportion, Cell Clustering, Differentially Expressed Genes, Gene Set Scoring, Cell–Cell Communication, Enrichment Analysis, Regulatory Network, and LLM Interpretation | Desktop analyses rail and mobile analysis headings |
| Multi-omics Dataset Details | Overview, Processing and QC, Analyses, Evidence, feature summaries, peaks, regional methylation, mature expression, run QC, source libraries, and control profiles | Details rail, tool disclosures, and links to the corresponding focused reviewers |
| ATAC reviewer | Locus accessibility and regulatory element inspection | Reviewer title and inspector |
| Spatial reviewer | Expression in tissue, Spatial Molecular Patterns, Spatial Co-detection, Tissue Architecture, and Region Explorer | Viewer title and tool headings |
| WGBS reviewer | Locus methylation and mask sensitivity | Reviewer title and inspector |
| MicroRNA reviewer | Mature profiles, expression results, regulatory network, and enrichment | Reviewer title and result headings. Network and enrichment share their scRNA-seq glyphs. |
| Chromatin reviewer | Native peaks and peak-set overlap | Reviewer title and overlap tool |
| Releases | Scientific evidence, programmatic access, and cell type annotations | Section headings |

Assay icons follow the site's navigation taxonomy. ChIP-seq, CUT&Tag, and CUT&RUN share the chromatin profiling icon and remain individually named in the catalog. Spatial platforms likewise retain their platform labels. The Download Center already has category glyphs. Search, disclosure arrows, sorting, pagination, and download controls use their standard affordances.

## Source and build

The `source/` files use draw-icons geometry and semantic aliases. The palette inherits MultiSAID's assay colors in navigation and uses the existing blue and neutral colors in workspaces. The 24-unit canvas supports the 16 px scRNA-seq rail, 18 px navigation and controls, 20 px section headings, and 24 px cards and reviewer titles.

MultiSAID's Python build emits `/assets/vellum-icons.svg` directly from `source/` and `icons.yaml`. It uses a stroke-free Vellum rendering pass, with silhouette fills at 40% opacity and opaque details. The installed draw-icons CLI can check the configuration, and the site's build provides the production rendering. To extend the set, edit geometry in `source/` and run the normal site build.
