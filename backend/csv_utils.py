"""Tiện ích bảo vệ xuất tệp CSV chống lỗ hổng thực thi công thức (OWASP CSV Formula Injection)."""

from __future__ import annotations

from typing import Any, Iterable

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def safe_csv_cell(val: Any) -> Any:
    """Trung hòa ký tự đầu chuỗi có thể bị Microsoft Excel diễn giải thành công thức."""
    if val is None or isinstance(val, (int, float, bool)):
        return val
    s = str(val)
    if s and s[0] in _FORMULA_PREFIXES:
        # Không chặn các số âm hợp lệ dạng "-12.5" hoặc "-0,04"
        if s[0] == "-" and len(s) > 1 and (s[1].isdigit() or s[1] == "."):
            return s
        return f"'{s}"
    return s


def safe_csv_row(row: Iterable[Any]) -> list[Any]:
    """Áp dụng chuẩn hóa an toàn cho toàn bộ một hàng trước khi ghi vào csv.writer."""
    return [safe_csv_cell(v) for v in row]
