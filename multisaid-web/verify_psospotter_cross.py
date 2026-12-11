#!/usr/bin/env python3
"""Exercise both cross-species directions with independent synthetic inputs."""

import argparse
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

import anndata
import numpy as np
import pandas as pd


GENES = {
    "human": ["KRT14", "COL1A1", "ACTA2", "PECAM1", "CD3E", "VIM"],
    "mouse": ["Krt14", "Col1a1", "Acta2", "Pecam1", "Cd3e", "Vim"],
}


def verify(worker, orthologs=None):
    sys.path.insert(0, str(worker.resolve(strict=True)))
    import runner
    from psospotter import pipeline, psospotter_config
    from psospotter.simulate import simulate_data

    with TemporaryDirectory(prefix="psospotter-cross-qa-") as temporary:
        root = Path(temporary)
        samples = {}
        paths = {}
        for species, seed in (("human", 43), ("mouse", 91)):
            data = simulate_data(n_cells=240, n_genes=len(GENES[species]), n_groups=8,
                                 signal_genes=3, species=species, seed=seed)
            obs = data["obs"].copy()
            obs.index = [f"fixture_{species}_{index}" for index in range(len(obs))]
            counts = data["X"].astype("int32")
            sample = anndata.AnnData(X=counts, obs=obs, var=pd.DataFrame(index=GENES[species]),
                                     layers={"counts": counts.copy()})
            path = root / f"fixture_{species}.h5ad"
            sample.write_h5ad(path, compression="gzip")
            samples[species], paths[species] = sample, str(path)
        if orthologs is None:
            orthologs = root / "fixture_orthologs.tsv"
            pd.DataFrame({"human_gene": GENES["human"], "mouse_gene": GENES["mouse"],
                          "orthology_type": "ortholog_one2one"}).to_csv(orthologs, sep="\t", index=False)
        orthologs = orthologs.resolve(strict=True)

        changed_order = False
        for train, test in (("human", "mouse"), ("mouse", "human")):
            request = {"mode": "cross", "species": train, "panel_k": 3, "target_total": 1000,
                       "cross": {"trainSpecies": train, "testSpecies": test, "train_h5ad": paths[train],
                                 "test_h5ad": paths[test], "genes": GENES["human"], "ortholog_tsv": str(orthologs)}}
            observed_fit = {}
            original_fit = pipeline._fit_eval_panel
            original_selection = pipeline._stability_selection

            def inspect_fit(features, ages, sex, labels, train_indices, test_indices, panel_columns, config):
                fitted = original_fit(features, ages, sex, labels, train_indices, test_indices, panel_columns, config)
                observed_fit.update(features=features[:, panel_columns], columns=panel_columns, model=fitted["model"])
                return fitted

            def rank_in_reverse_native_order(*args, **kwargs):
                selection = original_selection(*args, **kwargs).set_index("gene")
                return selection.loc[kwargs["gene_names"][::-1]].reset_index()

            # Exercise an order change independently of numerical ties in the installed solver.
            with patch.object(pipeline, "_fit_eval_panel", inspect_fit), patch.object(
                pipeline, "_stability_selection", rank_in_reverse_native_order
            ):
                payload = runner.run_cross(request)
            result = payload["result"]
            assert payload["status"] == "succeeded" and payload["mode"] == "cross"
            assert payload["input"]["train_species"] == train and payload["input"]["test_species"] == test
            panel = result["panel"]
            assert len(panel) == 3
            equivalents = dict(zip(GENES[train], GENES[test]))
            assert all(equivalents[pair["train_gene"]] == pair["test_gene"] for pair in panel)
            mean, std = (np.asarray(result["moments"][key]) for key in ("mean", "std"))
            for species, field in ((train, "train_gene"), (test, "test_gene")):
                config = psospotter_config(species, mode="cross")
                adata = samples[species]
                prepared = pipeline._prepare_species(adata.layers["counts"], adata.obs, adata.var_names.to_numpy(), config)
                task = pipeline._build_task(prepared, config)
                assert len(task["y"]) == adata.n_obs and set(task["y"]) == {0, 1}
                positions = {gene: index for index, gene in enumerate(prepared["var_names"])}
                columns = [positions[pair[field]] for pair in panel]
                named_features = pipeline._zscore_features(task["X_task"][:, columns], mean, std, config.z_clip)
                if species == train:
                    np.testing.assert_allclose(named_features, observed_fit["features"], rtol=1e-6, atol=1e-6)
                else:
                    ages, sex = pipeline._build_covariates(task["age_bin"], task["sex"], config.age_bin_cols)
                    external = np.column_stack((named_features, ages, sex)).astype(np.float32)
                    probability = observed_fit["model"].predict_proba(external)[:, 1]
                    np.testing.assert_allclose(probability, result["external"]["proba"], rtol=1e-6, atol=1e-6)
                    assert np.isfinite(result["external"]["auc"])
            changed_order |= bool(np.any(np.diff(observed_fit["columns"]) < 0))
            print(f"{train} to {test}: three mapped features, both external classes, and 240 predictions verified")
        assert changed_order, "The fixture must exercise a panel ranking different from native column order"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("worker", type=Path, help="Isolated worker built by prepare-psospotter-worker.py")
    parser.add_argument("--orthologs", type=Path, help="Pinned full ortholog table to use instead of the fixture table")
    arguments = parser.parse_args()
    verify(arguments.worker, arguments.orthologs)
