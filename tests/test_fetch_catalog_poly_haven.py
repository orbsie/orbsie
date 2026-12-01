import contextlib
import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "fetch-catalog-poly-haven.py"
SPEC = importlib.util.spec_from_file_location("fetch_catalog_poly_haven", SCRIPT)
FETCHER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(FETCHER)


def digest(data):
    return hashlib.sha256(data).hexdigest()


class PrepareTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.asset_id = "test_asset"
        self.license = b"Creative Commons Legal Code CC0 1.0 Universal\n"
        self.files_hash = "a" * 40
        self.member_data = {
            "mesh.bin": b"mesh-bytes",
            "base.png": b"base-map",
            "normal.png": b"normal-map",
            "metal.png": b"metal-map",
        }
        self.gltf = json.dumps({
            "buffers": [{"uri": "mesh.bin"}],
            "images": [{"uri": "base.png"}, {"uri": "normal.png"}, {"uri": "metal.png"}],
        }, separators=(",", ":")).encode()
        self.gltf_url = "https://dl.polyhaven.org/file/test/model.gltf"
        self.member_urls = {
            name: f"https://dl.polyhaven.org/file/test/{name}" for name in self.member_data
        }
        descriptors = {
            name: {
                "url": self.member_urls[name],
                "size": len(data),
                "md5": __import__("hashlib").md5(data, usedforsecurity=False).hexdigest(),
            }
            for name, data in self.member_data.items()
        }
        self.source = {
            "url": self.gltf_url,
            "size": len(self.gltf),
            "md5": __import__("hashlib").md5(self.gltf, usedforsecurity=False).hexdigest(),
            "include": descriptors,
        }
        self.files_json = json.dumps({"gltf": {"1k": {"gltf": self.source}}}).encode()
        self.inventory = json.dumps({self.asset_id: {
            "name": "Test Asset",
            "authors": {"Example Artist": "All"},
            "files_hash": self.files_hash,
        }}).encode()
        self.plan = {
            "downloadedAt": "2026-12-01",
            "candidates": [{
                "assetId": self.asset_id,
                "label": "Test prop",
                "summary": "A test prop for a deterministic offline acquisition check.",
                "tags": ["test prop", "offline fixture"],
                "collision": "none",
            }],
        }
        self.plan_path = self.root / "plan.json"
        self.write_plan(self.plan)

    def tearDown(self):
        self.temp.cleanup()

    def write_plan(self, plan):
        self.plan_path.write_text(json.dumps(plan), encoding="utf-8")

    def fake_fetch(self, url, path, limit):
        if url == f"{FETCHER.API}/assets?type=models":
            data = self.inventory
        elif url == f"{FETCHER.API}/files/{self.asset_id}":
            data = self.files_json
        elif url == FETCHER.LEGAL_CODE:
            data = self.license
        elif url == self.gltf_url:
            data = self.gltf
        else:
            data = next((value for name, value in self.member_data.items() if url == self.member_urls[name]), None)
            if data is None:
                raise AssertionError(f"Unexpected URL: {url}")
        if len(data) > limit:
            raise AssertionError(f"Fixture exceeds requested transfer cap: {url}")
        path.write_bytes(data)
        return data

    def run_prepare(self, output, fetcher):
        stream = io.StringIO()
        with patch.object(FETCHER, "fetch", side_effect=fetcher), contextlib.redirect_stdout(stream):
            failed = FETCHER.prepare(self.plan_path, output)
        lines = [json.loads(line) for line in stream.getvalue().splitlines()]
        return failed, lines

    def test_deterministic_stage_record_archive_and_cache_resume(self):
        first = self.root / "first"
        second = self.root / "second"
        failed_first, first_lines = self.run_prepare(first, self.fake_fetch)
        failed_second, second_lines = self.run_prepare(second, self.fake_fetch)
        self.assertFalse(failed_first)
        self.assertFalse(failed_second)
        first_record = Path(first_lines[0]["record"])
        second_record = Path(second_lines[0]["record"])
        first_archive = Path(first_lines[0]["archive"])
        second_archive = Path(second_lines[0]["archive"])
        self.assertEqual(first_record.read_bytes(), second_record.read_bytes())
        self.assertEqual(first_archive.read_bytes(), second_archive.read_bytes())
        record = json.loads(first_record.read_text(encoding="utf-8"))
        self.assertEqual(record["textureProfile"], "compact")
        self.assertEqual(record["assets"][0]["label"], "Test prop")
        self.assertEqual(digest(first_archive.read_bytes()), record["archiveSha256"])

        restored = self.root / "restored"
        restored.mkdir()
        work = restored / "work"
        work.mkdir()
        with patch.object(FETCHER, "fetch", side_effect=self.fake_fetch):
            restored_archive = FETCHER.rebuild(
                record, json.loads(self.inventory), self.license, restored, work
            )
        self.assertEqual(first_archive.read_bytes(), restored_archive.read_bytes())

        def unexpected_fetch(*_args):
            raise AssertionError("A valid cached pair should resume without network access")

        failed_cached, cached_lines = self.run_prepare(first, unexpected_fetch)
        self.assertFalse(failed_cached)
        self.assertTrue(cached_lines[0]["cached"])
        self.assertEqual(cached_lines[0]["status"], "prepared")

    def test_invalid_and_duplicate_inputs_fail_before_output_or_network(self):
        duplicate = json.loads(json.dumps(self.plan))
        duplicate["candidates"].append(dict(duplicate["candidates"][0]))
        self.write_plan(duplicate)
        output = self.root / "invalid-output"
        with patch.object(FETCHER, "fetch") as fetch:
            with self.assertRaisesRegex(ValueError, "Duplicate candidate"):
                FETCHER.prepare(self.plan_path, output)
            fetch.assert_not_called()
        self.assertFalse(output.exists())

        self.plan_path.write_text(
            '{"downloadedAt":"2026-12-01","downloadedAt":"2026-12-02","candidates":[]}',
            encoding="utf-8",
        )
        with self.assertRaisesRegex(ValueError, "Duplicate JSON object key"):
            FETCHER.prepare(self.plan_path, output)
        self.assertFalse(output.exists())

    def test_candidate_failure_isolated_and_valid_pair_resumes(self):
        plan = json.loads(json.dumps(self.plan))
        plan["candidates"].append({
            "assetId": "missing_asset",
            "label": "Missing prop",
            "summary": "A candidate absent from the publisher inventory.",
            "tags": ["missing prop", "failure fixture"],
            "collision": "none",
        })
        self.write_plan(plan)
        output = self.root / "mixed"
        failed, lines = self.run_prepare(output, self.fake_fetch)
        self.assertTrue(failed)
        self.assertEqual([line["status"] for line in lines], ["prepared", "failed"])
        self.assertTrue(Path(lines[0]["archive"]).is_file())
        self.assertIn("missing_asset", lines[1]["error"])

        calls = []

        def tracking_fetch(url, path, limit):
            calls.append(url)
            return self.fake_fetch(url, path, limit)

        failed_again, resumed_lines = self.run_prepare(output, tracking_fetch)
        self.assertTrue(failed_again)
        self.assertEqual([line["status"] for line in resumed_lines], ["prepared", "failed"])
        self.assertTrue(resumed_lines[0]["cached"])
        self.assertNotIn(f"{FETCHER.API}/files/{self.asset_id}", calls)

    def test_two_prepared_archives_keep_their_individual_hashes(self):
        second_id = "second_asset"
        plan = json.loads(json.dumps(self.plan))
        plan["candidates"].append({**plan["candidates"][0], "assetId": second_id})
        self.write_plan(plan)
        inventory = json.loads(self.inventory)
        inventory[second_id] = {**inventory[self.asset_id], "name": "Second Asset"}
        self.inventory = json.dumps(inventory).encode()

        def fetch_two(url, path, limit):
            if url == f"{FETCHER.API}/files/{second_id}":
                url = f"{FETCHER.API}/files/{self.asset_id}"
            return self.fake_fetch(url, path, limit)

        output = self.root / "two-archives"
        failed, lines = self.run_prepare(output, fetch_two)
        self.assertFalse(failed)
        self.assertEqual([line["status"] for line in lines], ["prepared", "prepared"])
        for line in lines:
            record = json.loads(Path(line["record"]).read_text(encoding="utf-8"))
            self.assertEqual(digest(Path(line["archive"]).read_bytes()), record["archiveSha256"])
        self.assertNotEqual(Path(lines[0]["archive"]).read_bytes(), Path(lines[1]["archive"]).read_bytes())
        failed, resumed = self.run_prepare(output, lambda *args: self.fail("Resume accessed the network"))
        self.assertFalse(failed)
        self.assertTrue(all(line["cached"] for line in resumed))


if __name__ == "__main__":
    unittest.main()
