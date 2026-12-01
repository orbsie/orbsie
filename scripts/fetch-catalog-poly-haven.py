"""Reproduce pinned Orbsie source archives from Poly Haven's publisher files."""

import argparse
import hashlib
import json
import os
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
ARCHIVE_LIMIT = 50 * 1024 * 1024
MAX_CANDIDATES = 60
PLAN_LIMIT = 2 * 1024 * 1024
COLLISIONS = {"none", "box", "platform", "visual-only"}
ASSET_ID = re.compile(r"[a-zA-Z0-9_-]+")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
SHA256 = re.compile(r"[a-f0-9]{64}")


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


def build_archive(record, metadata, legal_code, work):
    match = re.fullmatch(r"https://polyhaven\.com/a/([a-zA-Z0-9_-]+)", record["sourcePageUrl"])
    if not match:
        raise ValueError("Expected a reviewed Poly Haven record")
    identifier = match.group(1)
    files_hash = metadata["files_hash"]
    if "version" in record and record["version"] != f"1K glTF, files {files_hash}":
        raise ValueError("The publisher asset version has changed")
    files_url = f"{API}/files/{identifier}"
    source = json.loads(fetch(files_url, work / "files.json", 250_000))["gltf"]["1k"]["gltf"]
    if "downloadUrl" in record and source["url"] != record["downloadUrl"]:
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
    with tempfile.NamedTemporaryFile(prefix="source-", suffix=".zip", dir=work, delete=False) as output:
        candidate = Path(output.name)
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(members.items()):
                item = zipfile.ZipInfo(name, date_time=timestamp)
                item.external_attr = 0o600 << 16
                archive.writestr(item, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    if candidate.stat().st_size > ARCHIVE_LIMIT:
        raise ValueError("Reconstructed source exceeds the 50 MiB staging limit")
    return candidate, sha256(candidate.read_bytes()), source["url"]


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
    if record["version"] != f"1K glTF, files {metadata['files_hash']}":
        raise ValueError("The publisher asset version has changed")
    candidate, actual_checksum, _ = build_archive(record, metadata, legal_code, work)
    if actual_checksum != checksum:
        raise ValueError("Reconstructed bytes differ from the reviewed archive")
    candidate.rename(output)
    return output


def normalized_slug(identifier):
    return identifier.lower().replace("_", "-")


def short_text(value, label):
    if not isinstance(value, str) or not value or value != value.strip() or len(value) > 250:
        raise ValueError(f"{label} must be trimmed text of 1 to 250 characters")
    return value


def strict_json_loads(data):
    def object_from_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate JSON object key: {key}")
            result[key] = value
        return result

    return json.loads(data, object_pairs_hook=object_from_pairs)


def validate_plan(plan):
    if not isinstance(plan, dict) or set(plan) != {"downloadedAt", "candidates"}:
        raise ValueError("Plan must contain only downloadedAt and candidates")
    downloaded_at = plan["downloadedAt"]
    if not isinstance(downloaded_at, str):
        raise ValueError("downloadedAt must be an ISO date")
    try:
        parsed_date = date.fromisoformat(downloaded_at)
    except ValueError as error:
        raise ValueError("downloadedAt must be an ISO date") from error
    if parsed_date.isoformat() != downloaded_at:
        raise ValueError("downloadedAt must be an ISO date")

    candidates = plan["candidates"]
    if not isinstance(candidates, list) or not 1 <= len(candidates) <= MAX_CANDIDATES:
        raise ValueError(f"candidates must contain 1 to {MAX_CANDIDATES} entries")
    seen_ids = set()
    seen_slugs = set()
    normalized = []
    for index, candidate in enumerate(candidates, 1):
        label = f"candidate {index}"
        if not isinstance(candidate, dict) or set(candidate) != {
            "assetId", "label", "summary", "tags", "collision"
        }:
            raise ValueError(f"{label} must contain only assetId, label, summary, tags, and collision")
        identifier = candidate["assetId"]
        if not isinstance(identifier, str) or len(identifier) > 85 or not ASSET_ID.fullmatch(identifier):
            raise ValueError(f"{label} assetId must contain only letters, digits, underscores, or hyphens")
        slug = normalized_slug(identifier)
        if not SLUG.fullmatch(slug) or len(slug) > 85:
            raise ValueError(f"{label} assetId cannot be represented by the stage record slug")
        if identifier.lower() in seen_ids or slug in seen_slugs:
            raise ValueError(f"Duplicate candidate assetId or normalized slug: {identifier}")
        seen_ids.add(identifier.lower())
        seen_slugs.add(slug)

        short_text(candidate["label"], f"{label} label")
        short_text(candidate["summary"], f"{label} summary")
        tags = candidate["tags"]
        if not isinstance(tags, list) or not 2 <= len(tags) <= 12:
            raise ValueError(f"{label} tags must contain 2 to 12 entries")
        for tag in tags:
            short_text(tag, f"{label} tag")
        if not isinstance(candidate["collision"], str) or candidate["collision"] not in COLLISIONS:
            raise ValueError(f"{label} collision must be one of {', '.join(sorted(COLLISIONS))}")
        normalized.append({
            "assetId": identifier,
            "slug": slug,
            "label": candidate["label"],
            "summary": candidate["summary"],
            "tags": tags,
            "collision": candidate["collision"],
        })
    return parsed_date, normalized


def author_attribution(authors):
    if isinstance(authors, str):
        rendered = authors
    elif isinstance(authors, list):
        rendered_authors = []
        for author in authors:
            if isinstance(author, str) and author:
                rendered_authors.append(author)
            elif isinstance(author, dict) and isinstance(author.get("name"), str):
                name = short_text(author["name"], "publisher author name")
                role = author.get("role")
                rendered_authors.append(f"{name} ({role})" if isinstance(role, str) and role else name)
            else:
                raise ValueError("Unsupported publisher author metadata")
        rendered = ", ".join(rendered_authors)
    elif isinstance(authors, dict):
        rendered_authors = []
        for name, role in authors.items():
            author_name = short_text(name, "publisher author name")
            if isinstance(role, str) and role and not role.startswith("https://"):
                rendered_authors.append(f"{author_name} ({role})")
            elif role is None or isinstance(role, str):
                rendered_authors.append(author_name)
            else:
                raise ValueError("Unsupported publisher author metadata")
        rendered = ", ".join(rendered_authors)
    else:
        raise ValueError("Unsupported publisher author metadata")
    return short_text(rendered, "publisher author attribution")


def validate_cc0_legal_code(legal_code):
    text = legal_code.decode("utf-8", errors="replace")
    if not re.search(
        r"(?:Creative Commons Zero[^\r\n]*CC0|Creative Commons Legal Code\s+CC0 1\.0 Universal)",
        text,
        re.IGNORECASE,
    ):
        raise ValueError("Publisher license bytes are not the CC0 1.0 legal code")


def record_for(candidate, downloaded_at, metadata, download_url, archive_checksum, license_checksum):
    name = short_text(metadata.get("name"), "publisher asset name")
    files_hash = metadata.get("files_hash")
    if not isinstance(files_hash, str) or not re.fullmatch(r"[a-f0-9]{40}", files_hash):
        raise ValueError("Unsupported publisher files hash")
    url = urlsplit(download_url)
    if url.scheme != "https" or url.netloc != "dl.polyhaven.org":
        raise ValueError("Unexpected model download host")
    title = short_text(f"Poly Haven {name}", "publisher title")
    return {
        "sourceId": f"poly-haven-{candidate['slug']}",
        "namespace": "polyhaven.realistic",
        "title": title,
        "publisher": "Poly Haven",
        "authorAttribution": author_attribution(metadata.get("authors")),
        "sourcePageUrl": f"https://polyhaven.com/a/{candidate['assetId']}",
        "downloadUrl": download_url,
        "version": f"1K glTF, files {files_hash}",
        "downloadedAt": downloaded_at.isoformat(),
        "archiveSha256": archive_checksum,
        "modelRoot": "source",
        "licenseEntry": "LICENSE.txt",
        "licenseSha256": license_checksum,
        "storage": "gcs",
        "textureProfile": "compact",
        "assets": [{
            "file": "model.gltf",
            "id": candidate["slug"],
            "label": candidate["label"],
            "summary": candidate["summary"],
            "tags": candidate["tags"],
            "collision": candidate["collision"],
        }],
    }


def verify_cached_pair(candidate, downloaded_at, directory, records_directory):
    record_path = records_directory / f"{candidate['slug']}.json"
    record_exists = record_path.exists() or record_path.is_symlink()
    matching_archives = list(directory.glob(f"poly-haven-{candidate['slug']}-*.zip"))
    if not record_exists and not matching_archives:
        return None
    if record_path.is_symlink() or not record_path.is_file() or len(matching_archives) != 1:
        raise ValueError("Existing candidate files are incomplete or ambiguous; refusing to overwrite")
    archive_path = matching_archives[0]
    if archive_path.is_symlink() or not archive_path.is_file():
        raise ValueError("Existing candidate archive is not a regular file; refusing to overwrite")
    try:
        record = json.loads(record_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise ValueError("Existing candidate record is unreadable; refusing to overwrite") from error
    validate_cached_record(record, candidate, downloaded_at)
    checksum = record["archiveSha256"]
    expected_archive = directory / f"poly-haven-{candidate['slug']}-{checksum[:8]}.zip"
    if archive_path != expected_archive or archive_path.stat().st_size > ARCHIVE_LIMIT:
        raise ValueError("Existing candidate archive path or size is invalid; refusing to overwrite")
    archive_bytes = archive_path.read_bytes()
    if sha256(archive_bytes) != checksum:
        raise ValueError("Existing candidate archive checksum differs; refusing to overwrite")
    try:
        with zipfile.ZipFile(archive_path) as archive:
            if archive.testzip() is not None:
                raise ValueError("Existing candidate archive is corrupt; refusing to overwrite")
            names = archive.namelist()
            if len(names) != len(set(names)):
                raise ValueError("Existing candidate archive has duplicate paths; refusing to overwrite")
            license_bytes = archive.read("LICENSE.txt")
            if sha256(license_bytes) != record["licenseSha256"]:
                raise ValueError("Existing candidate license differs; refusing to overwrite")
            validate_cc0_legal_code(license_bytes)
            gltf = json.loads(archive.read("source/model.gltf"))
            dependencies = [*gltf["buffers"], *gltf["images"]]
            for dependency in dependencies:
                member = dependency["uri"]
                if f"source/{member}" not in names:
                    raise ValueError("Existing candidate archive is missing a glTF dependency; refusing to overwrite")
            provenance = json.loads(archive.read("upstream-provenance.json"))
            if provenance.get("assetId") != candidate["assetId"]:
                raise ValueError("Existing candidate provenance differs; refusing to overwrite")
    except (KeyError, OSError, zipfile.BadZipFile, json.JSONDecodeError) as error:
        raise ValueError("Existing candidate archive is incomplete; refusing to overwrite") from error
    return record_path, archive_path


def validate_cached_record(record, candidate, downloaded_at):
    record_keys = {
        "sourceId", "namespace", "title", "publisher", "authorAttribution", "sourcePageUrl",
        "downloadUrl", "version", "downloadedAt", "archiveSha256", "modelRoot", "licenseEntry",
        "licenseSha256", "storage", "textureProfile", "assets",
    }
    asset_keys = {"file", "id", "label", "summary", "tags", "collision"}
    if (
        not isinstance(record, dict)
        or set(record) != record_keys
        or not isinstance(record.get("assets"), list)
        or len(record["assets"]) != 1
    ):
        raise ValueError("Existing candidate record has an invalid stage shape; refusing to overwrite")
    asset = record["assets"][0]
    raw_download_url = record.get("downloadUrl")
    download_url = urlsplit(raw_download_url if isinstance(raw_download_url, str) else "")
    if (
        record.get("sourceId") != f"poly-haven-{candidate['slug']}"
        or record.get("namespace") != "polyhaven.realistic"
        or record.get("publisher") != "Poly Haven"
        or record.get("sourcePageUrl") != f"https://polyhaven.com/a/{candidate['assetId']}"
        or record.get("downloadedAt") != downloaded_at.isoformat()
        or record.get("modelRoot") != "source"
        or record.get("licenseEntry") != "LICENSE.txt"
        or record.get("storage") != "gcs"
        or record.get("textureProfile") != "compact"
        or not isinstance(asset, dict)
        or set(asset) != asset_keys
        or asset != {
            "file": "model.gltf",
            "id": candidate["slug"],
            "label": candidate["label"],
            "summary": candidate["summary"],
            "tags": candidate["tags"],
            "collision": candidate["collision"],
        }
        or not isinstance(record.get("title"), str)
        or not record["title"].strip()
        or not isinstance(record.get("authorAttribution"), str)
        or not record["authorAttribution"].strip()
        or download_url.scheme != "https"
        or download_url.netloc != "dl.polyhaven.org"
        or not isinstance(record.get("version"), str)
        or not SHA256.fullmatch(str(record.get("archiveSha256", "")))
        or not SHA256.fullmatch(str(record.get("licenseSha256", "")))
    ):
        raise ValueError("Existing candidate record does not match this plan; refusing to overwrite")


def write_record_exclusive(path, record):
    data = (json.dumps(record, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    descriptor, temporary_name = tempfile.mkstemp(prefix=".poly-haven-record-", dir=path.parent)
    temporary = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        temporary.chmod(0o600)
        os.link(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return path


def prepare_one(candidate, downloaded_at, inventory, legal_code, directory, records_directory, work):
    identifier = candidate["assetId"]
    metadata = inventory[identifier]
    if not isinstance(metadata, dict):
        raise ValueError("Unsupported publisher asset metadata")
    short_text(metadata.get("name"), "publisher asset name")
    author_attribution(metadata.get("authors"))
    files_hash = metadata.get("files_hash")
    if not isinstance(files_hash, str) or not re.fullmatch(r"[a-f0-9]{40}", files_hash):
        raise ValueError("Unsupported publisher files hash")
    draft = {
        "publisher": "Poly Haven",
        "sourcePageUrl": f"https://polyhaven.com/a/{identifier}",
        "version": f"1K glTF, files {files_hash}",
        "downloadedAt": downloaded_at.isoformat(),
    }
    candidate_archive, archive_checksum, download_url = build_archive(draft, metadata, legal_code, work)
    record = record_for(
        candidate, downloaded_at, metadata, download_url, archive_checksum, sha256(legal_code)
    )
    output = directory / f"poly-haven-{candidate['slug']}-{archive_checksum[:8]}.zip"
    record_path = records_directory / f"{candidate['slug']}.json"
    if output.exists() or output.is_symlink() or record_path.exists() or record_path.is_symlink():
        raise ValueError("Candidate output appeared during preparation; refusing to overwrite")
    os.link(candidate_archive, output)
    try:
        record_path = write_record_exclusive(record_path, record)
    except Exception:
        output.unlink(missing_ok=True)
        raise
    return record_path, output


def prepare(plan_path, directory):
    try:
        if plan_path.stat().st_size > PLAN_LIMIT:
            raise ValueError(f"Preparation plan exceeds the {PLAN_LIMIT}-byte limit")
        plan = strict_json_loads(plan_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as error:
        raise ValueError(f"Cannot read preparation plan: {error}") from error
    downloaded_at, candidates = validate_plan(plan)
    if directory.exists() and (directory.is_symlink() or not directory.is_dir()):
        raise ValueError("Preparation output must be a regular directory")
    directory.mkdir(parents=True, exist_ok=True)
    records_directory = directory / "records"
    if records_directory.exists() and (records_directory.is_symlink() or not records_directory.is_dir()):
        raise ValueError("Preparation records path must be a regular directory")
    records_directory.mkdir(exist_ok=True)

    outcomes = []
    pending = []
    for candidate in candidates:
        try:
            cached = verify_cached_pair(candidate, downloaded_at, directory, records_directory)
            if cached:
                outcomes.append({
                    "assetId": candidate["assetId"], "status": "prepared",
                    "record": str(cached[0]), "archive": str(cached[1]), "cached": True,
                })
            else:
                pending.append(candidate)
        except Exception as error:
            outcomes.append({
                "assetId": candidate["assetId"], "status": "failed",
                "error": str(error)[:500],
            })

    inventory = None
    legal_code = None
    shared_error = None
    if pending:
        try:
            with tempfile.TemporaryDirectory(prefix=".poly-haven-prepare-", dir=directory) as temporary:
                work = Path(temporary)
                inventory = json.loads(fetch(f"{API}/assets?type=models", work / "inventory.json", MEMBER_LIMIT))
                legal_code = fetch(LEGAL_CODE, work / "legalcode.txt", 80_000)
                validate_cc0_legal_code(legal_code)
                for candidate in pending:
                    try:
                        record_path, archive_path = prepare_one(
                            candidate, downloaded_at, inventory, legal_code, directory,
                            records_directory, work,
                        )
                        outcomes.append({
                            "assetId": candidate["assetId"], "status": "prepared",
                            "record": str(record_path), "archive": str(archive_path), "cached": False,
                        })
                    except Exception as error:
                        outcomes.append({
                            "assetId": candidate["assetId"], "status": "failed",
                            "error": str(error)[:500],
                        })
        except Exception as error:
            shared_error = str(error)[:500]

    if shared_error is not None:
        outcomes.extend({
            "assetId": candidate["assetId"], "status": "failed",
            "error": f"Shared publisher metadata unavailable: {shared_error}",
        } for candidate in pending)

    order = {candidate["assetId"]: index for index, candidate in enumerate(candidates)}
    for outcome in sorted(outcomes, key=lambda item: order[item["assetId"]]):
        print(json.dumps(outcome, ensure_ascii=False, separators=(",", ":")))
    return any(outcome["status"] == "failed" for outcome in outcomes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--prepare", nargs=2, metavar=("PLAN.json", "DIRECTORY"),
        help="prepare up to 60 reviewed candidates from a plan and emit JSON lines",
    )
    parser.add_argument("directory", type=Path, nargs="?", help="existing directory for verified source archives")
    parser.add_argument("records", type=Path, nargs="*", help="reviewed Poly Haven JSON records")
    args = parser.parse_args()

    if args.prepare:
        if args.directory is not None or args.records:
            parser.error("--prepare cannot be combined with positional restore arguments")
        try:
            return int(prepare(Path(args.prepare[0]), Path(args.prepare[1])))
        except (OSError, ValueError) as error:
            parser.error(str(error))

    if args.directory is None or not args.records or len(args.records) > 24 or not args.directory.is_dir():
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
    raise SystemExit(main())
