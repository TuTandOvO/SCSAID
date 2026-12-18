#!/bin/bash
set -euo pipefail
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
cd "$(dirname "$0")"
base="$(cd ../.. && pwd)"
exec "$HOME/miniconda3/envs/skindb-multimodal/bin/python3" -Bu rebuild.py "$base" "$@"
