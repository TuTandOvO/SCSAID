"""Install one reviewed interface. Only the private build advertises review access."""
from pathlib import Path
import json
import re
import sys

SOURCE = Path(__file__).resolve().parents[1] / "shared_web"
MARK = b'\n    <meta name="multisaid-internal" content="enabled">'
NOINDEX = b'\n    <meta name="robots" content="noindex, nofollow">'
EXTENSIONS = {".css", ".js", ".html", ".svg", ".ttf", ".woff2", ".webp"}

PANEL_COUNTS = Path("assets/atac-panel-counts.json")
SUPPLEMENT = Path("assets/assay-supplement.js")


def bundle_preview_counts(data):
    # The private receiver only accepts a fixed set of separate JSON files.
    # Bundle the static response as data, retaining the browser digest check.
    request = b"await fetch('/assets/atac-panel-counts.json?v=20261216-libraries',{signal:active.signal})"
    if data.count(request) != 1:
        raise ValueError("Expected one panel count request")
    raw = (SOURCE / PANEL_COUNTS).read_bytes()
    if len(raw) > 128 * 1024 or not isinstance(json.loads(raw), dict):
        raise ValueError("Unexpected panel payload")
    literal = json.dumps(raw.decode("utf-8"), ensure_ascii=True).encode("ascii")
    return data.replace(request, b"new Response(" + literal + b")")


def install(output, *, private):
    output = Path(output).resolve()
    count = 0
    for src in sorted(SOURCE.rglob("*")):
        if src.is_symlink():
            raise ValueError("Linked UI source")
        if src.is_dir():
            continue
        rel = src.relative_to(SOURCE)
        panel_counts = rel == PANEL_COUNTS
        fractions = re.fullmatch(r"assets/spatial-fractions-GSM[0-9]{7}-[0-9a-f]{12}\.txt", rel.as_posix())
        allowed = src.suffix in EXTENSIONS or panel_counts or fractions or rel == Path("assets/spatial-area-probes.txt")
        if not src.is_file() or not allowed or src.stat().st_size > 8 * 1024**2:
            raise ValueError(f"Unexpected UI asset {rel}")
        if private and panel_counts:
            continue
        dest = output / rel
        if dest.resolve() != dest:
            raise ValueError(f"Linked destination {rel}")
        data = src.read_bytes()
        if private and rel == SUPPLEMENT:
            data = bundle_preview_counts(data)
        if src.suffix == ".html":
            if b'name="multisaid-internal"' in data:
                raise ValueError(f"Access settings belong outside the shared page {rel}")
            if private and rel == Path("index.html"):
                if data.count(b"<head>") != 1 or b'name="robots"' in data:
                    raise ValueError("Expected a shared homepage without a robots override")
                data = data.replace(b"<head>", b"<head>" + NOINDEX, 1)
            if private and rel.parts[0] in {"assays", "cross-omics"}:
                if data.count(b"<head>") != 1:
                    raise ValueError(f"Missing unique head in {rel}")
                data = data.replace(b"<head>", b"<head>" + MARK, 1)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        count += 1
    for src in SOURCE.rglob("*.html"):
        page = output / src.relative_to(SOURCE)
        for asset in re.findall(rb'(?:src|href)="/(assets/[^"?#]+)', page.read_bytes()):
            target = output / asset.decode()
            if not target.is_file() or not target.resolve().is_relative_to(output):
                raise ValueError(f"Missing dependency {target} in {src.name}")
    print(f"Installed {count} shared UI files")

if __name__ == "__main__":
    install(sys.argv[1], private=True)
