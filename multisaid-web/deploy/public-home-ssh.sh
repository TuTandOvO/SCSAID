#!/bin/bash
set -euo pipefail
export LC_ALL=C

request=${SSH_ORIGINAL_COMMAND-}
pattern='^deploy ([0-9a-f]{40}) ([0-9a-f]{64})$'
if [[ ! $request =~ $pattern ]]; then
    printf '%s\n' 'Expected a MultiSAID public homepage deployment request.' >&2
    exit 64
fi

{
    printf 'deploy %s %s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
    /usr/bin/cat
} | /usr/bin/sudo -n /usr/local/libexec/multisaid-public-home-receive
