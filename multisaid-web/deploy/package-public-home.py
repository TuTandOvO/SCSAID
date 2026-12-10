#!/usr/bin/env python3
"""Build a deterministic, homepage-only overlay from a scoped public build."""

import argparse
from dataclasses import dataclass
import gzip
from hashlib import sha256
from html import unescape
from html.parser import HTMLParser
from io import BytesIO
import json
import os
from pathlib import Path
import re
import stat
import tarfile
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit


HOME = "index.html"
RELEASES = "releases/index.html"
STYLES = frozenset(f"assets/{name}.css" for name in (
    "home", "home-atac", "home-discovery", "home-evidence", "home-omics",
))
SCRIPTS = frozenset(f"assets/{name}.js" for name in ("home", "home-atac", "home-discovery"))
DIRECTIVES = STYLES | SCRIPTS
RETIRED_DIRECTIVES = {"assets/home-tour.css"}
ASSETS = DIRECTIVES | {
    "assets/home-omics.png",
    "assets/home-epidermal-signaling.webp",
    "assets/home-skin-cutaway.webp",
    "assets/home-ssc1-histology.webp",
    "assets/home-ssc1-krt14.webp",
}
RELEASE_ANCHORS = {
    "Scientific evidence": "scientific-evidence",
    "Downloads": "programmatic-access",
    "Cell type annotations": "cell-annotations",
}
HOME_REFERENCE = re.compile(r"/(assets/home(?:-[a-z0-9-]+)?\.(?:css|js|webp|png|jpe?g|avif|svg))\b")
COMMIT = re.compile(r"[0-9a-f]{40}")
VERSION = re.compile(r"v=[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
FILE_LIMIT = 8 * 1024 * 1024


@dataclass(frozen=True)
class Tag:
    name: str
    attrs: dict | None
    start: int
    end: int


class Page(HTMLParser):
    """Index source offsets for surgical edits without reserializing HTML."""

    def __init__(self, data, description):
        super().__init__(convert_charrefs=True)
        self.source = data.decode("utf-8")
        self.description = description
        self.lines = [0, *(match.end() for match in re.finditer("\n", self.source))]
        self.tags = []
        self.feed(self.source)
        self.close()
        bodies = [tag for tag in self.tags if tag.name == "body" and tag.attrs is not None]
        if len(bodies) != 1 or bodies[0].attrs.get("data-release") != "public-data":
            raise ValueError(f"{description}: expected one public-data body")

    def source_offset(self):
        line, column = self.getpos()
        return self.lines[line - 1] + column

    def handle_starttag(self, name, attrs):
        start = self.source_offset()
        self.tags.append(Tag(name, dict(attrs), start, start + len(self.get_starttag_text())))

    def handle_startendtag(self, name, attrs):
        self.handle_starttag(name, attrs)

    def handle_endtag(self, name):
        start = self.source_offset()
        self.tags.append(Tag(name, None, start, self.source.index(">", start) + 1))

    def bounds(self, name):
        matches = [tag for tag in self.tags if tag.name == name]
        if (len(matches) != 2 or matches[0].attrs is None or matches[1].attrs is not None
                or (name == "main" and matches[0].attrs.get("id") != "main")):
            raise ValueError(f"{self.description}: expected one <{name}> block")
        return tuple(matches)


def read_regular(path):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= FILE_LIMIT:
            raise ValueError(f"Expected a nonempty regular file of at most {FILE_LIMIT} bytes: {path}")
        data = stream.read(FILE_LIMIT + 1)
        if len(data) != info.st_size:
            raise ValueError(f"File changed while packaging: {path}")
        return data


def read_build_file(root, relative):
    path = root / relative
    if path.resolve(strict=True) != path:
        raise ValueError(f"Generated build path cannot contain symbolic links: {relative}")
    return read_regular(path)


def apply_edits(source, edits):
    for start, end, replacement in sorted(edits, reverse=True):
        source = source[:start] + replacement + source[end:]
    return source


def home_directives(page, *, candidate):
    head, end = page.bounds("head")
    found = {}
    for index, tag in enumerate(page.tags):
        if tag.attrs is None or not head.end <= tag.start < end.start:
            continue
        if tag.name == "link" and tag.attrs.get("rel") == "stylesheet":
            url = tag.attrs.get("href")
        elif tag.name == "script":
            url = tag.attrs.get("src")
        else:
            continue
        if not url:
            continue
        base = urlsplit(url)
        if base.scheme or base.netloc or not base.path.startswith("/assets/"):
            continue
        path = base.path[1:]
        if path not in DIRECTIVES | RETIRED_DIRECTIVES:
            if HOME_REFERENCE.fullmatch(base.path):
                raise ValueError(f"{page.description}: unrecognized home directive {path}")
            continue
        if path in found:
            raise ValueError(f"{page.description}: duplicate home directive {path}")
        if candidate and (path in RETIRED_DIRECTIVES or base.fragment or not VERSION.fullmatch(base.query)):
            raise ValueError(f"{page.description}: invalid candidate home asset version or path for {path}")

        finish = tag.end
        if path in SCRIPTS:
            closing = page.tags[index + 1]
            if (tag.name != "script" or "defer" not in tag.attrs
                    or closing.name != "script" or closing.attrs is not None or closing.end > end.start
                    or page.source[finish:closing.start].strip()):
                raise ValueError(f"{page.description}: expected an empty deferred script tag for {path}")
            finish = closing.end
        elif tag.name != "link":
            raise ValueError(f"{page.description}: expected a stylesheet tag for {path}")
        found[path] = tag.start, finish

    if candidate and found.keys() != DIRECTIVES:
        raise ValueError(f"{page.description}: missing home directives: {', '.join(sorted(DIRECTIVES - found.keys()))}")
    return list(found.values())


def overlay_home(live, candidate):
    live_open, live_close = live.bounds("main")
    new_open, new_close = candidate.bounds("main")
    new_main = candidate.source[new_open.start:new_close.end]
    validate_home_references(new_main)
    directives = "\n    ".join(candidate.source[start:end] for start, end in home_directives(candidate, candidate=True))
    old_directives = home_directives(live, candidate=False)

    edits = [(live_open.start, live_close.end, new_main)]
    if old_directives:
        first, *others = old_directives
        edits.append((*first, directives))
        for start, end in others:
            line_start = live.source.rfind("\n", 0, start) + 1
            line_end = live.source.find("\n", end)
            if (line_end >= 0 and not live.source[line_start:start].strip()
                    and not live.source[end:line_end].strip()):
                start, end = line_start, line_end + 1
            edits.append((start, end, ""))
    else:
        _, closing = live.bounds("head")
        edits.append((closing.start, closing.start, f"    {directives}\n"))
    return apply_edits(live.source, edits).encode("utf-8")


def overlay_releases(page):
    main, end = page.bounds("main")
    edits = []
    assigned = set()
    for index, tag in enumerate(page.tags[:-1]):
        if (not main.end <= tag.start < end.start or tag.name != "div" or tag.attrs is None
                or "workflow" not in (tag.attrs.get("class") or "").split()):
            continue
        title = page.tags[index + 1]
        if title.name != "h2" or title.attrs is None:
            continue

        cursor = title.end
        parts = []
        for inside in page.tags[index + 2:]:
            if inside.start >= end.start:
                raise ValueError(f"{page.description}: unclosed workflow heading")
            parts.append(page.source[cursor:inside.start])
            if inside.name == "h2" and inside.attrs is None:
                break
            cursor = inside.end
        heading = " ".join(unescape("".join(parts)).split())
        anchor = RELEASE_ANCHORS.get(heading)
        if anchor is None:
            continue
        existing = tag.attrs.get("id")
        if anchor in assigned or (existing is not None and existing != anchor):
            raise ValueError(f"{page.description}: conflicting release anchor {anchor}")
        if any(other != tag and other.attrs is not None and other.attrs.get("id") == anchor for other in page.tags):
            raise ValueError(f"{page.description}: release anchor {anchor} already exists elsewhere")
        assigned.add(anchor)
        if existing is None:
            edits.append((tag.end - 1, tag.end - 1, f' id="{anchor}"'))
    if assigned != set(RELEASE_ANCHORS.values()):
        raise ValueError(f"{page.description}: missing required release workflows")
    return apply_edits(page.source, edits).encode("utf-8")


def validate_home_references(source):
    for path in HOME_REFERENCE.findall(source):
        if path not in ASSETS:
            raise ValueError(f"Candidate references a home asset outside the overlay: {path}")


def write_archive(output, files, manifest):
    entries = {"manifest.json": (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("utf-8")}
    entries.update({f"web/{name}": data for name, data in files.items()})
    with TemporaryDirectory(prefix=".public-home.", dir=output.parent) as folder:
        candidate = Path(folder) / "overlay.tar.gz"
        with candidate.open("wb") as target:
            with gzip.GzipFile(filename="", mode="wb", fileobj=target, mtime=0) as compressed:
                with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
                    for name, data in sorted(entries.items()):
                        info = tarfile.TarInfo(name)
                        info.size = len(data)
                        info.mode = 0o644
                        archive.addfile(info, BytesIO(data))
        os.link(candidate, output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="Full lowercase SHA of the checked-out Git commit")
    parser.add_argument("--site", required=True, type=Path, help="Generated public-data document root")
    parser.add_argument("--live-home", required=True, type=Path, help="Byte-for-byte production homepage snapshot")
    parser.add_argument("--live-releases", required=True, type=Path, help="Byte-for-byte production releases page snapshot")
    parser.add_argument("--output", required=True, type=Path, help="New tar.gz output file")
    args = parser.parse_args()
    if not COMMIT.fullmatch(args.commit):
        parser.error("--commit must be a full lowercase 40-character Git SHA")

    try:
        site = args.site.resolve(strict=True)
        live_home = read_regular(args.live_home)
        live_releases = read_regular(args.live_releases)
        candidate = Page(read_build_file(site, HOME), "generated homepage")
        files = {
            HOME: overlay_home(Page(live_home, "live homepage"), candidate),
            RELEASES: overlay_releases(Page(live_releases, "live releases page")),
            **{name: read_build_file(site, name) for name in ASSETS},
        }
        for name in STYLES:
            validate_home_references(files[name].decode("utf-8"))
        manifest = {
            "commit": args.commit,
            "baseline": {name: sha256(data).hexdigest() for name, data in (
                (HOME, live_home), (RELEASES, live_releases),
            )},
            "files": {name: sha256(data).hexdigest() for name, data in files.items()},
        }
        write_archive(args.output, files, manifest)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Could not package the public homepage: {error}\n")


if __name__ == "__main__":
    main()
