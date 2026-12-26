from __future__ import annotations

import mimetypes
import sqlite3
from contextlib import ExitStack, asynccontextmanager
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Optional
from uuid import uuid4

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from . import backup, db, updates, workspace
from .exporter import export_pdf, print_snapshot
from .language import ResumeLanguage
from .exchange import Exchange, Format, clone_sections, decode, group_entries
from .schemas import (
    DuplicateRequest,
    LibraryEntry,
    Material,
    MaterialUpdate,
    NewResume,
    RenameRequest,
    ResumeDocument,
    ResumeProfile,
    ResumeSummary,
    SectionKind,
)
from .settings import (
    ASSET_DIR,
    BACKUP_DIR,
    FRONTEND_DIST,
    UPLOAD_DIR,
    ensure_directories,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    ensure_directories()
    db.init_db()
    yield


app = FastAPI(title="Web Resume API", version="1.3.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def coordinate_writes(request: Request, call_next):
    path = request.url.path
    if not path.startswith("/api/") or path == "/api/health":
        return await call_next(request)
    root = db.DB_PATH.parent
    with ExitStack() as stack:
        try:
            workspace.check_current(root)
            # PDF 路由在 print_snapshot 内只锁住读取阶段，不能在整个排版期间占用写锁。
            pdf_request = path.startswith("/api/resumes/") and path.rstrip("/").endswith("/export/pdf")
            if request.method in ("POST", "PUT", "PATCH", "DELETE") and not pdf_request:
                if path.startswith("/api/settings/") and request.headers.get("x-web-resume") != "settings":
                    return JSONResponse({"detail": "请从简历工坊设置中操作。"}, status_code=403)
                await run_in_threadpool(stack.enter_context, workspace.locked(root))
                content = path.startswith(("/api/resumes", "/api/library")) or path == "/api/import"
                if content:
                    await run_in_threadpool(workspace.before_edit, root)
        except (OSError, workspace.WorkspaceError) as error:
            return JSONResponse({"detail": str(error)}, status_code=503)
        return await call_next(request)


@app.get("/api/settings")
def get_settings():
    return {**workspace.info(db.DB_PATH.parent), "version": app.version, "platform": updates.platform_id()}


@app.get("/api/settings/updates")
async def check_for_update(request: Request):
    if request.headers.get("x-web-resume") != "settings":
        raise HTTPException(403, "请从设置中检查更新。")
    try:
        return await updates.latest(app.version)
    except updates.UpdateError as error:
        raise HTTPException(502, str(error)) from error


@app.put("/api/settings/automatic")
def change_automatic(enabled: bool):
    try:
        workspace.set_automatic(db.DB_PATH.parent, enabled)
    except OSError as error:
        raise HTTPException(status_code=503, detail=f"无法保存设置：{error}") from error
    return get_settings()


@app.post("/api/settings/snapshot")
def keep_snapshot():
    try:
        workspace.snapshot(db.DB_PATH.parent)
    except (ValueError, OSError, sqlite3.Error, workspace.WorkspaceError) as error:
        raise HTTPException(status_code=503, detail=f"备份失败：{error}") from error
    return get_settings()


@app.post("/api/settings/restore")
def restore_history(name: str):
    try:
        return workspace.restore_history(db.DB_PATH.parent, name)
    except (ValueError, OSError, sqlite3.Error, workspace.WorkspaceError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/library/reparse")
def reparse_library() -> dict[str, int]:
    """Only run at the user's request. Never replace edited library entries."""

    source_documents: list[ResumeDocument] = []
    failed = 0
    for source_path in sorted(UPLOAD_DIR.iterdir()):
        if source_path.suffix.lower() not in {".md", ".markdown", ".docx"}:
            continue
        document = db.get_resume(source_path.stem, include_deleted=True)
        if document is None or not document.source.captured:
            continue
        try:
            parsed, packet = decode(source_path.name, source_path.read_bytes())
            if packet and packet.type == "resume":
                continue
        except (OSError, ValueError):
            failed += 1
            continue
        source_document = document.model_copy(deep=True)
        source_document.sections = parsed.sections
        source_documents.append(source_document)

    return {"added": db.refresh_library_entries(source_documents), "failed": failed}


@app.exception_handler(db.LibraryError)
async def library_error(_: Request, exc: db.LibraryError) -> JSONResponse:
    return JSONResponse(status_code=exc.status, content={"detail": str(exc), "code": exc.code})


@app.exception_handler(db.RevisionConflictError)
async def revision_conflict(
    _: Request, exc: db.RevisionConflictError
) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={
            "detail": "这份简历已在其他操作中更新，请刷新后再试。",
            "expected_revision": exc.expected,
            "current_revision": exc.current,
        },
    )


@app.exception_handler(db.ResumeNotFoundError)
async def resume_not_found(_: Request, __: db.ResumeNotFoundError) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": "简历不存在。"})


@app.get("/api/health")
def health() -> dict[str, str]:
    status = {"status": "ok", "app": "web-resume"}
    if instance := getattr(app.state, "instance", None):
        status["instance"] = instance
    return status


@app.get("/api/resumes", response_model=list[ResumeSummary])
def get_resumes() -> list[ResumeSummary]:
    return db.list_resumes()


@app.get("/api/trash", response_model=list[ResumeSummary])
def get_trash() -> list[ResumeSummary]:
    return db.list_resumes(deleted_only=True)


@app.get("/api/library", response_model=list[LibraryEntry])
def get_library(
    kind: Optional[SectionKind] = Query(default=None),
    language: Optional[ResumeLanguage] = Query(default=None),
    query: str = Query(default="", max_length=200),
    trash: bool = False,
) -> list[LibraryEntry]:
    return db.list_library_entries(
        section_kind=kind,
        language=language,
        query=query,
        deleted_only=trash,
    )


@app.post("/api/library", response_model=LibraryEntry)
def create_material(data: Material):
    return db.save_material(data)


@app.put("/api/library/{entry_id}", response_model=LibraryEntry)
def edit_material(entry_id: str, data: MaterialUpdate):
    return db.save_material(data, entry_id, data.revision)


@app.delete("/api/library/{entry_id}", response_model=LibraryEntry)
def trash_material(entry_id: str, revision: int = Query(ge=0)):
    return db.trash_material(entry_id, revision)


@app.post("/api/library/{entry_id}/restore", response_model=LibraryEntry)
def restore_material(entry_id: str, revision: int = Query(ge=0)):
    return db.trash_material(entry_id, revision, restore=True)


def _download(packet: Exchange, format: Format) -> Response:
    return Response(
        packet.encode(format),
        media_type="application/json" if format == "json" else "text/markdown",
        headers={"Content-Disposition": f'attachment; filename="{packet.type}-{packet.language}.{format}"'},
    )


@app.get("/api/library/export")
def export_library(language: ResumeLanguage, format: Format = "json"):
    entries = db.list_library_entries(language=language)
    packet = Exchange(schema_version="1.0", type="library", language=language,
                      sections=group_entries(list(reversed(entries))))
    return _download(packet, format)


@app.get("/api/library/{entry_id}", response_model=LibraryEntry)
def get_material(entry_id: str):
    entry = db.get_material(entry_id)
    if not entry:
        raise HTTPException(404, "素材不存在。")
    return entry


Revision = Annotated[Optional[int], Query(ge=0)]


@app.get("/api/resumes/{resume_id}", response_model=ResumeDocument)
def get_resume(resume_id: str, revision: Revision = None) -> ResumeDocument:
    document = db.get_resume(resume_id, expected_revision=revision)
    if document is None:
        raise HTTPException(status_code=404, detail="简历不存在。")
    return document


@app.post("/api/resumes", response_model=ResumeDocument)
def create_resume(data: NewResume):
    if not data.title.strip():
        raise HTTPException(422, "请填写版本名称。")
    profile = db.latest_profile() if data.reuse_profile else None
    return db.create_resume({
        "id": uuid4().hex, "title": data.title.strip(), "language": data.language,
        "profile": profile or ResumeProfile(), "sections": clone_sections(data.sections),
    }, capture_library=False)


@app.get("/api/resumes/{resume_id}/exchange")
def export_resume(resume_id: str, format: Format = "json", include_profile: bool = False,
                  revision: Revision = None):
    return _download(Exchange.from_resume(get_resume(resume_id, revision), include_profile), format)


def _validated_image_extension(data: bytes) -> str:
    try:
        with Image.open(BytesIO(data)) as image:
            image_format = (image.format or "").upper()
            width, height = image.size
            if width <= 0 or height <= 0 or width * height > 40_000_000:
                raise ValueError("图片尺寸无效或过大。")
            if image_format not in {"JPEG", "PNG", "WEBP"}:
                raise ValueError("照片仅支持 JPG、PNG 或 WebP。")
            image.verify()
        with Image.open(BytesIO(data)) as decoded:
            decoded.load()
    except Image.DecompressionBombError as exc:
        raise ValueError("图片尺寸过大。") from exc
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise ValueError("照片文件已损坏或不是有效图片。") from exc
    return {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[image_format]


async def _read_import(file: UploadFile):
    filename = Path(file.filename or "resume").name
    suffix = Path(filename).suffix.lower()
    if suffix not in {".md", ".markdown", ".docx", ".json"}:
        raise HTTPException(status_code=415, detail="仅支持 Markdown、DOCX 和 Web Resume JSON 文件。")

    data = await file.read(10 * 1024 * 1024 + 1)
    if not data:
        raise HTTPException(status_code=400, detail="上传文件为空。")
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="文件不能超过 10MB。")

    try:
        parsed, packet = decode(filename, data)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return filename, data, parsed, packet


@app.post("/api/library/import")
async def import_materials(file: UploadFile = File(...), language: Optional[ResumeLanguage] = None):
    filename, _, parsed, _ = await _read_import(file)
    now = db.utcnow()
    doc = ResumeDocument(id=uuid4().hex, title=Path(filename).stem,
                         language=language or parsed.language, sections=parsed.sections,
                         source={"filename": filename}, created_at=now, updated_at=now)
    count = sum(len(section.items) for section in doc.sections)
    if not count:
        raise HTTPException(422, "没有可入库的素材。")
    added = db.refresh_library_entries([doc])
    return {"added": added, "skipped": count - added, "language": doc.language,
            "warnings": parsed.warnings}


@app.post("/api/import", response_model=ResumeDocument)
async def import_resume(
    file: UploadFile = File(...), capture: Optional[bool] = None, reuse_profile: bool = True
) -> ResumeDocument:
    filename, data, parsed, packet = await _read_import(file)
    suffix = Path(filename).suffix.lower()
    resume_id = uuid4().hex
    capture = (packet is None or packet.type == "library") if capture is None else capture
    stored_name = f"{resume_id}{suffix}"

    (UPLOAD_DIR / stored_name).write_bytes(data)

    if reuse_profile and suffix in {".md", ".markdown"} and not packet:
        previous = db.latest_profile()
        reused = []
        for field, label in (("name", "姓名"), ("email", "邮箱"), ("phone", "电话")):
            if not getattr(parsed.profile, field) and previous and getattr(previous, field):
                setattr(parsed.profile, field, getattr(previous, field))
                reused.append(label)
        if not parsed.photo_bytes and previous and previous.photo_url:
            parsed.profile.photo_url = previous.photo_url
            reused.append("照片")
        if reused:
            parsed.warnings.append(f"已沿用最近版本的{'、'.join(reused)}，请确认是否适用于本次导入。")

    if parsed.photo_bytes:
        try:
            extension = _validated_image_extension(parsed.photo_bytes)
        except ValueError:
            parsed.warnings.append("DOCX 中的照片已损坏，请在编辑页重新上传。")
        else:
            photo_name = f"{resume_id}.{extension}"
            (ASSET_DIR / photo_name).write_bytes(parsed.photo_bytes)
            parsed.profile.photo_url = f"/api/assets/{photo_name}"

    missing = [
        label
        for field, label in (("name", "姓名"), ("email", "邮箱"), ("phone", "电话"))
        if not getattr(parsed.profile, field)
    ]
    if missing:
        parsed.warnings.append(f"请补充基本信息：{'、'.join(missing)}。")

    title = Path(filename).stem
    return db.create_resume(
        {
            "id": resume_id,
            "title": packet.title if packet and packet.title else f"{title} - 基础版",
            **({"appearance": packet.appearance} if packet and packet.appearance else {}),
            "language": parsed.language,
            "profile": parsed.profile,
            "sections": parsed.sections,
            "warnings": parsed.warnings,
            "source": {"filename": filename, "captured": capture,
                       "format": suffix[1:] if suffix in {".docx", ".json"} else "md"},
        },
        capture_library=capture,
    )


@app.put("/api/resumes/{resume_id}", response_model=ResumeDocument)
def update_resume(
    resume_id: str, document: ResumeDocument, confirm_import: bool = False
) -> ResumeDocument:
    if resume_id != document.id:
        raise HTTPException(status_code=400, detail="简历 ID 不一致。")
    if "revision" not in document.model_fields_set:
        raise HTTPException(status_code=422, detail="保存简历时必须提供 revision。")
    return db.save_resume(document, confirm_import=confirm_import)


@app.patch("/api/resumes/{resume_id}", response_model=ResumeDocument)
def rename_resume(resume_id: str, request: RenameRequest) -> ResumeDocument:
    document = db.get_resume(resume_id)
    if document is None:
        raise HTTPException(status_code=404, detail="简历不存在。")
    title = request.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="版本名称不能为空。")
    document.title = title
    return db.save_resume(document, expected_revision=request.revision)


@app.delete("/api/resumes/{resume_id}", status_code=204)
def delete_resume(
    resume_id: str, revision: int = Query(..., ge=0)
) -> Response:
    if not db.delete_resume(resume_id, expected_revision=revision):
        raise HTTPException(status_code=404, detail="简历不存在。")
    return Response(status_code=204)


@app.post("/api/resumes/{resume_id}/restore", response_model=ResumeDocument)
def restore_resume(
    resume_id: str, revision: int = Query(..., ge=0)
) -> ResumeDocument:
    document = db.restore_resume(resume_id, expected_revision=revision)
    if document is None:
        raise HTTPException(status_code=404, detail="回收站中没有这份简历。")
    return document


@app.delete("/api/resumes/{resume_id}/purge", status_code=204)
def purge_resume(resume_id: str, revision: int = Query(..., ge=0)) -> Response:
    if not db.purge_resume(resume_id, expected_revision=revision):
        raise HTTPException(status_code=404, detail="回收站中没有这份简历。")
    return Response(status_code=204)


def _copy_resume(document: ResumeDocument, title: str) -> ResumeDocument:
    payload = document.model_dump(mode="python")
    payload["id"] = uuid4().hex
    payload["title"] = title
    payload["source"]["captured"] = False
    return db.create_resume(payload, capture_library=False)


@app.post("/api/resumes/{resume_id}/duplicate", response_model=ResumeDocument)
def duplicate_resume(resume_id: str, request: DuplicateRequest) -> ResumeDocument:
    document = get_resume(resume_id, request.revision)
    return _copy_resume(document, request.title or f"{document.title} - 岗位版")


@app.post("/api/resumes/{resume_id}/save-as", response_model=ResumeDocument)
def save_draft_as(resume_id: str, document: ResumeDocument) -> ResumeDocument:
    """只创建副本，即使原版本已被修改或移入回收站也不触碰它。"""
    if resume_id != document.id:
        raise HTTPException(status_code=400, detail="简历 ID 不一致。")
    title = document.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="请填写新版本名称。")
    return _copy_resume(document, title)


@app.post("/api/resumes/{resume_id}/photo", response_model=ResumeDocument)
async def upload_photo(
    resume_id: str,
    file: UploadFile = File(...),
    revision: int = Form(..., ge=0),
) -> ResumeDocument:
    if db.get_resume(resume_id) is None:
        raise HTTPException(status_code=404, detail="简历不存在。")
    suffix = Path(file.filename or "photo.jpg").suffix.lower()
    if suffix not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise HTTPException(status_code=415, detail="照片仅支持 JPG、PNG 或 WebP。")
    data = await file.read(8 * 1024 * 1024 + 1)
    if not data or len(data) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="照片为空或超过 8MB。")
    try:
        extension = _validated_image_extension(data)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    photo_name = f"{resume_id}-{uuid4().hex[:8]}.{extension}"
    photo_path = ASSET_DIR / photo_name
    return db.update_photo(
        resume_id,
        f"/api/assets/{photo_name}",
        expected_revision=revision,
        write_asset=lambda: photo_path.write_bytes(data),
    )


@app.post("/api/backup")
def create_backup() -> FileResponse:
    try:
        path = backup.create_full_backup(
            backup_dir=BACKUP_DIR,
            asset_dir=ASSET_DIR,
            upload_dir=UPLOAD_DIR,
        )
    except (OSError, sqlite3.Error, ValueError) as error:
        raise HTTPException(503, f"备份失败：{error}") from error
    return FileResponse(
        path,
        media_type="application/zip",
        filename=path.name,
    )


MAX_RESTORE_BYTES = 512 * 1024 * 1024


@app.post("/api/restore")
def restore_backup(file: UploadFile = File(...)) -> dict[str, object]:
    if file.size is not None and not 0 < file.size <= MAX_RESTORE_BYTES:
        raise HTTPException(400, "备份为空或超过 512MB。")
    try:
        with TemporaryDirectory(dir=BACKUP_DIR, prefix=".import-") as folder:
            backup_path = Path(folder) / "upload.partial"
            size = 0
            with backup_path.open("xb") as output:
                backup_path.chmod(0o600)
                while chunk := file.file.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_RESTORE_BYTES:
                        raise HTTPException(400, "备份为空或超过 512MB。")
                    output.write(chunk)
            if not size:
                raise HTTPException(400, "备份为空或超过 512MB。")
            result = backup.restore_full_backup(
                backup_path,
                backup_dir=BACKUP_DIR,
                asset_dir=ASSET_DIR,
                upload_dir=UPLOAD_DIR,
                keep_import=True,
            )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (OSError, sqlite3.Error) as exc:
        raise HTTPException(503, f"无法恢复备份：{exc}") from exc
    return {
        "status": "ok",
        "safety_backup": result.safety_backup.name,
        "restored_files": result.restored_files,
        "quarantined_files": result.quarantined_files,
    }


@app.get("/api/assets/{filename}")
def get_asset(filename: str) -> FileResponse:
    safe_name = Path(filename).name
    path = ASSET_DIR / safe_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="图片不存在。")
    media_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type)


@app.get("/api/resumes/{resume_id}/export/pdf")
@app.post("/api/resumes/{resume_id}/export/pdf")
async def create_pdf(resume_id: str, revision: Revision = None) -> FileResponse:
    try:
        document, photo = await run_in_threadpool(print_snapshot, resume_id, revision, ASSET_DIR)
    except (workspace.WorkspaceError, OSError) as exc:
        raise HTTPException(503, "暂时无法读取导出内容，请重试。") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    try:
        path, content_disposition = await export_pdf(
            document, photo_bytes=photo, **getattr(app.state, "print_options", {})
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"PDF 导出失败：{exc}") from exc
    return FileResponse(
        path,
        media_type="application/pdf",
        headers={"Content-Disposition": content_disposition},
    )


if FRONTEND_DIST.is_dir():
    assets = FRONTEND_DIST / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="frontend-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def frontend(full_path: str) -> FileResponse:
        candidate = (FRONTEND_DIST / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and FRONTEND_DIST.resolve() in candidate.parents
        ):
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
