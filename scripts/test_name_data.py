import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("prepare-name-data.py")
spec = importlib.util.spec_from_file_location("name_data", SCRIPT)
name_data = importlib.util.module_from_spec(spec)


class NameDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec.loader.exec_module(name_data)

    def test_reading_normalization_and_literal_romanization(self):
        for reading, kana, romaji in [
            ("しょうた", "ショウタ", "shouta"),
            ("きょうこ", "キョウコ", "kyouko"),
            ("じゅん", "ジュン", "jun"),
            ("しんいち", "シンイチ", "shinichi"),
            ("いっぺい", "イッペイ", "ippei"),
            ("まっち", "マッチ", "matchi"),
            ("いっしん", "イッシン", "isshin"),
            ("あにー", "アニー", "anii"),
            ("ｳﾞｨｸﾀｰ", "ヴィクター", "vikutaa"),
            ("ふぃおな", "フィオナ", "fiona"),
            ("てぃあら", "ティアラ", "tiara"),
            ("ゐゑを", "ヰヱヲ", "wiwewo"),
        ]:
            with self.subTest(reading=reading):
                self.assertEqual(name_data.normalize_reading(reading), kana)
                self.assertEqual(name_data.romanize(kana), romaji)

    def test_rejects_unknown_or_malformed_readings(self):
        for reading in ["", "山田", "ア?", "ーア", "ッ", "ッア", "ンー", "ァ", "ア ヤ", "ア\n"]:
            with self.subTest(reading=reading):
                with self.assertRaises(ValueError):
                    name_data.romanize(name_data.normalize_reading(reading))

    def test_selection_is_stable_balanced_and_deduplicates_writings(self):
        candidates = [["愛", "アイ", "ai"], ["愛", "メグミ", "megumi"], ["凛", "リン", "rin"], ["葵", "アオイ", "aoi"]]
        selected = name_data.select_pool(candidates, 2)
        self.assertEqual(selected, name_data.select_pool(list(reversed(candidates)), 2))
        self.assertEqual(len(selected), 2)
        self.assertEqual(len({row[0] for row in selected}), 2)
        with self.assertRaises(ValueError):
            name_data.select_pool(candidates, 4)

    def test_csv_requires_headers_complete_rows_and_supports_quoting(self):
        text = '\ufeffgiven_name,reading,gender,reading_source,character_count\r\n"愛","あい",female,romaji,99\r\n'
        rows = name_data.parse_csv(text, "given")
        self.assertEqual(rows[0]["given_name"], "愛")
        header = "given_name,reading,gender,reading_source,character_count\n"
        for broken in ["name,reading\n愛,あい\n", header + "愛,あい,female\n", header + "愛,,female,romaji,1\n",
                       header + "愛,あい,female,romaji,1,extra\n", header + '"愛,あい,female,romaji,1\n']:
            with self.subTest(broken=broken), self.assertRaises(ValueError):
                name_data.parse_csv(broken, "given")

    def test_name_validation_allows_iteration_marks_not_markup_or_controls(self):
        for name in ["佐々木", "おおた", "アニー", "一ノ瀬", "〆木"]:
            self.assertEqual(name_data.normalize_name(name), name)
        for name in ["", "<script>", "山 田", "山\n田", "A", "山田1"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                name_data.normalize_name(name)

    def test_source_mapping_unknown_gender_and_frequency_do_not_invent_names(self):
        family = [dict(kanji="新内", kana="シンウチ", romaji="Shin'uchi")]
        surnames = name_data.parse_csv("surname,reading,reading_source,character_count\n佐々木,ささき,romaji,9999\n新内,しんうち,romaji,1\n", "family")
        given = name_data.parse_csv("given_name,reading,gender,reading_source,character_count\n太郎,たろう,male,romaji,9999\n花子,はなこ,female,romaji,1\n葵,あおい,unisex,romaji,1\n不明,ふめい,unknown,romaji,1\n混合,こんごう,mixed,romaji,1\n悪名,<bad>,male,romaji,1\n", "given")
        pools, statistics = name_data.build_pools(given, surnames, family, count=1)
        self.assertEqual(pools["family"], [["新内", "シンウチ", "shinuchi"]])
        self.assertEqual(pools["male"], [["太郎", "タロウ", "tarou"]])
        self.assertEqual(pools["female"], [["花子", "ハナコ", "hanako"]])
        self.assertEqual(pools["neutral"], [["葵", "アオイ", "aoi"]])
        self.assertEqual(statistics["ignoredGenderRows"], 2)
        self.assertEqual(statistics["invalidGivenRows"], 1)
        with self.assertRaises(ValueError):
            name_data.build_pools(given, surnames, [dict(kanji="佐々木", kana="スズキ", romaji="Suzuki")], count=1)

    def test_actual_data_counts_hashes_and_check_mode(self):
        root = SCRIPT.parent.parent
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "names.json"
            metadata = Path(directory) / "metadata.json"
            report = name_data.prepare(root / "data/names/source", output, metadata)
            self.assertEqual(report["counts"]["family"], 5000)
            self.assertEqual(report["counts"]["male"], 5000)
            self.assertEqual(report["counts"]["female"], 5000)
            self.assertEqual(report["counts"]["neutral"], 1000)
            self.assertEqual(report, json.loads(metadata.read_text()))
            pools = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(list(pools), ["family", "male", "female", "neutral"])
            self.assertEqual({style: len(rows) for style, rows in pools.items()}, report["counts"])
            canonical = json.dumps(pools, ensure_ascii=False, separators=(",", ":")) + "\n"
            self.assertEqual(output.read_bytes(), canonical.encode())
            self.assertEqual(name_data.prepare(root / "data/names/source", output, metadata, check=True), report)
            output.write_text("changed")
            with self.assertRaises(ValueError):
                name_data.prepare(root / "data/names/source", output, metadata, check=True)
            self.assertEqual(output.read_text(), "changed")

    def test_surname_romanization_is_derived_from_reading_not_unrelated_json_value(self):
        surnames = name_data.parse_csv("surname,reading,reading_source,character_count\nうどん,うどん,romaji,1\n", "family")
        given = name_data.parse_csv("given_name,reading,gender,reading_source,character_count\n太郎,たろう,male,romaji,1\n花子,はなこ,female,romaji,1\n葵,あおい,unisex,romaji,1\n", "given")
        pools, statistics = name_data.build_pools(given, surnames, [dict(kanji="うどん", kana="ウドン", romaji="Ramen")], count=1)
        self.assertEqual(pools["family"], [["うどん", "ウドン", "udon"]])
        self.assertEqual(statistics["normalizedFamilyRomanizations"], 1)


if __name__ == "__main__":
    unittest.main()
