"""Loopback service for exploratory GSEA of completed Details comparisons."""

import argparse
from collections import deque
from dataclasses import dataclass
from functools import partial
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import logging
from pathlib import Path
import re
import secrets
import subprocess
import sys
from threading import Condition, Thread
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from details_gsea import GMT_CATALOG, comparison_job_id, run_details_gsea


LOOPBACK = "127.0.0.1"
ARCHIVE_ORIGIN = "http://127.0.0.1:8054"
OWNER_HEADER = "X-MultiSAID-Details-GSEA-Owner"
ID = re.compile(r"[0-9a-f]{32}")
SAID = re.compile(r"SAID[0-9]{3}")
GSE = re.compile(r"GSE[0-9]+")
GSM = re.compile(r"GSM[0-9]+")
START_ROUTE = "/details-gsea"
STATUS_ROUTE = "/details-gsea/status"
RESULT_ROUTE = "/details-gsea/result"
ACTIVE = {"queued", "running"}
MAX_REQUEST = 2_048
MAX_CATALOG = 256 * 1_024
MAX_STATUS = 64 * 1_024
MAX_RANKING = 16 * 1_024 * 1_024
MAX_RESULT = 16 * 1_024 * 1_024
MAX_STORED_RESULT_BYTES = 48 * 1_024 * 1_024
JOB_CAPACITY = 24
ACTIVE_CAPACITY = 6
RETENTION_SECONDS = 15 * 60
ANALYSIS_TIMEOUT = 20 * 60
LOG = logging.getLogger(__name__)


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class ArchiveError(Exception):
    """A safe analysis error suitable to return to the submitting browser."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


ARCHIVE_OPENER = build_opener(ProxyHandler({}), NoRedirect())


@dataclass(frozen=True)
class AnalysisRequest:
    comparison_job_id: str
    said_a: str
    said_b: str
    cell_type: str
    gmt_file: str


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Repeated JSON field")
    return fields


def parse_request(body):
    try:
        value = json.loads(body, object_pairs_hook=_unique_fields)
    except (UnicodeError, ValueError, RecursionError) as error:
        raise ApiError(400, "Send a valid JSON analysis request.") from error
    fields = {"comparisonJobId", "saidA", "saidB", "cellType", "gmtFile"}
    if not isinstance(value, dict) or value.keys() != fields or not all(isinstance(v, str) for v in value.values()):
        raise ApiError(400, "Select two samples, one cell type, and a registered gene-set library.")
    try:
        expected = comparison_job_id(value["saidA"], value["saidB"])
    except ValueError as error:
        raise ApiError(400, "Select two distinct sample accessions.") from error
    if value["comparisonJobId"] != expected:
        raise ApiError(400, "The archive job does not identify the ordered sample pair.")
    label = value["cellType"]
    if not label.strip() or len(label) > 256 or any(ord(ch) < 32 or ord(ch) == 127 for ch in label):
        raise ApiError(400, "Select one archived cell type.")
    filename = value["gmtFile"]
    if not any(filename in entries for entries in GMT_CATALOG.values()):
        raise ApiError(400, "Select a registered gene-set library.")
    return AnalysisRequest(expected, value["saidA"], value["saidB"], label, filename)


def _archive_json(path, params, limit):
    request = Request(f"{ARCHIVE_ORIGIN}{path}?{urlencode(params)}",
                      headers={"Accept": "application/json"}, method="GET")
    try:
        with ARCHIVE_OPENER.open(request, timeout=15) as response:
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                raise ArchiveError("The archive returned an unexpected response.")
            data = response.read(limit + 1)
    except HTTPError as error:
        error.close()
        if error.code == 404 and path.startswith("/api/deg-compare/"):
            raise ArchiveError("The archived comparison was not found.") from error
        raise ArchiveError("The archive is temporarily unavailable.") from error
    except (OSError, URLError) as error:
        raise ArchiveError("The archive is temporarily unavailable.") from error
    if len(data) > limit:
        raise ArchiveError("The archive response exceeds the analysis size limit.")
    try:
        return json.loads(data)
    except (UnicodeError, ValueError) as error:
        raise ArchiveError("The archive returned invalid data.") from error


def _comparison_species(request):
    memberships = {request.said_a: set(), request.said_b: set()}
    for species in GMT_CATALOG:
        catalog = _archive_json("/api/datasets", {"species": species}, MAX_CATALOG)
        if not isinstance(catalog, list):
            raise ArchiveError("The dataset catalog returned invalid data.")
        for row in catalog:
            if not isinstance(row, dict):
                raise ArchiveError("The dataset catalog returned invalid data.")
            said, gse, gsm = (row.get(key) for key in ("said", "gse", "gsm"))
            if (isinstance(said, str) and SAID.fullmatch(said) and said in memberships
                    and isinstance(gse, str) and GSE.fullmatch(gse)
                    and isinstance(gsm, str) and GSM.fullmatch(gsm)):
                memberships[said].add(species)
    first, second = memberships.values()
    if len(first) != 1 or len(second) != 1:
        raise ArchiveError("One or both samples are unavailable in the public dataset catalog.")
    if first != second:
        raise ArchiveError("Select samples from the same species.")
    return first.pop()


def analyze(request, gmt_dir):
    species = _comparison_species(request)
    if request.gmt_file not in GMT_CATALOG[species]:
        raise ArchiveError("Select a gene-set library for the comparison species.")
    selection = {"jobId": request.comparison_job_id}
    status = _archive_json("/api/deg-compare/status", selection, MAX_STATUS)
    if not isinstance(status, dict) or status.get("state") != "done":
        raise ArchiveError("The archived comparison has not completed.")
    cell_types = status.get("cellTypes")
    if not isinstance(cell_types, list) or request.cell_type not in cell_types:
        raise ArchiveError("The selected cell type is unavailable for this comparison.")
    rows = _archive_json("/api/deg-compare/result",
                         {**selection, "cellType": request.cell_type, "pval": "1", "fc": "0"}, MAX_RANKING)
    if not isinstance(rows, list) or not rows:
        raise ArchiveError("The selected cell type has no archived ranking.")
    return run_details_gsea(
        rows, said_a=request.said_a, said_b=request.said_b, species_a=species, species_b=species,
        job_id=request.comparison_job_id, cell_type=request.cell_type, gmt_file=request.gmt_file, gmt_dir=gmt_dir,
    )


def _encode(payload):
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def run_analysis(request, gmt_dir):
    # The native GSEA library can hold Python's interpreter lock while fitting.
    # A separate process keeps the loopback HTTP listener and queue responsive.
    body = _encode({"comparisonJobId": request.comparison_job_id, "saidA": request.said_a, "saidB": request.said_b,
                    "cellType": request.cell_type, "gmtFile": request.gmt_file})
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--compute", "--gmt-dir", str(gmt_dir)]
    try:
        process = subprocess.run(command, input=body, stdout=subprocess.PIPE, timeout=ANALYSIS_TIMEOUT, check=False)
    except subprocess.TimeoutExpired as error:
        raise ArchiveError("The GSEA analysis exceeded its time limit.") from error
    if process.returncode == 2:
        raise ArchiveError(json.loads(process.stdout)["message"])
    if process.returncode != 0:
        raise ArchiveError("The GSEA analysis could not be completed.")
    return json.loads(process.stdout)


def compute(gmt_dir):
    try:
        data = sys.stdin.buffer.read(MAX_REQUEST + 1)
        if len(data) > MAX_REQUEST:
            raise ArchiveError("The GSEA request exceeds the analysis size limit.")
        body = _encode(analyze(parse_request(data), gmt_dir))
        if len(body) > MAX_RESULT:
            raise ArchiveError("The GSEA result exceeds the analysis size limit.")
    except (ApiError, ArchiveError) as error:
        sys.stdout.buffer.write(_encode({"message": str(error)}))
        return 2
    except Exception as error:
        LOG.error("Details GSEA computation failed (%s)", type(error).__name__)
        return 1
    sys.stdout.buffer.write(body)
    return 0


@dataclass
class Job:
    id: str
    owner: str
    request: AnalysisRequest
    state: str = "queued"
    finished_at: float | None = None
    result: bytes | None = None
    message: str | None = None


class Jobs:
    def __init__(self, gmt_dir, *, clock=monotonic):
        self.gmt_dir = gmt_dir
        self.clock = clock
        self.condition = Condition()
        self.jobs = {}
        self.waiting = deque()
        self.closed = False
        self.worker = Thread(target=self._work, name="details-gsea", daemon=True)
        self.worker.start()

    def _expire(self):
        expires_before = self.clock() - RETENTION_SECONDS
        for job in tuple(self.jobs.values()):
            if job.finished_at is not None and job.finished_at <= expires_before:
                del self.jobs[job.id]

    def _evict_oldest(self, *, exclude=None):
        oldest = min((job for job in self.jobs.values()
                      if job.finished_at is not None and job.id != exclude),
                     key=lambda job: job.finished_at, default=None)
        if oldest is None:
            return False
        del self.jobs[oldest.id]
        return True

    def submit(self, owner, request):
        with self.condition:
            self._expire()
            active = [job for job in self.jobs.values() if job.state in ACTIVE]
            for job in active:
                if job.owner == owner:
                    if job.request == request:
                        return {"jobId": job.id, "state": job.state}
                    raise ApiError(409, "This browser already has an active GSEA analysis.")
            if (self.closed or len(active) >= ACTIVE_CAPACITY
                    or (len(self.jobs) >= JOB_CAPACITY and not self._evict_oldest())):
                raise ApiError(429, "The GSEA queue is full. Try again shortly.")
            job = Job(secrets.token_hex(16), owner, request)
            self.jobs[job.id] = job
            self.waiting.append(job)
            self.condition.notify()
            return {"jobId": job.id, "state": job.state}

    def read(self, owner, job_id, *, result=False):
        with self.condition:
            self._expire()
            job = self.jobs.get(job_id)
            if job is None or not secrets.compare_digest(job.owner, owner):
                raise ApiError(404, "The GSEA analysis was not found.")
            if result:
                if job.state != "done":
                    raise ApiError(409, job.message or "The GSEA result is not ready.")
                return job.result
            return {"state": job.state, **({"message": job.message} if job.message else {})}

    def _work(self):
        while True:
            with self.condition:
                self._expire()
                while not self.waiting and not self.closed:
                    expiration = min((job.finished_at + RETENTION_SECONDS for job in self.jobs.values()
                                      if job.finished_at is not None), default=None)
                    timeout = None if expiration is None else max(0, expiration - self.clock())
                    self.condition.wait(timeout)
                    self._expire()
                if self.closed:
                    return
                job = self.waiting.popleft()
                job.state = "running"
            outcome = None
            message = None
            try:
                outcome = _encode(run_analysis(job.request, self.gmt_dir))
                if len(outcome) > MAX_RESULT:
                    raise ArchiveError("The GSEA result exceeds the analysis size limit.")
            except ArchiveError as error:
                message = str(error)
            except Exception as error:
                LOG.error("Details GSEA worker failed (%s)", type(error).__name__)
                message = "The GSEA analysis could not be completed."
            with self.condition:
                job.finished_at = self.clock()
                job.state = "error" if message else "done"
                job.message = message
                job.result = None if message else outcome
                stored = sum(len(saved.result) for saved in self.jobs.values() if saved.result is not None)
                while stored > MAX_STORED_RESULT_BYTES and self._evict_oldest(exclude=job.id):
                    stored = sum(len(saved.result) for saved in self.jobs.values() if saved.result is not None)

    def close(self):
        with self.condition:
            self.closed = True
            self.condition.notify()
        self.worker.join(timeout=1)


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, jobs, **kwargs):
        self.jobs = jobs
        super().__init__(*args, **kwargs)

    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def log_message(self, format, *args):
        pass

    def _owner(self):
        values = self.headers.get_all(OWNER_HEADER, [])
        if len(values) != 1 or not ID.fullmatch(values[0]):
            raise ApiError(403, "A valid GSEA analysis owner is required.")
        return values[0]

    def _respond(self, status, payload):
        body = payload if isinstance(payload, bytes) else _encode(payload)
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

    def _error(self, error):
        self._respond(error.status, {"message": str(error)})

    def do_POST(self):
        try:
            owner = self._owner()
            if self.path != START_ROUTE:
                raise ApiError(404, "The GSEA route was not found.")
            lengths = self.headers.get_all("Content-Length", [])
            types = self.headers.get_all("Content-Type", [])
            if self.headers.get_all("Transfer-Encoding") or len(lengths) != 1:
                raise ApiError(400, "Send a bounded GSEA request body.")
            if not re.fullmatch(r"[0-9]{1,5}", lengths[0]) or not 0 < int(lengths[0]) <= MAX_REQUEST:
                raise ApiError(413, "The GSEA request is empty or exceeds the size limit.")
            if len(types) != 1 or self.headers.get_content_type() != "application/json":
                raise ApiError(415, "Send the GSEA request as JSON.")
            try:
                body = self.rfile.read(int(lengths[0]))
            except TimeoutError as error:
                raise ApiError(400, "The GSEA request ended before its declared length.") from error
            if len(body) != int(lengths[0]):
                raise ApiError(400, "The GSEA request ended before its declared length.")
            self._respond(202, self.jobs.submit(owner, parse_request(body)))
        except ApiError as error:
            self._error(error)

    def do_GET(self):
        try:
            owner = self._owner()
            try:
                target = urlsplit(self.path)
            except ValueError as error:
                raise ApiError(400, "The GSEA request path is invalid.") from error
            if target.scheme or target.netloc or target.fragment or target.path not in (STATUS_ROUTE, RESULT_ROUTE):
                raise ApiError(404, "The GSEA route was not found.")
            try:
                pairs = parse_qsl(target.query, keep_blank_values=True, strict_parsing=True, max_num_fields=1)
            except ValueError as error:
                raise ApiError(400, "Send one valid GSEA job ID.") from error
            if len(pairs) != 1 or pairs[0][0] != "jobId" or not ID.fullmatch(pairs[0][1]):
                raise ApiError(400, "Send one valid GSEA job ID.")
            response = self.jobs.read(owner, pairs[0][1], result=target.path == RESULT_ROUTE)
            self._respond(200, response)
        except ApiError as error:
            self._error(error)


class LoopbackServer(HTTPServer):
    request_queue_size = 16


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18093)
    parser.add_argument("--gmt-dir", type=Path, required=True)
    parser.add_argument("--compute", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not 1 <= args.port <= 65_535:
        parser.error("Choose a valid loopback port.")
    if not args.gmt_dir.is_dir():
        parser.error("The GMT directory is unavailable.")
    if args.compute:
        return compute(args.gmt_dir)
    jobs = Jobs(args.gmt_dir)
    try:
        with LoopbackServer((LOOPBACK, args.port), partial(Handler, jobs=jobs)) as server:
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        jobs.close()


if __name__ == "__main__":
    raise SystemExit(main())
