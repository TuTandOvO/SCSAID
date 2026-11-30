"""Read-only, paginated native ATAC matrices. Requires h5py, numpy and the source HDF5 filters."""

import argparse
from contextlib import closing
import json
import logging
import re
from pathlib import Path
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server

import h5py
import numpy as np

from sample_evidence import CELL_PAGE, PEAK_PAGE, cell_values, matrix_rows, native_axis, pinned_records, shape


ROUTE = "/api/atac/matrix"


class MatrixError(ValueError):
    def __init__(self, message, status="400 Bad Request"):
        super().__init__(message)
        self.status = status


def parse_query(query):
    if len(query) > 2200:
        raise MatrixError("Query is too long.")
    try:
        params = parse_qs(
            query, keep_blank_values=True, strict_parsing=True, max_num_fields=5, errors="strict"
        )
    except (ValueError, UnicodeError) as exc:
        raise MatrixError("Invalid matrix query.") from exc
    allowed = {"dataset", "cell_offset", "peak_offset", "cell", "peak"}
    if (
        not params
        or not params.keys() <= allowed
        or "dataset" not in params
        or any(
            len(values) != 1 or not values[0] or not values[0].isprintable() or len(values[0]) > 360
            for values in params.values()
        )
    ):
        raise MatrixError("Use one dataset and optional native cell or peak positions.")
    args = {key: values[0] for key, values in params.items()}
    for axis in ("cell", "peak"):
        key = axis + "_offset"
        if key in args:
            if axis in args or re.fullmatch(r"[0-9]{1,9}", args[key]) is None:
                raise MatrixError("Choose a native ID or nonnegative offset for each axis.")
            args[key] = int(args[key])
    return args


def position(axis, index, term):
    if term is None:
        if index >= len(axis):
            raise MatrixError("Offset exceeds the native matrix axis.")
        return index
    found = None
    for start in range(0, len(axis), 16384):
        matches = np.flatnonzero(axis[start : start + 16384] == term)
        if len(matches) > 1 or (len(matches) and found is not None):
            raise MatrixError("This ID is ambiguous in this dataset.", "409 Conflict")
        if len(matches):
            found = start + int(matches[0])
    if found is None:
        raise MatrixError("Native ID was not found in this dataset.", "404 Not Found")
    return found


def page(records, args):
    key = args["dataset"]
    if key not in records:
        raise MatrixError("Unknown ATAC dataset.", "404 Not Found")
    with h5py.File(records[key][1], "r") as h:
        cells, peaks = shape(h)
        ids, features = native_axis(h, "obs"), native_axis(h, "var")
        row = position(ids, args.get("cell_offset", 0), args.get("cell"))
        col = position(features, args.get("peak_offset", 0), args.get("peak"))
        stop_cell, stop_peak = min(cells, row + CELL_PAGE), min(peaks, col + PEAK_PAGE)
        vectors = [cell_values(h, i) for i in range(row, stop_cell)]
        return {
            "id": key,
            "cells": cells,
            "peaks": peaks,
            "cellOffset": row,
            "peakOffset": col,
            "nextCellOffset": stop_cell if stop_cell < cells else None,
            "nextPeakOffset": stop_peak if stop_peak < peaks else None,
            "cellIds": ids[row:stop_cell].tolist(),
            "rows": matrix_rows(h, range(col, stop_peak), vectors),
        }


def application(records):
    def serve(env, response):
        try:
            if env["PATH_INFO"] != ROUTE:
                raise MatrixError("Unknown endpoint.", "404 Not Found")
            if env["REQUEST_METHOD"] not in ("GET", "HEAD"):
                raise MatrixError("Read-only endpoint.", "405 Method Not Allowed")
            payload = page(records, parse_query(env.get("QUERY_STRING", "")))
            status = "200 OK"
        except MatrixError as exc:
            payload, status = {"error": str(exc)}, exc.status
        except (OSError, RuntimeError, ValueError):
            logging.exception("Native ATAC matrix read failed")
            payload, status = {"error": "Native matrix temporarily unavailable."}, "503 Service Unavailable"
        body = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        response(
            status,
            [
                ("Content-Type", "application/json; charset=utf-8"),
                ("Content-Length", str(len(body))),
                ("X-Content-Type-Options", "nosniff"),
            ],
        )
        return [] if env["REQUEST_METHOD"] == "HEAD" else [body]

    return serve


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("release", type=Path, help="manifest.tsv and data/ from unified_release_20261123_v8")
    cli.add_argument("--port", type=int, default=8795)
    args = cli.parse_args()
    records = pinned_records(args.release)
    with closing(make_server("127.0.0.1", args.port, application(records))) as server:
        print(f"{len(records)} verified ATAC matrices on 127.0.0.1:{server.server_port}", flush=True)
        server.serve_forever()
