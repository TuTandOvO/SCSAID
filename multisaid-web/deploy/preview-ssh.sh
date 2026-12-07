#!/bin/bash
set -euo pipefail
export LC_ALL=C

request=${SSH_ORIGINAL_COMMAND-}
pattern='^deploy ([0-9a-f]{40}) ([0-9a-f]{64})$'
if [[ ! $request =~ $pattern ]]; then
    printf '%s\n' 'Expected a MultiSAID preview deployment request.' >&2
    exit 64
fi

# Receive as the restricted transport user. Never hold the privileged release
# lock while waiting for the network. Only one anonymous, size-limited spool
# can be open. The privileged receiver rechecks the entire original protocol.
umask 077
exec /usr/bin/python3 -I -B - "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" 3<&0 <<'PY'
import fcntl
import hashlib
import os
import select
import subprocess
import sys
import tempfile
import time

commit, expected = sys.argv[1:]
if os.geteuid() == 0:
    raise SystemExit("Preview transport requires the restricted account")
limit = 16 * 1024 * 1024
deadline = time.monotonic() + 540
digest = hashlib.sha256()
total = 0
with open("/usr/local/libexec/multisaid-preview-ssh", "rb") as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("Another private preview transfer is active")
    with tempfile.TemporaryFile(dir="/tmp") as verified:
        verified.write(("deploy " + commit + " " + expected + "\n").encode("ascii"))
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([3], [], [], min(remaining, 45))[0]:
                raise SystemExit("Preview transfer expired before activation")
            data = os.read(3, 64 * 1024)
            if not data:
                break
            total += len(data)
            if total > limit:
                raise SystemExit("Preview exceeds the upload limit")
            digest.update(data)
            verified.write(data)
        if not total or digest.hexdigest() != expected:
            raise SystemExit("Incomplete or invalid preview archive")
        verified.seek(0)
        print("Verified incoming archive (%d bytes)" % total, flush=True)
        result = subprocess.run(
            ["/usr/bin/sudo", "-n", "/usr/local/libexec/multisaid-preview-receive"],
            stdin=verified, close_fds=True,
        )
        raise SystemExit(result.returncode)
PY
