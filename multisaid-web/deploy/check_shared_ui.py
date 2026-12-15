"""Check every managed browser file from both builds before packaging."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
from overlay_review import MARK, NOINDEX, SOURCE, PANEL_COUNTS, SUPPLEMENT

preview = Path(sys.argv[1])
with tempfile.TemporaryDirectory() as scratch:
    public = Path(scratch) / "web"
    subprocess.run([sys.executable, str(SOURCE.parent / "build_site.py"), str(public),
                    "--public-data"], check=True)
    for source in SOURCE.rglob("*"):
        if not source.is_file():
            continue
        rel = source.relative_to(SOURCE)
        expected = source.read_bytes()
        if (public / rel).read_bytes() != expected:
            raise SystemExit(f"Public build diverged at {rel}")
        if rel == PANEL_COUNTS:
            if (preview / rel).exists():
                raise SystemExit("Unexpected standalone preview count file")
            continue
        if rel == SUPPLEMENT:
            # Check byte-for-byte equality after reversing the private data bundle.
            literal = json.dumps((public / PANEL_COUNTS).read_bytes().decode("utf-8")).encode("ascii")
            packed = b"new Response(" + literal + b")"
            request = b"await fetch('/assets/atac-panel-counts.json?v=20261216-libraries',{signal:active.signal})"
            script = (preview / rel).read_bytes()
            if script.count(packed) != 1 or script.replace(packed, request) != expected:
                raise SystemExit("Bundled counts or shared comparison logic diverged")
            continue
        if rel == Path("index.html"):
            if b'<meta name="robots" content="noindex, nofollow">' not in (preview / rel).read_bytes():
                raise SystemExit("The receiver requires noindex on the private homepage")
            expected = expected.replace(b"<head>", b"<head>" + NOINDEX, 1)
        if rel.parts[0] in {"assays", "cross-omics"} and rel.suffix == ".html":
            expected = expected.replace(b"<head>", b"<head>" + MARK, 1)
        if (preview / rel).read_bytes() != expected:
            raise SystemExit(f"Preview build diverged at {rel}")
    print("All managed interface sources match across builds.")
