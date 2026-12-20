"""Bounded, passive reader for the primitive numeric and text records in the three pinned TED files.

Reject environments, promises, external pointers, executable objects and unknown classes.
Only retain small numeric tables and their metadata. Stream past large arrays.
"""

import gzip
import struct
from dataclasses import dataclass, field
import sys
from array import array
from math import prod


@dataclass
class Value:
    kind: int
    size: int = 0
    data: object = None
    attrs: dict = field(default_factory=dict)
    symbol: str = ""

    @property
    def shape(self):
        return list(map(int, self.attrs["dim"].data)) if "dim" in self.attrs else []

    @property
    def names(self):
        return self.attrs["names"].data if "names" in self.attrs else []

    @property
    def dimnames(self):
        return [v.data for v in self.attrs["dimnames"].data] if "dimnames" in self.attrs else []


def need(x, msg):
    if not x:
        raise ValueError(msg)


class Reader:
    def __init__(self, data):
        self.source = gzip.GzipFile(fileobj=data, mode="rb")
        self.references = []
        self.kept = 0
        self.characters = 0
        self.nodes = 0

    def take(self, n):
        need(0 <= n <= 16 * 1024 * 1024, "block length")
        data = self.source.read(n)
        need(len(data) == n and self.source.tell() < 128 * 1024**3, "truncated or oversized")
        return data

    def num(self):
        return struct.unpack(">i", self.take(4))[0]

    def skip(self, n):
        while n:
            k = min(n, 2**21)
            self.take(k)
            n -= k

    def count(self):
        n = self.num()
        if n == -1:
            n = struct.unpack(">Q", self.take(8))[0]
        need(0 <= n <= 10_000_000_000, "invalid vector length")
        return n

    def root(self):
        need(self.take(2) == b"X\n", "XDR stream")
        version = self.num()
        writer = self.num()
        minimum = self.num()
        need((version, writer, minimum) == (3, 0x40100, 0x30500), "RDS format")
        need(self.take(self.num()) == b"UTF-8", "encoding")
        obj = self.node()
        need(self.source.read(1) == b"", "unexpected trailing data")
        self.source.close()
        return obj

    def node(self, depth=0):
        pos = self.source.tell()
        flags = self.num()
        kind = flags & 255
        attr = bool(flags & 0x200)
        tag = bool(flags & 0x400)
        self.nodes += 1
        need(depth < 55 and self.nodes < 3_000_000, "nested or oversized record")
        if kind == 238:
            # Passive handling of base R wrappers only. Never load a package or class.
            cls = self.node(depth + 1)
            need(cls.kind == 2 and cls.data and cls.data[1].kind == 2, "wrapper pair")
            name = cls.data[0].symbol
            pkg = cls.data[1].data[0].symbol
            need(
                pkg == "base" and name in ("wrap_real", "wrap_integer", "wrap_string"),
                "unhandled R wrapper " + name[:30],
            )
            state = self.node(depth + 1)
            attrs = self.node(depth + 1)
            need(state.kind == 2 and state.data and attrs.kind in (2, 254), "wrapper payload")
            core = state.data[0]
            need(
                core.kind == {"wrap_real": 14, "wrap_integer": 13, "wrap_string": 16}[name],
                "wrapper data class",
            )
            core.attrs = {**core.attrs, **attrs.attrs}
            if core.shape:
                need(prod(core.shape) == core.size, "wrapped size")
            return core
        if kind == 254:
            return Value(254)
        if kind == 255:
            idx = (flags >> 8) or self.num()
            need(1 <= idx <= len(self.references), "bad symbol index")
            return self.references[idx - 1]
        if kind == 1:
            v = self.node(depth + 1)
            need(v.kind == 9 and v.data and len(v.data) < 120, "symbol")
            out = Value(1, symbol=v.data)
            self.references.append(out)
            return out
        if kind == 2:
            if not tag and not attr:
                return Value(2, data=(self.node(depth + 1), self.node(depth + 1)))
            need(tag and not attr, "unnamed attributes")
            key = self.node(depth + 1)
            need(key.kind == 1, "attribute key")
            v = self.node(depth + 1)
            rest = self.node(depth + 1)
            need(rest.kind in (2, 254) and key.symbol not in rest.attrs, "invalid attribute pairlist")
            return Value(2, attrs={key.symbol: v, **rest.attrs})
        if kind == 9:
            n = self.num()
            if n == -1:
                return Value(9)
            need(0 <= n <= 20000, "string length")
            self.characters += n
            need(self.characters < 120_000_000, "string budget")
            return Value(kind, n, self.take(n).decode("utf-8"))
        need(kind in (10, 13, 14, 16, 19) and not tag, f"unhandled type {kind} at {pos}")
        n = self.count()
        out = Value(kind, n)
        if kind in (10, 13, 14):
            length = n * (8 if kind == 14 else 4)
            if n > 600000:
                self.skip(length)
            else:
                self.kept += length
                need(self.kept <= 100_000_000, "retained numeric bytes")
                out.data = array("d" if kind == 14 else "i", self.take(length))
                need(len(out.data) == n, "unsupported numeric width")
                if sys.byteorder == "little":
                    out.data.byteswap()
        elif kind == 16:
            need(n <= 500000, "oversized character vector")
            out.data = []
            for _ in range(n):
                v = self.node(depth + 1)
                need(v.kind == 9, "character vector")
                out.data.append(v.data)
        elif kind == 19:
            need(n <= 100000, "oversized list")
            out.data = [self.node(depth + 1) for _ in range(n)]
        if attr:
            attrs = self.node(depth + 1)
            need(attrs.kind == 2, "attributes")
            out.attrs = attrs.attrs
            if out.shape:
                need(prod(out.shape) == n, "bad matrix size")
        return out


def walk(obj, path=()):
    yield path, obj
    if obj.kind == 19:
        names = obj.names or [str(i) for i in range(obj.size)]
        need(len(names) == obj.size, "names and list length")
        for name, child in zip(names, obj.data):
            yield from walk(child, (*path, name))
