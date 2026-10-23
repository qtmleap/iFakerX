import importlib.util
import hashlib
import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "postal_data", Path(__file__).with_name("prepare-postal-data.py")
)
postal_data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(postal_data)


class PostalDataTests(unittest.TestCase):
    def test_bundled_source_matches_every_official_csv_row_and_recorded_hash(self):
        root = Path(__file__).resolve().parent.parent
        metadata = json.loads((root / "data/derived/metadata.json").read_text())
        archive_bytes = (root / "data/source/utf_ken_all.zip").read_bytes()
        derived_bytes = (root / "data/derived/postal-towns.json").read_bytes()
        self.assertEqual(hashlib.sha256(archive_bytes).hexdigest(), metadata["archiveSha256"])
        self.assertEqual(hashlib.sha256(derived_bytes).hexdigest(), metadata["jsonSha256"])
        with zipfile.ZipFile(root / "data/source/utf_ken_all.zip") as archive:
            filenames = [name for name in archive.namelist() if name.lower().endswith(".csv")]
            self.assertEqual(len(filenames), 1)
            csv_bytes = archive.read(filenames[0])
        self.assertEqual(hashlib.sha256(csv_bytes).hexdigest(), metadata["csvSha256"])
        derived = json.loads(derived_bytes)
        self.assertEqual(derived["columns"], postal_data.COLUMNS)
        self.assertEqual(derived["rows"], postal_data.parse_csv(csv_bytes.decode("utf-8-sig")))
        self.assertEqual(len(derived["rows"]), metadata["records"])

    def test_preserves_leading_zero_and_matching_kana(self):
        rows = postal_data.parse_csv(
            '01101,"060","0600001","ホッカイドウ","サッポロシチュウオウク",'
            '"キタイチジョウニシ","北海道","札幌市中央区","北一条西",0,0,1,0,0,0\r\n'
        )
        self.assertEqual(rows, [[
            "0600001", "北海道", "札幌市中央区", "北一条西",
            "ホッカイドウ", "サッポロシチュウオウク", "キタイチジョウニシ", "0010", True,
        ]])

    def test_preserves_multiple_towns_for_same_postal_code(self):
        rows = postal_data.parse_csv(
            '13101,"100","1000000","トウキョウト","チヨダク","コウ",'
            '"東京都","千代田区","甲",0,0,0,1,0,0\n'
            '13101,"100","1000000","トウキョウト","チヨダク","オツ",'
            '"東京都","千代田区","乙",0,0,0,1,0,0\n'
        )
        self.assertEqual([row[0] for row in rows], ["1000000", "1000000"])
        self.assertEqual([row[3] for row in rows], ["甲", "乙"])

    def test_special_labels_remain_searchable_but_are_not_address_candidates(self):
        for town in ["以下に掲載がない場合", "甲町一円", "乙町（１〜３丁目）", "甲市の次に番地がくる場合"]:
            with self.subTest(town=town):
                rows = postal_data.parse_csv(
                    f'13101,"100","1000000","トウキョウト","チヨダク","",'
                    f'"東京都","千代田区","{town}",0,0,0,0,0,0\n'
                )
                self.assertEqual(rows[0][3], town)
                self.assertFalse(rows[0][8])

    def test_real_kosuge_street_number_instructions_are_not_towns(self):
        for postal_code, town in [
            ("4090142", "小菅村の次に１〜６６３番地がくる場合"),
            ("4090211", "小菅村の次に６６４番地以降がくる場合"),
        ]:
            with self.subTest(postal_code=postal_code):
                rows = postal_data.parse_csv(
                    f'19442,"409","{postal_code}","ヤマナシケン","キタツルグンコスゲムラ","",'
                    f'"山梨県","北都留郡小菅村","{town}",0,0,0,0,0,0\n'
                )
                self.assertEqual(rows[0][0], postal_code)
                self.assertEqual(rows[0][3], town)
                self.assertFalse(rows[0][8])

    def test_rejects_invalid_postal_code_and_truncated_rows(self):
        for text in [
            '13101,"100","100000","トウキョウト","チヨダク","コウ","東京都","千代田区","甲",0,0,0,0,0,0\n',
            '13101,"100","１００００００","トウキョウト","チヨダク","コウ","東京都","千代田区","甲",0,0,0,0,0,0\n',
            '13101,"100","1000000"\n',
        ]:
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    postal_data.parse_csv(text)

    def test_cached_archive_timestamp_is_not_claimed_as_download_time(self):
        with tempfile.TemporaryDirectory() as directory:
            archive_path = Path(directory) / "postal.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(
                    "postal.csv",
                    '13101,"100","1000000","トウキョウト","チヨダク","コウ",'
                    '"東京都","千代田区","甲",0,0,0,0,0,0\n',
                )
            os.utime(archive_path, (1577836800, 1577836800))
            metadata = postal_data.prepare(archive_path, Path(directory) / "output")
            self.assertEqual(metadata["archiveFileModifiedAt"], "2020-01-01T09:00:00+09:00")
            self.assertIn("processedAt", metadata)
            self.assertNotIn("retrievedAt", metadata)


if __name__ == "__main__":
    unittest.main()
