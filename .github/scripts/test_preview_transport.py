"""Exercise the real transfer wrapper with an isolated, unprivileged receipt sink."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import time

source = Path(__file__).resolve().parents[2] / "multisaid-web/deploy/preview-ssh.sh"
commit = "b" * 40
body = b"test archive bytes"
request = "deploy " + commit + " " + hashlib.sha256(body).hexdigest()

with tempfile.TemporaryDirectory() as tmp:
    d = Path(tmp)
    wrapper, receipt, sink = (d / n for n in ("wrapper", "received", "sink"))
    sink.write_text("#!/bin/sh\ncat > received\n")
    sink.chmod(0o700)
    # Keep the production command parser, stream handling, digest and lock.
    # Redirect the privileged subprocess to a local file and shrink test budgets.
    code = source.read_text()
    for old, new in [
        ('"/usr/local/libexec/multisaid-preview-ssh"', repr(str(wrapper))),
        ('["/usr/bin/sudo", "-n", "/usr/local/libexec/multisaid-preview-receive"]', repr([str(sink)])),
        ("16 * 1024 * 1024", "64"),
        ("min(remaining, 45)", "min(remaining, 1)"),
    ]:
        assert code.count(old) == 1
        code = code.replace(old, new)
    wrapper.write_text(code)

    def start(cmd=request):
        return subprocess.Popen(["bash", wrapper], cwd=d, stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=dict(os.environ, SSH_ORIGINAL_COMMAND=cmd))

    def reject(cmd, data, expected):
        p = start(cmd)
        msg = p.communicate(data, timeout=6)[0]
        assert p.returncode and expected in msg and not receipt.exists(), msg

    reject(request + " extra", body, b"Expected a MultiSAID")
    reject(request, b"", b"Incomplete or invalid")
    reject(request, body[:-1], b"Incomplete or invalid")
    reject(request, b"x" * 65, b"exceeds the upload limit")
    p = start()
    p.stdin.write(b"x")
    p.stdin.flush()
    msg = p.stdout.readline()
    assert p.wait(timeout=5) != 0 and b"expired before activation" in msg and not receipt.exists(), msg

    p = start()
    for i in range(0, len(body), 3):
        p.stdin.write(body[i:i+3])
        p.stdin.flush()
        time.sleep(.22)
        assert not receipt.exists()
        if i == 6:
            reject(request, body, b"Another private preview transfer")
    msg = p.communicate(timeout=6)[0]
    assert not p.returncode and b"Verified incoming archive" in msg, msg
    assert receipt.read_bytes() == request.encode() + b"\n" + body
    print("Preview transfer checks passed")
