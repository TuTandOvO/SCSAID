"""Read one pinned gzip archive in order, keeping one chromosome on disk."""
import gzip
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory

from cicero_hc_inputs import require


class HashedReader:
    def __init__(self, stream):
        self.stream = stream
        self.sha = hashlib.sha256()

    def read(self, size):
        data = self.stream.read(size)
        self.sha.update(data)
        return data


def sections(source, chromosomes, block_size):
    """Split on whole records. All header and non-primary rows are kept."""
    primary = {c.encode('ascii') for c in chromosomes}
    active = None
    seen = set()
    while data := source.read(block_size):
        if not data.endswith(b'\n'):
            data += source.readline(65536)
        require(data.endswith(b'\n'), 'Incomplete or overlong fragment row')
        # The usual case is a whole block from a single chromosome.
        if active and data.startswith(active+b'\t') and data.count(b'\n'+active+b'\t')+1 == data.count(b'\n'):
            yield None, data
            continue
        offset = start = 0
        for line in data.split(b'\n')[:-1]:
            chrom = line.partition(b'\t')[0]
            if chrom != active and chrom in primary:
                require(chrom not in seen, 'Noncontiguous chromosome')
                seen.add(chrom)
                if offset > start:
                    yield None, data[start:offset]
                active = chrom
                start = offset
                yield chrom.decode('ascii'), b''
            offset += len(line)+1
        yield None, data[start:]
    require(seen == primary, 'Missing primary chromosome')


def chromosome_archives(stream, pin, chromosomes, parent, block_size=2 << 20):
    """Consume fully before trusting any partial counts. Check original compressed bytes."""
    raw = HashedReader(stream)
    with TemporaryDirectory(dir=parent) as temp, gzip.GzipFile(fileobj=raw, mode='rb') as src:
        path = Path(temp)/'fragment.tsv.gz'
        current = None
        output = gzip.open(path, 'xb', compresslevel=1)
        try:
            for chrom, data in sections(src, chromosomes, block_size):
                if chrom is not None:
                    if current is not None:
                        output.close()
                        yield current, path
                        path.unlink()
                        output = gzip.open(path, 'xb', compresslevel=1)
                    current = chrom
                else:
                    output.write(data)
        finally:
            output.close()
        require(current and not raw.read(1) and raw.sha.hexdigest() == pin, 'Incorrect input archive')
        yield current, path
