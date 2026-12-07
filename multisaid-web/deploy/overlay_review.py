"""Apply reviewed public UI sources to the private build. No data is bundled."""
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1]).resolve()
for source in (root / "public_overrides/assays/spatial", root / "preview_overrides"):
    for file in sorted(source.rglob("*")):
        if file.is_symlink():
            raise ValueError("No symlinks allowed")
        if not file.is_file():
            continue
        relative = file.relative_to(root / "public_overrides" if source.name == "spatial" else source)
        if file.suffix not in {".css", ".js", ".html", ".svg", ".ttf", ".woff2", ".webp"}:
            raise ValueError(f"Unexpected review file {relative}")
        dest = output / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(file.read_bytes())

for file in [*(output / "assays").rglob("*.html"), *(output / "cross-omics").rglob("*.html")]:
    html = file.read_text(encoding="utf-8")
    if "<head>" not in html:
        raise ValueError(f"Missing HTML head in {file}")
    file.write_text(html.replace("<head>", '<head>\n    <meta name="multisaid-internal" content="enabled">', 1),encoding="utf-8")
