"""Preranked enrichment of one archived, exploratory scRNA sample comparison.

The input is the full archive for one cell type. Each side is a single
sample, and the Wilcoxon scores describe cells within those samples.
"""

from collections import Counter
from hashlib import sha1, sha256
from importlib.metadata import PackageNotFoundError, version
import json
import math
from pathlib import Path
import re


GSEAPY_VERSION = "1.1.13"
MIN_RANKED_GENES = 50
MIN_SET_SIZE = 15
MAX_SET_SIZE = 500
PERMUTATIONS = 1_000
SEED = 42
SAID = re.compile(r"SAID[0-9]{3}")

# Exact registered files read back from the deployed human and mouse catalogs.
GMT_CATALOG = {
    "human": {
        "MSigDB_Hallmark_2020.gmt": "12c40cd91f9252bb8286c5b097d0798f37d986dc8cfcbf1b67667815ec5eb9a5",
        "KEGG_2021_Human.gmt": "68ef49e40047c02a1489845970f4a8ce159f689e9ccea0ff45c830b5a7b79fbe",
        "Reactome_Pathways_2024.gmt": "889fa66178647b7617e1c456f79d2792637abdffb74bec5d0833edad43688249",
        "GO_Biological_Process_2025.gmt": "2978f88264ecada586ad06b133232b6719e6edb94f20cae182f7235fde49ff33",
        "GO_Cellular_Component_2025.gmt": "6e8b363905ac0997460f491727cdbab56f979285daba9d361142e399ca295a52",
        "GO_Molecular_Function_2025.gmt": "5e8e7f1d4c302d3c858e95629288d42610aaf0218088e9fa1f30cd52201f1e8d",
    },
    "mouse": {
        "mh.all.v2026.1.Mm.symbols.gmt": "3a21be724a87dc0375955e725ca9688b87a26e7b74b62fba0c62da0967b789f7",
        "m8.all.v2026.1.Mm.symbols.gmt": "5e7b66e257ef3a18ebf87eb1ee397d6ae62d9957a2ec0249ad0e4195ddcabd35",
        "KEGG_2019_Mouse.gmt": "afdbfd0cc8134f7abff93c151c555870a45af1e1ad417f3f9614ced0027797fa",
        "m5.go.bp.v2026.1.Mm.symbols.gmt": "fd720ba92a3131a1596409f4b642a1a5950392fa51b45055b810215082e6f0c1",
        "m5.go.cc.v2026.1.Mm.symbols.gmt": "7ae6def32dcfb52a951fe340a7f17c026d838b75f816d9c100760226e3573a7e",
        "m5.go.mf.v2026.1.Mm.symbols.gmt": "8528fac3cb28b88849e7c3d9ee4f112b2b40a839f064fd5a47d92d6fb443c574",
    },
}


def comparison_job_id(said_a, said_b):
    """Reproduce the ordered sample comparison ID assigned by scSAID."""
    if (not isinstance(said_a, str) or not isinstance(said_b, str)
            or not SAID.fullmatch(said_a) or not SAID.fullmatch(said_b) or said_a == said_b):
        raise ValueError("Select two distinct sample accessions")
    return sha1(f"{said_a}|{said_b}".encode("ascii"), usedforsecurity=False).hexdigest()[:16]


def _ranking(rows, cell_type):
    if not isinstance(rows, list):
        raise ValueError("Expected an archived list of differential-expression rows")
    scores = {}
    conflicting = set()
    duplicates = unavailable = 0
    for row in rows:
        if not isinstance(row, dict) or row.get("cell_type") != cell_type:
            raise ValueError("Every archived row must belong to the selected cell type")
        gene = row.get("gene")
        if not isinstance(gene, str) or not gene or any(ch.isspace() for ch in gene):
            raise ValueError("An archived gene symbol is invalid")
        if "score" not in row:
            raise ValueError("An archived row is missing its Wilcoxon score")
        score = row["score"]
        if score is not None and type(score) not in (int, float):
            raise ValueError("An archived Wilcoxon score is not numeric")
        if score is None or not math.isfinite(score):
            unavailable += 1
            continue
        score = float(score) if score else 0.0
        if gene in scores:
            duplicates += 1
            if score != scores[gene]:
                conflicting.add(gene)
        else:
            scores[gene] = score
    for gene in conflicting:
        del scores[gene]

    # Keep the measured score intact. Exact symbol order resolves score ties.
    rank = sorted(scores.items(), key=lambda row: (-row[1], row[0]))
    counts = Counter(scores.values())
    receipt = {
        "archive_rows": len(rows),
        "ranked_genes": len(rank),
        "nonfinite_or_missing_scores": unavailable,
        "duplicate_finite_rows": duplicates,
        "conflicting_symbols_excluded": len(conflicting),
        "tied_score_genes": sum(count for count in counts.values() if count > 1),
        "zero_score_genes": counts[0.0],
        "rank_sha256": sha256(
            json.dumps(rank, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        ).hexdigest(),
    }
    return rank, receipt


def _pinned_gmt(root, species, filename):
    if not isinstance(filename, str) or filename not in GMT_CATALOG[species]:
        raise ValueError("Select a registered GMT library for the comparison species")
    root = Path(root).resolve(strict=True)
    source = (root / filename).resolve(strict=True)
    if not source.is_relative_to(root) or not source.is_file():
        raise RuntimeError("The registered GMT must resolve inside the library directory")
    data = source.read_bytes()
    digest = sha256(data).hexdigest()
    if digest != GMT_CATALOG[species][filename]:
        raise RuntimeError("The registered GMT does not match its pinned checksum")

    terms = {}
    for line in data.decode("utf-8").splitlines():
        if not line:
            continue
        term, *fields = line.split("\t")
        if not term or len(fields) < 2 or term in terms:
            raise RuntimeError("The registered GMT contains an invalid or repeated term")
        terms[term] = set(fields[1:]) - {""}
    if not terms:
        raise RuntimeError("The registered GMT contains no gene sets")
    return terms, digest


def _eligible_terms(terms, rank):
    genes = dict(rank)
    eligible = {}
    for term, members in terms.items():
        overlap = members & genes.keys()
        if (MIN_SET_SIZE <= len(overlap) <= MAX_SET_SIZE and len(overlap) < len(genes)
                and any(genes[gene] != 0.0 for gene in overlap)):
            eligible[term] = sorted(overlap)
    return eligible


def _run_prerank(ranking, gene_sets):
    try:
        engine_version = version("gseapy")
    except PackageNotFoundError as error:
        raise RuntimeError(f"GSEApy {GSEAPY_VERSION} is required") from error
    if engine_version != GSEAPY_VERSION:
        raise RuntimeError(f"GSEApy {GSEAPY_VERSION} is required")

    from gseapy.gsea import Prerank
    import numpy as np
    import pandas as pd

    class CompactPrerank(Prerank):
        def to_df(self, gsea_summary, gmt, rank_metric, indices=None):
            # Prerank.run has computed the joint FDR already. Keep the summary
            # and leading edge without retaining each term's full score curve.
            self.compact_rows = []
            for summary in gsea_summary:
                curve = np.array(summary.run_es)
                leading = []
                if len(curve) > 1:
                    if summary.es >= 0:
                        peak = curve.argmax()
                        leading = [hit for hit in summary.hits if hit <= peak]
                    else:
                        trough = curve.argmin()
                        leading = [hit for hit in summary.hits if hit >= trough]
                        leading.reverse()
                self.compact_rows.append({
                    "Term": summary.term, "ES": summary.es, "NES": summary.nes,
                    "NOM p-val": summary.pval, "FDR q-val": summary.fdr,
                    "Lead_genes": ";".join(str(gene) for gene in rank_metric.index[leading]),
                })

    result = CompactPrerank(
        rnk=pd.DataFrame(ranking, columns=["gene", "score"]), gene_sets=gene_sets,
        min_size=MIN_SET_SIZE, max_size=MAX_SET_SIZE, permutation_num=PERMUTATIONS,
        weight=1.0, ascending=None, no_plot=True, outdir=None, seed=SEED, threads=1,
    )
    result.run()
    if list(result.ranking.items()) != ranking:
        raise RuntimeError("GSEApy changed the verified gene ranking")
    return result.compact_rows


def _fit(rank, eligible):
    # The engine can infer uppercase symbols. Use private identifiers on both
    # inputs to preserve the exact, species-specific matches selected above.
    symbols = {f"G{index:06d}": symbol for index, (symbol, _) in enumerate(rank)}
    codes = {symbol: code for code, symbol in symbols.items()}
    ranking = [(codes[symbol], score) for symbol, score in rank]
    gene_sets = {term: [codes[symbol] for symbol in genes] for term, genes in eligible.items()}

    rows = {}
    for result in _run_prerank(ranking, gene_sets):
        try:
            term = result["Term"]
            es, nes = float(result["ES"]), float(result["NES"])
            pval, fdr = float(result["NOM p-val"]), float(result["FDR q-val"])
            leading = [symbols[code] for code in result["Lead_genes"].split(";") if code]
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            raise RuntimeError("GSEApy returned an invalid result row") from error
        if (not isinstance(term, str) or term not in eligible or term in rows
                or not math.isfinite(es) or not math.isfinite(nes)
                or not 0 <= pval <= 1 or not 0 <= fdr <= 1 or not set(leading) <= set(eligible[term])):
            raise RuntimeError("GSEApy returned a result outside the tested universe")
        rows[term] = dict(term=term, es=es, nes=nes, pval=pval, fdr=fdr,
                          leading=leading, size=len(eligible[term]))
    if rows.keys() != eligible.keys():
        raise RuntimeError("GSEApy did not return every tested gene set")
    return sorted(rows.values(), key=lambda row: (-abs(row["nes"]), row["term"]))


def run_details_gsea(rows, *, said_a, said_b, species_a, species_b, job_id, cell_type, gmt_file, gmt_dir):
    """Analyze archived scores for an ordered pair and a registered library."""
    if job_id != comparison_job_id(said_a, said_b):
        raise ValueError("The archive job does not identify the ordered sample pair")
    if species_a not in ("human", "mouse") or species_a != species_b:
        raise ValueError("The selected samples must have the same supported species")
    if not isinstance(cell_type, str) or not cell_type.strip():
        raise ValueError("Select one archived cell type")

    rank, counts = _ranking(rows, cell_type)
    terms, gmt_sha256 = _pinned_gmt(gmt_dir, species_a, gmt_file)
    eligible = _eligible_terms(terms, rank) if len(rank) >= MIN_RANKED_GENES else {}
    provenance = {
        "scope": "exploratory",
        "design": "One archived sample per side. Wilcoxon scores compare cells within the selected samples.",
        "samples_per_side": {"A": 1, "B": 1},
        "said_a": said_a,
        "said_b": said_b,
        "species": species_a,
        "source_job_id": job_id,
        "cell_type": cell_type,
        "positive_nes_side": "A",
        "rank_metric": "Archived signed Wilcoxon score",
        "tie_order": "Exact gene symbol in ascending order",
        "gene_matching": "Case-sensitive exact gene symbols",
        "duplicate_policy": "Collapse identical scores and exclude symbols with conflicting scores",
        "ranking": counts,
        "gmt": {"file": gmt_file, "sha256": gmt_sha256, "terms": len(terms)},
        "tested_terms": len(eligible),
        "method": {"engine": "GSEApy prerank", "version": GSEAPY_VERSION, "seed": SEED,
                   "permutations": PERMUTATIONS, "weight": 1, "min_ranked_genes": MIN_RANKED_GENES,
                   "min_set_size": MIN_SET_SIZE,
                   "max_set_size": MAX_SET_SIZE},
    }
    if not eligible:
        reason = "too_few_ranked_genes" if len(rank) < MIN_RANKED_GENES else "no_informative_gene_sets"
        return dict(status="insufficient_overlap", reason=reason, rows=[], provenance=provenance)
    return dict(status="completed", rows=_fit(rank, eligible), provenance=provenance)
