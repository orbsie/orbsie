"""Download selected CC0 Kenney packs through the publisher's free download flow."""

import argparse
import hashlib
import http.cookiejar
import json
import re
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

HOST = "https://kenney.nl"
MAX_PAGE_BYTES = 512 * 1024
MAX_ARCHIVE_BYTES = 50 * 1024 * 1024
MAX_PACKS = 16
PACK_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
CC0_URL = b"https://creativecommons.org/publicdomain/zero/1.0/"
USER_AGENT = "Mozilla/5.0 (compatible; OrbsieCatalog/1.0; https://orbsie.com)"


def verify_publisher_url(url, prefix):
    parts = urllib.parse.urlsplit(url)
    if (
        parts.scheme != "https"
        or parts.netloc != "kenney.nl"
        or not parts.path.startswith(prefix)
    ):
        raise ValueError("Unexpected Kenney download URL")


class PublisherRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        verify_publisher_url(newurl, "/")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def get(opener, url, limit, referer=None, download=False):
    headers = {"User-Agent": USER_AGENT}
    if referer:
        headers.update({
            "Referer": referer,
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "navigate" if download else "cors",
            "Sec-Fetch-Dest": "document" if download else "empty",
            "Accept": "*/*" if download else "application/json",
        })
    with opener.open(urllib.request.Request(url, headers=headers), timeout=30) as response:
        data = response.read(limit + 1)
    if not 0 < len(data) <= limit:
        raise ValueError(f"Download size exceeds its limit ({limit} bytes)")
    return data


def license_record(archive_path):
    with zipfile.ZipFile(archive_path) as archive:
        licenses = [
            item for item in archive.infolist()
            if "/" not in item.filename and item.filename.lower() == "license.txt"
        ]
        if len(licenses) != 1 or not 0 < licenses[0].file_size <= 16 * 1024:
            raise ValueError("Expected exactly one bounded publisher license file")
        license_bytes = archive.read(licenses[0])
        if not re.search(rb"Creative Commons Zero[^\r\n]*CC0", license_bytes, re.I):
            raise ValueError("Publisher license does not identify CC0")
        return licenses[0].filename, hashlib.sha256(license_bytes).hexdigest()


def fetch_pack(pack_id, output):
    opener = urllib.request.build_opener(
        PublisherRedirectHandler(),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )
    source = f"{HOST}/assets/{pack_id}"
    record_path = output / f"kenney-{pack_id}.source.json"
    archive_path = output / f"kenney-{pack_id}.zip"
    if record_path.exists():
        record = json.loads(record_path.read_text())
        if (
            record["sourcePageUrl"] != source
            or not 0 < archive_path.stat().st_size <= MAX_ARCHIVE_BYTES
            or hashlib.sha256(archive_path.read_bytes()).hexdigest() != record["archiveSha256"]
            or license_record(archive_path) != (record["licenseEntry"], record["licenseSha256"])
        ):
            raise ValueError("Cached archive or license differs from its exact pin")
        return record

    page = get(opener, source, MAX_PAGE_BYTES)
    download_ids = re.findall(rb"data-download-id=['\"]([a-f0-9]{1,200})['\"]", page)
    if len(download_ids) != 1 or CC0_URL not in page:
        raise ValueError("Publisher page lacks one free download ID and CC0 link")
    download_id = download_ids[0].decode()
    signer = f"{HOST}/download-link/{download_id}"
    signed = json.loads(get(opener, signer, 4096, source))["url"]
    verify_publisher_url(signed, f"/download/{download_id}/")
    archive = get(opener, signed, MAX_ARCHIVE_BYTES, source, download=True)
    record = {
        "sourcePageUrl": source,
        "downloadUrl": signer,
        "archiveFileName": archive_path.name,
        "archiveSizeBytes": len(archive),
        "archiveSha256": hashlib.sha256(archive).hexdigest(),
    }
    with tempfile.TemporaryDirectory(prefix="kenney-fetch-", dir=output) as temporary:
        pending = Path(temporary) / archive_path.name
        pending.write_bytes(archive)
        record["licenseEntry"], record["licenseSha256"] = license_record(pending)
        # An orphan from an interrupted run can only be completed with matching publisher bytes.
        if archive_path.exists():
            if (
                archive_path.stat().st_size != len(archive)
                or hashlib.sha256(archive_path.read_bytes()).hexdigest() != record["archiveSha256"]
            ):
                raise ValueError("Unpinned cached archive differs from publisher bytes")
        else:
            pending.rename(archive_path)
        pending_record = Path(temporary) / record_path.name
        pending_record.write_text(json.dumps(record, indent=2) + "\n")
        pending_record.rename(record_path)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("packs", nargs="+")
    args = parser.parse_args()
    if (
        not 1 <= len(args.packs) <= MAX_PACKS
        or len(set(args.packs)) != len(args.packs)
        or any(not PACK_ID.fullmatch(pack) or len(pack) > 64 for pack in args.packs)
    ):
        parser.error(f"Select up to {MAX_PACKS} distinct Kenney pack slugs")
    args.directory.mkdir(parents=True, exist_ok=True)
    failed = False
    for pack in args.packs:
        try:
            print(json.dumps(fetch_pack(pack, args.directory)), flush=True)
        except (KeyError, OSError, ValueError, zipfile.BadZipFile) as error:
            print(json.dumps({"pack": pack, "error": str(error)}), flush=True)
            failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
