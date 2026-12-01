"""Reproduce pinned Orbsie source archives from Poly Haven's publisher files."""

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
import zipfile
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

API = "https://api.polyhaven.com"
LICENSE_PAGE = "https://polyhaven.com/license"
LEGAL_CODE = "https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt"
USER_AGENT = "OrbsieCatalog/1.0 (https://orbsie.com)"
MEMBER_LIMIT = 2 * 1024 * 1024


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def fetch(url, path, limit):
    subprocess.run(
        [
            "curl", "--fail", "--silent", "--show-error", "--max-time", "25",
            "--max-filesize", str(limit), "--proto", "=https", "-A", USER_AGENT,
            url, "-o", str(path),
        ],
        check=True,
    )
    data = path.read_bytes()
    if not 0 < len(data) <= limit:
        raise ValueError(f"Download exceeds its size limit: {url}")
    return data


def publisher_file(file, path, limit):
    url = urlsplit(file["url"])
    if url.scheme != "https" or url.netloc != "dl.polyhaven.org":
        raise ValueError("Unexpected model download host")
    data = fetch(file["url"], path, limit)
    md5 = hashlib.md5(data, usedforsecurity=False).hexdigest()
    if file["size"] != len(data) or file["md5"] != md5:
        raise ValueError(f"Publisher size or checksum differs: {url.path}")
    return data


def rebuild(record, inventory, legal_code, directory, work):
    match = re.fullmatch(r"https://polyhaven\.com/a/([a-zA-Z0-9_-]+)", record["sourcePageUrl"])
    if record["publisher"] != "Poly Haven" or not match:
        raise ValueError("Expected a reviewed Poly Haven record")
    identifier = match.group(1)
    slug = identifier.lower().replace("_", "-")
    checksum = record["archiveSha256"]
    if not re.fullmatch(r"[a-f0-9]{64}", checksum):
        raise ValueError("Expected a pinned archive SHA-256")
    output = directory / f"poly-haven-{slug}-{checksum[:8]}.zip"
    if output.exists():
        if output.stat().st_size > 4 * MEMBER_LIMIT or sha256(output.read_bytes()) != checksum:
            raise ValueError(f"Cached source failed checksum verification: {output}")
        return output

    if sha256(legal_code) != record["licenseSha256"]:
        raise ValueError("CC0 legal-code checksum differs from the reviewed record")
    metadata = inventory[identifier]
    files_hash = metadata["files_hash"]
    if record["version"] != f"1K glTF, files {files_hash}":
        raise ValueError("The publisher asset version has changed")
    files_url = f"{API}/files/{identifier}"
    source = json.loads(fetch(files_url, work / "files.json", 250_000))["gltf"]["1k"]["gltf"]
    if source["url"] != record["downloadUrl"]:
        raise ValueError("The publisher glTF URL has changed")
    gltf = publisher_file(source, work / "model.gltf", 90_000)
    document = json.loads(gltf)
    buffers = document["buffers"]
    images = document["images"]
    if len(buffers) != 1 or len(images) != 3:
        raise ValueError("The reviewed source should contain one mesh buffer and three maps")

    members = {"source/model.gltf": gltf, "LICENSE.txt": legal_code}
    for dependency in [*buffers, *images]:
        member = dependency["uri"]
        if not re.fullmatch(r"[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)*", member) or any(
            part in (".", "..") for part in member.split("/")
        ):
            raise ValueError("Unsupported publisher resource path")
        members[f"source/{member}"] = publisher_file(source["include"][member], work / "member", MEMBER_LIMIT)

    provenance = {
        "assetId": identifier,
        "name": metadata["name"],
        "sourcePageUrl": record["sourcePageUrl"],
        "licensePageUrl": LICENSE_PAGE,
        "cc0LegalCodeUrl": LEGAL_CODE,
        "authors": metadata["authors"],
        "filesHash": files_hash,
        "filesApiUrl": files_url,
        "upstreamFiles": source,
    }
    members["upstream-provenance.json"] = (json.dumps(provenance, sort_keys=True, indent=2) + "\n").encode()
    timestamp = (*date.fromisoformat(record["downloadedAt"]).timetuple()[:3], 0, 0, 0)
    candidate = work / "candidate.zip"
    with zipfile.ZipFile(candidate, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(members.items()):
            item = zipfile.ZipInfo(name, date_time=timestamp)
            item.external_attr = 0o600 << 16
            archive.writestr(item, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    if sha256(candidate.read_bytes()) != checksum:
        raise ValueError("Reconstructed bytes differ from the reviewed archive")
    candidate.chmod(0o600)
    candidate.rename(output)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="existing directory for verified source archives")
    parser.add_argument("records", type=Path, nargs="+", help="reviewed Poly Haven JSON records")
    args = parser.parse_args()
    if len(args.records) > 24 or not args.directory.is_dir():
        parser.error("pass an existing directory and up to 24 reviewed records")
    with tempfile.TemporaryDirectory(prefix=".poly-haven-", dir=args.directory) as temporary:
        work = Path(temporary)
        inventory = json.loads(fetch(f"{API}/assets?type=models", work / "inventory.json", MEMBER_LIMIT))
        legal_code = fetch(LEGAL_CODE, work / "legalcode.txt", 80_000)
        for path in args.records:
            with path.open(encoding="utf-8") as handle:
                record = json.load(handle)
            print(rebuild(record, inventory, legal_code, args.directory, work))


if __name__ == "__main__":
    main()
