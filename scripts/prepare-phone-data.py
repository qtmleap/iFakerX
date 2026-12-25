import argparse
import hashlib
import io
import json
import os
import re
import tempfile
import unicodedata
import urllib.parse
import urllib.request
import zipfile
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree
from zoneinfo import ZoneInfo


INDEX_URL = "https://www.soumu.go.jp/main_sosiki/joho_tsusin/top/tel_number/number_shitei.html"
NAMESPACE = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
JAPAN = ZoneInfo("Asia/Tokyo")
MAX_BYTES = 2_000_000
TTL_DAYS = 90


def normalize(value):
    return unicodedata.normalize("NFKC", value)


def japanese_date(value):
    matched = re.search(r"令和(元|[0-9]+)年([0-9]+)月([0-9]+)日", normalize(value))
    if not matched:
        raise ValueError("Official reference date is missing")
    year = 1 if matched[1] == "元" else int(matched[1])
    return date(2018 + year, int(matched[2]), int(matched[3]))


def validate_source_url(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc != "www.soumu.go.jp" or parsed.query or parsed.fragment:
        raise ValueError("Unexpected MIC source URL")
    if url != INDEX_URL and not re.fullmatch(r"/main_content/[0-9]{9}\.xlsx", parsed.path):
        raise ValueError("Unexpected MIC source path")
    return url


class IndexParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.text = []

    def handle_data(self, content):
        self.text.append(content)


def parse_index(content):
    if not content or len(content) > MAX_BYTES:
        raise ValueError("Invalid MIC index size")
    source = content.decode("cp932")
    parser = IndexParser()
    parser.feed(source)
    text = re.sub(r"\s+", "", normalize("".join(parser.text)))
    dates = re.findall(r"本ページに掲載している電気通信番号の指定状況は、(令和(?:元|[0-9]+)年[0-9]+月[0-9]+日)時点のものです。", text)
    if len(dates) != 1:
        raise ValueError("Official index reference date is missing")
    sections = [section for section in re.findall(r"<li\b[^>]*>(.*?)</li>", normalize(source), re.S | re.I) if "音声伝送携帯電話番号" in section]
    if len(sections) != 1:
        raise ValueError("Mobile allocation section is ambiguous")
    mobile = re.search(r"\(070\)\s*\[(.*?)\]", sections[0], re.S)
    if not mobile:
        raise ValueError("070 workbook link is missing")
    urls = {urllib.parse.urljoin(INDEX_URL, href) for href in re.findall(r'href="([^"]+\.xlsx)"', mobile[1], re.I)}
    if len(urls) != 1:
        raise ValueError("070 workbook link is ambiguous")
    table_url = validate_source_url(urls.pop())
    return {
        "asOf": japanese_date(dates[0]).isoformat(),
        "tableUrl": table_url,
        "unchangedDatesRetained": "更新のない番号種別は、各ファイル内の日付を更新しておりません。" in text,
    }


def parse_xml(content):
    decoded = content.decode("utf-8-sig")
    if "<!DOCTYPE" in decoded.upper() or "<!ENTITY" in decoded.upper():
        raise ValueError("XML declarations are not supported")
    return ElementTree.fromstring(content)


def parse_workbook(content):
    if not content or len(content) > MAX_BYTES:
        raise ValueError("Invalid allocation workbook size")
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        entries = archive.infolist()
        if len(entries) > 100 or len({entry.filename for entry in entries}) != len(entries) or sum(entry.file_size for entry in entries) > 5_000_000:
            raise ValueError("Unexpected workbook archive")
        workbook = parse_xml(archive.read("xl/workbook.xml"))
        sheets = workbook.findall("m:sheets/m:sheet", NAMESPACE)
        if len(sheets) != 1 or sheets[0].get("sheetId") != "1":
            raise ValueError("Unexpected workbook sheets")
        shared = parse_xml(archive.read("xl/sharedStrings.xml"))
        strings = ["".join(node.text or "" for node in item.findall("m:t", NAMESPACE) + item.findall("m:r/m:t", NAMESPACE)) for item in shared.findall("m:si", NAMESPACE)]
        sheet = parse_xml(archive.read("xl/worksheets/sheet1.xml"))
    if sheet.findall(".//m:mergeCell", NAMESPACE) or sheet.findall(".//m:f", NAMESPACE):
        raise ValueError("Merged or calculated allocation cells are unsupported")
    cells = {}
    empty = set()
    for cell in sheet.findall(".//m:c", NAMESPACE):
        reference = cell.get("r", "")
        if not re.fullmatch(r"[A-Z]+[1-9][0-9]*", reference) or reference in cells:
            raise ValueError("Duplicate or invalid cell reference")
        value = cell.find("m:v", NAMESPACE)
        kind = cell.get("t")
        if kind == "s" and value is not None and value.text and value.text.isdecimal() and int(value.text) < len(strings):
            text = strings[int(value.text)]
        elif kind == "inlineStr":
            text = "".join(node.text or "" for node in cell.findall("m:is/m:t", NAMESPACE) + cell.findall("m:is/m:r/m:t", NAMESPACE))
            if not text:
                raise ValueError("Ambiguous empty allocation string")
        elif kind in [None, "n"] and value is not None and value.text:
            text = value.text
        elif kind is None and len(cell) == 0:
            text = ""
            empty.add(reference)
        else:
            raise ValueError("Unsupported allocation cell")
        cells[reference] = normalize(text)
    if not any("070-CDE-FGHJK" in value for value in cells.values()):
        raise ValueError("070 allocation title is missing")
    dates = {japanese_date(value) for value in cells.values() if "令和" in value and "現在" in value}
    if len(dates) != 1:
        raise ValueError("Workbook reference date is ambiguous")
    headers = [int(reference[1:]) for reference, value in cells.items() if re.fullmatch(r"A[0-9]+", reference) and value == "番号"]
    if len(headers) != 1 or [cells.get(column + str(headers[0])) for column in "BCDEFGHIJK"] != list("0123456789"):
        raise ValueError("Allocation column header changed")
    prefixes = []
    assigned = 0
    for position, code in enumerate(range(10, 100), start=headers[0] + 1):
        expected = "070" + str(code)
        if cells.get("A" + str(position)) != expected:
            raise ValueError("Allocation grid is incomplete or reordered")
        for digit, column in enumerate("BCDEFGHIJK"):
            reference = column + str(position)
            if reference not in cells:
                raise ValueError("Missing allocation cell")
            if reference in empty:
                prefixes.append(expected + str(digit))
            elif not cells[reference].strip():
                raise ValueError("Ambiguous empty allocation cell")
            else:
                assigned += 1
    return {"prefixes": prefixes, "assigned": assigned, "tableAsOf": dates.pop().isoformat()}


def make_payload(index_bytes, workbook_bytes, now=None, allow_expired=False):
    index = parse_index(index_bytes)
    table = parse_workbook(workbook_bytes)
    as_of = date.fromisoformat(index["asOf"])
    table_date = date.fromisoformat(table["tableAsOf"])
    if table_date > as_of or (table_date < as_of and not index["unchangedDatesRetained"]):
        raise ValueError("Workbook date is not confirmed by the index")
    start = datetime.combine(as_of, datetime.min.time(), JAPAN)
    deadline = start + timedelta(days=TTL_DAYS)
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None or current < start or (not allow_expired and current >= deadline):
        raise ValueError("Allocation data is expired or from the future")
    return {
        "version": 1,
        "asOf": as_of.isoformat(),
        "expiresAt": deadline.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "prefixes": table["prefixes"],
        "sources": [
            {"url": INDEX_URL, "sha256": hashlib.sha256(index_bytes).hexdigest()},
            {"url": index["tableUrl"], "sha256": hashlib.sha256(workbook_bytes).hexdigest()},
        ],
    }


def atomic_write(filename, content):
    filename.parent.mkdir(parents=True, exist_ok=True)
    if filename.is_symlink():
        raise ValueError("Refusing a symlink output")
    descriptor, temporary = tempfile.mkstemp(prefix=".phone-", dir=filename.parent)
    try:
        os.fchmod(descriptor, 0o644)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(content)
        os.replace(temporary, filename)
    finally:
        Path(temporary).unlink(missing_ok=True)


def prepare(root, now=None, check=False, allow_expired=False):
    index_bytes = (root / "data/phones/source/index.html").read_bytes()
    workbook_bytes = (root / "data/phones/source/070.xlsx").read_bytes()
    payload = make_payload(index_bytes, workbook_bytes, now, allow_expired)
    receipt = json.loads((root / "data/phones/source/receipt.json").read_bytes())
    if receipt != {"version": 1, "sources": payload["sources"]}:
        raise ValueError("Source receipt does not match the complete snapshot")
    encoded = json.dumps(payload, ensure_ascii=True, separators=(",", ":"))
    module = "export const PHONE_DATA = " + json.dumps({"payload": encoded, "sha256": hashlib.sha256(encoded.encode()).hexdigest()}, separators=(",", ":")) + ";\n"
    output = module.encode()
    metadata = {
        "version": 1,
        "source": "総務省 電気通信番号指定状況・音声伝送携帯電話番号(070)",
        "asOf": payload["asOf"],
        "expiresAt": payload["expiresAt"],
        "tableAsOf": parse_workbook(workbook_bytes)["tableAsOf"],
        "counts": {"unassignedPrefixes": len(payload["prefixes"]), "checkedPrefixes": 900, "numbersPerPrefix": 100000},
        "output": {"sha256": hashlib.sha256(output).hexdigest(), "bytes": len(output)},
        "sources": payload["sources"],
        "processing": "Complete 900-cell grid; only explicitly present blank allocation cells. Missing cells, formulas and merged cells are rejected. Index date covers unchanged workbook dates per MIC notice. Compiled by iFakerX.",
        "limitations": ["Unassigned at the official reference date, not permanently reserved fictional numbers.", "No SMS, calls or allocation checks against subscribers. Data expires " + str(TTL_DAYS) + " days after the index reference date."],
    }
    outputs = {root / "extension/phone-data.js": output, root / "data/phones/metadata.json": (json.dumps(metadata, ensure_ascii=False, indent=2) + "\n").encode()}
    for filename, content in outputs.items():
        if check:
            if not filename.is_file() or filename.read_bytes() != content:
                raise ValueError("Phone data is out of date: " + str(filename))
        else:
            atomic_write(filename, content)
    return metadata


class SourceRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        validate_source_url(new_url)
        if new_url != request.full_url:
            raise ValueError("MIC source redirects must not change provenance URLs")
        return super().redirect_request(request, response, code, message, headers, new_url)


def download(url):
    validate_source_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": "iFakerX-Data-Updater/0.1"})
    with urllib.request.build_opener(SourceRedirectHandler()).open(request, timeout=45) as response:
        validate_source_url(response.url)
        if response.url != url:
            raise ValueError("MIC source response URL differs from its provenance URL")
        content = response.read(MAX_BYTES + 1)
    if not content or len(content) > MAX_BYTES:
        raise ValueError("MIC download is empty or too large")
    return content


def main():
    parser = argparse.ArgumentParser(description="Refresh or verify bundled MIC phone allocations; offline generation only")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("--allow-expired", action="store_true", help="with --check only: verify reproducibility without the freshness limit")
    arguments = parser.parse_args()
    if arguments.allow_expired and not arguments.check:
        parser.error("--allow-expired is only valid with --check")
    root = arguments.root.resolve()
    if arguments.refresh:
        index_bytes = download(INDEX_URL)
        workbook_bytes = download(parse_index(index_bytes)["tableUrl"])
        payload = make_payload(index_bytes, workbook_bytes)
        previous_metadata = root / "data/phones/metadata.json"
        if previous_metadata.exists() and json.loads(previous_metadata.read_bytes())["asOf"] > payload["asOf"]:
            raise ValueError("MIC source must not roll back to an older reference date")
        atomic_write(root / "data/phones/source/index.html", index_bytes)
        atomic_write(root / "data/phones/source/070.xlsx", workbook_bytes)
        receipt = json.dumps({"version": 1, "sources": payload["sources"]}, indent=2) + "\n"
        atomic_write(root / "data/phones/source/receipt.json", receipt.encode())
    metadata = prepare(root, check=arguments.check, allow_expired=arguments.allow_expired)
    print(json.dumps({"asOf": metadata["asOf"], "expiresAt": metadata["expiresAt"], "unassignedPrefixes": metadata["counts"]["unassignedPrefixes"]}))


if __name__ == "__main__":
    main()
