"""Build in a fresh private directory. Never copy a checkout or a user's data."""
from __future__ import annotations

import argparse
from importlib import metadata
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import sysconfig
import tempfile

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
MAC = ROOT / "macos"
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
RELEASE = ROOT / "release"


def run(*args, cwd=ROOT):
    subprocess.run(args, check=True, cwd=cwd)


def brand_icon(path):
    # Same folded document and line proportions as frontend/src/components/Brand.tsx.
    icon = Image.new("RGBA", (1024, 1024))
    draw = ImageDraw.Draw(icon)
    draw.rounded_rectangle((94, 94, 930, 930), radius=184, fill="#263F60")
    paper = "#FCFDFF"
    draw.rounded_rectangle((284, 222, 740, 802), radius=54, fill=paper)
    draw.polygon([(566, 209), (770, 209), (770, 414)], fill="#263F60")
    draw.polygon([(566, 221), (566, 394), (739, 394)], fill="#AAC4E2")
    for y, end in [(476, 557), (564, 667), (652, 600)]:
        draw.rounded_rectangle((358, y, end, y + 35), radius=17, fill="#263F60")
    icon.save(path)


def notices(resources):
    dest = resources / "Licenses"
    dest.mkdir()
    shutil.copyfile(Path(sysconfig.get_path("stdlib")) / "LICENSE.txt", dest / "Python.txt")
    for dist in metadata.distributions():
        for entry in dist.files or []:
            if entry.name.upper().startswith(("LICENSE", "COPYING", "NOTICE")):
                source = dist.locate_file(entry)
                if source.is_file():
                    shutil.copyfile(source, dest / (dist.name + "-" + source.name))
    frontend_notices(dest)


def frontend_notices(dest):
    frontend = ROOT / "frontend"
    packages = json.loads((frontend / "package-lock.json").read_text())["packages"]
    for name, info in packages.items():
        if not name or info.get("dev"):
            continue
        for license_file in (frontend / name).glob("*"):
            if license_file.name.upper().startswith(("LICENSE", "COPYING", "NOTICE")) and license_file.is_file():
                shutil.copyfile(license_file, dest / (name.replace("/", "-") + "-" + license_file.name))


def browser():
    override = os.environ.get("WEBRESUME_HEADLESS_SHELL")
    if override:
        shell = Path(override).expanduser().resolve()
    else:
        cache = Path(os.getenv("PLAYWRIGHT_BROWSERS_PATH", Path.home() / "Library/Caches/ms-playwright"))
        shell = cache / "chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell"
    if (not shell.is_file() or shell.name != "chrome-headless-shell"
            or not (shell.parent / "LICENSE.headless_shell").is_file()):
        raise SystemExit("请运行 npx playwright@1.61.1 install chromium --only-shell 或指定 WEBRESUME_HEADLESS_SHELL。")
    run("lipo", shell, "-verify_arch", "arm64")
    return shell.parent


def freeze(work):
    dist = work / "frontend"
    run("npm", "--prefix", "frontend", "run", "build", "--", "--outDir", dist)
    run(sys.executable, "-m", "PyInstaller", "--name", "webresume",
        "--log-level", "WARN", "--noupx", "--paths", ROOT,
        "--workpath", work / "work", "--specpath", work, "--distpath", work / "dist",
        "--add-data", f"{dist}:frontend/dist", "--hidden-import", "anyio._backends._asyncio",
        "--exclude-module", "pytest", "--exclude-module", "tkinter", MAC / "runtime.py")
    return work / "dist/webresume"


def bundle(work, runtime, chromium, *, smoke=False):
    folder = work / ("smoke" if smoke else "dmg")
    app = folder / "Web Resume.app"
    contents = app / "Contents"
    macos = contents / "MacOS"
    resources = contents / "Resources"
    macos.mkdir(parents=True)
    resources.mkdir()
    with (contents / "Info.plist").open("xb") as handle:
        plistlib.dump({
            "CFBundleIdentifier": "io.github.dimbaby.webresume" + (".test" if smoke else ""),
            "CFBundleDisplayName": "Web Resume", "CFBundleName": "Web Resume",
            "CFBundleExecutable": "Web Resume", "CFBundleIconFile": "AppIcon",
            "CFBundleInfoDictionaryVersion": "6.0", "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": VERSION, "CFBundleVersion": VERSION,
            "CFBundleDevelopmentRegion": "zh_CN", "NSHighResolutionCapable": True,
            "LSMinimumSystemVersion": "13.0", "NSPrincipalClass": "NSApplication",
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
            "NSDesktopFolderUsageDescription": "访问你选用的原有简历资料库和导入文件。",
            "NSDocumentsFolderUsageDescription": "访问你选用的简历资料库和导入文件。",
            "NSDownloadsFolderUsageDescription": "读取你选用的简历文件和保存导出结果。",
        }, handle)
    brand_icon(resources / "AppIcon.icns")
    notices(resources)
    shutil.copyfile(ROOT / "LICENSE", resources / "LICENSE.txt")
    shutil.copytree(runtime, resources / "runtime", symlinks=True)
    shutil.copytree(chromium, resources / "chromium", ignore=shutil.ignore_patterns(".DS_Store"))
    extras = ["-D", "SMOKE_TEST", MAC / "Smoke.swift"] if smoke else []
    run("xcrun", "swiftc", "-O", "-target", "arm64-apple-macosx13.0",
        MAC / "main.swift", MAC / "Library.swift", MAC / "WebView.swift", MAC / "Settings.swift",
        *extras, "-o", macos / "Web Resume")
    run("codesign", "--force", "--sign", "-", "--timestamp=none", app)
    run("codesign", "--verify", "--deep", "--strict", app)
    return app


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--test-only", action="store_true", help="仅构建和运行隔离测试版")
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise SystemExit("请使用 Apple Silicon Mac 构建。")
    # File Provider may attach Finder metadata to .app directories on Desktop.
    # Sign a fresh bundle in local temporary storage instead of the checkout.
    work = Path(tempfile.mkdtemp(prefix="web-resume-build-"))
    print(f"构建目录：{work}", flush=True)
    chromium = browser()
    runtime = freeze(work)
    test_app = bundle(work, runtime, chromium, smoke=True)
    run(sys.executable, MAC / "verify.py", test_app, "--window")
    if args.test_only:
        return
    app = bundle(work, runtime, chromium)
    run(sys.executable, MAC / "verify.py", app)
    (app.parent / "Applications").symlink_to("/Applications")
    RELEASE.mkdir(exist_ok=True)
    name = f"Web-Resume-{VERSION}-macOS-arm64"
    dmg = RELEASE / f"{name}.dmg"
    if dmg.exists():
        dmg = RELEASE / f"{name}-{work.name}.dmg"
    run("hdiutil", "create", "-volname", "Web Resume", "-srcfolder", app.parent,
        "-fs", "HFS+", "-format", "UDZO", "-o", dmg)
    run("hdiutil", "verify", dmg)
    print(f"安装包：{dmg}")


if __name__ == "__main__":
    main()
