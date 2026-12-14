"""Acquire selected free Gobkit pack ZIPs through the publisher's public API."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import urllib.request
import zipfile

HOST = "gobkit.com"
MANIFEST_URL = f"https://{HOST}/api/free"
USER_AGENT = "OrbsieCatalog/1.0 (https://orbsie.com)"
MAX_INDEX_BYTES = 3 * 1024 * 1024
MAX_ARCHIVE_BYTES = 20 * 1024 * 1024
MAX_PACKS = 12
PACK_ID = re.compile(r"gobkit-[a-zA-Z0-9-]{1,64}")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def publisher_url(url):
    parts = urlsplit(url)
    return parts.scheme == "https" and parts.netloc == HOST


class PublisherRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not publisher_url(newurl):
            raise ValueError("Unexpected Gobkit publisher redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def get(url, max_bytes):
    if not publisher_url(url):
        raise ValueError("Unexpected Gobkit publisher URL")
    opener = urllib.request.build_opener(PublisherRedirect())
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with opener.open(request, timeout=15) as response:
        data = response.read(max_bytes + 1)
    if not 0 < len(data) <= max_bytes:
        raise ValueError("Publisher payload exceeds its size limit")
    return data


def verify_pack(path, count):
    with zipfile.ZipFile(path) as archive:
        files = archive.infolist()
        models = [item.filename for item in files if item.filename.lower().endswith(".glb")]
        if len(models) != count or len(set(models)) != count:
            raise ValueError("ZIP model listing differs from publisher inventory")
        licenses = [item for item in files if item.filename.lower() == "license.txt"]
        if len(licenses) != 1 or not 0 < licenses[0].file_size <= 16 * 1024:
            raise ValueError("Expected exact publisher CC0 license text")
        data = archive.read(licenses[0])
        if b"CC0 1.0 Universal (Public Domain Dedication)" not in data or (
            b"https://creativecommons.org/publicdomain/zero/1.0/" not in data
        ):
            raise ValueError("Publisher ZIP does not contain a recognized CC0 dedication")
        return licenses[0].filename, sha256(data)


def verified_record(record_path, archive_path, source_url, count):
    record = json.loads(record_path.read_text())
    if (
        record["downloadUrl"] != source_url
        or record["count"] != count
        or not 0 < archive_path.stat().st_size <= MAX_ARCHIVE_BYTES
        or sha256(archive_path.read_bytes()) != record["archiveSha256"]
        or verify_pack(archive_path, count) != (record["licenseEntry"], record["licenseSha256"])
    ):
        raise ValueError("Cached publisher pack differs from its recorded pins")
    return record


def get_pack(pack, manifest_sha, directory):
    pack_id = pack["id"]
    url = pack["zip"]
    if (
        not PACK_ID.fullmatch(pack_id)
        or not publisher_url(url)
        or not urlsplit(url).path.startswith("/freebies/")
        or not urlsplit(url).path.endswith(".zip")
        or pack["format"] != "glb"
        or not 1 <= pack["count"] <= 150
        or not pack["license"].startswith("CC0 1.0 ")
    ):
        raise ValueError("Expected an explicitly listed free Gobkit GLB pack")
    path = directory / f"{pack_id}.zip"
    sidecar = directory / f"{pack_id}.source.json"
    if sidecar.exists():
        return verified_record(sidecar, path, url, pack["count"])

    data = get(url, MAX_ARCHIVE_BYTES)
    with TemporaryDirectory(prefix="gobkit-source-", dir=directory) as work:
        staged = Path(work) / path.name
        staged.write_bytes(data)
        license_path, license_sha = verify_pack(staged, pack["count"])
        record = {
            "sourcePageUrl": f"https://{HOST}/freebies",
            "manifestUrl": MANIFEST_URL,
            "apiManifestSha256": manifest_sha,
            "downloadUrl": url,
            "title": pack["name"],
            "count": pack["count"],
            "archiveFileName": path.name,
            "archiveSizeBytes": len(data),
            "archiveSha256": sha256(data),
            "licenseEntry": license_path,
            "licenseSha256": license_sha,
        }
        try:
            os.link(staged, path)
        except FileExistsError:
            if path.stat().st_size != len(data) or sha256(path.read_bytes()) != record["archiveSha256"]:
                raise ValueError("Unpinned publisher ZIP differs from the fresh download")
        staged_record = Path(work) / sidecar.name
        staged_record.write_text(json.dumps(record, indent=2) + "\n")
        try:
            os.link(staged_record, sidecar)
        except FileExistsError:
            return verified_record(sidecar, path, url, pack["count"])
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("packs", nargs="+")
    args = parser.parse_args()
    if not 1 <= len(args.packs) <= MAX_PACKS or len(set(args.packs)) != len(args.packs):
        parser.error(f"Specify up to {MAX_PACKS} distinct exact publisher IDs")
    args.directory.mkdir(parents=True, exist_ok=True)
    raw = get(MANIFEST_URL, MAX_INDEX_BYTES)
    manifest = json.loads(raw)
    if manifest["schemaVersion"] != 2:
        parser.error("Unsupported Gobkit free manifest version")
    packs = {pack["id"]: pack for pack in manifest["packs"]}
    inventory_pin = sha256(raw)
    failed = False
    for pack_id in args.packs:
        try:
            print(json.dumps(get_pack(packs[pack_id], inventory_pin, args.directory)), flush=True)
        except (KeyError, OSError, ValueError, zipfile.BadZipFile) as error:
            print(json.dumps({"pack": pack_id, "error": str(error)}), flush=True)
            failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
