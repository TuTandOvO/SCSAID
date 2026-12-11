#!/usr/bin/env python3
"""Run the two archived Details GSEA acceptance cases through the selected service."""

import argparse
from dataclasses import dataclass
from http.client import HTTPException
from http.cookiejar import CookieJar, DefaultCookiePolicy
import json
from math import isfinite
import re
from secrets import token_hex
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPCookieProcessor, ProxyHandler, Request, build_opener


PUBLIC = "https://skin-multisaid.com"
SESSION = "__Host-MULTISAID_PUBLIC_SCRNA_SESSION"
OWNER_HEADER = "X-MultiSAID-Details-GSEA-Owner"
START = "/details-gsea"
JOB_ID = re.compile(r"[0-9a-f]{32}")
MAX_RESPONSE = 16 * 1024 * 1024
TRANSIENT = {429, 500, 502, 503, 504}


@dataclass(frozen=True)
class Case:
    species: str
    said_a: str
    said_b: str
    comparison_id: str
    cell_type: str
    gmt: str
    ranked: int
    rank_sha256: str
    gmt_sha256: str

    def submission(self):
        return {
            "saidA": self.said_a, "saidB": self.said_b, "comparisonJobId": self.comparison_id,
            "cellType": self.cell_type, "gmtFile": self.gmt,
        }


CASES = {
    "human": Case(
        "human", "SAID214", "SAID120", "5334fc8abeff56ad", "Immune", "MSigDB_Hallmark_2020.gmt", 36601,
        "dd7b8d20b3b6109c26e509dadb873f8c546256bcbc9b90f33e96e391af790e44",
        "12c40cd91f9252bb8286c5b097d0798f37d986dc8cfcbf1b67667815ec5eb9a5",
    ),
    "mouse": Case(
        "mouse", "SAID090", "SAID092", "554d204dfc1c7572", "Keratinocyte", "mh.all.v2026.1.Mm.symbols.gmt", 32285,
        "dcff4f1f3619feaa73a59fd991950d316924b567d3a385ce51b6874810b60081",
        "3a21be724a87dc0375955e725ca9688b87a26e7b74b62fba0c62da0967b789f7",
    ),
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


class VerificationError(Exception):
    pass


class TransportError(Exception):
    pass


@dataclass(frozen=True)
class Reply:
    status: int
    mime: str
    body: bytes

    def read_json(self, status, label):
        if self.status != status:
            raise VerificationError(f"{label} returned HTTP {self.status}; expected {status}")
        if self.mime != "application/json":
            raise VerificationError(f"{label} did not return JSON")
        try:
            return json.loads(self.body)
        except (UnicodeError, ValueError) as error:
            raise VerificationError(f"{label} returned an invalid JSON response") from error


class Client:
    def __init__(self, origin, *, owner=None):
        self.origin = origin
        self.owner = owner
        policy = DefaultCookiePolicy(secure_protocols=("http",)) if origin != PUBLIC and owner is None else None
        self.cookies = CookieJar(policy)
        self.opener = build_opener(ProxyHandler({}), NoRedirect(), HTTPCookieProcessor(self.cookies))

    def request(self, method, path, params=None, body=None, timeout=20):
        url = self.origin + path + ("?" + urlencode(params) if params else "")
        headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
        data = None
        if self.owner is not None:
            headers[OWNER_HEADER] = self.owner
        if body is not None:
            data = json.dumps(body, separators=(",", ":")).encode()
            headers["Content-Type"] = "application/json"
            if self.owner is None:
                headers.update({"Origin": PUBLIC, "Sec-Fetch-Site": "same-origin"})
        request = Request(url, method=method, data=data, headers=headers)
        try:
            try:
                response = self.opener.open(request, timeout=timeout)
            except HTTPError as error:
                response = error
            with response:
                raw = response.read(MAX_RESPONSE + 1)
                if len(raw) > MAX_RESPONSE:
                    raise VerificationError(f"{path} exceeded the acceptance response limit")
                return Reply(response.status, response.headers.get_content_type(), raw)
        except (URLError, OSError, HTTPException) as error:
            raise TransportError(f"{method} {path} failed ({type(error).__name__})") from error

    def details_session(self, said):
        head = read_retry(self, "/details.jsp", {"said": said}, monotonic() + 60, method="HEAD")
        if head.status != 200 or head.mime != "text/html":
            raise VerificationError(f"Native Details HEAD returned HTTP {head.status}")
        cookies = [cookie for cookie in self.cookies if cookie.name == SESSION]
        if not cookies:
            page = read_retry(self, "/details.jsp", {"said": said}, monotonic() + 60)
            if page.status != 200 or page.mime != "text/html":
                raise VerificationError(f"Native Details GET returned HTTP {page.status}")
            cookies = [cookie for cookie in self.cookies if cookie.name == SESSION]
        if len(cookies) != 1:
            raise VerificationError("Native Details did not establish the scoped session cookie")
        cookie = cookies[0]
        attributes = {name.lower(): cookie.get_nonstandard_attr(name) for name in
                      ("HttpOnly", "SameSite") if cookie.has_nonstandard_attr(name)}
        if (not cookie.secure or cookie.domain_specified or cookie.path != "/"
                or "httponly" not in attributes or attributes.get("samesite") != "Lax"
                or any(value.name == "JSESSIONID" for value in self.cookies)):
            raise VerificationError("Native Details returned unexpected public session attributes")
        return cookie.value


def read_retry(client, path, params, deadline, *, method="GET"):
    for attempt in range(6):
        remaining = deadline - monotonic()
        if remaining <= 0:
            break
        try:
            reply = client.request(method, path, params, timeout=min(remaining, 20))
        except TransportError:
            if attempt == 5:
                raise
        else:
            if reply.status not in TRANSIENT or attempt == 5:
                return reply
        sleep(min(4 * (attempt + 1), max(0, deadline - monotonic())))
    raise VerificationError(f"Timed out reading {path}")


def read_job(client, view, job, expected, deadline):
    return read_retry(client, START + "/" + view, {"jobId": job}, deadline).read_json(expected, f"GSEA {view}")


def verify_legacy(client, said):
    listing = read_retry(client, "/enrichment", {"action": "list", "said": said}, monotonic() + 85).read_json(
        200, "Legacy sample enrichment catalog",
    )
    if not isinstance(listing, dict) or not isinstance(listing.get("gene_sets"), list):
        raise VerificationError("Legacy action=list no longer returns the sample library catalog")


def verify_result(data, case):
    assert data["status"] == "completed", "GSEA returned no completed results"
    provenance = data["provenance"]
    assert (provenance["said_a"], provenance["said_b"]) == (case.said_a, case.said_b)
    assert provenance["source_job_id"] == case.comparison_id
    assert provenance["species"] == case.species and provenance["cell_type"] == case.cell_type
    assert provenance["ranking"]["ranked_genes"] == case.ranked
    assert provenance["ranking"]["rank_sha256"] == case.rank_sha256
    assert provenance["gmt"] == {"file": case.gmt, "sha256": case.gmt_sha256, "terms": 50}
    assert provenance["tested_terms"] == 50
    assert provenance["scope"] == "exploratory" and provenance["samples_per_side"] == {"A": 1, "B": 1}
    assert provenance["positive_nes_side"] == "A" and provenance["method"]["version"] == "1.1.13"
    rows = data["rows"]
    assert len(rows) == 50 and len({row["term"] for row in rows}) == 50
    assert all(isfinite(row["nes"]) and isfinite(row["es"]) and row["nes"] * row["es"] >= 0
               and 0 <= row["fdr"] <= 1 and 0 <= row["pval"] <= 1 for row in rows)
    print(f"{case.species}: {case.ranked:,} ranked genes, 50 terms, rank and GMT pins verified", flush=True)


def verify_case(origin, case, *, worker, timeout):
    if worker:
        client, stranger = (Client(origin, owner=token_hex(16)) for _ in range(2))
    else:
        client, stranger = Client(origin), Client(origin)
        if client.details_session(case.said_a) == stranger.details_session(case.said_a):
            raise VerificationError("Independent Details visitors received the same session")
    try:
        accepted = client.request("POST", START, body=case.submission()).read_json(202, "GSEA submission")
    except TransportError as error:
        raise VerificationError("GSEA submission outcome is unknown. No second POST was sent.") from error
    if not isinstance(accepted, dict):
        raise VerificationError("The server did not return a valid accepted GSEA job")
    job = accepted.get("jobId")
    if not isinstance(job, str) or not JOB_ID.fullmatch(job) or accepted.get("state") not in {"queued", "running", "done"}:
        raise VerificationError("The server did not return a valid accepted GSEA job")
    deadline = monotonic() + timeout
    outsiders = (stranger,) if worker else (stranger, Client(origin))
    for visitor in outsiders:
        read_job(visitor, "status", job, 404, deadline)
    while monotonic() < deadline:
        status = read_job(client, "status", job, 200, deadline)
        if not isinstance(status, dict):
            raise VerificationError("The GSEA status response was not an object")
        state = status.get("state")
        if state == "done":
            for visitor in outsiders:
                read_job(visitor, "result", job, 404, deadline)
            verify_result(read_job(client, "result", job, 200, deadline), case)
            if not worker:
                verify_legacy(client, case.said_a)
            return
        if state not in {"queued", "running"}:
            raise VerificationError(f"The GSEA job ended with state {state!r}")
        sleep(min(2, max(0, deadline - monotonic())))
    raise VerificationError("The accepted GSEA job did not finish within the verification timeout")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="https://skin-multisaid.com or an exact numeric loopback HTTP origin")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--worker", action="store_true", help="Direct trusted loopback service; use test owners")
    mode.add_argument("--gateway", action="store_true", help="Use real Details sessions through the gateway")
    parser.add_argument("--pair", choices=("human", "mouse", "both"), default="both")
    parser.add_argument("--timeout", type=int, default=300, help="Polling deadline per accepted job (seconds)")
    parser.add_argument("--run", action="store_true", required=True, help="Explicitly submit the selected acceptance jobs")
    args = parser.parse_args()
    loopback = re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", args.origin)
    if args.origin != PUBLIC and (not loopback or not 1 <= urlsplit(args.origin).port <= 65535):
        parser.error("Use the public MultiSAID origin or an exact numeric loopback HTTP origin")
    if args.worker and not loopback:
        parser.error("Only a trusted loopback worker accepts owner headers")
    if args.timeout < 1:
        parser.error("Use a positive polling deadline")
    try:
        for case in (CASES.values() if args.pair == "both" else [CASES[args.pair]]):
            verify_case(args.origin, case, worker=args.worker, timeout=args.timeout)
    except (AssertionError, KeyError, TypeError, VerificationError, TransportError) as error:
        parser.exit(1, f"Verification failed: {error or 'Result values differ from the archived evidence.'}\n")


if __name__ == "__main__":
    main()
