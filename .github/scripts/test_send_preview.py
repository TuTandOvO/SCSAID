"""Test transport decisions without making any remote requests."""
import hashlib, os, subprocess, tempfile
from pathlib import Path

script = Path(__file__).resolve().with_name("send-preview.sh")
with tempfile.TemporaryDirectory() as tmp:
    d = Path(tmp)
    def tool(name, body):
        f = d/name
        f.write_text("#!/bin/bash\n"+body)
        f.chmod(0o700)
    tool("git", '''id=$GITHUB_SHA
if [[ $CASE == moved && -e calls ]]; then id=old; fi
printf '%s\\t%s\\n' "$id" "$GITHUB_REF"
''')
    tool("sleep", "exit 0")
    tool("transport", '''echo 1 >> calls
cat >/dev/null
case "$CASE" in
    bad) echo 'Preview deployment failed: Archive SHA-256 mismatch'; exit 1;;
    unconfirmed) exit 0;;
    retry) if [[ $(wc -l < calls) -eq 2 ]]; then echo "Deployed private preview $GITHUB_SHA"; exit 0; fi;;
    changed) echo changed >> multisaid-preview.tar.gz;;
esac
echo 'Preview deployment failed: Deployment interrupted by signal 14' >&2
exit 1
''')
    # macOS shasum lacks the GNU --strict option. Check the fixture digest in Python.
    tool("sha256sum", """python3 -c 'import hashlib,pathlib,sys;sys.exit(hashlib.sha256(pathlib.Path("multisaid-preview.tar.gz").read_bytes()).hexdigest()!=pathlib.Path("SHA256SUMS").read_text().split()[0])'""")
    for case, success, attempts in [('retry',True,2),('timeout',False,3),('bad',False,1),
                                    ('unconfirmed',False,1),('moved',False,1),('changed',False,1)]:
        (d/'calls').unlink(missing_ok=True)
        (d/'multisaid-preview.tar.gz').write_bytes(b'archive')
        (d/'SHA256SUMS').write_text(hashlib.sha256(b'archive').hexdigest()+'  multisaid-preview.tar.gz\n')
        env=dict(os.environ, PATH=tmp+':'+os.environ['PATH'], CASE=case, GITHUB_SHA='a'*40,
                 GITHUB_REF='refs/heads/multisaid-preview', GITHUB_REPOSITORY='TuTandOvO/SCSAID')
        r=subprocess.run(['bash',script,'transport'],cwd=d,env=env,capture_output=True)
        assert (r.returncode==0)==success and len((d/'calls').read_text().splitlines())==attempts,(case,r)
        print(case,'passed')
