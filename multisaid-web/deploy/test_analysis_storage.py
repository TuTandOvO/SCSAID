"""Exercise only synthetic folders and mocked status endpoints."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import analysis_storage as audit


class JobPolicy(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.job = self.root / "0123abcd"
        self.job.mkdir()
        self.job.chmod(0o755)
        self.file = self.job / "meta.tsv"
        self.file.write_text("synthetic")
        self.file.chmod(0o644)
        self.mock("JOBS", self.root)
        self.mock("trusted", lambda info, mode: info.st_mode == mode and info.st_uid == os.getuid())
        self.mock("check_mounts", lambda **kwargs: None)
        self.mock("active_inodes", set)
        self.mock("generation", lambda: "process")
        self.missing = self.mock("missing", return_value=True)
        self.record = audit.snapshot(self.job)
        self.assertTrue(self.record)
        self.before = max(s.changed for s in self.record.values()) + 10**10

    def mock(self, name, *args, **kwargs):
        p = patch.object(audit, name, *args, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def check(self, before=None, busy=()):
        return audit.eligible(self.job, self.record, before or self.before, busy)

    def remove(self):
        audit.remove_orphan(self.job, self.record, "process")

    def test_old_missing(self):
        self.assertEqual(self.check(), "unreachable")
        self.assertTrue(self.file.exists())

    def test_recency_boundary(self):
        self.assertEqual(self.check(self.record["meta.tsv"].modified), "recent_or_current_process")
        self.missing.assert_not_called()

    def test_open_file_and_directory(self):
        for item in self.record.values():
            self.assertEqual(self.check(busy={(item.device, item.inode)}), "open")
        self.missing.assert_not_called()

    def test_registered(self):
        self.missing.return_value = False
        self.assertEqual(self.check(), "registered")
        with self.assertRaises(RuntimeError):
            self.remove()
        self.assertTrue(self.file.exists())

    def test_unknown_and_links(self):
        other = self.job / "microenvs.tsv"
        other.symlink_to(self.file)
        self.assertIsNone(audit.snapshot(self.job))
        other.unlink()
        os.link(self.file, other)
        self.assertIsNone(audit.snapshot(self.job))
        other.unlink()
        other.mkdir()
        self.assertIsNone(audit.snapshot(self.job))
        other.rmdir()
        (self.job / "extra").touch()
        self.assertIsNone(audit.snapshot(self.job))

    def test_report_layout(self):
        files = {"meta.tsv", "microenvs.tsv"} | audit.OUTPUT
        self.assertFalse(audit.complete(files))
        files |= {"statistical_analysis_" + key + "_12_23_34_45.txt" for key in audit.TYPES}
        self.assertTrue(audit.complete(files))
        files.remove("statistical_analysis_means_12_23_34_45.txt")
        files.add("statistical_analysis_means_12_23_34_46.txt")
        self.assertFalse(audit.complete(files))

    def test_changed_and_restarted(self):
        self.mock("generation", lambda: "restarted")
        with self.assertRaises(RuntimeError):
            self.remove()
        self.file.write_text("modified after scan")
        self.assertEqual(self.check(), "changed")
        self.assertTrue(self.file.exists())

    def test_detect_changes_while_verifying_status(self):
        def change(_):
            self.file.write_text("new data")
            return True
        self.missing.side_effect = change
        with self.assertRaises(RuntimeError):
            self.remove()
        self.assertEqual(self.file.read_text(), "new data")

    def test_registration_after_rename_retains_isolate(self):
        self.missing.side_effect = [True, False]
        with self.assertRaises(RuntimeError):
            self.remove()
        self.assertFalse(self.job.exists())
        held, = self.root.glob(".storage-check-*")
        self.assertEqual((held / self.job.name / self.file.name).read_text(), "synthetic")

    def test_opened_after_rename(self):
        item = self.record["meta.tsv"]
        self.mock("active_inodes", side_effect=[set(), {(item.device, item.inode)}])
        with self.assertRaises(RuntimeError):
            self.remove()
        held, = self.root.glob(".storage-check-*")
        self.assertEqual((held / self.job.name / self.file.name).read_text(), "synthetic")

    def test_partial_removal_is_not_restored(self):
        extra = self.job / "microenvs.tsv"
        extra.write_text("preserve")
        extra.chmod(0o644)
        self.record = audit.snapshot(self.job)
        unlink = os.unlink

        def interrupted(name, **kwargs):
            if name == extra.name:
                raise OSError("interruption")
            unlink(name, **kwargs)

        with patch("analysis_storage.os.unlink", side_effect=interrupted):
            with self.assertRaises(OSError):
                self.remove()
        self.assertFalse(self.job.exists())
        held, = self.root.glob(".storage-check-*")
        self.assertEqual((held / self.job.name / extra.name).read_text(), "preserve")

    def test_approved_path_only(self):
        other = self.root / "other"
        other.write_text("keep")
        self.remove()
        self.assertEqual(list(self.root.iterdir()), [other])
        self.assertEqual(other.read_text(), "keep")

    def test_usage_skips_links(self):
        other = self.root / "other"
        other.symlink_to(self.file)
        os.link(self.file, self.job / "hard-link")
        self.assertEqual(audit.usage(self.root)["files"], 1)


class Status(unittest.TestCase):
    @patch("analysis_storage.http.client.HTTPConnection")
    def test_exact_response(self, connection):
        response = connection.return_value.getresponse.return_value
        for status, payload, outcome in [(404, {"error": "Job not found"}, True),
                                         (200, {"status": "completed"}, False),
                                         (404, {"error": "Unknown route"}, None),
                                         (500, {"error": "Job not found"}, None)]:
            response.status = status
            response.read.return_value = json.dumps(payload).encode()
            if outcome is None:
                with self.assertRaises(RuntimeError):
                    audit.missing("0123abcd")
            else:
                self.assertEqual(audit.missing("0123abcd"), outcome)
        with self.assertRaises(RuntimeError):
            audit.missing("../files")

    def test_bind_mount_blocks_scan(self):
        mount = b"123 100 8:1 / " + os.fsencode(audit.JOBS) + b"/abcd1234 rw - ext4 /dev/vda rw\n"
        with patch("builtins.open", unittest.mock.mock_open(read_data=mount)):
            with self.assertRaises(RuntimeError):
                audit.check_mounts()

    def test_only_sandbox_self_bind_is_writable(self):
        target = os.fsencode(audit.JOBS)
        mount = b"123 100 8:1 " + target + b" " + target + b" rw - ext4 /dev/vda rw\n"
        scenarios = [
            (b"", mount, True, False, True),
            (mount, mount, True, False, False),
            (b"", mount.replace(target, b"/elsewhere", 1), True, False, False),
            (b"", mount, False, False, False),
            (b"", mount, True, True, False),
            (b"", b"", True, False, False),
            (b"", mount + mount, True, False, False),
            (b"", mount.replace(b" rw ", b" ro "), True, False, False),
        ]
        for host, local, same, parent_rw, ok in scenarios:
            def fake_open(name, mode):
                return unittest.mock.mock_open(read_data=host if "/1/" in name else local)()

            def writable(path, mode):
                return path == audit.JOBS or parent_rw

            with self.subTest(host=host, local=local, same=same, parent_rw=parent_rw), \
                    patch("builtins.open", fake_open), patch("os.path.samefile", return_value=same), \
                    patch("os.access", writable):
                if ok:
                    audit.check_mounts(applying=True)
                else:
                    with self.assertRaises(RuntimeError):
                        audit.check_mounts(applying=True)


if __name__ == "__main__":
    unittest.main()
