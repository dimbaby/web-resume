"""Build the x64 per-user installer on Windows (.NET Framework) or macOS (Mono)."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from macos.build import VERSION, RELEASE, brand_icon, frontend_notices

WIN = ROOT / "windows"
BUILD = ROOT / ".win-build"
VENDOR = BUILD / "vendor"
FILES = {
    "python": ("https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip",
               "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"),
    "browser": ("https://storage.googleapis.com/chrome-for-testing-public/149.0.7827.55/win64/chrome-headless-shell-win64.zip",
                "5cfda0c763aa6a867ce2efad0c467e3220e9c5c01c4cba02fd57afe49ede5457"),
    "webview": ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3405.78/microsoft.web.webview2.1.0.3405.78.nupkg",
                "d035807b2aaba871e8c014759626f566e96934e6ce6f0587056ee81d5228c373"),
}


def vendor(name):
    url, expected = FILES[name]
    path = VENDOR / (name + ".zip")
    if not path.is_file():
        print("下载并校验", name, flush=True)
        with urlopen(url, timeout=120) as response, tempfile.NamedTemporaryFile(dir=VENDOR, delete=False) as dest:
            shutil.copyfileobj(response, dest)
        path = Path(dest.name)
    with path.open("rb") as src:
        if hashlib.file_digest(src, "sha256").hexdigest() != expected:
            raise ValueError("依赖校验失败：" + str(path))
    if path.suffix != ".zip":
        path = path.rename(VENDOR / (name + ".zip"))
    return ZipFile(path)


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True, cwd=ROOT)


def compile_exe(work, dest, references, *sources, payload=None):
    if os.name == "nt":
        compiler = [Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe", "-codepage:65001"]
    else:
        compiler = ["mcs", "-sdk:4.7.2", "-langversion:5"]
    flags = ["-nologo", "-target:winexe", "-platform:x64", "-optimize+", "-out:" + str(dest),
             "-win32icon:" + str(work / "app.ico")]
    if payload:
        flags.append("-resource:" + str(payload) + ",WebResume.zip")
    refs = ["System.Windows.Forms.dll", "System.Drawing.dll", *references]
    run(*compiler, *flags, *["-r:" + str(ref) for ref in refs], work / "Version.cs", *[WIN / file for file in sources])


def assemble(work, app):
    with vendor("python") as package:
        package.extractall(app / "runtime")
    with vendor("browser") as package:
        package.extractall(work)
        (work / "chrome-headless-shell-win64").rename(app / "chromium")
    licenses = app / "Licenses"
    licenses.mkdir()
    frontend_notices(licenses)
    with vendor("webview") as package:
        for file in ["lib/net462/Microsoft.Web.WebView2.Core.dll", "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
                     "runtimes/win-x64/native/WebView2Loader.dll"]:
            (app / Path(file).name).write_bytes(package.read(file))
        for file in ("LICENSE.txt", "NOTICE.txt"):
            (licenses / ("WebView2-" + file)).write_bytes(package.read(file))
    brand_icon(work / "app.ico")
    (work / "Version.cs").write_text('[assembly: System.Reflection.AssemblyVersion("' + VERSION + '.0")]\n')
    compile_exe(work, app / "Web Resume.exe", ["System.Web.Extensions.dll", *app.glob("Microsoft.*.dll")],
                "Desktop.cs", "Workspace.cs")
    # Embedded Python ignores the working directory, user site and machine Python.
    (app / "runtime/python312._pth").write_text("python312.zip\n.\nLib/site-packages\n..\n", encoding="ascii")
    uv = shutil.which("uv") or ROOT / ".mac-build/tools/bin/uv"
    requirements = (ROOT / "backend/requirements.txt").read_text().splitlines()
    run(uv, "pip", "install", "--target", work / "deps", "--only-binary", ":all:",
        "--python-platform", "windows", "--python-version", "3.12",
        *[r for r in requirements if r and not r.startswith("pytest")])
    shutil.copytree(work / "deps", app / "runtime/Lib/site-packages",
                    ignore=shutil.ignore_patterns("bin", "Scripts", "include", ".lock", "__pycache__", "*.pyc"))
    (app / "backend/app").mkdir(parents=True)
    shutil.copyfile(ROOT / "backend/__init__.py", app / "backend/__init__.py")
    for path in (ROOT / "backend/app").glob("*.py"):
        shutil.copyfile(path, app / "backend/app" / path.name)
    shutil.copyfile(ROOT / "macos/runtime.py", app / "desktop.py")
    shutil.copyfile(ROOT / "LICENSE", app / "LICENSE.txt")
    shutil.copyfile(WIN / "webresume.cmd", app / "webresume.cmd")
    run(shutil.which("npm.cmd" if os.name == "nt" else "npm"), "--prefix", "frontend", "run", "build",
        "--", "--outDir", app / "frontend/dist")


def main():
    VENDOR.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="win-", dir=BUILD))
    print("Windows 构建目录：", work, flush=True)
    app = work / "app"
    assemble(work, app)
    payload = work / "payload.zip"
    with ZipFile(payload, "x", compression=ZIP_DEFLATED, compresslevel=5) as archive:
        for path in sorted(app.rglob("*")):
            if path.is_symlink() or path.name in {"location.txt", ".env", "uploads", "backups"} or (
                    path.suffix in {".sqlite3", ".db", ".docx", ".pdf", ".dmg"}):
                raise ValueError("安装包中存在不应打包的文件：" + path.name)
            if path.is_file():
                archive.write(path, path.relative_to(app))
    setup = work / "Setup.exe"
    compile_exe(work, setup, ["Microsoft.CSharp.dll", "System.IO.Compression.dll",
                "System.IO.Compression.FileSystem.dll"], "Setup.cs", payload=payload)
    run(sys.executable, "-X", "utf8", WIN / "verify.py", setup)
    RELEASE.mkdir(exist_ok=True)
    name = f"Web-Resume-{VERSION}-Windows-x64-Setup"
    target = RELEASE / (name + ".exe")
    if target.exists():
        target = RELEASE / (name + "-" + work.name + ".exe")
    shutil.copyfile(setup, target)
    print("安装包：", target)


if __name__ == "__main__":
    main()
