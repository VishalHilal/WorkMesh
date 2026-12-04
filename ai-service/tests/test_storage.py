from pathlib import Path

import pytest

from app.core.config import settings
from app.services.storage import download_object, resolve_local_path


def test_download_object_from_local_disk(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "storage_provider", "local")
    monkeypatch.setattr(settings, "local_storage_dir", str(tmp_path))

    target = tmp_path / "documents" / "comp_1" / "policy.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"Annual leave policy")

    assert download_object("documents/comp_1/policy.txt") == b"Annual leave policy"


def test_resolve_local_path_blocks_traversal(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "local_storage_dir", str(tmp_path))

    with pytest.raises(ValueError, match="Invalid storage key path"):
        resolve_local_path("../../etc/passwd")
