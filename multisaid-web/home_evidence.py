"""Render the homepage's stacked assay examples."""


def _micro_rna_visual(public_data):
    if not public_data:
        return """<figure class="home-evidence-figure">
            <figcaption>Mature microRNA quantification</figcaption>
            <div class="home-evidence-fraction">
                <span>Cluster read count</span>
                <span>Exact-canonical reads in the library</span>
            </div>
            <p class="home-evidence-note">Multiply by one million to obtain CPM.</p>
        </figure>"""

    detections = '<span class="home-evidence-detected"></span>' * 14 + '<span></span>' * 4
    return f"""<figure class="home-evidence-figure">
            <figcaption>hsa-miR-211-5p <span>GSE36236</span></figcaption>
            <div class="home-evidence-detection">
                <p><strong>14 of 18</strong><span>libraries with detected expression</span></p>
                <div class="home-evidence-dots" aria-hidden="true">{detections}</div>
            </div>
            <p class="home-evidence-note">5,177 reads assigned to the mature sequence cluster across the 18 libraries.</p>
        </figure>"""


def render_home_evidence(*, public_data=False):
    """Render three distinct assay examples with links available in this build."""
    cell_link = "/details.jsp?said=SAID001" if public_data else "#assays"
    cell_action = "Open example dataset" if public_data else "Find single-cell datasets"
    wgbs_link = (
        "/review/wgbs/?dataset=GSM7295284&amp;chrom=chr1&amp;start=3000123&amp;end=3010001&amp;support=common"
        if public_data else "/assays/methylation/"
    )
    wgbs_action = "Inspect an example locus" if public_data else "Browse methylation datasets"
    mirna_link = (
        "/review/mirna/?cluster=h_mirbase_02621#mirna-expression" if public_data else "/assays/mirna/"
    )
    mirna_action = "Open the expression profile" if public_data else "Browse microRNA datasets"
    return f"""<section class="home-evidence" id="assay-evidence" aria-labelledby="home-evidence-title">
        <header class="wrap home-evidence-intro">
            <h2 id="home-evidence-title">Three ways to read skin</h2>
            <p>Explore cell identities, DNA methylation and mature microRNA expression.</p>
        </header>
        <div class="wrap home-evidence-deck">
            <div class="home-evidence-slot home-evidence-slot--cell">
                <article class="home-evidence-card" aria-labelledby="home-evidence-cell-title">
                    <div class="home-evidence-tab"><span>Single-cell RNA sequencing</span><span>Cell labels</span></div>
                    <div class="home-evidence-card-body">
                        <div class="home-evidence-copy">
                            <h3 id="home-evidence-cell-title">Resolve cell identities</h3>
                            <p>Switch between broad cell populations and fine subtypes in the scSAID annotation hierarchy.</p>
                            <a class="secondary" href="{cell_link}">{cell_action} <span aria-hidden="true">↗</span></a>
                        </div>
                        <figure class="home-evidence-figure">
                            <figcaption>scSAID annotation hierarchy</figcaption>
                            <dl class="home-evidence-hierarchy">
                                <div><dt>Gross_Map</dt><dd>Broad cell populations</dd></div>
                                <div><dt>Fine_Map</dt><dd>Fine cell subtypes</dd></div>
                            </dl>
                        </figure>
                    </div>
                </article>
            </div>
            <div class="home-evidence-slot home-evidence-slot--wgbs">
                <article class="home-evidence-card" aria-labelledby="home-evidence-wgbs-title">
                    <div class="home-evidence-tab"><span>DNA methylation</span><span>WGBS</span></div>
                    <div class="home-evidence-card-body">
                        <div class="home-evidence-copy">
                            <h3 id="home-evidence-wgbs-title">Read methylation at a locus</h3>
                            <p>Inspect methylation together with sequencing depth and the CpG sites that contribute to each genomic bin.</p>
                            <a class="secondary" href="{wgbs_link}">{wgbs_action} <span aria-hidden="true">↗</span></a>
                        </div>
                        <figure class="home-evidence-figure">
                            <figcaption>Methylation fraction <span>10 kb bins</span></figcaption>
                            <div class="home-evidence-fraction">
                                <span>Methylated calls</span>
                                <span>Methylated + unmethylated calls</span>
                            </div>
                            <p class="home-evidence-note">Calculated over the included CpG sites in each bin.</p>
                        </figure>
                    </div>
                </article>
            </div>
            <div class="home-evidence-slot home-evidence-slot--mirna">
                <article class="home-evidence-card" aria-labelledby="home-evidence-mirna-title">
                    <div class="home-evidence-tab"><span>MicroRNA expression</span><span>Small RNA sequencing</span></div>
                    <div class="home-evidence-card-body">
                        <div class="home-evidence-copy">
                            <h3 id="home-evidence-mirna-title">Compare mature microRNAs</h3>
                            <p>Find a mature sequence cluster, then inspect its raw read counts and counts per million exact-canonical reads across libraries.</p>
                            <a class="secondary" href="{mirna_link}">{mirna_action} <span aria-hidden="true">↗</span></a>
                        </div>
                        {_micro_rna_visual(public_data)}
                    </div>
                </article>
            </div>
        </div>
    </section>"""
