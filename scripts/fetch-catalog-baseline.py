"""Cache exact publicly served catalog GLBs for duplicate review."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import urlsplit
import urllib.request

ORIGIN = "https://orbsie.com"
MAX_MODEL_BYTES = 2 * 1024 * 1024
MAX_MANIFEST_BYTES = 16 * 1024 * 1024
MAX_MODELS = 2_000
MODEL_PATH = re.compile(r"/models/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.glb")
SHA256 = re.compile(r"[a-f0-9]{64}")


class SameOriginRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parts = urlsplit(newurl)
        if parts.scheme != "https" or parts.netloc != "orbsie.com":
            raise ValueError("Unexpected catalog media redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def read_manifest(path):
    with path.open("rb") as source:
        data = source.read(MAX_MANIFEST_BYTES + 1)
    if not 0 < len(data) <= MAX_MANIFEST_BYTES:
        raise ValueError("Catalog manifest size exceeds its limit")
    return json.loads(data)


def verified_bytes(path, expected_size, expected_hash):
    with path.open("rb") as model:
        data = model.read(expected_size + 1)
    if len(data) != expected_size or hashlib.sha256(data).hexdigest() != expected_hash:
        raise ValueError(f"Catalog model bytes differ from their pin: {path}")
    return data


def cache_model(asset, directory, local):
    path, size, digest = (asset[key] for key in ("path", "sizeBytes", "sha256"))
    if not (MODEL_PATH.fullmatch(path) and SHA256.fullmatch(digest)
            and isinstance(size, int) and 0 < size <= MAX_MODEL_BYTES):
        raise ValueError(f"Unsupported manifest path or file pin for {asset['id']}")
    member = path.removeprefix("/")
    output = directory / member
    if output.exists():
        verified_bytes(output, size, digest)
        return "cached"
    source = local / member if local else None
    if source and source.is_file():
        data = verified_bytes(source, size, digest)
        result = "local"
    else:
        opener = urllib.request.build_opener(SameOriginRedirect())
        request = urllib.request.Request(
            f"{ORIGIN}{path}",
            headers={"User-Agent": "OrbsieCatalog/1.0 (https://orbsie.com)"},
        )
        with opener.open(request, timeout=10) as response:
            data = response.read(size + 1)
        if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Served model bytes differ from their pin: {asset['id']}")
        result = "downloaded"
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="catalog-model-", dir=output.parent) as temporary:
        staged = Path(temporary) / output.name
        staged.write_bytes(data)
        staged.rename(output)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("active", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--local", type=Path)
    args = parser.parse_args()
    base = read_manifest(args.base)
    active = read_manifest(args.active)
    search_ids = set(active["searchIds"])
    assets = [*base["assets"], *(a for a in active["assets"] if a["id"] in search_ids)]
    if not 0 < len(assets) <= MAX_MODELS or len({asset["path"] for asset in assets}) != len(assets):
        parser.error(f"Expected 1 to {MAX_MODELS} distinct model paths")

    def fetch(asset):
        try:
            return cache_model(asset, args.directory, args.local), None
        except (OSError, ValueError) as error:
            return "failed", {"id": asset["id"], "error": str(error)}

    counts = {"cached": 0, "local": 0, "downloaded": 0, "failed": 0}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for status, detail in pool.map(fetch, assets):
            counts[status] += 1
            if detail:
                print(json.dumps(detail), flush=True)
    print(json.dumps(counts))
    return int(counts["failed"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
