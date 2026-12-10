"""Check released WGBS measurements against three independent source projects."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
from statistics import mean
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile
import zlib


GEO = "https://ftp.ncbi.nlm.nih.gov/geo/samples/"
SOURCES = {
    "GSM3633635.bed.prefix": (GEO + "GSM3633nnn/GSM3633635/suppl/GSM3633635_ENCFF219GCQ_methylation_state_at_CpG_GRCh38.bed.gz", 1048576,
                              "ce14daa444cd82f7c5db649e99adc7c9343696debc9c87056c82da2eab5e9ee7"),
    "GSM3633681.bed.prefix": ("https://encode-public.s3.amazonaws.com/2021/03/01/77fdce2a-43f8-417e-872f-4d36dcc7d598/ENCFF649IEY.bed.gz", 1048576,
                              "362a6c388eaef61bbb8388b77d38217afb6efe80c6608e72f0b23b4cf9aa6429"),
    "GSM3633992.bed.prefix": (GEO + "GSM3633nnn/GSM3633992/suppl/GSM3633992_ENCFF121VIX_methylation_state_at_CpG_GRCh38.bed.gz", 1048576,
                              "7c394622f3149afd1587fa4fb0a9f2e8a254e2291beafb8e9734033213b92f03"),
    "GSM1051162.calls.prefix": (GEO + "GSM1051nnn/GSM1051162/suppl/GSM1051162_skin.CpG.calls.txt.gz", 262144,
                                "b231428c8ced6a8e9857633c7f2f1c79bc9522465c0f69771d9dba24a2e1e927"),
    "mm10ToMm9.over.chain.gz": ("https://hgdownload.soe.ucsc.edu/goldenPath/mm10/liftOver/mm10ToMm9.over.chain.gz", None,
                                "4c69dc674336e86ffdf16a47e1f924f41960f9ad05c54596662d1f6814bb62db"),
    "hon-s1.xlsx": ("https://static-content.springer.com/esm/art%3A10.1038%2Fng.2746/MediaObjects/41588_2013_BFng2746_MOESM37_ESM.xlsx", None,
                    "ff484b8798492df237cf4b9e9a8745f8571a2afd8a06507f086ca973ef760b7a"),
}


def cache_sources(cache):
    cache.mkdir(parents=True, exist_ok=True)
    for name, (url, size, sha) in SOURCES.items():
        path = cache / name
        if not path.exists():
            headers = {"Range": f"bytes=0-{size-1}"} if size else {}
            with urlopen(Request(url, headers=headers), timeout=120) as source:
                raw = source.read(size) if size is not None else source.read()
            if hashlib.sha256(raw).hexdigest() != sha:
                raise ValueError(f"Unexpected source bytes for {name}")
            path.write_bytes(raw)
        assert hashlib.sha256(path.read_bytes()).hexdigest() == sha, name


def prefix_rows(cache, name):
    # Prefix ends in a partial line and intentionally lacks the end of the gzip member.
    text = zlib.decompressobj(31).decompress((cache / name).read_bytes())
    return [line.decode().split("\t") for line in text.split(b"\n")[:-1]]


def request_json(origin, endpoint, params):
    time.sleep(.22)
    with urlopen(origin + "/api/inventory/wgbs/" + endpoint + "?" + urlencode(params), timeout=30) as response:
        return json.load(response)


def windows(origin, sample, chrom, start, end):
    result = request_json(origin, "query", dict(dataset=sample, tool="cpg_methylation", chrom=chrom, start=start, end=end))
    assert result["next_offset"] is None
    returned = {}
    for chromosome, left, right, sites, meth, unmeth, pct, depth in result["rows"]:
        assert chromosome == chrom and right == left + 10000 and start <= left < end
        assert left not in returned and sites > 0 and meth + unmeth >= sites * 5
        returned[left] = {"sites": sites, "depth": meth + unmeth, "methylated": meth, "percent": 100 * meth / (meth + unmeth)}
    return returned


def compare_encode(cache, origin):
    comparisons = {}
    for sample in ("GSM3633635", "GSM3633681", "GSM3633992"):
        rows = prefix_rows(cache, sample + ".bed.prefix")
        chrom = rows[0][0]
        low, high = 1000000, 1100000
        assert all(r[0] == chrom for r in rows) and int(rows[-1][1]) >= high
        bins = {left: [0, 0, 0] for left in range(low, high, 10000)}
        for row in rows:
            pos = int(row[1])
            dep = int(row[9])
            if low <= pos < high and dep >= 5:
                bucket = bins[pos // 10000 * 10000]
                bucket[0] += 1
                bucket[1] += dep
                bucket[2] += dep * float(row[10])
        public = windows(origin, sample, chrom, low, high)
        all_bins = []
        for left, (n, d, pct_times_depth) in bins.items():
            author = {"sites": n, "depth": d, "percent": pct_times_depth / d if d else None}
            all_bins.append({"start": left, "source": author, "multiSAID": public.get(left)})
        comparisons[sample] = {"assembly": "GRCh38", "chrom": chrom, "bins": all_bins}
    return comparisons


def hon_regions(cache):
    # Full checksums lock the workbook and its row order. Use the first three chr1 entries on the skin worksheet.
    with ZipFile(cache / "hon-s1.xlsx") as book:
        sheets = ElementTree.fromstring(book.read("xl/workbook.xml")).find(".//{*}sheets")
        assert any(s.get("name") == "skin" and s.get("sheetId") == "12" for s in sheets)
        strings = ["".join(e.itertext()) for e in ElementTree.fromstring(book.read("xl/sharedStrings.xml"))]
        regions = []
        for row in ElementTree.fromstring(book.read("xl/worksheets/sheet12.xml")).findall(".//{*}row"):
            cells = row.findall("{*}c")
            if strings[int(cells[0].findtext("{*}v"))] == "chr1":
                values = [int(c.findtext("{*}v")) for c in cells[1:4]]
                regions.append((int(row.get("r")), *values))
                if len(regions) == 3:
                    break
    assert len(regions) == 3
    return regions


def compare_hon(cache, origin):
    with gzip.open(cache / "mm10ToMm9.over.chain.gz", "rt") as stream:
        header = stream.readline().split()
        assert header[2] == header[7] == "chr1" and header[4] == header[9] == "+"
        mm10, mm9 = int(header[5]), int(header[10])
        aligned_length = int(stream.readline().split()[0])
    calls = prefix_rows(cache, "GSM1051162.calls.prefix")[1:]
    assert all(r[0] == "chr1" for r in calls)
    results = []
    for sheet_row, author_left, author_right, lead in hon_regions(cache):
        # The deposited first CpG starts at 3000574 in the author's one-based table.
        lead_mm10 = mm10 + lead - 1 - mm9
        bin_mm10 = lead_mm10 // 10000 * 10000
        assert mm10 <= bin_mm10 < bin_mm10 + 10000 <= mm10 + aligned_length
        start = mm9 + (bin_mm10 - mm10)
        end = start + 10000
        assert int(calls[0][1])-1 < start and int(calls[-1][1])-1 >= end
        selected = [r for r in calls if start <= int(r[1])-1 < end and int(r[4]) >= 5]
        dep = sum(int(r[4]) for r in selected)
        meth = sum(int(r[3]) for r in selected)
        public = windows(origin, "GSM1051162", "chr1", bin_mm10, bin_mm10 + 10000)
        results.append({"tableRow": sheet_row, "mm9PublishedLeftRightLead": [author_left, author_right, lead],
                        "mm9BinStart": start, "mm10BinStart": bin_mm10,
                        "source": {"sites": len(selected), "depth": dep, "methylated": meth, "percent": meth * 100 / dep if dep else None},
                        "multiSAID": public.get(bin_mm10)})
    return results


def compare_camacho(origin):
    groups = {"dorsal_young": range(7295273, 7295276), "dorsal_old": range(7295276, 7295280),
              "dorsal_old_treated": range(7295280, 7295285), "tail_young": range(8800284, 8800289),
              "tail_old": range(8800289, 8800294)}
    results = {}
    for name, numbers in groups.items():
        samples = []
        for n in numbers:
            gsm = f"GSM{n}"
            record = request_json(origin, "detail", {"dataset": gsm})
            assert record["id"] == gsm and record["study"] == "GSE231658" and record["reference"] == "GRCm38"
            samples.append({"sample": gsm, "percent": record["metrics"]["Weighted CpG methylation (%)"],
                            "qc": record["metrics"]["Archive QC"], "publicReview": record["metrics"]["Public review"]})
        results[name] = {"samples": samples, "meanOfSpecimenPercents": mean(s["percent"] for s in samples)}
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="Directory for public author files and checksum-pinned byte ranges")
    parser.add_argument("--origin", default="https://skin-multisaid.com")
    args = parser.parse_args()
    cache_sources(args.cache)
    report = {"encode": compare_encode(args.cache, args.origin), "hon": compare_hon(args.cache, args.origin),
              "camacho": compare_camacho(args.origin)}
    print(json.dumps(report, indent=2, allow_nan=False))
