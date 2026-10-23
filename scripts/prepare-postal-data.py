import argparse
import csv
import gzip
import hashlib
import io
import json
import re
import urllib.request
import zipfile
from collections import Counter
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

SOURCE_URL = "https://www.post.japanpost.jp/service/search/zipcode/download/utf/zip/utf_ken_all.zip"
SOURCE_PAGE = "https://www.post.japanpost.jp/service/search/zipcode/download/utf-zip.html"
LICENSE_PAGE = "https://www.post.japanpost.jp/service/search/zipcode/download/utf-readme.html"
COLUMNS = [
    "postalCode", "prefecture", "city", "town", "prefectureKana", "cityKana",
    "townKana", "townFlags", "simpleTownCandidate",
]


def parse_csv(text):
    result = []
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    for line_number, fields in enumerate(reader, start=1):
        if not fields:
            continue
        if len(fields) != 15 or not re.fullmatch(r"[0-9]{7}", fields[2]):
            raise ValueError(f"Invalid postal record at line {line_number}")
        if not all(flag in {"0", "1"} for flag in fields[9:13]):
            raise ValueError(f"Invalid town flags at line {line_number}")
        town = fields[8]
        special = (
            not town or any(marker in town for marker in [
                "以下に掲載がない場合", "の次に番地がくる場合", "（", "(",
            ]) or town.endswith("一円") or re.search(r"の次に.*番地.*がくる場合", town)
        )
        result.append([
            fields[2], fields[6], fields[7], town,
            fields[3], fields[4], fields[5], "".join(fields[9:13]), not special,
        ])
    if not result:
        raise ValueError("Postal dataset is empty")
    return result


def prepare(archive_path, output_directory):
    source_bytes = archive_path.read_bytes()
    with zipfile.ZipFile(io.BytesIO(source_bytes)) as archive:
        candidates = [item for item in archive.infolist() if item.filename.lower().endswith(".csv")]
        if len(candidates) != 1 or candidates[0].file_size > 100_000_000:
            raise ValueError("Expected one CSV smaller than 100 MB")
        csv_bytes = archive.read(candidates[0])
    rows = parse_csv(csv_bytes.decode("utf-8-sig"))
    payload = {"schemaVersion": 1, "columns": COLUMNS, "rows": rows}
    json_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gzip_bytes = gzip.compress(json_bytes, compresslevel=9, mtime=0)
    counts = Counter(row[0] for row in rows)
    metadata = {
        "source": "日本郵便株式会社 住所の郵便番号 UTF-8 全国データ",
        "sourceUrl": SOURCE_URL,
        "sourcePage": SOURCE_PAGE,
        "licensePage": LICENSE_PAGE,
        "licenseSummary": "日本郵便は郵便番号データに著作権を主張せず、自由な配布を認めています。",
        "processedBy": "iFakerX 技術検証",
        "processing": "全国15列CSVを9列JSONへ投影。原文町域・カナ・判定フラグを保持。特殊表記を候補から除外。番地生成なし。",
        "processedAt": datetime.now(ZoneInfo("Asia/Tokyo")).isoformat(timespec="seconds"),
        "archiveFileModifiedAt": datetime.fromtimestamp(
            archive_path.stat().st_mtime, ZoneInfo("Asia/Tokyo")
        ).isoformat(timespec="seconds"),
        "archiveSha256": hashlib.sha256(source_bytes).hexdigest(),
        "csvSha256": hashlib.sha256(csv_bytes).hexdigest(),
        "jsonSha256": hashlib.sha256(json_bytes).hexdigest(),
        "gzipSha256": hashlib.sha256(gzip_bytes).hexdigest(),
        "bytes": {"zip": len(source_bytes), "csv": len(csv_bytes), "json": len(json_bytes), "gzip": len(gzip_bytes)},
        "records": len(rows),
        "uniquePostalCodes": len(counts),
        "postalCodesWithMultipleRows": sum(count > 1 for count in counts.values()),
        "leadingZeroRows": sum(row[0].startswith("0") for row in rows),
        "simpleTownCandidates": sum(row[8] for row in rows),
        "prefectures": len({row[1] for row in rows}),
        "limitations": [
            "郵便番号と町域は一対一ではありません。候補にしても有効な完全住所を保証しません。",
            "丁目・小字・番地を網羅しません。大口事業所の個別番号は別データです。",
            "公開された住所情報は架空住所でも未居住住所でもありません。配送や本人確認には使用しません。",
        ],
    }
    output_directory.mkdir(parents=True, exist_ok=True)
    (output_directory / "postal-towns.json").write_bytes(json_bytes)
    (output_directory / "postal-towns.json.gz").write_bytes(gzip_bytes)
    (output_directory / "metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return metadata


def main():
    parser = argparse.ArgumentParser(description="Measure and prepare official Japan Post town data")
    parser.add_argument("--archive", type=Path, default=Path("data/source/utf_ken_all.zip"))
    parser.add_argument("--output", type=Path, default=Path("data/derived"))
    arguments = parser.parse_args()
    if not arguments.archive.exists():
        arguments.archive.parent.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "iFakerX-Local-Data-Probe/0.1"})
        with urllib.request.urlopen(request, timeout=60) as response:
            data = response.read(10_000_001)
        if len(data) > 10_000_000:
            raise ValueError("Source archive exceeds 10 MB")
        arguments.archive.write_bytes(data)
    print(json.dumps(prepare(arguments.archive, arguments.output), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
