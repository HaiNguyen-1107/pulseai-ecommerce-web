"""Quản lý ngữ cảnh phiên làm việc (session_id) và mã định danh bộ dữ liệu (dataset_id) để cô lập đa cửa hàng."""

from __future__ import annotations

import contextvars
import re
import secrets
import uuid

SESSION_COOKIE_NAME = "pulseai_sid"
SESSION_HEADER_NAME = "X-PulseAI-Session"
_SID_PATTERN = re.compile(r"^[a-fA-F0-9_-]{8,64}$")

_CURRENT_SESSION_ID: contextvars.ContextVar[str] = contextvars.ContextVar(
    "pulseai_session_id", default="default"
)


def is_valid_session_id(value: str | None) -> bool:
    """Kiểm tra định dạng mã phiên an toàn (chống ký tự lạ / injection)."""
    if not value:
        return False
    return bool(_SID_PATTERN.match(value.strip()))


def generate_session_id() -> str:
    """Sinh mã phiên ngẫu nhiên an toàn 128-bit (hex)."""
    return secrets.token_hex(16)


def generate_dataset_id() -> str:
    """Sinh mã định danh duy nhất cho mỗi bộ dữ liệu CSV được kích hoạt."""
    return uuid.uuid4().hex[:12]


def get_session_id() -> str:
    """Lấy mã phiên của yêu cầu HTTP hiện tại (mặc định 'default' khi gọi nội bộ)."""
    return _CURRENT_SESSION_ID.get()


def set_session_id(session_id: str) -> contextvars.Token[str]:
    """Gắn mã phiên vào ngữ cảnh thực thi hiện tại."""
    return _CURRENT_SESSION_ID.set(session_id)


def reset_session_id(token: contextvars.Token[str]) -> None:
    """Khôi phục ngữ cảnh phiên sau khi kết thúc yêu cầu HTTP."""
    _CURRENT_SESSION_ID.reset(token)
