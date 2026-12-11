#!/usr/bin/env python3
"""Smoke-test the psoSpotter upload, ownership, polling, and results with synthetic H5ADs."""

import argparse
from http.cookiejar import CookieJar, DefaultCookiePolicy
import json
from math import isfinite
from pathlib import Path
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener
from uuid import UUID, uuid4


GENES = "KRT14,COL1A1,ACTA2,PECAM1,CD3E,VIM"
SESSION = "MULTISAID_PSOSPOTTER_ISOLATED_SESSION"
PUBLIC_SITE = "https://skin-multisaid.com"
DIRECTIONS = {"human-to-mouse": ("human", "mouse"), "mouse-to-human": ("mouse", "human")}


def multipart(fields, uploads):
    boundary = uuid4().hex
    chunks = []
    for key, value in fields.items():
        chunks.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    for key, path in uploads.items():
        chunks.append((f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"; '
                       'filename="fixture.h5ad"\r\nContent-Type: application/octet-stream\r\n\r\n').encode())
        chunks.extend((path.read_bytes(), b"\r\n"))
    return b"".join((*chunks, f"--{boundary}--\r\n".encode())), f"multipart/form-data; boundary={boundary}"


class Client:
    def __init__(self, origin, gateway):
        self.origin = origin
        self.request_origin = PUBLIC_SITE if gateway else origin
        policy = DefaultCookiePolicy(secure_protocols=("http",)) if gateway and origin != PUBLIC_SITE else None
        self.cookies = CookieJar(policy)
        self.opener = build_opener(ProxyHandler({}), HTTPCookieProcessor(self.cookies))

    def request(self, path, expected=200, fields=None, uploads=None):
        req = Request(self.origin + path, headers={"Accept": "application/json", "Origin": self.request_origin})
        if fields is not None:
            req.data, kind = multipart(fields, uploads)
            req.add_header("Content-Type", kind)
        try:
            response = self.opener.open(req, timeout=110 if fields is not None else 25)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read(16777217)
            assert len(raw) <= 16777216 and response.status == expected, (path, response.status, raw[:250])
            assert response.headers.get_content_type() == "application/json", path
            return json.loads(raw)

    def submit(self, fields, uploads, required_session):
        accepted = self.request("/psospotter", fields=fields, uploads=uploads)
        assert accepted["status"] in {"queued", "running", "succeeded"}
        cookie = next((cookie for cookie in self.cookies if cookie.name == required_session), None)
        assert cookie is not None
        if required_session == SESSION:
            assert cookie.secure and cookie.path == "/psospotter"
            assert not any(item.name == "JSESSIONID" for item in self.cookies)
        return "?" + urlencode({"jobId": str(UUID(accepted["jobId"]))})

    def results(self, query):
        deadline = monotonic() + 75
        while monotonic() < deadline:
            status = self.request("/psospotter/status" + query)
            if status["status"] == "succeeded":
                return self.request("/psospotter/result" + query)
            assert status["status"] in {"queued", "running"}, status
            sleep(1)
        raise TimeoutError("The synthetic psoSpotter verification job did not finish in 75 seconds")


def verify(origin, human, mouse, check_single, gateway, directions):
    cookie = SESSION if gateway else "JSESSIONID"
    visitor, anonymous = Client(origin, gateway), Client(origin, gateway)
    samples = {"human": human, "mouse": mouse}
    fields = {"panelK": "3", "targetTotal": "1000", "genes": GENES}

    for train, test in directions:
        query = visitor.submit(dict(fields, mode="cross", species=train, trainSpecies=train, testSpecies=test),
                               {"trainH5ad": samples[train], "testH5ad": samples[test]}, cookie)
        for action in ("status", "result"):
            assert anonymous.request(f"/psospotter/{action}" + query, expected=404)["error"]
        output = visitor.results(query)
        assert output["status"] == "succeeded" and output["mode"] == "cross"
        assert (output["input"]["train_species"], output["input"]["test_species"]) == (train, test)
        result = output["result"]
        assert len(result["panel"]) == 3
        assert all(row["train_gene"].casefold() == row["test_gene"].casefold() for row in result["panel"])
        report = result["external"]
        assert 0 <= report["auc"] <= 1 and len(report["proba"]) == 240, report.keys()
        assert all(isfinite(value) and 0 <= value <= 1 for value in report["proba"])
        print(f"{train} to {test}: authenticated upload, private job, 3 ortholog pairs and 240 predictions", flush=True)

    if check_single:
        query = visitor.submit(dict(fields, mode="single", species="human"), {"h5ad": human}, cookie)
        output = visitor.results(query)
        assert output["status"] == "succeeded" and output["mode"] == "single"
        assert output["input"]["species"] == "human" and output["result"]["panel"]
        print("human single-species upload and result preserved", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="Numeric loopback worker address or https://skin-multisaid.com")
    parser.add_argument("human", type=Path, help="Synthetic human fixture with 240 cells")
    parser.add_argument("mouse", type=Path, help="Synthetic mouse fixture with 240 cells")
    parser.add_argument("--single", action="store_true", help="Also check the original human single-species mode")
    parser.add_argument("--gateway", action="store_true", help="Check MultiSAID cookie handling on a loopback gateway")
    parser.add_argument("--direction", choices=DIRECTIONS, help="Check one direction only")
    args = parser.parse_args()
    parts = urlsplit(args.origin)
    if args.origin != PUBLIC_SITE and not (
        parts.scheme == "http" and parts.netloc == f"127.0.0.1:{parts.port}" and args.origin == f"http://{parts.netloc}"
    ):
        parser.error("Use the verified MultiSAID HTTPS origin or a numeric loopback HTTP port")
    for path in (args.human, args.mouse):
        if not path.is_file() or not 0 < path.stat().st_size < 1048576:
            parser.error("Supply the small synthetic fixtures")
    directions = [DIRECTIONS[args.direction]] if args.direction else DIRECTIONS.values()
    verify(args.origin, args.human, args.mouse, args.single, args.gateway or args.origin == PUBLIC_SITE, directions)


if __name__ == "__main__":
    main()
