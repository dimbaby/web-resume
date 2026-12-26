from __future__ import annotations

import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import venv
from zipfile import ZipFile

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[2]
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="需要 Node 运行源码版命令行")


def wait_for_health(worker, client):
    for _ in range(100):
        assert worker.poll() is None
        try:
            return client.get("/api/health").raise_for_status().json()
        except httpx.ConnectError:
            time.sleep(.05)
    pytest.fail("隔离服务未启动")


def test_serve_needs_a_build_before_creating_any_workspace(tmp_path):
    project = tmp_path / "独立 测试目录"
    (project / "bin").mkdir(parents=True)
    cli = project / "bin/webresume.mjs"
    shutil.copyfile(ROOT / "bin/webresume.mjs", cli)
    (project / "node_modules").mkdir()
    (project / "frontend/node_modules").mkdir(parents=True)
    executable = project / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    executable.parent.mkdir(parents=True)
    executable.touch()
    root = tmp_path / "不应创建的空库"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {**os.environ, "RESUME_DATA_DIR": str(root), "WEBRESUME_PORT": str(port)}
    result = subprocess.run([NODE, cli, "--serve"], cwd=tmp_path, env=env,
                            capture_output=True, encoding="utf-8", timeout=10)
    assert result.returncode != 0
    assert "webresume --start" in result.stderr
    assert not root.exists()


def test_only_owning_library_can_stop_the_server(tmp_path):
    root = tmp_path / "测试 资料库"
    other = tmp_path / "另一资料库"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {**os.environ, "RESUME_DATA_DIR": str(root), "WEBRESUME_PORT": str(port), "APP_ORIGIN": origin}
    env.pop("WEBRESUME_SHARED", None)

    def cli(command, folder):
        return subprocess.run(
            [NODE, ROOT / "bin/webresume.mjs", command], env={**env, "RESUME_DATA_DIR": str(folder)},
            cwd=tmp_path, capture_output=True, encoding="utf-8", timeout=8,
        )

    assert "未运行" in cli("--status", root).stdout
    worker = subprocess.Popen([sys.executable, "-m", "backend.app.server"], cwd=ROOT, env=env)
    try:
        with httpx.Client(base_url=origin, timeout=3, trust_env=False) as client:
            result = wait_for_health(worker, client)
            assert result["app"] == "web-resume"
            assert (root / result["instance"]).is_dir()
            assert "运行中" in cli("--status", root).stdout
            assert "其他资料库" in cli("--status", other).stdout
            blocked = cli("--stop", other)
            assert blocked.returncode != 0 and "其他资料库" in blocked.stderr
            assert not other.exists()
            assert client.get("/api/health").json() == result
            assert client.post("/api/resumes", json={"title": "保留版本", "language": "zh"}).is_success
        stopped = cli("--stop", root)
        assert stopped.returncode == 0, stopped.stderr
        assert worker.wait(timeout=5) == 0
        assert not (root / result["instance"]).exists()
        assert "未运行" in cli("--status", root).stdout
        assert (root / "resumes.sqlite3").is_file()
    finally:
        if worker.poll() is None:
            worker.terminate()
            worker.wait(timeout=5)


@pytest.mark.skipif(not shutil.which("git"), reason="需要 Git 验证本地更新预检")
def test_update_preflight_leaves_service_running(tmp_path):
    upstream = tmp_path / "本地上游"
    checkout = tmp_path / "测试项目"
    data = tmp_path / "测试资料库"
    (upstream / "bin").mkdir(parents=True)
    shutil.copyfile(ROOT / "bin/webresume.mjs", upstream / "bin/webresume.mjs")
    env = {**os.environ, "RESUME_DATA_DIR": str(data), "GIT_TERMINAL_PROMPT": "0", "PYTHONUTF8": "1",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "test@example.org",
           "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "test@example.org"}
    env.pop("WEBRESUME_SHARED", None)

    def git(folder, *args):
        return subprocess.run(["git", "-c", "commit.gpgsign=false", *args], cwd=folder, env=env,
                              capture_output=True, check=True, timeout=15).stdout

    git(upstream, "init", "-b", "main")
    git(upstream, "add", "bin")
    git(upstream, "commit", "-m", "initial")
    git(tmp_path, "clone", str(upstream), str(checkout))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        env["WEBRESUME_PORT"] = str(sock.getsockname()[1])
    origin = "http://127.0.0.1:" + env["WEBRESUME_PORT"]
    worker = subprocess.Popen([sys.executable, "-m", "backend.app.server"], cwd=ROOT, env=env)

    def update(expected, success=False):
        result = subprocess.run([NODE, checkout / "bin/webresume.mjs", "--update"], cwd=tmp_path, env=env,
                                capture_output=True, encoding="utf-8", errors="replace", timeout=12)
        assert (result.returncode == 0) == success, result.stderr
        assert expected in (result.stdout if success else result.stderr)
        assert worker.poll() is None
        assert client.get("/api/health").raise_for_status().json() == health
        assert not list(data.glob("backups/*.zip"))

    try:
        with httpx.Client(base_url=origin, timeout=3, trust_env=False) as client:
            health = wait_for_health(worker, client)
            update("已是最新版本", success=True)
            git(checkout, "remote", "set-url", "origin", str(tmp_path / "unavailable"))
            update("git fetch")
            git(checkout, "remote", "set-url", "origin", str(upstream))
            (upstream / "new.txt").write_text("from upstream", encoding="utf-8")
            git(upstream, "add", "new.txt")
            git(upstream, "commit", "-m", "upstream")
            (checkout / "new.txt").write_text("local", encoding="utf-8")
            update("无法安全快进")
            assert (checkout / "new.txt").read_text(encoding="utf-8") == "local"
            (checkout / "bin/webresume.mjs").write_text(
                (ROOT / "bin/webresume.mjs").read_text(encoding="utf-8") + "\n// local edit\n", encoding="utf-8")
            update("未提交")
            git(checkout, "commit", "-am", "local")
            before = git(checkout, "rev-parse", "HEAD")
            update("无法安全快进")
            assert git(checkout, "rev-parse", "HEAD") == before

            # 此分支接收真实快进与 ZIP 备份；新版入口只报告执行阶段，不联网安装依赖。
            checkout = tmp_path / "可快进项目"
            git(tmp_path, "clone", str(upstream), str(checkout))
            (upstream / "bin/webresume.mjs").write_text(
                'if (process.argv[2] !== "--finish-update") process.exit(3);\nconsole.log("finish-check");',
                encoding="utf-8",
            )
            git(upstream, "commit", "-am", "next version")
            venv.EnvBuilder(with_pip=False).create(checkout / ".venv")
            env["PYTHONPATH"] = os.pathsep.join([str(ROOT), *sys.path])
            client.post("/api/resumes", json={"title": "保留版本", "language": "zh"}).raise_for_status()
            result = subprocess.run([NODE, checkout / "bin/webresume.mjs", "--update"], cwd=tmp_path, env=env,
                                    capture_output=True, encoding="utf-8", errors="replace", timeout=25)
            assert result.returncode == 0 and "finish-check" in result.stdout, result.stderr
            assert worker.wait(timeout=5) == 0
            assert git(checkout, "rev-parse", "HEAD") == git(upstream, "rev-parse", "HEAD")
            archive, = data.glob("backups/web-resume-*.zip")
            with ZipFile(archive) as saved:
                assert "保留版本".encode() in saved.read("database/resumes.sqlite3")
                assert saved.testzip() is None
    finally:
        if worker.poll() is None:
            worker.terminate()
            worker.wait(timeout=5)
