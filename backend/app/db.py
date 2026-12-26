from __future__ import annotations

import hashlib
import json
import sqlite3
import time
import unicodedata
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterator
from uuid import uuid4

from pydantic import ValidationError

from .content_repair import repair_legacy_split_document
from .language import ResumeLanguage, detect_resume_language, resume_payload_text
from .schemas import (
    LibraryEntry,
    Material,
    ResumeDocument,
    ResumeItem,
    ResumeProfile,
    ResumeSummary,
    SectionKind,
)
from .settings import DB_PATH, ensure_directories


class ResumeNotFoundError(LookupError):
    pass


class RevisionConflictError(RuntimeError):
    def __init__(self, resume_id: str, expected: int, current: int):
        self.resume_id = resume_id
        self.expected = expected
        self.current = current
        super().__init__(
            f"简历版本冲突：期望版本 {expected}，当前版本 {current}。"
        )


class InvalidBackupError(ValueError):
    pass


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    ensure_directories()
    # sqlite3 的上下文只提交或回滚，不会关闭连接。所有路径均先结束事务，
    # 再关闭句柄，避免 Windows 等待 GC 后才能访问已恢复的文件。
    with closing(sqlite3.connect(DB_PATH, timeout=30)) as connection, connection:
        connection.row_factory = sqlite3.Row
        yield connection


def init_db() -> None:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS resumes (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                payload TEXT NOT NULL,
                source_filename TEXT NOT NULL DEFAULT '',
                revision INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        columns = {
            row["name"]
            for row in connection.execute("PRAGMA table_info(resumes)").fetchall()
        }
        if "revision" not in columns:
            connection.execute(
                "ALTER TABLE resumes ADD COLUMN revision INTEGER NOT NULL DEFAULT 0"
            )
        if "deleted_at" not in columns:
            connection.execute("ALTER TABLE resumes ADD COLUMN deleted_at TEXT")
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_resumes_active_updated "
            "ON resumes(deleted_at, updated_at DESC)"
        )
        library_table_exists = (
            connection.execute(
                "SELECT 1 FROM sqlite_master "
                "WHERE type = 'table' AND name = 'library_entries'"
            ).fetchone()
            is not None
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS library_entries (
                id TEXT PRIMARY KEY,
                content_hash TEXT NOT NULL UNIQUE,
                language TEXT NOT NULL DEFAULT 'zh',
                section_kind TEXT NOT NULL,
                section_title TEXT NOT NULL,
                item_payload TEXT NOT NULL,
                search_text TEXT NOT NULL,
                source_resume_id TEXT NOT NULL,
                source_resume_title TEXT NOT NULL,
                revision INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT,
                managed INTEGER NOT NULL DEFAULT 0,
                source_filename TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        library_columns = {
            row["name"]
            for row in connection.execute(
                "PRAGMA table_info(library_entries)"
            ).fetchall()
        }
        for name, definition in (
            ("revision", "INTEGER NOT NULL DEFAULT 0"),
            ("deleted_at", "TEXT"),
            ("managed", "INTEGER NOT NULL DEFAULT 0"),
        ):
            if name not in library_columns:
                connection.execute(f"ALTER TABLE library_entries ADD COLUMN {name} {definition}")
        if "updated_at" not in library_columns:
            connection.execute(
                "ALTER TABLE library_entries ADD COLUMN updated_at TEXT"
            )
            connection.execute(
                "UPDATE library_entries SET updated_at = created_at "
                "WHERE updated_at IS NULL"
            )
        if "language" not in library_columns:
            connection.execute(
                "ALTER TABLE library_entries "
                "ADD COLUMN language TEXT NOT NULL DEFAULT 'zh'"
            )
            _migrate_library_languages(connection)
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_library_kind_created "
            "ON library_entries(section_kind, created_at DESC)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_library_language_kind_created "
            "ON library_entries(language, section_kind, created_at DESC)"
        )
        if not library_table_exists:
            _sync_all_resumes_to_library(connection)


def _serialize(document: ResumeDocument) -> str:
    return json.dumps(document.model_dump(mode="json"), ensure_ascii=False)


def _document_from_row(row: sqlite3.Row) -> ResumeDocument:
    payload = json.loads(row["payload"])
    payload["revision"] = int(row["revision"])
    payload["deleted_at"] = row["deleted_at"]
    document = ResumeDocument.model_validate(payload)
    repaired, _ = repair_legacy_split_document(document)
    return repaired


def _summary(row: sqlite3.Row) -> ResumeSummary:
    # 列表只取摘要，无需为每份简历构造并校正所有条目和富文本。
    payload = json.loads(row["payload"])
    language = payload.get("language") or detect_resume_language(resume_payload_text(payload))
    return ResumeSummary(
        id=payload["id"],
        title=payload["title"],
        language=language,
        source_filename=payload.get("source", {}).get("filename", ""),
        section_count=len(payload.get("sections", [])),
        revision=row["revision"],
        deleted_at=row["deleted_at"],
        created_at=payload["created_at"],
        updated_at=payload["updated_at"],
    )


def _plain_text(spans: list[Any]) -> str:
    return "".join(str(span.text) for span in spans)


def _item_has_content(item: ResumeItem) -> bool:
    if _plain_text(item.title).strip() or _plain_text(item.subtitle).strip():
        return True
    if item.date.strip():
        return True
    return any(_plain_text(bullet.content).strip() for bullet in item.bullets)


def _item_identity_payload(item: ResumeItem) -> dict[str, Any]:
    """Return stable item content without parser/editor generated identifiers."""
    payload = item.model_dump(mode="json")
    payload.pop("id", None)
    for bullet in payload.get("bullets", []):
        bullet.pop("id", None)
    return payload


def _library_content_hash(
    section_kind: SectionKind,
    item: ResumeItem,
    language: ResumeLanguage,
) -> str:
    identity = {
        "language": language,
        "section_kind": section_kind,
        "item": _item_identity_payload(item),
    }
    canonical = json.dumps(
        identity,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _migrate_library_languages(connection: sqlite3.Connection) -> None:
    language_by_resume: dict[str, ResumeLanguage] = {}
    resume_rows = connection.execute(
        "SELECT payload, revision, deleted_at FROM resumes"
    ).fetchall()
    for row in resume_rows:
        document = _document_from_row(row)
        language_by_resume[document.id] = document.language

    rows = connection.execute(
        "SELECT id, section_kind, section_title, item_payload, source_resume_id "
        "FROM library_entries"
    ).fetchall()
    for row in rows:
        item = ResumeItem.model_validate(json.loads(row["item_payload"]))
        language = language_by_resume.get(row["source_resume_id"])
        if language is None:
            language = detect_resume_language(
                "\n".join(
                    [
                        row["section_title"],
                        _plain_text(item.title),
                        _plain_text(item.subtitle),
                        item.date,
                        *(
                            _plain_text(bullet.content)
                            for bullet in item.bullets
                        ),
                    ]
                )
            )
        connection.execute(
            "UPDATE library_entries SET language = ?, content_hash = ? "
            "WHERE id = ?",
            (
                language,
                _library_content_hash(row["section_kind"], item, language),
                row["id"],
            ),
        )


def _library_search_text(
    source_title: str,
    filename: str,
    section_title: str,
    item: ResumeItem,
) -> str:
    parts = [
        section_title,
        source_title,
        filename,
        _plain_text(item.title),
        _plain_text(item.subtitle),
        item.date,
        *(_plain_text(bullet.content) for bullet in item.bullets),
    ]
    return unicodedata.normalize("NFKC", "\n".join(parts)).casefold()


def _sync_document_to_library(
    connection: sqlite3.Connection,
    document: ResumeDocument,
    *,
    skipped_in: ResumeLanguage | None = None,
) -> int:
    inserted = 0
    for section in document.sections:
        for item in section.items:
            if not _item_has_content(item):
                continue
            if skipped_in is not None:
                # 仅补上导入时因其他来源已有相同内容而被跳过的原文。
                # 已被用户修改或移入回收站的素材不能借确认语言重新入库。
                original_hash = _library_content_hash(section.kind, item, skipped_in)
                if not connection.execute(
                    "SELECT 1 FROM library_entries WHERE content_hash = ? "
                    "AND source_resume_id != ? AND deleted_at IS NULL",
                    (original_hash, document.id),
                ).fetchone():
                    continue
            created_at = utcnow().isoformat()
            cursor = connection.execute(
                """
                INSERT OR IGNORE INTO library_entries (
                    id, content_hash, language, section_kind, section_title, item_payload,
                    search_text, source_resume_id, source_resume_title,
                    source_filename, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    uuid4().hex,
                    _library_content_hash(section.kind, item, document.language),
                    document.language,
                    section.kind,
                    section.title,
                    json.dumps(item.model_dump(mode="json"), ensure_ascii=False),
                    _library_search_text(document.title, document.source.filename, section.title, item),
                    document.id,
                    document.title,
                    document.source.filename,
                    created_at,
                    created_at,
                ),
            )
            inserted += cursor.rowcount
    return inserted


def _sync_all_resumes_to_library(connection: sqlite3.Connection) -> int:
    inserted = 0
    rows = connection.execute(
        "SELECT payload, revision, deleted_at FROM resumes ORDER BY created_at"
    ).fetchall()
    for row in rows:
        inserted += _sync_document_to_library(
            connection, _document_from_row(row)
        )
    return inserted


def refresh_library_entries(documents: list[ResumeDocument]) -> int:
    """Explicitly supplement the library; never replace an existing snapshot."""

    inserted = 0
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        for document in documents:
            inserted += _sync_document_to_library(connection, document)
    return inserted


def _library_entry_from_row(row: sqlite3.Row) -> LibraryEntry:
    return LibraryEntry(
        id=row["id"],
        revision=row["revision"],
        deleted_at=row["deleted_at"],
        language=row["language"],
        section_kind=row["section_kind"],
        section_title=row["section_title"],
        item=ResumeItem.model_validate(json.loads(row["item_payload"])),
        source_resume_id=row["source_resume_id"],
        source_resume_title=row["source_resume_title"],
        source_filename=row["source_filename"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def list_library_entries(
    *,
    section_kind: SectionKind | None = None,
    language: ResumeLanguage | None = None,
    query: str = "",
    deleted_only: bool = False,
) -> list[LibraryEntry]:
    conditions = ["deleted_at IS NOT NULL" if deleted_only else "deleted_at IS NULL"]
    parameters: list[str] = []
    if section_kind is not None:
        conditions.append("section_kind = ?")
        parameters.append(section_kind)
    if language is not None:
        conditions.append("language = ?")
        parameters.append(language)
    normalized_query = unicodedata.normalize("NFKC", query.strip()).casefold()
    if normalized_query:
        conditions.append("search_text LIKE ? ESCAPE '\\'")
        parameters.append(f"%{_escape_like(normalized_query)}%")
    where = f" WHERE {' AND '.join(conditions)}" if conditions else ""
    with connect() as connection:
        rows = connection.execute(
            "SELECT id, language, section_kind, section_title, item_payload, "
            "source_resume_id, source_resume_title, source_filename, created_at, "
            "updated_at, revision, deleted_at "
            f"FROM library_entries{where} ORDER BY created_at DESC, id DESC",
            parameters,
        ).fetchall()
    return [_library_entry_from_row(row) for row in rows]


class LibraryError(ValueError):
    def __init__(self, message: str, status: int = 422, code: str = ""):
        super().__init__(message)
        self.status = status
        self.code = code


def get_material(entry_id: str) -> LibraryEntry | None:
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM library_entries WHERE id = ? AND deleted_at IS NULL", (entry_id,)
        ).fetchone()
        return _library_entry_from_row(row) if row else None


def _library_row(connection: sqlite3.Connection, entry_id: str, revision: int, *, deleted=False):
    row = connection.execute("SELECT * FROM library_entries WHERE id = ?", (entry_id,)).fetchone()
    if not row or bool(row["deleted_at"]) != deleted:
        raise LibraryError("未找到这条素材，请刷新列表。", 404, "material_missing")
    if revision != row["revision"]:
        raise LibraryError("素材已被修改，请重新读取后再试。", 409, "material_changed")
    return row


def save_material(data: Material, entry_id: str | None = None, revision: int = 0) -> LibraryEntry:
    title = data.section_title.strip()
    if not title or not _item_has_content(data.item):
        raise LibraryError("请填写模块名称及至少一项素材内容。")
    now = utcnow().isoformat()
    content_hash = _library_content_hash(data.section_kind, data.item, data.language)
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        old = _library_row(connection, entry_id, revision) if entry_id else None
        if connection.execute(
            "SELECT 1 FROM library_entries WHERE content_hash = ? AND id != ?",
            (content_hash, entry_id or ""),
        ).fetchone():
            raise LibraryError("素材库已有相同内容，无需重复保存。", 409, "material_duplicate")
        source_title = old["source_resume_title"] if old else "自主录入"
        filename = old["source_filename"] if old else ""
        values = (
            content_hash, data.language, data.section_kind, title, data.item.model_dump_json(),
            _library_search_text(source_title, filename, title, data.item), now,
        )
        if old:
            connection.execute(
                "UPDATE library_entries SET content_hash=?, language=?, section_kind=?, "
                "section_title=?, item_payload=?, search_text=?, updated_at=?, "
                "revision=revision+1, managed=1 WHERE id=?", (*values, entry_id),
            )
        else:
            entry_id = uuid4().hex
            connection.execute(
                "INSERT INTO library_entries (content_hash, language, section_kind, section_title, "
                "item_payload, search_text, updated_at, id, source_resume_id, source_resume_title, "
                "source_filename, created_at, managed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, '', ?, 1)",
                (*values, entry_id, source_title, now),
            )
        return _library_entry_from_row(_library_row(connection, entry_id, revision + int(bool(old))))


def trash_material(entry_id: str, revision: int, *, restore=False) -> LibraryEntry:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _library_row(connection, entry_id, revision, deleted=restore)
        now = utcnow().isoformat()
        # Keep the unique constraint for active entries while retaining the original in trash.
        key = "trash:" + entry_id
        if restore:
            key = _library_content_hash(
                row["section_kind"], ResumeItem.model_validate_json(row["item_payload"]), row["language"]
            )
            if connection.execute("SELECT 1 FROM library_entries WHERE content_hash=?", (key,)).fetchone():
                raise LibraryError("库中已有相同素材，已保留回收站副本。", 409)
        connection.execute(
            "UPDATE library_entries SET deleted_at=?, updated_at=?, content_hash=?, "
            "revision=revision+1, managed=1 WHERE id=?",
            (None if restore else now, now, key, entry_id),
        )
        return _library_entry_from_row(_library_row(connection, entry_id, revision + 1, deleted=not restore))


def _select_row(
    connection: sqlite3.Connection, resume_id: str
) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT payload, revision, deleted_at FROM resumes WHERE id = ?",
        (resume_id,),
    ).fetchone()


def _check_revision(
    resume_id: str,
    expected_revision: int,
    current_revision: int,
) -> None:
    if expected_revision != current_revision:
        raise RevisionConflictError(
            resume_id, expected_revision, current_revision
        )


def _sync_library_source_language(
    connection: sqlite3.Connection,
    document: ResumeDocument,
) -> None:
    rows = connection.execute(
        "SELECT id, language, section_kind, item_payload "
        "FROM library_entries WHERE source_resume_id = ? AND managed = 0 AND deleted_at IS NULL",
        (document.id,),
    ).fetchall()
    for row in rows:
        if row["language"] == document.language:
            continue
        item = ResumeItem.model_validate(json.loads(row["item_payload"]))
        content_hash = _library_content_hash(
            row["section_kind"], item, document.language
        )
        duplicate = connection.execute(
            "SELECT id FROM library_entries WHERE content_hash = ? AND id != ?",
            (content_hash, row["id"]),
        ).fetchone()
        if duplicate is not None:
            # Never discard an existing entry on a conflicting language correction.
            continue
        connection.execute(
            "UPDATE library_entries SET language = ?, content_hash = ?, "
            "updated_at = ?, revision = revision + 1 WHERE id = ?",
            (
                document.language,
                content_hash,
                document.updated_at.isoformat(),
                row["id"],
            ),
        )


def _write_document(
    connection: sqlite3.Connection,
    document: ResumeDocument,
    previous_revision: int,
) -> None:
    cursor = connection.execute(
        """
        UPDATE resumes
        SET title = ?, payload = ?, source_filename = ?, revision = ?,
            deleted_at = ?, updated_at = ?
        WHERE id = ? AND revision = ?
        """,
        (
            document.title,
            _serialize(document),
            document.source.filename,
            document.revision,
            document.deleted_at.isoformat() if document.deleted_at else None,
            document.updated_at.isoformat(),
            document.id,
            previous_revision,
        ),
    )
    if cursor.rowcount != 1:
        row = _select_row(connection, document.id)
        current = int(row["revision"]) if row is not None else previous_revision
        raise RevisionConflictError(document.id, previous_revision, current)


def save_resume(
    document: ResumeDocument, expected_revision: int | None = None, *, confirm_import: bool = False
) -> ResumeDocument:
    expected = document.revision if expected_revision is None else expected_revision
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _select_row(connection, document.id)
        if row is None or row["deleted_at"] is not None:
            raise ResumeNotFoundError(document.id)

        current_revision = int(row["revision"])
        _check_revision(document.id, expected, current_revision)
        current = _document_from_row(row)
        saved = document.model_copy(deep=True)
        saved.created_at = current.created_at
        saved.updated_at = utcnow()
        saved.revision = current_revision + 1
        saved.deleted_at = None
        _write_document(connection, saved, current_revision)
        if saved.language != current.language:
            _sync_library_source_language(connection, saved)
            if (confirm_import and current_revision == 0 and current.source.captured
                    and current.source.format != "manual"):
                # 使用筛选和校正前的完整快照，而不是本版保留的子集。
                original = current.model_copy(update={"language": saved.language})
                _sync_document_to_library(connection, original, skipped_in=current.language)
    return saved


def create_resume(
    payload: dict[str, Any], *, capture_library: bool = True
) -> ResumeDocument:
    now = utcnow()
    payload = dict(payload)
    payload["created_at"] = now
    payload["updated_at"] = now
    payload["revision"] = 0
    payload["deleted_at"] = None
    document = ResumeDocument.model_validate(payload)
    with connect() as connection:
        connection.execute(
            """
            INSERT INTO resumes (
                id, title, payload, source_filename, revision, deleted_at,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                document.id,
                document.title,
                _serialize(document),
                document.source.filename,
                document.revision,
                None,
                document.created_at.isoformat(),
                document.updated_at.isoformat(),
            ),
        )
        if capture_library:
            _sync_document_to_library(connection, document)
    return document


def get_resume(
    resume_id: str, *, include_deleted: bool = False, expected_revision: int | None = None
) -> ResumeDocument | None:
    with connect() as connection:
        row = _select_row(connection, resume_id)
    if row is None or (row["deleted_at"] is not None and not include_deleted):
        return None
    if expected_revision is not None:
        _check_revision(resume_id, expected_revision, int(row["revision"]))
    return _document_from_row(row)


def list_resumes(*, deleted_only: bool = False) -> list[ResumeSummary]:
    condition = "deleted_at IS NOT NULL" if deleted_only else "deleted_at IS NULL"
    with connect() as connection:
        rows = connection.execute(
            "SELECT payload, revision, deleted_at FROM resumes "
            f"WHERE {condition} ORDER BY updated_at DESC, id DESC"
        )
        return [_summary(row) for row in rows]


def latest_profile() -> ResumeProfile | None:
    with connect() as connection:
        row = connection.execute(
            "SELECT payload FROM resumes WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 1"
        ).fetchone()
    return ResumeProfile.model_validate(json.loads(row["payload"]).get("profile", {})) if row else None


def delete_resume(
    resume_id: str, expected_revision: int
) -> bool:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _select_row(connection, resume_id)
        if row is None or row["deleted_at"] is not None:
            return False
        current_revision = int(row["revision"])
        _check_revision(resume_id, expected_revision, current_revision)
        document = _document_from_row(row)
        document.deleted_at = utcnow()
        document.updated_at = document.deleted_at
        document.revision = current_revision + 1
        _write_document(connection, document, current_revision)
    return True


def restore_resume(
    resume_id: str, expected_revision: int
) -> ResumeDocument | None:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _select_row(connection, resume_id)
        if row is None or row["deleted_at"] is None:
            return None
        current_revision = int(row["revision"])
        _check_revision(resume_id, expected_revision, current_revision)
        document = _document_from_row(row)
        document.deleted_at = None
        document.updated_at = utcnow()
        document.revision = current_revision + 1
        _write_document(connection, document, current_revision)
    return document


def purge_resume(resume_id: str, expected_revision: int) -> bool:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _select_row(connection, resume_id)
        if row is None or row["deleted_at"] is None:
            return False
        current_revision = int(row["revision"])
        _check_revision(resume_id, expected_revision, current_revision)
        cursor = connection.execute(
            "DELETE FROM resumes "
            "WHERE id = ? AND revision = ? AND deleted_at IS NOT NULL",
            (resume_id, current_revision),
        )
    return cursor.rowcount > 0


def update_photo(
    resume_id: str,
    photo_url: str,
    expected_revision: int,
    write_asset: Callable[[], None] | None = None,
) -> ResumeDocument:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = _select_row(connection, resume_id)
        if row is None or row["deleted_at"] is not None:
            raise ResumeNotFoundError(resume_id)
        current_revision = int(row["revision"])
        _check_revision(resume_id, expected_revision, current_revision)
        # BEGIN IMMEDIATE prevents another writer from changing the revision
        # between this check and the document update.
        if write_asset is not None:
            write_asset()
        document = _document_from_row(row)
        document.profile.photo_url = photo_url
        document.updated_at = utcnow()
        document.revision = current_revision + 1
        _write_document(connection, document, current_revision)
    return document


def validate_backup(path: Path) -> None:
    candidate = Path(path)
    if not candidate.is_file():
        raise InvalidBackupError("备份文件不存在。")
    try:
        # SQLite's transaction context does not close the handle. On Windows
        # even a reader prevents publishing the validated snapshot by rename.
        with closing(sqlite3.connect(candidate)) as connection:
            connection.row_factory = sqlite3.Row
            check = connection.execute("PRAGMA quick_check").fetchone()
            if check is None or check[0] != "ok":
                raise InvalidBackupError("SQLite 完整性校验失败。")
            table = connection.execute(
                "SELECT name FROM sqlite_master "
                "WHERE type = 'table' AND name = 'resumes'"
            ).fetchone()
            if table is None:
                raise InvalidBackupError("备份中缺少 resumes 数据表。")
            columns = {
                row[1]
                for row in connection.execute("PRAGMA table_info(resumes)").fetchall()
            }
            required = {
                "id",
                "title",
                "payload",
                "source_filename",
                "created_at",
                "updated_at",
            }
            if not required.issubset(columns):
                raise InvalidBackupError("备份中的 resumes 数据表结构不完整。")
            selected = ["id", "payload"]
            if "revision" in columns:
                selected.append("revision")
            if "deleted_at" in columns:
                selected.append("deleted_at")
            for row in connection.execute(
                f"SELECT {', '.join(selected)} FROM resumes"
            ).fetchall():
                try:
                    payload = json.loads(row["payload"])
                    if not isinstance(payload, dict):
                        raise TypeError("payload 必须是 JSON 对象")
                    if "revision" in columns:
                        payload["revision"] = row["revision"]
                    if "deleted_at" in columns:
                        payload["deleted_at"] = row["deleted_at"]
                    document = ResumeDocument.model_validate(payload)
                    if document.id != row["id"]:
                        raise ValueError("payload ID 与数据表 ID 不一致")
                except (
                    json.JSONDecodeError,
                    TypeError,
                    ValueError,
                    ValidationError,
                ) as exc:
                    raise InvalidBackupError(
                        f"备份中的简历数据无效：{row['id']}"
                    ) from exc
            # Older backups may predate the library (or its language/revision columns).
            fields = {r["name"] for r in connection.execute("PRAGMA table_info(library_entries)")}
            if fields:
                required = {"id", "item_payload", "section_kind", "section_title", "content_hash",
                            "search_text", "created_at", "source_filename", "source_resume_id",
                            "source_resume_title"}
                if not required.issubset(fields):
                    raise InvalidBackupError("备份中的素材表结构不完整。")
                for row in connection.execute("SELECT * FROM library_entries"):
                    value = dict(row)
                    value.setdefault("updated_at", value["created_at"])
                    try:
                        value["item"] = ResumeItem.model_validate_json(value["item_payload"])
                        LibraryEntry.model_validate(value)
                    except ValidationError as exc:
                        raise InvalidBackupError("备份中的素材数据无效。") from exc
    except sqlite3.DatabaseError as exc:
        raise InvalidBackupError("文件不是有效的 SQLite 简历备份。") from exc


def backup_database(destination: Path | None = None) -> Path:
    init_db()
    return snapshot_existing_database(destination)


def snapshot_existing_database(destination: Path | None = None) -> Path:
    """Copy an existing database without initializing or upgrading its schema."""
    if not DB_PATH.is_file():
        raise FileNotFoundError("没有找到原有简历数据库。")
    timestamp = utcnow().strftime("%Y%m%dT%H%M%SZ")
    backup_dir = DB_PATH.parent / "backups"
    target = Path(destination) if destination else (
        backup_dir / f"web-resume-{timestamp}-{uuid4().hex[:8]}.sqlite3"
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.resolve() == DB_PATH.resolve():
        raise ValueError("备份目标不能是正在使用的数据库。")
    if target.exists():
        raise FileExistsError(f"备份文件已存在：{target}")
    with connect() as source, closing(sqlite3.connect(target)) as destination_connection:
        source.backup(destination_connection)
    validate_backup(target)
    return target


def _maximum_revision(connection: sqlite3.Connection) -> int:
    row = connection.execute(
        "SELECT MAX(value) FROM (SELECT MAX(revision) AS value FROM resumes "
        "UNION ALL SELECT MAX(revision) FROM library_entries)"
    ).fetchone()
    return int(row[0]) if row[0] is not None else -1


def bump_all_revisions(minimum_revision: int = 0) -> int:
    with connect() as connection:
        connection.execute("BEGIN IMMEDIATE")
        rows = connection.execute(
            "SELECT id, payload, revision, deleted_at FROM resumes ORDER BY id"
        ).fetchall()
        first_revision = max(
            time.time_ns() // 1_000_000,
            _maximum_revision(connection) + 1,
            minimum_revision,
        )
        connection.execute("UPDATE library_entries SET revision = ?", (first_revision,))
        for offset, row in enumerate(rows):
            revision = first_revision + offset
            payload = json.loads(row["payload"])
            payload["revision"] = revision
            payload["deleted_at"] = row["deleted_at"]
            connection.execute(
                "UPDATE resumes SET payload = ?, revision = ? WHERE id = ?",
                (json.dumps(payload, ensure_ascii=False), revision, row["id"]),
            )
    return first_revision


def restore_database(source_path: Path) -> Path:
    source_path = Path(source_path)
    validate_backup(source_path)
    if source_path.resolve() == DB_PATH.resolve():
        raise ValueError("不能从正在使用的数据库自身执行恢复。")

    timestamp = utcnow().strftime("%Y%m%dT%H%M%SZ")
    safety_backup = backup_database(
        DB_PATH.parent
        / "backups"
        / f"pre-restore-{timestamp}-{uuid4().hex[:8]}.sqlite3"
    )
    # backup_database 已初始化旧版表结构。即使只有素材，也要使旧窗口的写入失效。
    with connect() as connection:
        previous_max_revision = _maximum_revision(connection)
    try:
        with closing(sqlite3.connect(source_path)) as source, connect() as destination:
            source.backup(destination)
        init_db()
        validate_backup(DB_PATH)
        bump_all_revisions(previous_max_revision + 1)
    except Exception:
        with closing(sqlite3.connect(safety_backup)) as source, connect() as destination:
            source.backup(destination)
        init_db()
        bump_all_revisions(previous_max_revision + 1)
        raise
    return safety_backup
