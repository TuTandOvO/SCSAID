#!/usr/bin/env bash
# Only the receiver's pre-activation upload alarm is safe to retry. An unknown
# SSH failure could have happened during activation, so surface it immediately.
set -euo pipefail
: "${GITHUB_SHA:?}" "${GITHUB_REF:?}" "${GITHUB_REPOSITORY:?}"
[[ "$GITHUB_REPOSITORY" == TuTandOvO/SCSAID && "$GITHUB_REF" == refs/heads/multisaid-preview ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
log=$(mktemp)
trap 'rm -f -- "$log"' EXIT
for attempt in 1 2 3; do
    ref=$(git ls-remote --exit-code https://github.com/TuTandOvO/SCSAID "$GITHUB_REF")
    [[ "$ref" == "$GITHUB_SHA"$'\t'"$GITHUB_REF" ]] || { echo "Branch moved. Refusing stale deployment." >&2; exit 1; }
    sha256sum --check --strict SHA256SUMS
    read -r digest file < SHA256SUMS
    [[ "$digest" =~ ^[0-9a-f]{64}$ && "$file" == multisaid-preview.tar.gz ]]
    echo "Preview upload $attempt of 3 ($GITHUB_SHA, $(wc -c < "$file") bytes)"
    if "$@" "deploy $GITHUB_SHA $digest" < "$file" > "$log" 2>&1; then
        cat "$log"
        grep -Fxq "Deployed private preview $GITHUB_SHA" "$log" || { echo "Missing deployment receipt." >&2; exit 1; }
        exit 0
    else
        rc=$?
    fi
    cat "$log" >&2
    if [[ $attempt == 3 ]] || ! grep -Fxq 'Preview deployment failed: Deployment interrupted by signal 14' "$log"; then
        exit "$rc"
    fi
    echo "Receiver upload timed out before activation. Rechecking the branch and full archive before retry."
    sleep "$((attempt * 5))"
done
