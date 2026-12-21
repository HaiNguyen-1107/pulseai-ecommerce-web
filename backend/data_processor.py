"""Xử lý nạp, ánh xạ cột linh hoạt, lọc chống rò rỉ dữ liệu và kiểm toán chất lượng CSV cửa hàng (Trang 2)."""

from __future__ import annotations

import csv
import io
import re
import threading
import time
import unicodedata
import uuid
from typing import Any

import numpy as np
import pandas as pd

from backend.db import (
    activate_custom_dataset,
    get_olist_baseline_info,
    load_orders_data,
    normalize_orders_df,
)
from backend.session_ctx import get_session_id

CANDIDATE_WINDOWS = (7, 14, 30, 60, 90, 120, 180, 270, 365)

REQUIRED_FIELDS: list[dict[str, str]] = [
    {
        "key": "order_id",
        "label": "Mã đơn hàng",
        "tech": "order_id",
        "desc": "Định danh duy nhất mỗi đơn hàng để khử trùng lặp",
    },
    {
        "key": "customer_unique_id",
        "label": "Mã khách hàng",
        "tech": "customer_unique_id",
        "desc": "Định danh khách xuyên suốt các lần mua",
    },
    {
        "key": "order_purchase_timestamp",
        "label": "Ngày đặt hàng",
        "tech": "order_purchase_timestamp",
        "desc": "Thời điểm phát sinh giao dịch (YYYY-MM-DD hoặc DD/MM/YYYY)",
    },
    {
        "key": "order_value",
        "label": "Giá trị đơn hàng",
        "tech": "order_value",
        "desc": "Tổng tiền thanh toán hoặc giá hàng của đơn",
    },
]

OPTIONAL_FIELDS: list[dict[str, str]] = [
    {
        "key": "order_status",
        "label": "Trạng thái đơn hàng",
        "tech": "order_status",
        "desc": "Dùng để lọc bỏ đơn Hủy / Hoàn trả",
    },
    {
        "key": "freight_value",
        "label": "Phí vận chuyển",
        "tech": "freight_value",
        "desc": "Phân tích tác động cước giao hàng",
    },
    {
        "key": "review_score",
        "label": "Điểm đánh giá (1-5 sao)",
        "tech": "review_score",
        "desc": "Phân tích tác động mức hài lòng đơn đầu",
    },
    {
        "key": "installments",
        "label": "Số kỳ trả góp",
        "tech": "payment_installments",
        "desc": "Phân tích hành vi thanh toán trả thẳng vs trả góp",
    },
    {
        "key": "customer_state",
        "label": "Tỉnh / Khu vực",
        "tech": "customer_state",
        "desc": "Cho phép lọc theo khu vực trên Trang Tổng quan",
    },
    {
        "key": "delivered_date",
        "label": "Ngày giao hàng",
        "tech": "order_delivered_timestamp",
        "desc": "Chống rò rỉ đơn giao sau ngày chốt & tính thời gian giao",
    },
    {
        "key": "review_date",
        "label": "Ngày viết đánh giá",
        "tech": "review_creation_timestamp",
        "desc": "Ẩn đánh giá viết sau ngày chốt chống rò rỉ tương lai",
    },
]

_FIELD_ALIASES: dict[str, list[str]] = {
    "order_id": [
        "order_id", "madon", "ma_don", "ma_don_hang", "order_code", "id_don",
        "orderno", "order_no", "invoice_id", "ma_hoa_don",
    ],
    "customer_unique_id": [
        "customer_unique_id", "makhach", "ma_khach", "ma_khach_hang", "customer_id",
        "khach_hang", "customer_code", "phone_hash", "sdt", "customer_phone", "user_id",
    ],
    "order_purchase_timestamp": [
        "order_purchase_timestamp", "ngay_dat", "ngay_dat_hang", "ngay_tao_don",
        "ngay_mua", "order_date", "created_at", "purchase_date", "timestamp", "ngay_giao_dich",
    ],
    "order_value": [
        "order_value", "tong_tien_thanh_toan", "tong_tien", "gia_tri_don",
        "gia_tri_don_hang", "payment_value", "total_amount", "doanh_thu", "price", "tien_hang", "amount",
    ],
    "order_status": [
        "order_status", "trang_thai", "trang_thai_giao", "trang_thai_don", "status", "tinh_trang",
    ],
    "freight_value": [
        "freight_value", "phi_ship", "phi_van_chuyen", "phi_giao_hang",
        "cuoc_van_chuyen", "shipping_fee", "freight", "tien_ship",
    ],
    "review_score": [
        "review_score", "danh_gia", "danh_gia_sao", "diem_danh_gia", "so_sao", "rating", "score", "star",
    ],
    "installments": [
        "installments", "payment_installments", "so_ky_tra_gop", "ky_tra_gop", "tra_gop", "ky_thanh_toan",
    ],
    "customer_state": [
        "customer_state", "state", "tinh_thanh", "tinh_thanh_giao", "tinh", "khu_vuc", "thanh_pho", "city", "region",
    ],
    "delivered_date": [
        "delivered_date", "order_delivered_customer_date", "order_delivered_timestamp",
        "ngay_giao_hang", "ngay_giao", "ngay_hoan_thanh", "delivery_date", "delivered_at",
    ],
    "review_date": [
        "review_date", "review_creation_date", "review_creation_timestamp",
        "ngay_danh_gia", "ngay_phan_hoi", "review_timestamp", "reviewed_at",
    ],
}

_NEGATIVE_STATUS_KEYWORDS = (
    "cancel", "huy", "return", "hoan_tra", "hoan_tien", "hoan_hang",
    "tra_hang", "fail", "that_bai", "unavail", "refund", "boom",
)
_POSITIVE_STATUS_KEYWORDS = (
    "deliver", "complet", "hoan_thanh", "da_giao", "thanh_cong", "success", "shipped", "done",
)

_STAGE_LOCK = threading.Lock()
_STAGED_UPLOADS: dict[str, dict[str, Any]] = {}
_SESSION_AUDITS: dict[str, dict[str, Any]] = {}
_MAX_STAGED_SESSIONS = 12
_STAGE_TTL_SECONDS = 1800.0  # Tự động dọn phiên tải tạm sau 30 phút không sử dụng


def _purge_expired_sessions_locked(now_ts: float) -> None:
    """Xóa các phiên tải CSV đã quá hạn TTL (gọi bên trong _STAGE_LOCK)."""
    expired = [
        sid
        for sid, rec in _STAGED_UPLOADS.items()
        if (now_ts - float(rec.get("last_access", 0.0))) > _STAGE_TTL_SECONDS
    ]
    for sid in expired:
        del _STAGED_UPLOADS[sid]


def _strip_accents_norm(text: str) -> str:
    """Chuẩn hóa chuỗi về chữ thường không dấu kèm dấu gạch dưới để khớp tên cột linh hoạt."""
    s = str(text or "").strip().replace("đ", "d").replace("Đ", "d")
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = re.sub(r"[^a-zA-Z0-9]+", "_", s.lower()).strip("_")
    return s


def _decode_csv_bytes(raw_bytes: bytes) -> tuple[str, str]:
    """Tự động dò bảng mã ký tự phù hợp (UTF-8-SIG, UTF-8, CP1258, Latin-1)."""
    for enc in ("utf-8-sig", "utf-8", "cp1258", "cp1252", "latin1"):
        try:
            return raw_bytes.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace"), "utf-8-replace"


def _sniff_delimiter(text_sample: str) -> str:
    """Dò dấu phân cách CSV giữa dấu phẩy, chấm phẩy và tab."""
    lines = [ln for ln in text_sample.splitlines()[:10] if ln.strip()]
    head = "\n".join(lines)
    if not head:
        return ","
    try:
        dialect = csv.Sniffer().sniff(head, delimiters=",;\t|")
        return dialect.delimiter
    except csv.Error:
        counts = {sep: head.count(sep) for sep in (",", ";", "\t")}
        return max(counts, key=lambda k: counts[k])


def _parse_flexible_datetime(series: pd.Series) -> pd.Series:
    """Phân tích ngày tháng đa định dạng (ISO YYYY-MM-DD và chuẩn Việt DD/MM/YYYY)."""
    s = series.astype(str).str.strip()
    s = s.replace({"": np.nan, "nan": np.nan, "None": np.nan, "NaT": np.nan})

    # Kiểm tra tỷ lệ mẫu bắt đầu bằng YYYY-MM-DD hoặc YYYY/MM/DD
    iso_ratio = s.dropna().head(100).str.match(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}").mean()
    if pd.isna(iso_ratio):
        iso_ratio = 1.0

    if iso_ratio >= 0.7:
        parsed = pd.to_datetime(s, errors="coerce", format="mixed")
    else:
        parsed = pd.to_datetime(s, errors="coerce", dayfirst=True, format="mixed")
    return parsed


def _parse_money_value(val: Any) -> float:
    """Chuyển chuỗi tiền tệ ('450.000 đ', '1,250.50', '38.71 R$') thành số thực."""
    if val is None or (isinstance(val, float) and np.isnan(val)):
        return float("nan")
    if isinstance(val, (int, float, np.number)):
        return float(val)

    raw = str(val).strip()
    if not raw or raw.lower() in {"nan", "none", "null", "-"}:
        return float("nan")

    cleaned = re.sub(r"[^\d,.\-]", "", raw)
    if not cleaned or cleaned in {"-", ".", ","}:
        return float("nan")

    # Dạng nghìn Việt Nam: 450.000 hoặc 1.250.000 hoặc 450.000,50
    if re.fullmatch(r"-?\d{1,3}(\.\d{3})+(,\d+)?", cleaned):
        cleaned = cleaned.replace(".", "").replace(",", ".")
    # Dạng Anh có dấu phẩy ngăn cách nghìn: 1,250.50 hoặc 1,250,000
    elif re.fullmatch(r"-?\d{1,3}(,\d{3})+(\.\d+)?", cleaned):
        cleaned = cleaned.replace(",", "")
    # Trường hợp một dấu phẩy đóng vai trò thập phân (ví dụ 120,5)
    elif "," in cleaned and "." not in cleaned:
        parts = cleaned.split(",")
        if len(parts) == 2 and len(parts[1]) != 3:
            cleaned = cleaned.replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")

    try:
        return float(cleaned)
    except ValueError:
        return float("nan")


def _parse_money_series(series: pd.Series) -> pd.Series:
    """Chuyển cột tiền tệ sang số thực tối ưu vector hóa cho tệp hàng trăm nghìn dòng."""
    if pd.api.types.is_numeric_dtype(series):
        return pd.to_numeric(series, errors="coerce")

    s = series.astype(str).str.strip()
    s = s.where(~s.str.lower().isin({"", "nan", "none", "null", "-"}), np.nan)
    cleaned = s.str.replace(r"[^\d,.\-]", "", regex=True)

    # Nhánh nhanh vector hóa: chuẩn số thuần (ví dụ 125.50 hoặc 450000)
    simple_num = pd.to_numeric(cleaned, errors="coerce")
    has_vn_thousands = cleaned.str.fullmatch(r"-?\d{1,3}(\.\d{3})+(,\d+)?", na=False)
    has_en_thousands = cleaned.str.fullmatch(r"-?\d{1,3}(,\d{3})+(\.\d+)?", na=False)
    has_vn_decimal = cleaned.str.contains(",", na=False) & ~cleaned.str.contains(r"\.", na=False)

    out = simple_num.copy()
    if has_vn_thousands.any():
        vn_norm = cleaned.loc[has_vn_thousands].str.replace(".", "", regex=False).str.replace(",", ".", regex=False)
        out.loc[has_vn_thousands] = pd.to_numeric(vn_norm, errors="coerce")
    if has_en_thousands.any():
        en_norm = cleaned.loc[has_en_thousands].str.replace(",", "", regex=False)
        out.loc[has_en_thousands] = pd.to_numeric(en_norm, errors="coerce")
    rem_comma = has_vn_decimal & ~has_en_thousands
    if rem_comma.any():
        out.loc[rem_comma] = cleaned.loc[rem_comma].map(_parse_money_value)
    return out.astype(float)


def _auto_suggest_mapping(columns: list[str]) -> dict[str, str]:
    """Tự động gợi ý ánh xạ cột CSV vào các trường chuẩn (tránh trùng lặp cột)."""
    norm_cols = [(col, _strip_accents_norm(col)) for col in columns]
    mapping: dict[str, str] = {}
    used_cols: set[str] = set()

    all_fields = [f["key"] for f in REQUIRED_FIELDS] + [f["key"] for f in OPTIONAL_FIELDS]
    for field_key in all_fields:
        aliases = _FIELD_ALIASES.get(field_key, [])
        matched = ""
        # Vòng 1: Khớp chính xác theo từ khóa ưu tiên
        for alias in aliases:
            for orig_col, norm_name in norm_cols:
                if orig_col in used_cols:
                    continue
                if norm_name == alias:
                    matched = orig_col
                    break
            if matched:
                break
        # Vòng 2: Khớp chứa chuỗi nếu chưa khớp chính xác
        if not matched:
            for alias in aliases:
                if len(alias) < 4:
                    continue
                for orig_col, norm_name in norm_cols:
                    if orig_col in used_cols:
                        continue
                    if alias in norm_name:
                        matched = orig_col
                        break
                if matched:
                    break
        mapping[field_key] = matched
        if matched:
            used_cols.add(matched)

    return mapping


def _infer_currency(
    df: pd.DataFrame,
    order_val_col: str,
    headers: list[str],
    state_col: str = "",
) -> str:
    """Đoán đơn vị tiền tệ hợp lý dựa trên ký hiệu chuỗi, biên độ giá trị, khu vực và ngôn ngữ cột."""
    if order_val_col and order_val_col in df.columns:
        sample_str = " ".join(df[order_val_col].dropna().astype(str).head(50).tolist()).lower()
        if "r$" in sample_str or "brl" in sample_str:
            return "BRL"
        if "£" in sample_str or "gbp" in sample_str:
            return "GBP"
        if "€" in sample_str or "eur" in sample_str:
            return "EUR"
        if "đ" in sample_str or "vnd" in sample_str or "vnđ" in sample_str:
            return "VND"
        if "$" in sample_str or "usd" in sample_str:
            return "USD"
        parsed = _parse_money_series(df[order_val_col].head(200)).dropna()
        if len(parsed) > 0 and float(parsed.median()) >= 5000.0:
            return "VND"

    joined_headers = " ".join(_strip_accents_norm(c) for c in headers)
    if any(k in joined_headers for k in ("ma_don", "ngay_dat", "tong_tien", "phi_ship", "tinh_thanh")):
        return "VND"

    if state_col and state_col in df.columns:
        st_vals = (
            df[state_col]
            .dropna()
            .astype(str)
            .head(200)
            .map(_strip_accents_norm)
            .tolist()
        )
        if st_vals:
            top_state = pd.Series(st_vals).mode().iloc[0]
            if top_state in {"united_kingdom", "uk", "great_britain", "england"}:
                return "GBP"
            if top_state in {
                "germany", "france", "netherlands", "eire", "ireland",
                "spain", "italy", "belgium", "portugal", "austria", "finland",
            }:
                return "EUR"
            if top_state in {"vietnam", "viet_nam", "ho_chi_minh", "ha_noi", "tp_hcm", "hcm", "hn", "da_nang"}:
                return "VND"
            br_states = {
                "sp", "rj", "mg", "rs", "pr", "sc", "ba", "df", "go", "es",
                "pe", "ce", "pa", "mt", "ma", "ms", "pb", "pi", "rn", "al",
                "se", "to", "ro", "am", "ac", "ap", "rr", "brazil", "brasil",
            }
            if sum(1 for v in st_vals if v in br_states) / len(st_vals) >= 0.5:
                return "BRL"

    return "USD"


def _infer_status_choices(df: pd.DataFrame, status_col: str) -> tuple[list[dict[str, Any]], list[str]]:
    """Thống kê các trạng thái có trong tệp CSV và chọn mặc định các trạng thái hoàn thành hợp lệ."""
    if not status_col or status_col not in df.columns:
        return [], []

    counts = df[status_col].fillna("(Trống)").astype(str).str.strip().value_counts()
    status_options: list[dict[str, Any]] = []
    default_valid: list[str] = []

    for val, cnt in counts.items():
        norm = _strip_accents_norm(val)
        is_neg = any(k in norm for k in _NEGATIVE_STATUS_KEYWORDS) or norm in {"hoan", "huy", "tra"}
        is_pos = any(k in norm for k in _POSITIVE_STATUS_KEYWORDS)
        recommended = bool(is_pos and not is_neg)
        status_options.append(
            {
                "value": str(val),
                "count": int(cnt),
                "recommended": recommended,
                "is_negative": is_neg,
            }
        )
        if recommended:
            default_valid.append(str(val))

    if not default_valid and status_options:
        non_neg = [s["value"] for s in status_options if not s["is_negative"] and s["value"] != "(Trống)"]
        if non_neg:
            default_valid = [non_neg[0]]

    return status_options, default_valid


def _suggest_window_and_cov(
    gaps: pd.Series, total_span_days: float, target_coverage: float = 0.80
) -> tuple[int, float]:
    """Tính cửa sổ tái mua tối ưu >= 80% đường cong tích lũy và <= 50% độ dài dữ liệu."""
    max_allowed = max(7.0, total_span_days * 0.50)
    feasible = [d for d in CANDIDATE_WINDOWS if d <= max_allowed]
    if not feasible:
        feasible = [CANDIDATE_WINDOWS[0]]

    n_gaps = int(len(gaps))
    if n_gaps == 0:
        return int(feasible[-1]), 0.0

    for d in feasible:
        cov = round(float((gaps <= d).sum()) * 100.0 / n_gaps, 2)
        if cov >= target_coverage * 100.0:
            return int(d), cov

    last_d = int(feasible[-1])
    last_cov = round(float((gaps <= last_d).sum()) * 100.0 / n_gaps, 2)
    return last_d, last_cov


def _format_money_preview(val: float, currency: str) -> str:
    if currency == "VND":
        return f"{round(val):,} ₫".replace(",", ".")
    return f"{val:,.2f} {currency}"


def _build_audit_and_clean_df(
    raw_df: pd.DataFrame,
    filename: str,
    file_size_bytes: int,
    encoding_used: str,
    delimiter_used: str,
    mapping: dict[str, str],
    cutoff_date: str | None = None,
    valid_statuses: list[str] | None = None,
    window_mode: str = "auto",
    window_days: int | None = None,
    currency: str = "VND",
    duplicate_order_mode: str = "dedup",
    strict_review_leakage: bool = True,
) -> tuple[pd.DataFrame | None, dict[str, Any]]:
    """Thực thi kiểm toán và làm sạch theo ánh xạ cột & quy tắc chống rò rỉ dữ liệu."""
    t0 = time.perf_counter()
    raw_rows = int(len(raw_df))
    headers = list(raw_df.columns)

    # Kiểm tra đủ 4 cột bắt buộc
    missing_req = [
        f["label"]
        for f in REQUIRED_FIELDS
        if not mapping.get(f["key"]) or mapping.get(f["key"]) not in raw_df.columns
    ]
    if missing_req:
        return None, {
            "ok": False,
            "error": f"Thiếu ánh xạ cho trường bắt buộc: {', '.join(missing_req)}.",
            "mapping": mapping,
            "audit": {
                "raw_rows": raw_rows,
                "valid_orders": 0,
                "valid_rate_pct": 0.0,
                "unique_customers": 0,
                "repeat_customers": 0,
                "repeat_rate_pct": 0.0,
                "dropped_total": raw_rows,
                "dropped_breakdown": {
                    "invalid_core": 0,
                    "status": 0,
                    "cutoff_future": 0,
                    "duplicates": 0,
                },
            },
            "preview_rows": [],
            "warnings": [],
        }

    work = pd.DataFrame(index=raw_df.index)
    work["order_id"] = raw_df[mapping["order_id"]].astype(str).str.strip()
    work["customer_unique_id"] = raw_df[mapping["customer_unique_id"]].astype(str).str.strip()
    work["order_purchase_timestamp"] = _parse_flexible_datetime(raw_df[mapping["order_purchase_timestamp"]])
    work["order_value_raw"] = _parse_money_series(raw_df[mapping["order_value"]])

    # Các trường tùy chọn
    st_col = mapping.get("order_status") or ""
    has_status_col = bool(st_col and st_col in raw_df.columns)
    work["raw_status"] = (
        raw_df[st_col].fillna("").astype(str).str.strip() if has_status_col else "delivered"
    )

    fr_col = mapping.get("freight_value") or ""
    has_freight_col = bool(fr_col and fr_col in raw_df.columns)
    work["freight_value"] = _parse_money_series(raw_df[fr_col]).fillna(0.0) if has_freight_col else 0.0
    work.loc[work["freight_value"] < 0, "freight_value"] = 0.0

    rv_col = mapping.get("review_score") or ""
    has_review_col = bool(rv_col and rv_col in raw_df.columns)
    if has_review_col:
        work["review_score"] = pd.to_numeric(raw_df[rv_col], errors="coerce")
        work.loc[(work["review_score"] < 1) | (work["review_score"] > 5), "review_score"] = np.nan
    else:
        work["review_score"] = np.nan

    ins_col = mapping.get("installments") or ""
    has_inst_col = bool(ins_col and ins_col in raw_df.columns)
    if has_inst_col:
        work["max_installments"] = pd.to_numeric(raw_df[ins_col], errors="coerce").fillna(0.0)
        work.loc[work["max_installments"] < 0, "max_installments"] = 0.0
    else:
        work["max_installments"] = 0.0

    state_col = mapping.get("customer_state") or ""
    has_state_col = bool(state_col and state_col in raw_df.columns)
    work["customer_state"] = (
        raw_df[state_col].fillna("KHAC").astype(str).str.strip().str.upper()
        if has_state_col
        else "KHAC"
    )
    work.loc[work["customer_state"] == "", "customer_state"] = "KHAC"

    deliv_col = mapping.get("delivered_date") or ""
    has_deliv_col = bool(deliv_col and deliv_col in raw_df.columns)
    work["order_delivered_timestamp"] = (
        _parse_flexible_datetime(raw_df[deliv_col]) if has_deliv_col else pd.NaT
    )

    rev_dt_col = mapping.get("review_date") or ""
    has_rev_date_col = bool(rev_dt_col and rev_dt_col in raw_df.columns)
    work["review_creation_timestamp"] = (
        _parse_flexible_datetime(raw_df[rev_dt_col]) if has_rev_date_col else pd.NaT
    )

    # Bước lọc 1: Dòng thiếu/lỗi cột bắt buộc (mã đơn, mã khách, ngày đặt, giá trị đơn)
    bad_core_mask = (
        work["order_id"].isin(["", "nan", "None"])
        | work["customer_unique_id"].isin(["", "nan", "None"])
        | work["order_purchase_timestamp"].isna()
        | work["order_value_raw"].isna()
        | (work["order_value_raw"] < 0)
    )
    dropped_invalid_core = int(bad_core_mask.sum())
    work = work.loc[~bad_core_mask].copy()

    # Bước lọc 2: Lọc theo trạng thái đơn hợp lệ
    status_options, default_valid = _infer_status_choices(raw_df, st_col)
    if has_status_col and valid_statuses is not None:
        effective_statuses = [str(s).strip() for s in valid_statuses if str(s).strip()]
    else:
        effective_statuses = default_valid

    dropped_status = 0
    if has_status_col and effective_statuses:
        valid_set = set(effective_statuses)
        keep_st = work["raw_status"].isin(valid_set)
        dropped_status = int((~keep_st).sum())
        work = work.loc[keep_st].copy()

    # Mốc ngày min/max trước cutoff (trên tập hợp lệ về ngày & trạng thái)
    if len(work) > 0:
        avail_min_date = work["order_purchase_timestamp"].min().strftime("%Y-%m-%d")
        avail_max_date = work["order_purchase_timestamp"].max().strftime("%Y-%m-%d")
    else:
        avail_min_date = ""
        avail_max_date = ""

    # Bước lọc 3: Áp dụng Ngày chốt sổ (Cutoff Date) chống rò rỉ dữ liệu
    effective_cutoff = (cutoff_date or "").strip() or avail_max_date
    dropped_cutoff = 0
    masked_future_reviews = 0
    if effective_cutoff and len(work) > 0:
        cutoff_ts = pd.to_datetime(effective_cutoff, errors="coerce")
        if pd.notna(cutoff_ts):
            cutoff_end = cutoff_ts + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)
            keep_cut = work["order_purchase_timestamp"] <= cutoff_end
            if has_deliv_col:
                if strict_review_leakage:
                    keep_cut = keep_cut & work["order_delivered_timestamp"].notna() & (
                        work["order_delivered_timestamp"] <= cutoff_end
                    )
                else:
                    keep_cut = keep_cut & (
                        work["order_delivered_timestamp"].isna()
                        | (work["order_delivered_timestamp"] <= cutoff_end)
                    )
            dropped_cutoff = int((~keep_cut).sum())
            work = work.loc[keep_cut].copy()
            if has_review_col and has_rev_date_col and len(work) > 0:
                if strict_review_leakage:
                    fut_rev = work["review_score"].notna() & (
                        work["review_creation_timestamp"].isna()
                        | (work["review_creation_timestamp"] > cutoff_end)
                    )
                else:
                    fut_rev = work["review_creation_timestamp"].notna() & (
                        work["review_creation_timestamp"] > cutoff_end
                    )
                masked_future_reviews = int(fut_rev.sum())
                work.loc[fut_rev, "review_score"] = np.nan

    # Bước lọc 4: Xử lý nhiều dòng có cùng mã đơn (khử trùng lặp vs gộp nhiều sản phẩm SKU)
    eff_dup_mode = "aggregate" if str(duplicate_order_mode).strip().lower() == "aggregate" else "dedup"
    before_dedup = int(len(work))
    work = work.sort_values(["order_purchase_timestamp", "order_id"]).copy()
    if eff_dup_mode == "aggregate" and len(work) > 0:
        agg_work = (
            work.groupby("order_id", sort=False)
            .agg(
                customer_unique_id=("customer_unique_id", "first"),
                order_purchase_timestamp=("order_purchase_timestamp", "first"),
                order_value_raw=("order_value_raw", "sum"),
                raw_status=("raw_status", "first"),
                freight_value=("freight_value", "max"),
                review_score=("review_score", "first"),
                max_installments=("max_installments", "max"),
                customer_state=("customer_state", "first"),
                order_delivered_timestamp=("order_delivered_timestamp", "max"),
                review_creation_timestamp=("review_creation_timestamp", "first"),
                n_items=("order_id", "count"),
            )
            .reset_index()
        )
        dropped_duplicates = before_dedup - int(len(agg_work))
        work = agg_work
    else:
        work = work.drop_duplicates(subset=["order_id"], keep="first")
        dropped_duplicates = before_dedup - int(len(work))
        work["n_items"] = 1

    # Gán cột chuẩn cho _normalize_orders_df
    work["payment_value"] = work["order_value_raw"].astype(float)
    work["price"] = (work["payment_value"] - work["freight_value"]).clip(lower=0.0)

    clean_df = normalize_orders_df(work)
    valid_orders = int(len(clean_df))
    dropped_total = raw_rows - valid_orders
    valid_rate_pct = round(valid_orders * 100.0 / raw_rows, 2) if raw_rows else 0.0

    # Chỉ số khách hàng & Chu kỳ mục tiêu
    unique_customers = int(clean_df["customer_unique_id"].nunique()) if valid_orders > 0 else 0
    repeat_customers = 0
    repeat_rate_pct = 0.0
    effective_window = int(window_days) if window_days and window_days >= 7 else 60
    window_cov = 0.0
    cohort_repeat_count = 0

    if valid_orders > 0:
        tmp = clean_df.sort_values(["customer_unique_id", "order_purchase_timestamp", "order_id"]).copy()
        tmp["seq"] = tmp.groupby("customer_unique_id").cumcount() + 1
        f_ord = tmp[tmp["seq"] == 1].copy()
        s_ord = tmp.loc[tmp["seq"] == 2, ["customer_unique_id", "order_purchase_timestamp"]].rename(
            columns={"order_purchase_timestamp": "ts2"}
        )
        f_ord = f_ord.merge(s_ord, on="customer_unique_id", how="left")
        f_ord["gap_days"] = (f_ord["ts2"] - f_ord["order_purchase_timestamp"]).dt.total_seconds() / 86400.0
        gaps = f_ord["gap_days"].dropna()
        gaps = gaps[gaps >= 0]

        repeat_customers = int(f_ord["ts2"].notna().sum())
        repeat_rate_pct = round(repeat_customers * 100.0 / unique_customers, 2) if unique_customers else 0.0

        min_ts = clean_df["order_purchase_timestamp"].min()
        max_ts = clean_df["order_purchase_timestamp"].max()
        span_days = max(1.0, (max_ts - min_ts).total_seconds() / 86400.0)

        if window_mode == "manual" and window_days and window_days >= 7:
            effective_window = int(window_days)
            window_cov = round(float((gaps <= effective_window).sum()) * 100.0 / len(gaps), 2) if len(gaps) else 0.0
        else:
            effective_window, window_cov = _suggest_window_and_cov(gaps, span_days, 0.80)

        cohort_cut = max_ts - pd.Timedelta(days=effective_window)
        cohort = f_ord[f_ord["order_purchase_timestamp"] <= cohort_cut]
        if len(cohort) > 0:
            cohort_repeat_count = int(((cohort["gap_days"].notna()) & (cohort["gap_days"] <= effective_window)).sum())

    # Tín hiệu thực tế có dữ liệu hợp lệ
    available_signals = {
        "state": bool(has_state_col and clean_df["customer_state"].ne("KHAC").any()),
        "freight": bool(has_freight_col and clean_df["freight_value"].gt(0).any()),
        "review": bool(has_review_col and clean_df["review_score"].notna().any()),
        "installments": bool(has_inst_col and clean_df["max_installments"].gt(0).any()),
        "delivered_date": bool(has_deliv_col and "order_delivered_timestamp" in clean_df.columns and clean_df["order_delivered_timestamp"].notna().any()),
        "review_date": bool(has_rev_date_col and "review_creation_timestamp" in clean_df.columns and clean_df["review_creation_timestamp"].notna().any()),
    }

    missing_signals = [
        lbl
        for key, lbl in (
            ("freight", "Phí vận chuyển"),
            ("review", "Điểm đánh giá sao"),
            ("installments", "Số kỳ trả góp"),
            ("state", "Tỉnh / Khu vực"),
        )
        if not available_signals[key]
    ]

    eda_ready = unique_customers >= 5 and valid_orders >= 5
    rfm_ready = unique_customers >= 20
    ml_ready = cohort_repeat_count >= 30

    warnings: list[dict[str, str]] = []
    if missing_signals:
        warnings.append(
            {
                "type": "optional_missing",
                "title": "Lưu ý cấu trúc trường tùy chọn",
                "message": (
                    f"Tệp hiện thiếu hoặc chưa có giá trị hợp lệ cho: {', '.join(missing_signals)}. "
                    "Trang Tổng quan sẽ tự động ẩn các thẻ tương ứng để giữ nguyên bố cục cân đối."
                ),
            }
        )
    else:
        warnings.append(
            {
                "type": "optional_full",
                "title": "Đầy đủ toàn bộ tín hiệu hành vi",
                "message": "Tệp cung cấp đủ Khu vực, Phí ship, Đánh giá sao và Trả góp để hiển thị đầy đủ Ma trận Hành vi 4 chiều trên Trang 1.",
            }
        )

    if valid_orders == 0:
        ml_msg = "Không còn đơn hàng hợp lệ sau khi lọc điều kiện Ngày chốt và Trạng thái. Vui lòng kiểm tra lại cấu hình."
    elif ml_ready:
        ml_msg = (
            f"Phân tích EDA (Trang 1) & Phân cụm RFM (Trang 3) sẵn sàng. Cohort {effective_window} ngày có "
            f"{cohort_repeat_count:,} khách mua lại (>= 30), đủ điều kiện cho 4 mô hình Logistic Regression, Random Forest, XGBoost, MLP."
        )
    else:
        ml_msg = (
            f"Phân tích EDA (Trang 1){' và Phân cụm RFM (Trang 3)' if rfm_ready else ''} sẵn sàng. "
            f"Cohort {effective_window} ngày hiện có {cohort_repeat_count} khách mua lại (< 30), chưa đủ mẫu để huấn luyện lại 4 mô hình ML ở Trang 4/5."
        )

    if available_signals["review"] and not available_signals["review_date"]:
        warnings.append(
            {
                "type": "temporal_leakage_risk",
                "title": "Cảnh báo chống rò rỉ thời điểm đánh giá",
                "message": (
                    "Tệp CSV có cột điểm đánh giá nhưng thiếu cột Ngày viết đánh giá (review_date). "
                    + (
                        "Chế độ chống rò rỉ nghiêm ngặt đang BẬT: hệ thống sẽ ẩn điểm đánh giá khi giả lập huấn luyện tại ngày chốt lịch sử."
                        if strict_review_leakage
                        else "Đơn đặt trước ngày chốt nhưng viết đánh giá sau ngày chốt có thể gây rò rỉ nhẹ khi huấn luyện ML; hãy bổ sung cột ngày đánh giá hoặc bật chế độ ẩn điểm đánh giá."
                    )
                ),
            }
        )
    elif masked_future_reviews > 0:
        warnings.append(
            {
                "type": "temporal_leakage_guarded",
                "title": "Đã tự động chặn đánh giá phát sinh sau ngày chốt",
                "message": f"Hệ thống đã ẩn {masked_future_reviews:,} đánh giá viết sau ngày chốt {effective_cutoff} để đảm bảo chống rò rỉ dữ liệu tương lai.",
            }
        )

    # Cảnh báo mã khách vãng lai gộp chung (ví dụ KHACH_LE, GUEST, WALK_IN) hoặc 1 mã chiếm bất thường >= 10% tổng đơn
    if valid_orders >= 10:
        cust_counts = clean_df["customer_unique_id"].astype(str).value_counts()
        top_cid = str(cust_counts.index[0])
        top_cnt = int(cust_counts.iloc[0])
        top_share = top_cnt * 100.0 / valid_orders
        generic_keywords = ("khach_le", "khachle", "vang_lai", "vanglai", "guest", "walk_in", "walkin", "anonymous", "unknown", "retail_pos")
        norm_top = _strip_accents_norm(top_cid)
        matched_generic = [
            str(cid) for cid in cust_counts.index[:10]
            if any(kw in _strip_accents_norm(str(cid)) for kw in generic_keywords)
        ]
        if matched_generic or (top_cnt >= 10 and top_share >= 10.0):
            flagged_id = matched_generic[0] if matched_generic else top_cid
            flagged_cnt = int(cust_counts.get(flagged_id, top_cnt))
            flagged_share = round(flagged_cnt * 100.0 / valid_orders, 1)
            warnings.append(
                {
                    "type": "generic_customer_warning",
                    "title": "Cảnh báo mã khách vãng lai gộp chung",
                    "message": (
                        f"Phát hiện mã khách \"{flagged_id}\" xuất hiện {flagged_cnt:,} đơn ({flagged_share}% tổng đơn). "
                        "Nếu đây là mã gom chung cho khách lẻ tại quầy, hệ thống sẽ tính nhầm thành một khách VIP có tần suất cực cao; hãy lọc riêng mã khách lẻ trước khi phân khúc RFM và dự báo."
                    ),
                }
            )

    warnings.append(
        {
            "type": "ml_compatibility",
            "title": "Khả năng tương thích Phân tích & Machine Learning",
            "message": ml_msg,
        }
    )

    # 5 dòng xem trước sạch (khớp order ban đầu để trực quan)
    preview_src = work.head(5)
    preview_rows: list[dict[str, Any]] = []
    for i, (_, r) in enumerate(preview_src.iterrows(), start=1):
        rv_val = r["review_score"]
        ins_val = int(r["max_installments"]) if has_inst_col and r["max_installments"] > 0 else None
        preview_rows.append(
            {
                "stt": i,
                "order_id": str(r["order_id"]),
                "customer_unique_id": str(r["customer_unique_id"]),
                "date_vi": pd.Timestamp(r["order_purchase_timestamp"]).strftime("%d/%m/%Y %H:%M"),
                "order_value_fmt": _format_money_preview(float(r["payment_value"]), currency),
                "freight_fmt": _format_money_preview(float(r["freight_value"]), currency) if has_freight_col else "--",
                "review_fmt": f"{int(round(rv_val))} sao" if pd.notna(rv_val) else "--",
                "installments_fmt": f"{ins_val} kỳ" if ins_val is not None else "--",
                "state": str(r["customer_state"]) if has_state_col else "--",
                "status": str(r["raw_status"]) if has_status_col else "Hợp lệ",
            }
        )

    # Giá trị ví dụ dòng đầu cho bảng Ánh xạ cột
    first_samples: dict[str, str] = {}
    for f in REQUIRED_FIELDS + OPTIONAL_FIELDS:
        col_name = mapping.get(f["key"]) or ""
        if col_name and col_name in raw_df.columns:
            non_null = raw_df[col_name].dropna()
            first_samples[f["key"]] = str(non_null.iloc[0])[:60] if len(non_null) > 0 else "(Trống)"
        else:
            first_samples[f["key"]] = "(Không chọn)"

    mapped_opt_cnt = sum(1 for f in OPTIONAL_FIELDS if mapping.get(f["key"]) and mapping[f["key"]] in raw_df.columns)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    result_payload: dict[str, Any] = {
        "ok": valid_orders > 0,
        "error": None if valid_orders > 0 else "Không có dòng hợp lệ sau bước lọc trạng thái và ngày chốt.",
        "filename": filename,
        "file_size_kb": round(file_size_bytes / 1024.0, 1),
        "encoding": encoding_used,
        "delimiter": delimiter_used,
        "columns": headers,
        "required_fields": REQUIRED_FIELDS,
        "optional_fields": OPTIONAL_FIELDS,
        "mapping": mapping,
        "first_samples": first_samples,
        "mapped_optional_count": mapped_opt_cnt,
        "total_optional_count": len(OPTIONAL_FIELDS),
        "rules": {
            "cutoff_date": effective_cutoff,
            "avail_min_date": avail_min_date,
            "avail_max_date": avail_max_date,
            "status_options": status_options,
            "valid_statuses": effective_statuses,
            "has_status_col": has_status_col,
            "window_mode": "manual" if (window_mode == "manual" and window_days) else "auto",
            "window_days": effective_window,
            "window_coverage_pct": window_cov,
            "currency": currency,
            "duplicate_order_mode": eff_dup_mode,
            "strict_review_leakage": bool(strict_review_leakage),
        },
        "audit": {
            "raw_rows": raw_rows,
            "valid_orders": valid_orders,
            "valid_rate_pct": valid_rate_pct,
            "unique_customers": unique_customers,
            "repeat_customers": repeat_customers,
            "repeat_rate_pct": repeat_rate_pct,
            "dropped_total": dropped_total,
            "dropped_rate_pct": round(dropped_total * 100.0 / raw_rows, 2) if raw_rows else 0.0,
            "dropped_breakdown": {
                "invalid_core": dropped_invalid_core,
                "status": dropped_status,
                "cutoff_future": dropped_cutoff,
                "duplicates": dropped_duplicates,
            },
            "latency_ms": elapsed_ms,
        },
        "available_signals": available_signals,
        "ml_compatibility": {
            "eda_ready": eda_ready,
            "rfm_ready": rfm_ready,
            "ml_ready": ml_ready,
            "cohort_repeat_count": cohort_repeat_count,
            "cohort_window_days": effective_window,
            "message": ml_msg,
        },
        "preview_rows": preview_rows,
        "warnings": warnings,
    }
    return clean_df, result_payload


def stage_uploaded_csv(filename: str, raw_bytes: bytes) -> dict[str, Any]:
    """Đọc tệp CSV mới tải lên, tự gợi ý ánh xạ và chạy kiểm toán ban đầu."""
    if not raw_bytes:
        raise ValueError("Tệp tải lên bị rỗng.")

    text_data, encoding_used = _decode_csv_bytes(raw_bytes)
    delimiter_used = _sniff_delimiter(text_data)
    try:
        raw_df = pd.read_csv(io.StringIO(text_data), sep=delimiter_used, dtype=str, keep_default_na=True)
    except Exception as exc:
        raise ValueError(f"Không thể phân tích cú pháp tệp CSV: {exc}") from exc

    raw_df.columns = [str(c).strip() for c in raw_df.columns]
    if len(raw_df) == 0 or len(raw_df.columns) < 4:
        raise ValueError(
            "Tệp CSV cần có ít nhất 4 cột (Mã đơn, Mã khách, Ngày đặt, Giá trị đơn) và tối thiểu 1 dòng dữ liệu."
        )

    columns = list(raw_df.columns)
    mapping = _auto_suggest_mapping(columns)
    currency = _infer_currency(
        raw_df,
        mapping.get("order_value") or "",
        columns,
        mapping.get("customer_state") or "",
    )
    _, default_statuses = _infer_status_choices(raw_df, mapping.get("order_status") or "")

    _, audit_payload = _build_audit_and_clean_df(
        raw_df=raw_df,
        filename=filename,
        file_size_bytes=len(raw_bytes),
        encoding_used=encoding_used,
        delimiter_used=delimiter_used,
        mapping=mapping,
        cutoff_date=None,
        valid_statuses=default_statuses,
        window_mode="auto",
        window_days=None,
        currency=currency,
    )

    session_id = str(uuid.uuid4())
    now_ts = time.time()
    with _STAGE_LOCK:
        _purge_expired_sessions_locked(now_ts)
        while len(_STAGED_UPLOADS) >= _MAX_STAGED_SESSIONS:
            oldest_key = min(_STAGED_UPLOADS, key=lambda k: float(_STAGED_UPLOADS[k].get("last_access", 0.0)))
            del _STAGED_UPLOADS[oldest_key]
        _STAGED_UPLOADS[session_id] = {
            "owner_sid": get_session_id(),
            "raw_df": raw_df,
            "filename": filename,
            "file_size_bytes": len(raw_bytes),
            "encoding": encoding_used,
            "delimiter": delimiter_used,
            "last_access": now_ts,
        }

    audit_payload["session_id"] = session_id
    return audit_payload


def run_staged_audit(
    session_id: str,
    mapping: dict[str, str],
    cutoff_date: str | None = None,
    valid_statuses: list[str] | None = None,
    window_mode: str = "auto",
    window_days: int | None = None,
    currency: str = "VND",
    auto_remap: bool = False,
    duplicate_order_mode: str = "dedup",
    strict_review_leakage: bool = True,
) -> dict[str, Any]:
    """Chạy lại bước kiểm toán khi người dùng thay đổi ánh xạ hoặc quy tắc chống rò rỉ."""
    owner_sid = get_session_id()
    now_ts = time.time()
    with _STAGE_LOCK:
        _purge_expired_sessions_locked(now_ts)
        staged = _STAGED_UPLOADS.get(session_id)
        if staged is not None and staged.get("owner_sid") != owner_sid:
            staged = None
        if staged is not None:
            staged["last_access"] = now_ts
    if staged is None:
        raise KeyError("Phiên tải tệp đã hết hạn hoặc không thuộc phiên làm việc hiện tại. Vui lòng chọn lại tệp CSV.")

    raw_df = staged["raw_df"]
    eff_mapping = _auto_suggest_mapping(list(raw_df.columns)) if auto_remap else dict(mapping)
    eff_statuses = valid_statuses
    if auto_remap:
        _, eff_statuses = _infer_status_choices(raw_df, eff_mapping.get("order_status") or "")

    _, audit_payload = _build_audit_and_clean_df(
        raw_df=raw_df,
        filename=staged["filename"],
        file_size_bytes=staged["file_size_bytes"],
        encoding_used=staged["encoding"],
        delimiter_used=staged["delimiter"],
        mapping=eff_mapping,
        cutoff_date=cutoff_date,
        valid_statuses=eff_statuses,
        window_mode=window_mode,
        window_days=window_days,
        currency=currency,
        duplicate_order_mode=duplicate_order_mode,
        strict_review_leakage=strict_review_leakage,
    )
    audit_payload["session_id"] = session_id
    return audit_payload


def activate_staged_csv(
    session_id: str,
    mapping: dict[str, str],
    cutoff_date: str | None = None,
    valid_statuses: list[str] | None = None,
    window_mode: str = "auto",
    window_days: int | None = None,
    currency: str = "VND",
    duplicate_order_mode: str = "dedup",
    strict_review_leakage: bool = True,
) -> dict[str, Any]:
    """Chuẩn hóa lần cuối và kích hoạt tệp CSV thành nguồn dữ liệu cô lập cho phiên làm việc hiện tại."""
    owner_sid = get_session_id()
    now_ts = time.time()
    with _STAGE_LOCK:
        _purge_expired_sessions_locked(now_ts)
        staged = _STAGED_UPLOADS.get(session_id)
        if staged is not None and staged.get("owner_sid") != owner_sid:
            staged = None
        if staged is not None:
            staged["last_access"] = now_ts
    if staged is None:
        raise KeyError("Phiên tải tệp đã hết hạn hoặc không thuộc phiên làm việc hiện tại. Vui lòng chọn lại tệp CSV.")

    clean_df, audit_payload = _build_audit_and_clean_df(
        raw_df=staged["raw_df"],
        filename=staged["filename"],
        file_size_bytes=staged["file_size_bytes"],
        encoding_used=staged["encoding"],
        delimiter_used=staged["delimiter"],
        mapping=dict(mapping),
        cutoff_date=cutoff_date,
        valid_statuses=valid_statuses,
        window_mode=window_mode,
        window_days=window_days,
        currency=currency,
        duplicate_order_mode=duplicate_order_mode,
        strict_review_leakage=strict_review_leakage,
    )

    if clean_df is None or not audit_payload.get("ok") or len(clean_df) == 0:
        raise ValueError(audit_payload.get("error") or "Dữ liệu sau làm sạch không có đơn hàng hợp lệ.")

    eff_window = int(audit_payload["rules"]["window_days"])
    max_ts = clean_df["order_purchase_timestamp"].max()
    raw_cut = str(audit_payload["rules"].get("cutoff_date") or "").strip()
    cut_dt = pd.to_datetime(raw_cut, errors="coerce") if raw_cut else pd.NaT
    if pd.notna(cut_dt):
        eff_cutoff_iso = cut_dt.strftime("%Y-%m-%d")
        eff_cutoff_vi = cut_dt.strftime("%d/%m/%Y")
    else:
        eff_cutoff_iso = max_ts.strftime("%Y-%m-%d")
        eff_cutoff_vi = max_ts.strftime("%d/%m/%Y")

    custom_meta: dict[str, Any] = {
        "source_name": staged["filename"],
        "source_engine": "CSV Cửa hàng (In-Memory)",
        "source_status": "Custom CSV",
        "latency_ms": audit_payload["audit"]["latency_ms"],
        "total_rows": int(len(clean_df)),
        "currency": currency,
        "window_override": eff_window if window_mode == "manual" else None,
        "cutoff_date": eff_cutoff_iso,
        "cutoff_date_vi": eff_cutoff_vi,
        "last_valid_order_date_vi": max_ts.strftime("%d/%m/%Y"),
        "valid_statuses": audit_payload["rules"]["valid_statuses"] or ["Hợp lệ"],
        "available_signals": audit_payload["available_signals"],
        "ml_compatibility": audit_payload["ml_compatibility"],
        "audit_summary": audit_payload["audit"],
        "duplicate_order_mode": audit_payload["rules"]["duplicate_order_mode"],
        "strict_review_leakage": bool(audit_payload["rules"]["strict_review_leakage"]),
        "session_id": session_id,
    }

    activated_meta = activate_custom_dataset(clean_df, custom_meta)
    audit_payload["session_id"] = session_id
    audit_payload["dataset_id"] = activated_meta.get("dataset_id")
    with _STAGE_LOCK:
        if owner_sid not in _SESSION_AUDITS and len(_SESSION_AUDITS) >= _MAX_STAGED_SESSIONS:
            _SESSION_AUDITS.pop(next(iter(_SESSION_AUDITS)), None)
        _SESSION_AUDITS[owner_sid] = audit_payload
    return {"meta": activated_meta, "audit": audit_payload}


def get_pipeline_overview_state() -> dict[str, Any]:
    """Trả về trạng thái nguồn dữ liệu hiện hành cho Trang 2 (cô lập theo phiên hiện tại)."""
    _, active_meta = load_orders_data(force_refresh=False)
    olist_meta = get_olist_baseline_info()
    owner_sid = get_session_id()

    with _STAGE_LOCK:
        sess_audit = _SESSION_AUDITS.get(owner_sid)
        last_audit = dict(sess_audit) if (
            active_meta.get("source_mode") == "custom_csv"
            and sess_audit is not None
            and sess_audit.get("dataset_id") == active_meta.get("dataset_id")
        ) else None

    return {
        "active_mode": active_meta.get("source_mode", "olist"),
        "active_meta": active_meta,
        "olist_meta": olist_meta,
        "last_custom_audit": last_audit,
        "required_fields": REQUIRED_FIELDS,
        "optional_fields": OPTIONAL_FIELDS,
    }


def generate_sample_csv_bytes() -> bytes:
    """Sinh tệp CSV mẫu cửa hàng TMĐT Việt Nam sạch (~500 đơn) phục vụ kiểm thử Trang 2."""
    rng = np.random.default_rng(42)
    n_customers = 320
    states = ["Hà Nội", "TP. Hồ Chí Minh", "Đà Nẵng", "Hải Phòng", "Cần Thơ", "Bình Dương", "Đồng Nai"]
    state_probs = [0.28, 0.34, 0.12, 0.08, 0.06, 0.07, 0.05]
    start_ts = pd.Timestamp("2025-01-02")

    rows: list[dict[str, Any]] = []
    order_seq_id = 1001

    for c_idx in range(1, n_customers + 1):
        cust_id = f"KH2025-{c_idx:04d}"
        cust_state = str(rng.choice(states, p=state_probs))

        # ~40% khách mua lặp lại 2-3 đơn để đủ Cohort >= 30 kiểm thử đầy đủ cả Trang 1 và Trang 4
        n_orders = int(rng.choice([1, 2, 3], p=[0.60, 0.28, 0.12]))
        first_day_offset = int(rng.integers(0, 220))
        cur_dt = start_ts + pd.Timedelta(days=first_day_offset, hours=int(rng.integers(8, 22)), minutes=int(rng.integers(0, 59)))

        for k in range(n_orders):
            if k > 0:
                gap = int(rng.choice([7, 15, 25, 42, 68, 95, 130], p=[0.20, 0.22, 0.20, 0.16, 0.10, 0.07, 0.05]))
                cur_dt = cur_dt + pd.Timedelta(days=gap)
            if cur_dt > pd.Timestamp("2025-12-20"):
                break

            base_price = int(rng.choice([180000, 320000, 450000, 680000, 950000, 1450000, 2350000], p=[0.14, 0.20, 0.24, 0.18, 0.12, 0.08, 0.04]))
            freight = int(rng.choice([20000, 25000, 30000, 35000, 45000]))
            total_val = base_price + freight
            installments = int(rng.choice([1, 3, 6, 9], p=[0.62, 0.18, 0.12, 0.08])) if total_val >= 600000 else 1
            review = int(rng.choice([5, 4, 3, 2, 1], p=[0.56, 0.22, 0.10, 0.05, 0.07]))
            status = str(rng.choice(["Hoàn thành", "Đã giao", "Đã hủy"], p=[0.74, 0.20, 0.06]))
            deliv_dt = cur_dt + pd.Timedelta(days=int(rng.integers(2, 8)), hours=int(rng.integers(1, 12)))
            rev_dt = deliv_dt + pd.Timedelta(days=int(rng.integers(1, 6)), hours=int(rng.integers(1, 10)))

            rows.append(
                {
                    "ma_don_hang": f"DH2025-{order_seq_id}",
                    "ma_khach_hang": cust_id,
                    "ngay_dat_hang": cur_dt.strftime("%d/%m/%Y %H:%M"),
                    "ngay_giao_hang": deliv_dt.strftime("%d/%m/%Y %H:%M") if status != "Đã hủy" else "",
                    "tong_tien_thanh_toan": f"{total_val:,}".replace(",", ".") + " đ",
                    "trang_thai": status,
                    "phi_van_chuyen": f"{freight:,}".replace(",", ".") + " đ",
                    "danh_gia_sao": review if status != "Đã hủy" else "",
                    "ngay_danh_gia": rev_dt.strftime("%d/%m/%Y %H:%M") if status != "Đã hủy" else "",
                    "so_ky_tra_gop": installments,
                    "tinh_thanh": cust_state,
                }
            )
            order_seq_id += 1

    sample_df = pd.DataFrame(rows)
    buf = io.StringIO()
    sample_df.to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8-sig")
