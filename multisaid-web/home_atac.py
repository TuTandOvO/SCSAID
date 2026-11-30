"""Render the homepage's ATAC-seq locus comparison."""

# These rates are the public reviewer response for the two libraries in this
# fixed GRCh38 window. The browser renders the example without an API request.
START = 825_000
END = 833_000
LIBRARIES = ("GSM6532931_AA4", "GSM9338165")
ELEMENTS = (
    (825_846, 826_068, 0.394660, 0.201116),
    (826_734, 826_887, 0.394660, 0.268154),
    (826_894, 827_162, 0.098665, 0.837982),
    (827_417, 827_767, 6.314557, 12.234534),
    (830_132, 830_375, 0.0, 0.067039),
    (830_841, 831_015, 0.0, 0.0),
    (831_332, 831_531, 0.197330, 0.134077),
    (832_181, 832_497, 0.0, 0.067039),
    (832_886, 833_041, 0.0, 0.033519),
)
TARGET = "EH38E2776555"
TARGET_START, TARGET_END, *TARGET_RATES = ELEMENTS[3]
PLOT_WIDTH = 800
PLOT_HEIGHT = 92
MAX_RATE = 12.5


def plot_x(position):
    return (position - START) / (END - START) * PLOT_WIDTH


def plot_lane(index, library):
    marks = []
    for start, end, *rates in ELEMENTS:
        left = plot_x(start)
        width = plot_x(min(end, END)) - left
        height = rates[index] / MAX_RATE * PLOT_HEIGHT
        if height:
            marks.append(
                f'<rect x="{left:g}" y="{PLOT_HEIGHT - height:.4f}" '
                f'width="{width:g}" height="{height:.4f}"/>'
            )
    spans = "".join(
        f'<rect x="{plot_x(start):g}" y="{PLOT_HEIGHT - 2}" '
        f'width="{plot_x(min(end, END)) - plot_x(start):g}" height="2"/>'
        for start, end, *_ in ELEMENTS
    )
    bars_id = f"home-atac-bars-{index}"
    clip_id = f"home-atac-clip-{index}"
    target_width = plot_x(TARGET_END) - plot_x(TARGET_START)
    return f"""
        <div class="home-atac-lane" aria-hidden="true">
            <span class="home-atac-library">{library}</span>
            <svg viewBox="0 0 {PLOT_WIDTH} {PLOT_HEIGHT}"
                 preserveAspectRatio="none" class="home-atac-plot home-atac-series-{index}">
                <defs>
                    <clipPath id="{clip_id}">
                        <rect data-home-atac-clip width="{PLOT_WIDTH}" height="{PLOT_HEIGHT}"/>
                    </clipPath>
                    <g id="{bars_id}">{''.join(marks)}</g>
                </defs>
                <rect class="home-atac-band" x="{plot_x(TARGET_START):g}"
                      width="{target_width:g}" height="{PLOT_HEIGHT}"/>
                <g class="home-atac-spans">{spans}</g>
                <use class="home-atac-ghost" href="#{bars_id}"/>
                <use href="#{bars_id}" clip-path="url(#{clip_id})"/>
            </svg>
        </div>"""


def render_home_atac(*, review):
    href = (
        f"/review/atac/?dataset={LIBRARIES[0]}&amp;compare={LIBRARIES[1]}"
        f"&amp;chrom=chr1&amp;start={START}&amp;end={END}&amp;element={TARGET}"
        if review else "/assays/accessibility/"
    )
    action = "Open the ATAC comparison" if review else "Browse ATAC-seq datasets"
    lanes = "".join(plot_lane(index, library) for index, library in enumerate(LIBRARIES))
    results = "".join(
        f'<div><dt>{library}</dt><dd>{rate:.2f}</dd></div>'
        for library, rate in zip(LIBRARIES, TARGET_RATES)
    )
    target_x = ((TARGET_START + TARGET_END) / 2 - START) / (END - START)
    return f"""
    <section class="home-atac" id="home-atac" aria-labelledby="home-atac-title"
             data-target="{target_x:.6f}">
        <div class="home-atac-stage">
            <div class="wrap home-atac-layout">
                <div class="home-atac-copy">
                    <p class="home-kicker">Chromatin accessibility</p>
                    <h2 id="home-atac-title">Read across a genomic locus.</h2>
                    <p>Compare two ATAC-seq libraries across nine candidate regulatory elements on human chromosome&nbsp;1.</p>
                    <a class="primary" href="{href}">{action} <span aria-hidden="true">↗</span></a>
                </div>
                <figure class="home-atac-chart" aria-labelledby="home-atac-caption">
                    <figcaption class="home-atac-caption" id="home-atac-caption">
                        <strong>ATAC-seq signal tracks</strong>
                        <span>GRCh38 · chr1:{START:,}–{END:,}</span>
                    </figcaption>
                    <div class="home-atac-tracks" aria-hidden="true">
                        {lanes}
                        <span class="home-atac-cursor"></span>
                    </div>
                    <div class="home-atac-axis" aria-hidden="true">
                        <span>{START:,}</span><span>{(START + END) // 2:,}</span><span>{END:,} bp</span>
                    </div>
                    <div class="home-atac-result">
                        <div class="home-atac-selection">
                            <strong>{TARGET}</strong>
                            <span>chr1:{TARGET_START:,}–{TARGET_END:,}</span>
                        </div>
                        <dl>{results}</dl>
                    </div>
                    <p class="home-atac-units">Fragment endpoints per million assigned cCRE insertions.
                        Both tracks use a 0–{MAX_RATE:g} scale.</p>
                </figure>
            </div>
        </div>
    </section>"""
