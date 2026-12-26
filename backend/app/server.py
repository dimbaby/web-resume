"""源码版生产服务。CLI 只经本机资料库发出停止请求，不按端口终止进程。"""
from __future__ import annotations

import asyncio
import os
import socket
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn

from . import db, workspace
from .main import app


async def serve(port: int) -> None:
    root = db.DB_PATH.parent
    workspace.check_current(root)
    with socket.socket() as listener:
        if os.name != "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen()
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        # 每次启动都生成新的标记，旧请求不会停止后来启动的服务。
        with TemporaryDirectory(dir=root, prefix=f".webresume-{port}-") as folder:
            marker = Path(folder)
            app.state.instance = marker.name
            stop = marker / "stop"
            server = uvicorn.Server(uvicorn.Config(app, loop="asyncio", ws="none"))
            worker = asyncio.create_task(server.serve(sockets=[listener]))
            try:
                while not worker.done() and not server.should_exit:
                    if stop.is_file():
                        server.should_exit = True
                        break
                    await asyncio.wait({worker}, timeout=.25)
            finally:
                server.should_exit = True
                await worker
            if not server.started:
                raise RuntimeError("本地服务启动失败。")


if __name__ == "__main__":
    asyncio.run(serve(int(os.environ.get("WEBRESUME_PORT", "8000"))))
