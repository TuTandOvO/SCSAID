"""Score scRNA cell-group profiles without imputing absent GSEApy estimates."""

import argparse
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from math import isfinite
from pathlib import Path
import re
from threading import BoundedSemaphore
from urllib.parse import parse_qsl


METHOD_METRIC = {"ssgsea": "NES", "gsva": "ES"}
GROUP_FIELDS = ("Fine_Map", "Gross_Map")
MAX_FORM_BYTES = 8 * 1024 * 1024
GENE_BLOCK = 512
ROUTE = "/group-score"


class ScoreInputError(ValueError):
    """A request cannot be scored using the admitted data or input format."""


def form_fields(body):
    try:
        return parse_qsl(body.decode("utf-8"), keep_blank_values=True, encoding="utf-8", errors="strict",
                         max_num_fields=16)
    except (ValueError, UnicodeError) as error:
        raise ScoreInputError("Send the gene scoring inputs as a UTF-8 form.") from error


def profile_requested(body):
    return any(key == "method" and value in METHOD_METRIC for key, value in form_fields(body))


def parse_score_request(body):
    fields = form_fields(body)
    form = dict(fields)
    if len(form) != len(fields) or set(form) - {"said", "genes", "method", "group_by"}:
        raise ScoreInputError("Choose one dataset, one method, one annotation level, and a gene list.")
    said = form.get("said", "")
    method = form.get("method")
    group_by = form.get("group_by") or GROUP_FIELDS[0]
    genes = [gene.strip() for gene in form.get("genes", "").split(",") if gene.strip()]
    if not re.fullmatch(r"SAID[0-9]{3}", said):
        raise ScoreInputError("Choose a public scRNA-seq dataset.")
    if method not in METHOD_METRIC or group_by not in GROUP_FIELDS:
        raise ScoreInputError("Choose ssGSEA or GSVA and the Fine_Map or Gross_Map annotation.")
    if len(genes) < 2:
        raise ScoreInputError("Enter at least two comma-separated genes.")
    return said, method, group_by, list(dict.fromkeys(genes))


def resolve_dataset(registry, root, said):
    item = registry.get(said, {})
    gse, gsm = item.get("GSE", ""), item.get("GSM", "")
    if not re.fullmatch(r"GSE[0-9]+", gse) or not re.fullmatch(r"GSM[0-9]+", gsm):
        raise ScoreInputError("The selected public dataset is unavailable.")
    root = root.resolve()
    preferred = "mouse" if "/mouse/" in item.get("csv_path", "") else "human"
    for species in dict.fromkeys((preferred, "human", "mouse")):
        path = root / species / gse / gsm / f"{gse}_{gsm}.h5ad"
        if path.is_file() and path.resolve().is_relative_to(root):
            return path, species
    raise ScoreInputError("The selected public dataset has no expression matrix available.")


def resolve_genes(requested, names, orthologs):
    found, missing = [], []
    for gene in requested:
        candidates = (gene,) if orthologs is None else (gene, gene.upper(), gene.capitalize(), orthologs.get(gene.upper()))
        match = next((candidate for candidate in candidates if candidate in names), None)
        if match is None:
            missing.append(gene)
        elif match not in found:
            found.append(match)
    if not found:
        raise ScoreInputError("None of the requested genes were found in this dataset.")
    return found, missing


def mean_profiles(adata, group_by):
    import numpy as np
    import pandas as pd
    from scipy.sparse import issparse

    if group_by not in adata.obs:
        group_by = next((field for field in GROUP_FIELDS if field in adata.obs), None)
    if group_by is None:
        raise ScoreInputError("This dataset has no supported cell-type annotation.")
    labels = adata.obs[group_by].astype(str)
    counts = labels.value_counts()
    labels = labels.to_numpy()
    # Keep the legacy mean calculation and precision while bounding the dense input to one gene block.
    profiles, groups = {}, {}
    for i, (label, count) in enumerate(counts.items()):
        if not count:
            continue
        key = f"profile_{i}"
        selected = np.flatnonzero(labels == label)
        expression = adata.X[selected, :]
        blocks = []
        for start in range(0, adata.n_vars, GENE_BLOCK):
            block = expression[:, start:start + GENE_BLOCK]
            if issparse(block):
                block = block.toarray()
            blocks.append(block.mean(axis=0))
        profiles[key] = np.concatenate(blocks)
        groups[key] = (label, int(count))
    if not groups:
        raise ScoreInputError("The selected annotation has no cells to score.")
    return pd.DataFrame(profiles, index=adata.var_names), groups, group_by


def scores_by_group(results, groups, metric):
    scores = {}
    for key, term, raw_score in results[["Name", "Term", metric]].itertuples(index=False, name=None):
        if term != "GeneSet" or key not in groups or key in scores:
            raise RuntimeError("The gene-set scoring engine returned an unexpected result identity")
        value = float("nan") if raw_score is None else float(raw_score)
        scores[key] = value if isfinite(value) else None
    output = []
    for key, (label, count) in groups.items():
        score = scores.get(key)
        output.append({"group": label, "n_cells": count, "score": score,
                       "status": "unscored" if score is None else "scored"})
    return sorted(output, key=lambda row: (row["score"] is None, -(row["score"] or 0)))


def analysis_response(genes, missing, group_by, method, group_scores):
    # Older consumers can still read the rounded compatibility fields. Missing values stay explicit there too.
    violin_data = {}
    for row in group_scores:
        value = None if row["score"] is None else round(row["score"], 5)
        count = row["n_cells"]
        violin_data[row["group"]] = {"values": [] if value is None else [value] * count,
                                     "mean": value, "median": value, "n_cells": count}
    return {"genes_found": genes, "genes_not_found": missing, "group_by": group_by, "method": method,
            "score_unit": "cell-group mean profile", "score_metric": METHOD_METRIC[method],
            "group_scores": group_scores, "cell_types": list(violin_data), "violin_data": violin_data}


class GroupScorer:
    def __init__(self, root, registry, orthologs):
        self.root, self.registry, self.orthologs = root, registry, orthologs

    def run(self, said, method, group_by, requested):
        from anndata import read_h5ad
        import gseapy

        path, species = resolve_dataset(self.registry, self.root, said)
        adata = read_h5ad(path)
        genes, missing = resolve_genes(requested, adata.var_names, self.orthologs if species == "mouse" else None)
        profiles, groups, group_by = mean_profiles(adata, group_by)
        run = gseapy.ssgsea if method == "ssgsea" else gseapy.gsva
        result = run(data=profiles, gene_sets={"GeneSet": genes}, outdir=None, no_plot=True, threads=1, min_size=1)
        scores = scores_by_group(result.res2d, groups, METHOD_METRIC[method])
        return analysis_response(genes, missing, group_by, method, scores)


class GroupScoreHandler(BaseHTTPRequestHandler):
    slot = BoundedSemaphore(1)

    def __init__(self, *args, scorer, **kwargs):
        self.scorer = scorer
        super().__init__(*args, **kwargs)

    def reply(self, status, data):
        payload = json.dumps(data, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        if status == 429:
            self.send_header("Retry-After", "5")
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        if self.path != ROUTE:
            return self.reply(404, {"error": "The scoring route is unavailable."})
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,8}", length) or not 0 < int(length) <= MAX_FORM_BYTES:
            return self.reply(413, {"error": "The scoring form is missing or too large."})
        if self.headers.get_content_type() != "application/x-www-form-urlencoded":
            return self.reply(415, {"error": "Send the gene scoring inputs as a form."})
        if not self.slot.acquire(blocking=False):
            return self.reply(429, {"error": "The group scoring worker is busy. Try again shortly."})
        try:
            self.connection.settimeout(15)
            body = self.rfile.read(int(length))
            if len(body) != int(length):
                raise ScoreInputError("The scoring form ended before its declared length.")
            result = self.scorer.run(*parse_score_request(body))
        except ScoreInputError as error:
            return self.reply(200, {"error": str(error)})
        except Exception as error:
            self.log_error("Group scoring failed (%s)", type(error).__name__)
            return self.reply(503, {"error": "A group score could not be computed for this selection."})
        finally:
            self.slot.release()
        self.reply(200, result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--registry", type=Path, required=True)
    parser.add_argument("--orthologs", type=Path, required=True)
    options = parser.parse_args()
    registry = json.loads(options.registry.read_text())
    genes = json.loads(options.orthologs.read_text())
    scorer = GroupScorer(options.data, registry, {human: mouse for mouse, human in genes.items()})
    handler = partial(GroupScoreHandler, scorer=scorer)
    ThreadingHTTPServer(("127.0.0.1", options.port), handler).serve_forever()


if __name__ == "__main__":
    main()
