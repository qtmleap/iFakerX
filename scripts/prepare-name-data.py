import argparse
import csv
import hashlib
import io
import json
import re
import unicodedata
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SOURCE_FILES = ("given_names.csv", "surnames.csv", "ifakerx_surnames.json")
HEADERS = {
    "given": ["given_name", "reading", "gender", "reading_source", "character_count"],
    "family": ["surname", "reading", "reading_source", "character_count"],
}
SELECTION_SALT = "ifakerx-balanced-names-v1"
BASE_KANA = dict(zip(
    "アイウエオカキクケコガギグゲゴサシスセソザジズゼゾタチツテトダヂヅデドナニヌネノハヒフヘホバビブベボパピプペポマミムメモヤユヨラリルレロワヰヱヲンヴヵヶ",
    "a i u e o ka ki ku ke ko ga gi gu ge go sa shi su se so za ji zu ze zo ta chi tsu te to da ji zu de do na ni nu ne no ha hi fu he ho ba bi bu be bo pa pi pu pe po ma mi mu me mo ya yu yo ra ri ru re ro wa wi we wo n vu ka ke".split(),
))
BASE_KANA.update({"ヷ": "va", "ヸ": "vi", "ヹ": "ve", "ヺ": "vo"})
DIGRAPHS = {
    first + second: consonant + ending
    for first, consonant in {"キ": "k", "ギ": "g", "シ": "sh", "ジ": "j", "チ": "ch", "ヂ": "j",
                             "ニ": "n", "ヒ": "h", "ビ": "b", "ピ": "p", "ミ": "m", "リ": "r"}.items()
    for second, ending in {"ャ": "ya", "ュ": "yu", "ョ": "yo"}.items()
}
DIGRAPHS.update({
    "シャ": "sha", "シュ": "shu", "ショ": "sho", "ジャ": "ja", "ジュ": "ju", "ジョ": "jo",
    "チャ": "cha", "チュ": "chu", "チョ": "cho", "ヂャ": "ja", "ヂュ": "ju", "ヂョ": "jo",
    "イェ": "ye", "ウィ": "wi", "ウェ": "we", "ウォ": "wo", "ヴァ": "va", "ヴィ": "vi",
    "ヴェ": "ve", "ヴォ": "vo", "ヴュ": "vyu", "シェ": "she", "ジェ": "je", "チェ": "che",
    "ティ": "ti", "ディ": "di", "トゥ": "tu", "ドゥ": "du", "テュ": "tyu", "デュ": "dyu",
    "ツァ": "tsa", "ツィ": "tsi", "ツェ": "tse", "ツォ": "tso", "スィ": "si", "ズィ": "zi",
    "ファ": "fa", "フィ": "fi", "フェ": "fe", "フォ": "fo", "フュ": "fyu",
    "クァ": "kwa", "クィ": "kwi", "クェ": "kwe", "クォ": "kwo",
    "グァ": "gwa", "グィ": "gwi", "グェ": "gwe", "グォ": "gwo",
})


def normalize_name(value):
    normalized = unicodedata.normalize("NFKC", value)
    if not normalized or any(not (
        "\u3041" <= character <= "\u3096" or "\u30a1" <= character <= "\u30fa"
        or "\u3400" <= character <= "\u9fff" or "\U00020000" <= character <= "\U000323af"
        or character in "々〆ー"
    ) for character in normalized):
        raise ValueError("Invalid name characters")
    return normalized


def normalize_reading(value):
    normalized = unicodedata.normalize("NFKC", value)
    kana = "".join(chr(ord(character) + 0x60) if "\u3041" <= character <= "\u3096" else character for character in normalized)
    if not re.fullmatch(r"[ァ-ヺー]+", kana):
        raise ValueError("Invalid reading characters")
    return kana


def romanize(kana):
    if not kana:
        raise ValueError("Empty reading")
    result = ""
    position = 0
    doubled = False
    while position < len(kana):
        character = kana[position]
        if character == "ッ":
            if doubled:
                raise ValueError("Repeated sokuon")
            doubled = True
            position += 1
            continue
        if character == "ー":
            if doubled or not result or result[-1] not in "aeiou":
                raise ValueError("Long mark without a preceding vowel")
            result += result[-1]
            position += 1
            continue
        pair = kana[position:position + 2]
        if pair in DIGRAPHS:
            chunk = DIGRAPHS[pair]
            position += 2
        else:
            chunk = BASE_KANA.get(character)
            position += 1
        if chunk is None:
            raise ValueError("Unsupported kana sequence")
        if doubled:
            if chunk[0] in "aeiounyw":
                raise ValueError("Sokuon without a following consonant")
            result += "t" if chunk.startswith("ch") else chunk[0]
            doubled = False
        result += chunk
    if doubled:
        raise ValueError("Trailing sokuon")
    return result


def parse_csv(text, kind):
    reader = csv.DictReader(io.StringIO(text.removeprefix("\ufeff")), strict=True)
    if reader.fieldnames != HEADERS[kind]:
        raise ValueError(f"Unexpected {kind} CSV header")
    try:
        rows = list(reader)
    except csv.Error as error:
        raise ValueError(f"Malformed {kind} CSV") from error
    if any(set(row) != set(HEADERS[kind]) or any(value is None or value == "" for value in row.values()) for row in rows):
        raise ValueError(f"Incomplete {kind} CSV row")
    return rows


def tuple_rank(tuple_value):
    serialized = json.dumps(tuple_value, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256((SELECTION_SALT + "\0" + serialized).encode()).digest(), serialized


def select_pool(candidates, count=None):
    unique = {}
    for tuple_value in sorted(candidates, key=tuple_rank):
        unique.setdefault(tuple_value[0], tuple_value)
    selected = list(unique.values())
    if count is not None:
        if len(selected) < count:
            raise ValueError(f"Not enough eligible unique names: {len(selected)} < {count}")
        selected = selected[:count]
    return selected


def build_pools(given, surnames, family_json, count=5000):
    candidates = {key: [] for key in ("family", "male", "female", "neutral")}
    statistics = {"ignoredGenderRows": 0, "invalidGivenRows": 0, "invalidFamilyRows": 0, "normalizedFamilyRomanizations": 0}
    surname_pairs = {(normalize_name(row["surname"]), normalize_reading(row["reading"])) for row in surnames}
    if not isinstance(family_json, list):
        raise ValueError("Surname JSON must be an array")
    for row in family_json:
        if not isinstance(row, dict) or set(row) != {"kanji", "kana", "romaji"} or not all(isinstance(value, str) for value in row.values()):
            raise ValueError("Invalid surname JSON schema")
        try:
            writing = normalize_name(row["kanji"])
            kana = normalize_reading(row["kana"])
            supplied_romaji = row["romaji"].lower().replace("'", "")
            if not re.fullmatch(r"[a-z]{1,24}", supplied_romaji):
                raise ValueError("Invalid surname romanization")
            romaji = romanize(kana)
            if not re.fullmatch(r"[a-z]{1,24}", romaji):
                raise ValueError("Invalid derived surname romanization")
        except ValueError:
            statistics["invalidFamilyRows"] += 1
            continue
        if (writing, kana) not in surname_pairs:
            raise ValueError("Surname JSON reading does not match CSV")
        if supplied_romaji != romaji:
            statistics["normalizedFamilyRomanizations"] += 1
        candidates["family"].append([writing, kana, romaji])
    for row in given:
        style = {"male": "male", "female": "female", "unisex": "neutral"}.get(row["gender"])
        if style is None:
            statistics["ignoredGenderRows"] += 1
            continue
        try:
            writing = normalize_name(row["given_name"])
            kana = normalize_reading(row["reading"])
            romaji = romanize(kana)
            if not re.fullmatch(r"[a-z]{1,24}", romaji):
                raise ValueError("Invalid given romanization")
        except ValueError:
            statistics["invalidGivenRows"] += 1
            continue
        candidates[style].append([writing, kana, romaji])
    pools = {style: select_pool(rows, None if style == "neutral" else count) for style, rows in candidates.items()}
    pools["neutral"] = pools["neutral"][:1000]
    if not pools["neutral"]:
        raise ValueError("No eligible neutral names")
    statistics["eligibleRows"] = {style: len(rows) for style, rows in candidates.items()}
    statistics["uniqueWritings"] = {style: len({row[0] for row in rows}) for style, rows in candidates.items()}
    return pools, statistics


def prepare(source_dir, output, metadata, check=False):
    sources = {name: (source_dir / name).read_bytes() for name in SOURCE_FILES}
    given = parse_csv(sources["given_names.csv"].decode("utf-8-sig"), "given")
    surnames = parse_csv(sources["surnames.csv"].decode("utf-8-sig"), "family")
    family_json = json.loads(sources["ifakerx_surnames.json"])
    pools, statistics = build_pools(given, surnames, family_json)
    sections = []
    for style, rows in pools.items():
        tuples = ",\n".join("    " + json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows)
        sections.append("  " + json.dumps(style) + ": [\n" + tuples + "\n  ]")
    module = ("export const NAME_DATA = {\n" + ",\n".join(sections) + "\n};\n").encode()
    report = {
        "version": 1,
        "provenance": {"source": "user-supplied", "declaredFictional": True, "license": "not-supplied"},
        "sources": {name: {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "rows": rows}
                    for (name, data), rows in zip(sources.items(), [len(given), len(surnames), len(family_json)])},
        "selection": {"salt": SELECTION_SALT, "countPerBalancedPool": 5000, "neutralLimit": 1000,
                      "rule": "SHA256 order of normalized tuples; first tuple per writing; neutral uses up to 1000 eligible unisex only"},
        "normalization": "NFKC writing and katakana reading; all ASCII romanization derived from kana; source character_count ignored",
        "counts": {style: len(rows) for style, rows in pools.items()},
        "statistics": statistics,
        "output": {"sha256": hashlib.sha256(module).hexdigest(), "bytes": len(module)},
    }
    metadata_bytes = (json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode()
    if check:
        if output.read_bytes() != module or metadata.read_bytes() != metadata_bytes:
            raise ValueError("Name data is not up to date")
    else:
        output.parent.mkdir(parents=True, exist_ok=True)
        metadata.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(module)
        metadata.write_bytes(metadata_bytes)
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-dir", type=Path, default=ROOT / "data/names/source")
    parser.add_argument("--output", type=Path, default=ROOT / "extension/name-data.js")
    parser.add_argument("--metadata", type=Path, default=ROOT / "data/names/metadata.json")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    report = prepare(args.source_dir, args.output, args.metadata, check=args.check)
    print(json.dumps({"counts": report["counts"], "output": report["output"]}))


if __name__ == "__main__":
    main()
