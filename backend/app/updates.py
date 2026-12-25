"""Manual release discovery only. Do not transmit workspace or device identifiers."""
from __future__ import annotations

import platform
import re
import sys

import httpx


API = "https://api.github.com/repos/dimbaby/web-resume/releases/latest"
RELEASES = "https://github.com/dimbaby/web-resume/releases"


class UpdateError(Exception):
    pass


def platform_id():
    if sys.platform == "darwin" and platform.machine() == "arm64":
        return "macOS-arm64"
    if sys.platform == "win32" and platform.machine().lower() in ("amd64", "x86_64"):
        return "Windows-x64"
    return "source"


def describe(current, release, target):
    tag = release.get("tag_name") if isinstance(release, dict) else None
    if (not isinstance(tag, str) or not re.fullmatch(r"v[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}", tag)
            or release.get("prerelease") or release.get("draft")):
        raise UpdateError("无法识别发布版本，请在 GitHub 查看。")
    latest_version = tag[1:]
    newer = tuple(map(int, latest_version.split("."))) > tuple(map(int, current.split(".")))
    result = {"latest": latest_version, "newer": newer, "page": f"{RELEASES}/tag/{tag}", "download": None}
    suffix = {"macOS-arm64": "macOS-arm64.dmg", "Windows-x64": "Windows-x64-Setup.exe"}.get(target)
    name = f"Web-Resume-{latest_version}-{suffix}"
    assets = release.get("assets")
    if newer and suffix and isinstance(assets, list) and any(
        isinstance(a, dict) and a.get("name") == name and a.get("state") == "uploaded" for a in assets
    ):
        # Only construct links for our own release; never open API-supplied URLs.
        result["download"] = f"{RELEASES}/download/{tag}/{name}"
    return result


async def latest(current):
    try:
        async with httpx.AsyncClient(timeout=6, follow_redirects=False) as client:
            response = await client.get(API, headers={"Accept": "application/vnd.github+json",
                                                       "User-Agent": "Web-Resume"})
        if response.status_code == 404:
            return {"latest": None, "newer": False, "page": RELEASES, "download": None}
        if response.status_code in (403, 429):
            raise UpdateError("GitHub 暂时限制访问，请稍后再试。")
        response.raise_for_status()
        return describe(current, response.json(), platform_id())
    except (httpx.HTTPError, ValueError) as error:
        raise UpdateError("无法获取更新，请检查网络后重试。本地编辑不受影响。") from error
