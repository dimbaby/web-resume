import json
from pathlib import Path

import httpx
import pytest

from backend.app import updates, main


def test_versions_and_installer_links():
    version = main.app.version
    root = Path(__file__).resolve().parents[2]
    for folder in (root, root / "frontend"):
        assert json.loads((folder / "package.json").read_text(encoding="utf-8"))["version"] == version
    for target, suffix in [("Windows-x64", "Windows-x64-Setup.exe"), ("macOS-arm64", "macOS-arm64.dmg")]:
        name = "Web-Resume-1.10.0-" + suffix
        release = {"tag_name": "v1.10.0", "assets": [
            {"name": name, "state": "uploaded", "browser_download_url": "https://example.org/file"}]}
        info = updates.describe("1.9.0", release, target)
        assert info["download"] == updates.RELEASES + "/download/v1.10.0/" + name
        assert not updates.describe("1.10.0", release, target)["newer"]
        assert not updates.describe("2.1.0", release, target)["download"]
        assert not updates.describe("1.2.0", release, "source")["download"]
        assert not updates.describe("1.2.0", {"tag_name": "v2.0.0"}, target)["download"]


@pytest.mark.parametrize("release", [{"tag_name": "v2.0.0/../bad"}, {"tag_name": "v1.3.0", "draft": True},
                                     {"tag_name": "v2.0.0", "prerelease": True}, None])
def test_invalid_release(release):
    with pytest.raises(updates.UpdateError):
        updates.describe("1.2.0", release, "macOS-arm64")


@pytest.mark.parametrize("status", [404, 429, 500, 0])
def test_check_only_on_request(status, monkeypatch):
    import asyncio

    def serve(request):
        assert str(request.url) == updates.API
        assert not request.content and "cookie" not in request.headers
        if not status:
            raise httpx.ConnectTimeout("offline")
        return httpx.Response(status)

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(transport=httpx.MockTransport(serve), **kw))
    if status == 404:
        assert asyncio.run(updates.latest("1.2.0"))["latest"] is None
    else:
        with pytest.raises(updates.UpdateError):
            asyncio.run(updates.latest("1.2.0"))
