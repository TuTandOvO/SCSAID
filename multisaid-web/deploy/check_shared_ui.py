"""Check every managed browser file from both builds before packaging."""
from pathlib import Path
import subprocess
import sys
import tempfile
from overlay_review import MARK, NOINDEX, SOURCE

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
        if rel == Path("index.html"):
            if b'<meta name="robots" content="noindex, nofollow">' not in (preview / rel).read_bytes():
                raise SystemExit("The receiver requires noindex on the private homepage")
            expected = expected.replace(b"<head>", b"<head>" + NOINDEX, 1)
        if rel.parts[0] in {"assays", "cross-omics"} and rel.suffix == ".html":
            expected = expected.replace(b"<head>", b"<head>" + MARK, 1)
        if (preview / rel).read_bytes() != expected:
            raise SystemExit(f"Preview build diverged at {rel}")
    print("All managed interface sources match across builds.")
