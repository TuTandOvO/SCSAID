"""Run the spatial catalog contract tests with python3 -B verify_domain_api.py."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlencode

from spatial import review_api as api


class DomainAPI(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name).resolve() / "domains.json"
        archive = patch.object(api, "DOMAIN_FILE", self.path)
        archive.start()
        self.addCleanup(archive.stop)
        self.addCleanup(api.domain_markers.cache_clear)
        self.index = Mock()
        self.index.execute.return_value = {"slides": []}
        self.app = api.application(self.index)
        self.key = "human:study:section"
        self.query = urlencode({"view": "domain-markers", "dataset": self.key})

    def request(self, query, expected=200, method="GET"):
        response = []
        body = b"".join(self.app({"PATH_INFO": api.PREFIX + "catalog", "QUERY_STRING": query,
                                 "REQUEST_METHOD": method}, lambda status, headers: response.append((status, headers))))
        (status, headers), = response
        self.assertEqual(int(status.split()[0]), expected)
        self.assertEqual(dict(headers)["Cache-Control"], "no-store")
        self.assertEqual(dict(headers)["X-Content-Type-Options"], "nosniff")
        self.assertNotIn(str(self.path), body.decode())
        return json.loads(body)

    def write_archive(self, mismatch=False):
        # Small contract fixtures only. The published release is supplied outside Git.
        records = {str(i): {"dataset": str(i), "version": api.DOMAIN_VERSION} for i in range(397)}
        records[self.key] = {"dataset": "other" if mismatch else self.key,
                             "version": api.DOMAIN_VERSION, "mean": [[None, 0]], "detected": [[None, 0]]}
        raw = json.dumps({"version": api.DOMAIN_VERSION, "datasets": records}).encode()
        self.path.write_bytes(raw)
        digest = patch.object(api, "DOMAIN_SHA256", hashlib.sha256(raw).hexdigest())
        digest.start()
        self.addCleanup(digest.stop)
        return records[self.key]

    def test_exact_dataset_only(self):
        self.assertEqual(self.write_archive(), self.request(self.query))
        for key in ("human:study", self.key.upper(), self.key + " ", "../other"):
            self.request(urlencode({"view": "domain-markers", "dataset": key}), 404)
        self.index.execute.assert_not_called()

    def test_reject_bad_queries_before_opening_archive(self):
        for query in ("view=domain-markers", "view=domain-markers&dataset=", self.query + "&extra=x",
                      self.query + "&dataset=another", self.query + "&%76iew=metadata",
                      "dataset=a&dataset=b", self.query + "y" * 400):
            self.request(query, 400)
        self.request(self.query, 405, "POST")

    def test_reject_digest_mismatch(self):
        self.write_archive()
        self.path.write_bytes(self.path.read_bytes() + b" ")
        with self.assertLogs(level="ERROR"):
            self.request(self.query, 503)

    def test_reject_inconsistent_dataset_keys(self):
        self.write_archive(mismatch=True)
        with self.assertLogs(level="ERROR"):
            self.request(self.query, 503)

    def test_managed_metadata_remains_mandatory(self):
        index = self.path.parent / "current" / "index"
        with patch.object(api, "MANAGED_ROOT", self.path.parent):
            with self.assertRaises(FileNotFoundError):
                api.published_observations(index)
            folder = self.path.parent / "published-metadata"
            folder.mkdir()
            (folder / f"observations-{api.OBSERVATIONS_SHA256}.json").write_text("[]")
            with self.assertRaises(ValueError):
                api.published_observations(index)

    def test_original_views_do_not_depend_on_marker_release(self):
        with self.assertLogs(level="ERROR"):
            self.request(self.query, 503)
        self.assertEqual(self.request(""), {"slides": []})
        self.index.execute.assert_called_once_with("catalog", {})
        self.assertEqual(api.published_observations(self.path.parent / "local" / "index"), ())
        self.app = api.application(self.index, [{"dataset_id": self.key}])
        self.assertEqual(self.request("view=metadata"), {"datasets": [{"dataset_id": self.key}]})
        self.assertEqual(self.request("view=analyses&dataset=test"), {"dataset_id": "test", "analyses": []})
        self.assertEqual(self.write_archive(), self.request(self.query))


if __name__ == "__main__":
    unittest.main()
