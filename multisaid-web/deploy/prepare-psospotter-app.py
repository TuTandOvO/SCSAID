#!/usr/bin/env python3
"""Prepare a checksum-pinned, loopback-only Catalina base for MultiSAID psoSpotter."""

import argparse
import csv
from hashlib import sha256
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET


HERE = Path(__file__).resolve().parent
STATE = "/var/lib/multisaid-psospotter"
PYTHON = "/root/miniconda3/envs/scrna/bin/python"
JAVA = "/usr/lib/jvm/java-11-openjdk-amd64/bin/java"
TOMCAT_VERSION = "9.0.115"
TOMCAT_SOURCE = "/opt/tomcat"
TOMCAT_HOME = f"/srv/multisaid/psospotter/tomcat-{TOMCAT_VERSION}"
LOOPBACK_PORT = 18092
PUBLIC_UPLOAD_MAX = 50 * 1024 * 1024
ROUTES = ("/psospotter", "/psospotter/status", "/psospotter/result")
SHA256 = re.compile(r"[0-9a-f]{64}")
SERVLET_FILES = {
    "classes/Servlet/PsoSpotterServlet.class": "5ed2be795d80b3161cfe9c9c257396efe6f537cf33c043d95fc226f922e08354",
    "classes/Servlet/PsoSpotterServlet$JobRecord.class": "6a85923787397c6d951721fa042ddc78cfa5d2a5d406286ab441614d4f982f1f",
    "classes/Utils/DataPathResolver.class": "2e624f7d731ad905d0e7ffc0350c8204188d5b28cbc82372b35ef745591fce9e",
    "lib/gson-2.10.jar": "0cdd163ce3598a20fc04eee71b140b24f6f2a3b35f0a499dbbdd9852e83fbfaf",
}
PYTHON_PACKAGES = {
    "anndata": "0.11.4", "h5py": "3.15.1", "numpy": "2.2.6", "pandas": "2.3.3",
    "scikit-learn": "1.7.2", "scipy": "1.15.3",
}
WORKER_FILES = {
    "runner.py", "psospotter/__init__.py", "psospotter/config.py", "psospotter/metadata.py",
    "psospotter/metrics.py", "psospotter/model.py", "psospotter/ortholog.py", "psospotter/pipeline.py",
    "psospotter/preprocess.py", "psospotter/selection.py", "psospotter/simulate.py",
    "psospotter/splits.py", "psospotter/py.typed",
}
CHANGED_WORKER_FILES = {"runner.py", "psospotter/pipeline.py"}
ORTHOLOG_NAME = "ensembl116_human_mouse_orthologs.tsv"
ORTHOLOG_SHA256 = "30cc721ab03fdecd6ee0d4832de34dd9cdf98468026be317345bb2ab84c7f843"
ORTHOLOG_FIELDS = ("human_gene", "mouse_gene", "orthology_type", "human_gene_id", "mouse_gene_id")
ORTHOLOG_EVIDENCE = {
    "endpoint": "https://jun2026.archive.ensembl.org/biomart/martservice",
    "registry_database": "ensembl_mart_116",
    "dataset": "hsapiens_gene_ensembl",
    "raw_sha256": "062c7f1e18d2e49109c39e5a75d626c49ec048de296accaad59012a1133c3e86",
    "raw_rows": 25788,
    "one_to_one_rows": 17146,
    "output": ORTHOLOG_NAME,
    "rows": 17134,
    "rows_with_two_symbols": 17065,
    "sha256": ORTHOLOG_SHA256,
}


def read_file(path, limit=4 * 1024 * 1024):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular file at {path}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"File exceeds the staging limit: {path}")
    return data


def read_pinned(path, expected, limit=4 * 1024 * 1024):
    data = read_file(path, limit)
    if sha256(data).hexdigest() != expected:
        raise ValueError(f"SHA-256 mismatch for {path}")
    return data


def read_worker(worker, receipt_pin):
    receipt_bytes = read_pinned(worker / "worker-receipt.json", receipt_pin, 32768)
    receipt = json.loads(receipt_bytes)
    if not isinstance(receipt, dict) or receipt.get("schema") != 1:
        raise ValueError("Expected the verified psoSpotter worker receipt")
    original = receipt.get("source_sha256")
    corrected = receipt.get("worker_sha256")
    for hashes in (original, corrected):
        if (not isinstance(hashes, dict) or set(hashes) != WORKER_FILES
                or any(not isinstance(value, str) or not SHA256.fullmatch(value) for value in hashes.values())):
            raise ValueError("Worker receipt must pin precisely the approved package files")
    if {name for name in WORKER_FILES if original[name] != corrected[name]} != CHANGED_WORKER_FILES:
        raise ValueError("Worker receipt must change only the corrected runner and pipeline")
    return {name: read_pinned(worker / name, corrected[name]) for name in sorted(WORKER_FILES)}, receipt_bytes


def read_orthologs(path, receipt_path):
    receipt_bytes = read_file(receipt_path, 32768)
    receipt = json.loads(receipt_bytes)
    if not isinstance(receipt, dict) or any(receipt.get(key) != value for key, value in ORTHOLOG_EVIDENCE.items()):
        raise ValueError("Ortholog receipt differs from the validated Ensembl 116 export")
    data = read_pinned(path, ORTHOLOG_SHA256)
    rows = list(csv.reader(data.decode("utf-8").splitlines(), delimiter="\t"))
    if not rows or tuple(rows[0]) != ORTHOLOG_FIELDS or len(rows) - 1 != receipt["rows"]:
        raise ValueError("Ortholog reference does not match the certified column and row counts")
    return data, receipt_bytes


def web_xml():
    app = ET.Element("web-app", {"xmlns": "http://xmlns.jcp.org/xml/ns/javaee",
                                 "version": "4.0", "metadata-complete": "true"})

    def add(parent, tag, text):
        ET.SubElement(parent, tag).text = str(text)

    for key, value in (("skindbDataRoot", STATE), ("skindbPython", PYTHON)):
        param = ET.SubElement(app, "context-param")
        add(param, "param-name", key)
        add(param, "param-value", value)
    servlet = ET.SubElement(app, "servlet")
    add(servlet, "servlet-name", "PsoSpotterServlet")
    add(servlet, "servlet-class", "Servlet.PsoSpotterServlet")
    add(servlet, "load-on-startup", 1)
    multipart = ET.SubElement(servlet, "multipart-config")
    add(multipart, "location", STATE + "/tmp")
    add(multipart, "max-file-size", PUBLIC_UPLOAD_MAX)
    add(multipart, "max-request-size", PUBLIC_UPLOAD_MAX)
    add(multipart, "file-size-threshold", 1048576)
    mapping = ET.SubElement(app, "servlet-mapping")
    add(mapping, "servlet-name", "PsoSpotterServlet")
    for path in ROUTES:
        add(mapping, "url-pattern", path)
    session = ET.SubElement(app, "session-config")
    add(session, "session-timeout", 30)
    cookie = ET.SubElement(session, "cookie-config")
    add(cookie, "http-only", "true")
    add(session, "tracking-mode", "COOKIE")
    ET.indent(app)
    return ET.tostring(app, encoding="utf-8", xml_declaration=True) + b"\n"


def prepare_app(servlets, worker, worker_pin, ortholog, ortholog_receipt, output):
    output = output.resolve()
    if output.exists() or any(output.is_relative_to(path.resolve()) for path in (servlets, worker)):
        raise ValueError("Choose a new output directory outside the staged inputs")
    worker_files, worker_evidence = read_worker(worker, worker_pin)
    ortholog_data, ortholog_evidence = read_orthologs(ortholog, ortholog_receipt)
    web_inf = "webapps/ROOT/WEB-INF/"
    files = {web_inf + name: read_pinned(servlets / name, digest) for name, digest in SERVLET_FILES.items()}
    files.update({web_inf + "psospotter-src/" + name: data for name, data in worker_files.items()})
    files.update({
        web_inf + "psospotter-data/" + ORTHOLOG_NAME: ortholog_data,
        web_inf + "web.xml": web_xml(),
        "conf/server.xml": (HERE / "psospotter-server.xml").read_bytes(),
        "conf/web.xml": (b'<?xml version="1.0" encoding="UTF-8"?>\n'
                         b'<web-app xmlns="http://xmlns.jcp.org/xml/ns/javaee" version="4.0"/>\n'),
        "conf/logging.properties": b"handlers = java.util.logging.ConsoleHandler\n.handlers = java.util.logging.ConsoleHandler\n",
        "provenance/ensembl116-ortholog-receipt.json": ortholog_evidence,
        "provenance/worker-receipt.json": worker_evidence,
    })
    runtime_files = {}
    for line in (HERE / f"psospotter-tomcat-{TOMCAT_VERSION}.sha256").read_text().splitlines():
        digest, name = line.split(maxsplit=1)
        runtime_files[f"{TOMCAT_SOURCE}/{name}"] = digest
    receipt = {
        "schema": 1,
        "runtime": {"tomcat": TOMCAT_VERSION, "java": JAVA, "python": PYTHON, "python_packages": PYTHON_PACKAGES,
                    "tomcat_home": TOMCAT_HOME, "loopback_port": LOOPBACK_PORT, "state": STATE,
                    "sha256": runtime_files},
        "files": {name: sha256(data).hexdigest() for name, data in sorted(files.items())},
    }
    with TemporaryDirectory(prefix=".psospotter-app-", dir=output.parent) as scratch:
        candidate = Path(scratch) / "candidate"
        for name, data in files.items():
            target = candidate / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        (candidate / "manifest.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        candidate.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--servlets", type=Path, required=True, help="Read-only capture of the deployed WEB-INF classes and Gson")
    parser.add_argument("--worker", type=Path, required=True, help="Prepared psoSpotter worker directory")
    parser.add_argument("--worker-receipt-sha256", required=True, help="Independently recorded worker-receipt.json checksum")
    parser.add_argument("--ortholog", type=Path, required=True, help="Published-release Ensembl 116 normalized ortholog TSV")
    parser.add_argument("--ortholog-receipt", type=Path, required=True)
    parser.add_argument("output", type=Path, help="New MultiSAID Catalina base directory")
    args = parser.parse_args()
    try:
        prepare_app(args.servlets, args.worker, args.worker_receipt_sha256, args.ortholog, args.ortholog_receipt, args.output)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
