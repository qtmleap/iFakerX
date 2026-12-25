import contextlib
import hashlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree


spec = importlib.util.spec_from_file_location(
    "phone_data", Path(__file__).with_name("prepare-phone-data.py")
)
phone_data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(phone_data)
ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "tests/fixtures/phones-20261001"
NOW = datetime(2026, 10, 19, tzinfo=timezone.utc)
NAMESPACE = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


class LaterClock(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2030, 1, 1, tzinfo=timezone.utc)


def changed_workbook(transform):
    output = io.BytesIO()
    with zipfile.ZipFile(SOURCE / "070.xlsx") as original:
        with zipfile.ZipFile(output, "w") as changed:
            for entry in original.infolist():
                content = original.read(entry.filename)
                if entry.filename == "xl/worksheets/sheet1.xml":
                    sheet = ElementTree.fromstring(content)
                    transform(sheet)
                    content = ElementTree.tostring(sheet)
                changed.writestr(entry.filename, content)
    return output.getvalue()


class PhoneDataTests(unittest.TestCase):
    def test_official_page_supplies_current_date_and_unique_mobile_table(self):
        page = phone_data.parse_index((SOURCE / "index.html").read_bytes())
        self.assertEqual(page["asOf"], "2026-10-01")
        self.assertEqual(page["tableUrl"], "https://www.soumu.go.jp/main_content/001090878.xlsx")
        self.assertTrue(page["unchangedDatesRetained"])

    def test_complete_official_grid_only_uses_explicit_empty_cells(self):
        result = phone_data.parse_workbook((SOURCE / "070.xlsx").read_bytes())
        self.assertEqual(result["tableAsOf"], "2026-09-01")
        self.assertEqual(len(result["prefixes"]), 32)
        self.assertEqual(result["assigned"], 868)
        self.assertIn("070500", result["prefixes"])
        self.assertNotIn("070100", result["prefixes"])
        self.assertTrue(all(prefix.startswith("070") and len(prefix) == 6 for prefix in result["prefixes"]))

    def test_missing_cell_is_not_an_unassigned_cell(self):
        def remove(sheet):
            row = sheet.find('.//m:row[@r="47"]', NAMESPACE)
            row.remove(row.find('m:c[@r="B47"]', NAMESPACE))
        with self.assertRaisesRegex(ValueError, "Missing allocation cell"):
            phone_data.parse_workbook(changed_workbook(remove))

    def test_truncated_or_duplicate_row_is_not_an_unassigned_range(self):
        for duplicate in [False, True]:
            def mutate(sheet):
                rows = sheet.find("m:sheetData", NAMESPACE)
                row = rows.find('m:row[@r="47"]', NAMESPACE)
                if duplicate:
                    rows.append(ElementTree.fromstring(ElementTree.tostring(row)))
                else:
                    rows.remove(row)
            with self.subTest(duplicate=duplicate), self.assertRaises(ValueError):
                phone_data.parse_workbook(changed_workbook(mutate))

    def test_formula_and_merged_cells_fail_closed(self):
        for merged in [False, True]:
            def mutate(sheet):
                if merged:
                    parent = ElementTree.SubElement(sheet, "{" + NAMESPACE["m"] + "}mergeCells")
                    ElementTree.SubElement(parent, "{" + NAMESPACE["m"] + "}mergeCell", {"ref": "B47:C47"})
                else:
                    cell = sheet.find('.//m:c[@r="B47"]', NAMESPACE)
                    ElementTree.SubElement(cell, "{" + NAMESPACE["m"] + "}f").text = '""'
            with self.subTest(merged=merged), self.assertRaises(ValueError):
                phone_data.parse_workbook(changed_workbook(mutate))

    def test_source_host_redirect_and_changed_page_shape_are_rejected(self):
        for url in ["http://www.soumu.go.jp/main_content/001090878.xlsx", "https://evil.example/001090878.xlsx", "https://www.soumu.go.jp.evil.example/main_content/001090878.xlsx"]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                phone_data.validate_source_url(url)
        raw = (SOURCE / "index.html").read_bytes()
        changed = raw.decode("cp932").replace("001090878.xlsx", "001090878.xls").encode("cp932")
        with self.assertRaises(ValueError):
            phone_data.parse_index(changed)

    def test_expiry_uses_official_page_date_not_download_or_workbook_date(self):
        payload = phone_data.make_payload((SOURCE / "index.html").read_bytes(), (SOURCE / "070.xlsx").read_bytes(), NOW)
        self.assertEqual(phone_data.TTL_DAYS, 90)
        self.assertEqual(payload["expiresAt"], "2026-12-29T15:00:00.000Z")
        self.assertEqual(payload["asOf"], "2026-10-01")
        sources = ((SOURCE / "index.html").read_bytes(), (SOURCE / "070.xlsx").read_bytes())
        phone_data.make_payload(*sources, datetime(2026, 12, 29, 14, 59, 59, tzinfo=timezone.utc))
        future = datetime(2026, 9, 30, 14, 59, 59, tzinfo=timezone.utc)
        expired = datetime(2026, 12, 29, 15, tzinfo=timezone.utc)
        for moment in [future, expired]:
            with self.subTest(moment=moment), self.assertRaises(ValueError):
                phone_data.make_payload(*sources, moment)
        self.assertEqual(payload, phone_data.make_payload(*sources, expired, allow_expired=True))
        with self.assertRaises(ValueError):
            phone_data.make_payload(*sources, future, allow_expired=True)

    def test_allow_expired_only_relaxes_check_freshness(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            for child in ["data/phones/source", "extension"]:
                (target / child).mkdir(parents=True)
            for filename in ["index.html", "070.xlsx", "receipt.json"]:
                (target / "data/phones/source" / filename).write_bytes((SOURCE / filename).read_bytes())
            metadata = phone_data.prepare(target, NOW)
            self.assertIn("Data expires 90 days after the index reference date.", metadata["limitations"][1])

            def run(*flags):
                argv = ["prepare-phone-data.py", "--root", str(target), *flags]
                with patch.object(sys, "argv", argv), patch.object(phone_data, "datetime", LaterClock), \
                        patch.object(phone_data, "download", side_effect=AssertionError("network access")), \
                        contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    phone_data.main()

            with self.assertRaisesRegex(ValueError, "expired"):
                run("--check")
            run("--check", "--allow-expired")
            for flags in [("--refresh", "--allow-expired"), ("--allow-expired",)]:
                with self.subTest(flags=flags), self.assertRaises(SystemExit):
                    run(*flags)
            (target / "extension/phone-data.js").write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "out of date"):
                run("--check", "--allow-expired")

    def test_output_is_deterministic_and_hashes_original_sources_and_payload(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            for child in ["data/phones/source", "extension"]:
                (target / child).mkdir(parents=True)
            for filename in ["index.html", "070.xlsx", "receipt.json"]:
                (target / "data/phones/source" / filename).write_bytes((SOURCE / filename).read_bytes())
            metadata = phone_data.prepare(target, NOW)
            first = (target / "extension/phone-data.js").read_bytes()
            second = phone_data.prepare(target, NOW)
            self.assertEqual(first, (target / "extension/phone-data.js").read_bytes())
            self.assertEqual(metadata, second)
            module = json.loads(first.decode().removeprefix("export const PHONE_DATA = ").removesuffix(";\n"))
            self.assertEqual(module["sha256"], hashlib.sha256(module["payload"].encode()).hexdigest())
            self.assertEqual(metadata["output"]["sha256"], hashlib.sha256(first).hexdigest())
            self.assertEqual(metadata["counts"]["unassignedPrefixes"], 32)
            payload = json.loads(module["payload"])
            self.assertEqual(payload["sources"][0]["sha256"], hashlib.sha256((SOURCE / "index.html").read_bytes()).hexdigest())
            self.assertEqual(payload["sources"][1]["sha256"], hashlib.sha256((SOURCE / "070.xlsx").read_bytes()).hexdigest())
            phone_data.prepare(target, NOW, check=True)
            (target / "extension/phone-data.js").write_bytes(first + b" ")
            with self.assertRaisesRegex(ValueError, "out of date"):
                phone_data.prepare(target, NOW, check=True)

    def test_failed_refresh_never_overwrites_or_renews_the_previous_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            for child in ["data/phones/source", "extension"]:
                (target / child).mkdir(parents=True)
            for filename in ["index.html", "070.xlsx", "receipt.json"]:
                (target / "data/phones/source" / filename).write_bytes((SOURCE / filename).read_bytes())
            phone_data.prepare(target, NOW)
            before = {path.relative_to(target): path.read_bytes() for path in target.rglob("*") if path.is_file()}
            with patch.object(sys, "argv", ["prepare-phone-data.py", "--root", str(target), "--refresh"]), patch.object(phone_data, "download", side_effect=[(SOURCE / "index.html").read_bytes(), b"invalid workbook"]):
                with self.assertRaises((ValueError, zipfile.BadZipFile)):
                    phone_data.main()
            self.assertEqual(before, {path.relative_to(target): path.read_bytes() for path in target.rglob("*") if path.is_file()})

    def test_current_bundled_module_is_reproducible_from_its_original_sources(self):
        as_of = phone_data.parse_index((ROOT / "data/phones/source/index.html").read_bytes())["asOf"]
        reference = datetime.fromisoformat(as_of).replace(tzinfo=phone_data.JAPAN) + timedelta(days=1)
        metadata = phone_data.prepare(ROOT, reference, check=True)
        self.assertEqual(metadata["counts"]["checkedPrefixes"], 900)

    def test_redirect_to_another_mic_document_is_rejected(self):
        original = "https://www.soumu.go.jp/main_content/001090878.xlsx"
        request = phone_data.urllib.request.Request(original)
        with self.assertRaises(ValueError):
            phone_data.SourceRedirectHandler().redirect_request(request, None, 302, "Found", {}, "https://www.soumu.go.jp/main_content/000697567.xlsx")
        response = io.BytesIO(b"workbook")
        response.url = "https://www.soumu.go.jp/main_content/000697567.xlsx"
        with patch.object(phone_data.urllib.request, "build_opener") as opener:
            opener.return_value.open.return_value = response
            with self.assertRaises(ValueError):
                phone_data.download(original)

    def test_mixed_source_pair_cannot_be_recompiled_as_a_fresh_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            source = target / "data/phones/source"
            source.mkdir(parents=True)
            for filename in ["index.html", "070.xlsx", "receipt.json"]:
                (source / filename).write_bytes((SOURCE / filename).read_bytes())
            def change_assignment(sheet):
                cell = sheet.find('.//m:c[@r="B7"]', NAMESPACE)
                cell.attrib.pop("t")
                for child in list(cell):
                    cell.remove(child)
            (source / "070.xlsx").write_bytes(changed_workbook(change_assignment))
            with self.assertRaisesRegex(ValueError, "receipt"):
                phone_data.prepare(target, NOW)


if __name__ == "__main__":
    unittest.main()
