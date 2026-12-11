"""Local HTTP, queue, and archived-input contract tests for Details GSEA."""

from contextlib import closing
from email.message import Message
from functools import partial
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
from subprocess import CompletedProcess, TimeoutExpired
from threading import Event, Thread
from time import monotonic, sleep
import unittest
from unittest.mock import call, patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import details_gsea_service as service


OWNER_A = "a" * 32
OWNER_B = "b" * 32
HUMAN_GMT = "MSigDB_Hallmark_2020.gmt"
MOUSE_GMT = "mh.all.v2026.1.Mm.symbols.gmt"
FIXTURE_RESULT = {"status": "completed", "rows": [{"term": "fixture"}], "provenance": {"scope": "exploratory"}}


def request_body(**changes):
    first, second = "SAID214", "SAID120"
    body = {
        "comparisonJobId": service.comparison_job_id(first, second),
        "saidA": first, "saidB": second, "cellType": "Immune", "gmtFile": HUMAN_GMT,
    }
    return json.dumps(body | changes).encode()


def dataset(said, *, accession="GSM3892582"):
    return {"said": said, "gse": "GSE132802", "gsm": accession, "condition": "Fixture"}


class ArchiveContractTests(unittest.TestCase):
    def setUp(self):
        self.request = service.parse_request(request_body())
        self.rows = [{"gene": "KRT14", "cell_type": "Immune", "score": -2.3, "pval_adj": 1.0}]
        handle = patch.object(service, "_archive_json")
        self.archive = handle.start()
        self.addCleanup(handle.stop)
        handle = patch.object(service, "run_details_gsea", return_value=FIXTURE_RESULT)
        self.fit = handle.start()
        self.addCleanup(handle.stop)
        self.humans = [dataset("SAID214"), dataset("SAID120", accession="GSM7964420")]

    def test_reads_the_full_archived_ranking_for_the_exact_cell_type(self):
        self.archive.side_effect = [self.humans, [], {"state": "done", "cellTypes": ["Immune"]}, self.rows]
        self.assertEqual(service.analyze(self.request, Path("gmt")), FIXTURE_RESULT)
        self.assertEqual(self.archive.call_args_list, [
            call("/api/datasets", {"species": "human"}, service.MAX_CATALOG),
            call("/api/datasets", {"species": "mouse"}, service.MAX_CATALOG),
            call("/api/deg-compare/status", {"jobId": self.request.comparison_job_id}, service.MAX_STATUS),
            call("/api/deg-compare/result", {"jobId": self.request.comparison_job_id, "cellType": "Immune",
                                             "pval": "1", "fc": "0"}, service.MAX_RANKING),
        ])
        self.fit.assert_called_once_with(
            self.rows, said_a="SAID214", said_b="SAID120", species_a="human", species_b="human",
            job_id=self.request.comparison_job_id, cell_type="Immune", gmt_file=HUMAN_GMT, gmt_dir=Path("gmt"),
        )

    def test_unadmitted_ambiguous_and_mixed_species_never_read_rankings(self):
        unknown = [dataset("SAID214"), dataset("SAID120", accession="bad-identifier")]
        cases = [
            (unknown, [], "unavailable"),
            (self.humans, [dataset("SAID214")], "unavailable"),
            (self.humans[:1], self.humans[1:], "same species"),
        ]
        for humans, mice, message in cases:
            with self.subTest(message=message, mice=mice):
                self.archive.reset_mock()
                self.archive.side_effect = [humans, mice]
                with self.assertRaisesRegex(service.ArchiveError, message):
                    service.analyze(self.request, Path("gmt"))
                self.assertEqual(self.archive.call_count, 2)
        self.fit.assert_not_called()

    def test_wrong_library_unfinished_archive_and_wrong_cell_type_are_errors(self):
        self.archive.side_effect = [self.humans, []]
        wrong_library = service.parse_request(request_body(gmtFile=MOUSE_GMT))
        with self.assertRaisesRegex(service.ArchiveError, "comparison species"):
            service.analyze(wrong_library, Path("gmt"))
        self.assertEqual(self.archive.call_count, 2)

        for status, message in [
            ({"state": "running", "cellTypes": ["Immune"]}, "has not completed"),
            ({"state": "done", "cellTypes": ["immune"]}, "selected cell type is unavailable"),
            ({"state": "done"}, "selected cell type is unavailable"),
        ]:
            with self.subTest(status=status):
                self.archive.reset_mock()
                self.archive.side_effect = [self.humans, [], status]
                with self.assertRaisesRegex(service.ArchiveError, message):
                    service.analyze(self.request, Path("gmt"))
                self.assertEqual(self.archive.call_count, 3)
        self.fit.assert_not_called()

    def test_empty_archive_result_does_not_start_enrichment(self):
        self.archive.side_effect = [self.humans, [], {"state": "done", "cellTypes": ["Immune"]}, []]
        with self.assertRaisesRegex(service.ArchiveError, "no archived ranking"):
            service.analyze(self.request, Path("gmt"))
        self.fit.assert_not_called()


class ArchiveTransportTests(unittest.TestCase):
    def test_fixed_loopback_get_url_and_size_limit(self):
        class Response(BytesIO):
            status = 200
            headers = Message()

        Response.headers["Content-Type"] = "application/json"
        with patch.object(service.ARCHIVE_OPENER, "open", return_value=Response(b'{"data":"long"}')) as opener:
            with self.assertRaisesRegex(service.ArchiveError, "exceeds the analysis size limit"):
                service._archive_json("/api/deg-compare/result", {"cellType": "T & B cells"}, 8)
        request = opener.call_args.args[0]
        url = urlsplit(request.full_url)
        self.assertEqual((url.scheme, url.hostname, url.port), ("http", "127.0.0.1", 8054))
        self.assertEqual(url.path, "/api/deg-compare/result")
        self.assertEqual(parse_qs(url.query), {"cellType": ["T & B cells"]})
        self.assertEqual(request.get_method(), "GET")

    def test_redirects_are_disabled_and_upstream_errors_are_sanitized(self):
        self.assertIsNone(service.NoRedirect().redirect_request(None, None, 302, "", None, "https://example.com"))
        error = HTTPError("http://127.0.0.1:8054/api/deg-compare/status", 404, "private detail", None,
                          BytesIO(b"sensitive error text"))
        with patch.object(service.ARCHIVE_OPENER, "open", side_effect=error):
            with self.assertRaisesRegex(service.ArchiveError, r"^The archived comparison was not found\.$"):
                service._archive_json("/api/deg-compare/status", {"jobId": "unused"}, 256)


class ProcessTests(unittest.TestCase):
    def test_fitting_uses_a_private_child_and_preserves_validation_errors(self):
        request = service.parse_request(request_body())
        replies = [CompletedProcess([], 0, json.dumps(FIXTURE_RESULT).encode()),
                   CompletedProcess([], 2, b'{"message":"The archived comparison has not completed."}'),
                   TimeoutExpired([], service.ANALYSIS_TIMEOUT)]
        with patch.object(service.subprocess, "run", side_effect=replies) as spawn:
            self.assertEqual(service.run_analysis(request, Path("gmt")), FIXTURE_RESULT)
            command = spawn.call_args.args[0]
            self.assertEqual(command[-3:], ["--compute", "--gmt-dir", "gmt"])
            self.assertEqual(service.parse_request(spawn.call_args.kwargs["input"]), request)
            self.assertEqual(spawn.call_args.kwargs["timeout"], service.ANALYSIS_TIMEOUT)
            with self.assertRaisesRegex(service.ArchiveError, "archived comparison"):
                service.run_analysis(request, Path("gmt"))
            with self.assertRaisesRegex(service.ArchiveError, "time limit"):
                service.run_analysis(request, Path("gmt"))


class LoopbackTests(unittest.TestCase):
    def setUp(self):
        self.now = 100.0
        self.jobs = service.Jobs(Path("gmt"), clock=lambda: self.now)
        self.addCleanup(self.jobs.close)
        self.server = service.LoopbackServer(("127.0.0.1", 0), partial(service.Handler, jobs=self.jobs))
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        self.addCleanup(self.server.shutdown)

    def request(self, method, path, *, owner=OWNER_A, body=None, content_type="application/json"):
        headers = {service.OWNER_HEADER: owner} if owner is not None else {}
        if body is not None:
            headers["Content-Type"] = content_type
        connection = HTTPConnection(*self.server.server_address, timeout=3)
        try:
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def submit(self, body=None, owner=OWNER_A):
        return self.request("POST", service.START_ROUTE, owner=owner,
                            body=request_body() if body is None else body)

    def read(self, job_id, *, owner=OWNER_A, result=False):
        path = service.RESULT_ROUTE if result else service.STATUS_ROUTE
        return self.request("GET", f"{path}?jobId={job_id}", owner=owner)

    def wait_for(self, job_id, state, *, owner=OWNER_A):
        deadline = monotonic() + 2
        while monotonic() < deadline:
            status, body = self.read(job_id, owner=owner)
            self.assertEqual(status, 200)
            if body["state"] == state:
                return body
            sleep(0.01)
        self.fail(f"Job did not reach the {state} state")

    def test_owner_and_request_shape_are_checked_before_queueing(self):
        for owner in (None, "A" * 32, "a" * 31):
            self.assertEqual(self.submit(owner=owner)[0], 403)
        with closing(HTTPConnection(*self.server.server_address, timeout=3)) as connection:
            connection.putrequest("POST", service.START_ROUTE)
            connection.putheader(service.OWNER_HEADER, OWNER_A)
            connection.putheader(service.OWNER_HEADER, OWNER_A)
            connection.putheader("Content-Type", "application/json")
            connection.putheader("Content-Length", "2")
            connection.endheaders(b"{}")
            self.assertEqual(connection.getresponse().status, 403)
        invalid = [
            request_body(comparisonJobId="a" * 16),
            request_body(saidA="SAID120", saidB="SAID214"),
            request_body(cellType=" "),
            request_body(gmtFile="../" + HUMAN_GMT),
            request_body(extra="invalid"),
            b'{"saidA":"SAID214","saidA":"SAID120"}',
        ]
        for body in invalid:
            with self.subTest(body=body):
                self.assertEqual(self.submit(body)[0], 400)
        self.assertEqual(self.submit(b"x" * (service.MAX_REQUEST + 1))[0], 413)
        self.assertEqual(self.request("POST", service.START_ROUTE, body=b"{}", content_type="text/plain")[0], 415)
        self.assertEqual(self.request("GET", service.STATUS_ROUTE + "?jobId=invalid")[0], 400)
        self.assertEqual(self.jobs.jobs, {})

    def test_single_worker_idempotency_owner_isolation_and_queue_capacity(self):
        running = Event()
        release = Event()
        self.addCleanup(release.set)

        def controlled(request, gmt_dir):
            running.set()
            if not release.wait(3):
                raise RuntimeError("test did not release worker")
            return FIXTURE_RESULT

        with patch.object(service, "ACTIVE_CAPACITY", 2), patch.object(service, "run_analysis", side_effect=controlled) as fit:
            first_status, first = self.submit()
            self.assertEqual(first_status, 202)
            self.assertRegex(first["jobId"], r"^[0-9a-f]{32}$")
            self.assertTrue(running.wait(2))
            self.assertEqual(self.submit(), (202, {"jobId": first["jobId"], "state": "running"}))
            self.assertEqual(self.submit(request_body(cellType="Fibroblast"))[0], 409)
            self.assertEqual(self.read(first["jobId"], result=True)[0], 409)
            second_status, second = self.submit(owner=OWNER_B)
            self.assertEqual(second_status, 202)
            self.assertEqual(second["state"], "queued")
            self.assertNotEqual(first["jobId"], second["jobId"])
            self.assertEqual(self.read(first["jobId"], owner=OWNER_B), self.read("c" * 32, owner=OWNER_B))
            self.assertEqual(self.read(first["jobId"], owner=OWNER_B, result=True)[0], 404)
            self.assertEqual(self.submit(owner="d" * 32)[0], 429)
            self.assertEqual(fit.call_count, 1)
            release.set()
            self.wait_for(first["jobId"], "done")
            self.wait_for(second["jobId"], "done", owner=OWNER_B)
            self.assertEqual(self.read(first["jobId"], result=True), (200, FIXTURE_RESULT))
            self.assertEqual(self.read(second["jobId"], owner=OWNER_B, result=True), (200, FIXTURE_RESULT))
            self.assertEqual(fit.call_count, 2)
        self.now += service.RETENTION_SECONDS
        self.assertEqual(self.read(first["jobId"])[0], 404)
        self.assertEqual(self.read(second["jobId"], owner=OWNER_B, result=True)[0], 404)

    def test_engine_errors_and_oversized_results_are_safe_terminal_states(self):
        with patch.object(service, "run_analysis", side_effect=RuntimeError("private-engine-detail")):
            with self.assertLogs(service.LOG, level="ERROR") as logs:
                _, first = self.submit()
                failed = self.wait_for(first["jobId"], "error")
        self.assertEqual(failed["message"], "The GSEA analysis could not be completed.")
        self.assertIn("RuntimeError", "\n".join(logs.output))
        self.assertNotIn("private-engine-detail", "\n".join(logs.output))
        self.assertEqual(self.read(first["jobId"], result=True), (409, {"message": failed["message"]}))

        with patch.object(service, "MAX_RESULT", 12), patch.object(service, "run_analysis", return_value=FIXTURE_RESULT):
            _, second = self.submit()
            oversized = self.wait_for(second["jobId"], "error")
        self.assertIn("exceeds the analysis size limit", oversized["message"])


if __name__ == "__main__":
    unittest.main()
