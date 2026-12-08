"""Index only measured feature names from the same axes used by overview-gene."""
from collections import Counter
from pathlib import Path
import hashlib,json,os,sys
import overview

def encode(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":")).encode()

def put(root,data):
    key=hashlib.sha256(data).hexdigest()
    f=root/(key+".json")
    if not f.exists():
        f.write_bytes(data)
    return key

def export(dest):
    dest.mkdir(mode=0o755)
    records=json.loads((overview.MAPS/"index.json").read_bytes())
    index={}
    for r in records:
        if r["kind"]!="points":continue
        ds=r["dataset"]
        labels=overview.names(ds)
        counts=Counter(k for row in labels for k in {name.casefold() for name in row})
        # Only aliases resolving to exactly one source column are queryable.
        names=[[s for s in row if counts[s.casefold()]==1 and s.isprintable() and len(s)<=512]
               for row in labels]
        names=[row for row in names if row]
        if not names:raise ValueError(ds)
        index[ds]=put(dest,encode(names))
    if len(index)!=398:raise ValueError("Unexpected coverage")
    (dest/"index.json").write_bytes(encode(index))
    print(len(index),len(set(index.values())),hashlib.sha256(encode(index)).hexdigest())

if __name__=="__main__":
    export(Path(sys.argv[1]))
