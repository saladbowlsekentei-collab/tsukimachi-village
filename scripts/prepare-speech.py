"""Prepare the Japanese Vosk model for same-origin, on-device recognition."""
import hashlib
import shutil
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path


MODEL = "vosk-model-small-ja-0.22"
URL = f"https://alphacephei.com/vosk/models/{MODEL}.zip"
SHA256 = "efa092d280153a77615e9e0c7d7283e93e600de3d19d3bec686c57ef19d52eac"
DEST = Path(__file__).resolve().parents[1] / ".speech-model"


def prepare():
    DEST.mkdir(exist_ok=True)
    archive = DEST / f"{MODEL}.zip"
    with tempfile.TemporaryDirectory(dir=DEST) as temporary:
        work = Path(temporary)
        source = archive
        if not archive.exists():
            source = work / "download.zip"
            with urllib.request.urlopen(URL, timeout=120) as response, source.open("wb") as output:
                shutil.copyfileobj(response, output)
        with source.open("rb") as download:
            digest = hashlib.sha256()
            for block in iter(lambda: download.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != SHA256:
            raise ValueError("日本語モデルの SHA-256 が配布時の値と一致しません。")
        if source != archive:
            source.replace(archive)
        target = work / "ja-0.22.tar.gz"
        with zipfile.ZipFile(archive) as original, tarfile.open(target, "w:gz", compresslevel=5) as bundle:
            for member in original.infolist():
                entry = tarfile.TarInfo(member.filename)
                if member.is_dir():
                    entry.type, entry.mode = tarfile.DIRTYPE, 0o755
                    bundle.addfile(entry)
                else:
                    entry.size = member.file_size
                    with original.open(member) as data:
                        bundle.addfile(entry, data)
        target.replace(DEST / target.name)


if __name__ == "__main__":
    prepare()
