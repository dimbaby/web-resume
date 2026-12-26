from __future__ import annotations

import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[2]
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="需要 Node 运行源码版命令行")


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
            for _ in range(100):
                assert worker.poll() is None
                try:
                    result = client.get("/api/health").raise_for_status().json()
                    break
                except httpx.ConnectError:
                    time.sleep(.05)
            else:
                pytest.fail("隔离服务未启动")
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
