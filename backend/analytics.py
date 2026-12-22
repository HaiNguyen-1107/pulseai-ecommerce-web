"""Xử lý số liệu và logic phân tích thống kê cho Trang 1 (Tổng quan Khách hàng)."""

from __future__ import annotations

import csv
from datetime import datetime
import io
from typing import Any

import numpy as np
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import pandas as pd
from scipy.stats import chi2_contingency

from backend.csv_utils import safe_csv_row

CANDIDATE_WINDOWS = (7, 14, 30, 60, 90, 120, 180, 270, 365)

STATE_NAMES_VI: dict[str, str] = {
    "ALL": "Toàn quốc (Tất cả khu vực)",
    "SP": "São Paulo (SP)",
    "RJ": "Rio de Janeiro (RJ)",
    "MG": "Minas Gerais (MG)",
    "RS": "Rio Grande do Sul (RS)",
    "PR": "Paraná (PR)",
    "SC": "Santa Catarina (SC)",
    "BA": "Bahia (BA)",
    "DF": "Distrito Federal (DF)",
    "ES": "Espírito Santo (ES)",
    "GO": "Goiás (GO)",
    "PE": "Pernambuco (PE)",
    "CE": "Ceará (CE)",
    "PA": "Pará (PA)",
    "MT": "Mato Grosso (MT)",
    "MA": "Maranhão (MA)",
    "MS": "Mato Grosso do Sul (MS)",
    "PB": "Paraíba (PB)",
    "PI": "Piauí (PI)",
    "RN": "Rio Grande do Norte (RN)",
    "AL": "Alagoas (AL)",
    "SE": "Sergipe (SE)",
    "TO": "Tocantins (TO)",
    "RO": "Rondônia (RO)",
    "AM": "Amazonas (AM)",
    "AC": "Acre (AC)",
    "AP": "Amapá (AP)",
    "RR": "Roraima (RR)",
}

DATE_PRESET_LABELS: dict[str, str] = {
    "all": "Toàn bộ thời gian có dữ liệu",
    "last_12m": "12 tháng gần nhất",
    "last_6m": "6 tháng gần nhất",
    "custom": "Tùy chọn ngày",
}


def _safe_pct(num: float | int, den: float | int, digits: int = 2) -> float:
    if not den:
        return 0.0
    return round(float(num) * 100.0 / float(den), digits)


def _format_state_label(code: str) -> str:
    return STATE_NAMES_VI.get(code, f"Khu vực {code}")


def _fmt_int_vi(val: int) -> str:
    return f"{int(val):,}".replace(",", ".")


def _fmt_dec_vi(val: float, digits: int = 2) -> str:
    formatted = f"{float(val):,.{digits}f}"
    return formatted.replace(",", "_").replace(".", ",").replace("_", ".")


def _fmt_money(val: float, currency: str = "BRL", digits: int = 1) -> str:
    if currency == "VND":
        return f"{round(val):,} ₫".replace(",", ".")
    return f"{_fmt_dec_vi(val, digits)} {currency}"


def _compare_rate_phrase(rate_a: float, rate_b: float) -> str:
    diff = round(float(rate_a) - float(rate_b), 2)
    if diff > 0:
        return "cao hơn"
    if diff < 0:
        return "thấp hơn"
    return "ngang bằng"


def get_overview_meta(df: pd.DataFrame, db_meta: dict[str, Any]) -> dict[str, Any]:
    """Trả về danh sách bộ lọc và thông số nền của tập dữ liệu đang kích hoạt."""
    min_ts = df["order_purchase_timestamp"].min()
    max_ts = df["order_purchase_timestamp"].max()
    available_signals = db_meta.get(
        "available_signals",
        {"state": True, "freight": True, "review": True, "installments": True},
    )

    if available_signals.get("state", True):
        state_counts = df["customer_state"].value_counts()
        states = [{"value": "ALL", "label": "Toàn quốc (Tất cả khu vực)", "count": int(len(df))}]
        for code, cnt in state_counts.items():
            states.append(
                {
                    "value": str(code),
                    "label": _format_state_label(str(code)),
                    "count": int(cnt),
                }
            )
    else:
        state_counts = pd.Series(dtype=int)
        states = [{"value": "ALL", "label": "Không có cột Khu vực trong tệp", "count": int(len(df))}]

    years = sorted(
        {int(y) for y in df["order_purchase_timestamp"].dt.year.dropna().unique()},
        reverse=True,
    )[:4]
    presets = [
        {"value": "all", "label": "Toàn bộ thời gian có dữ liệu"},
        {"value": "last_12m", "label": "12 tháng gần nhất"},
        {"value": "last_6m", "label": "6 tháng gần nhất"},
    ] + [{"value": f"y{y}", "label": f"Năm {y}"} for y in years] + [
        {"value": "custom", "label": "Tùy chọn ngày (Từ – Đến)"},
    ]

    return {
        "db_meta": db_meta,
        "min_date": min_ts.strftime("%Y-%m-%d"),
        "max_date": max_ts.strftime("%Y-%m-%d"),
        "min_date_vi": min_ts.strftime("%d/%m/%Y"),
        "max_date_vi": max_ts.strftime("%d/%m/%Y"),
        "total_orders": int(len(df)),
        "total_states": int(len(state_counts)),
        "states": states,
        "presets": presets,
    }


def apply_filters(
    df: pd.DataFrame,
    date_preset: str = "all",
    state: str = "ALL",
    start_date: str | None = None,
    end_date: str | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Lọc tập đơn hàng theo khoảng thời gian và khu vực."""
    max_ts = df["order_purchase_timestamp"].max()
    min_ts = df["order_purchase_timestamp"].min()

    filtered = df
    preset = (date_preset or "all").strip().lower()
    effective_start = min_ts
    effective_end = max_ts

    if preset == "last_12m":
        effective_start = max_ts - pd.Timedelta(days=365)
        filtered = filtered[filtered["order_purchase_timestamp"] >= effective_start]
    elif preset == "last_6m":
        effective_start = max_ts - pd.Timedelta(days=180)
        filtered = filtered[filtered["order_purchase_timestamp"] >= effective_start]
    elif preset.startswith("y") and preset[1:].isdigit():
        target_year = int(preset[1:])
        filtered = filtered[filtered["order_purchase_timestamp"].dt.year == target_year]
    elif preset == "custom" and (start_date or end_date):
        if start_date:
            s_dt = pd.to_datetime(start_date, errors="coerce")
            if pd.notna(s_dt):
                effective_start = s_dt
                filtered = filtered[filtered["order_purchase_timestamp"] >= s_dt]
        if end_date:
            e_dt = pd.to_datetime(end_date, errors="coerce")
            if pd.notna(e_dt):
                effective_end = e_dt
                filtered = filtered[
                    filtered["order_purchase_timestamp"]
                    <= e_dt + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)
                ]

    state_clean = (state or "ALL").strip().upper()
    if state_clean != "ALL":
        filtered = filtered[filtered["customer_state"] == state_clean]

    if len(filtered) > 0:
        actual_min = filtered["order_purchase_timestamp"].min()
        actual_max = filtered["order_purchase_timestamp"].max()
    else:
        actual_min = effective_start
        actual_max = effective_end

    preset_label = (
        f"Năm {preset[1:]}"
        if preset.startswith("y") and preset[1:].isdigit()
        else DATE_PRESET_LABELS.get(preset, "Toàn bộ thời gian có dữ liệu")
    )
    filter_info = {
        "date_preset": preset,
        "date_preset_label": preset_label,
        "is_subperiod": preset != "all",
        "state": state_clean,
        "state_label": _format_state_label(state_clean),
        "start_date_vi": actual_min.strftime("%d/%m/%Y"),
        "end_date_vi": actual_max.strftime("%d/%m/%Y"),
        "cutoff_date_vi": actual_max.strftime("%d/%m/%Y"),
    }
    return filtered.copy(), filter_info


def _suggest_repurchase_window(
    gaps: pd.Series,
    total_span_days: float,
    target_coverage: float = 0.80,
) -> tuple[int, float, list[dict[str, Any]]]:
    """Chọn mốc thời gian bao phủ >= 80% các lượt quay lại đã quan sát và <= 50% độ dài kỳ."""
    max_allowed = max(7.0, total_span_days * 0.50)
    feasible = [d for d in CANDIDATE_WINDOWS if d <= max_allowed]
    if not feasible:
        feasible = [CANDIDATE_WINDOWS[0]]

    n_gaps = int(len(gaps))
    curve: list[dict[str, Any]] = []
    chosen_window = feasible[-1]
    chosen_cov = 0.0
    found = False

    max_curve_day = max(feasible[-1], 180)
    curve_candidates = [d for d in CANDIDATE_WINDOWS if d <= max(max_curve_day, 365)]

    for d in curve_candidates:
        if n_gaps > 0:
            cnt = int((gaps <= d).sum())
            pct = _safe_pct(cnt, n_gaps, 2)
        else:
            cnt = 0
            pct = 0.0
        curve.append({"days": int(d), "pct": pct, "count": cnt})

        if d in feasible and not found and (pct / 100.0) >= target_coverage:
            chosen_window = int(d)
            chosen_cov = pct
            found = True

    if not found and n_gaps > 0:
        chosen_window = int(feasible[-1])
        chosen_cov = _safe_pct(int((gaps <= chosen_window).sum()), n_gaps, 2)

    return chosen_window, chosen_cov, curve


def _build_trend_series(df: pd.DataFrame, granularity: str) -> dict[str, Any]:
    """Tạo chuỗi thời gian lượng đơn hàng theo tháng hoặc theo tuần."""
    if len(df) == 0:
        return {
            "granularity": granularity,
            "labels": [],
            "counts": [],
            "peak_label": "Chưa có dữ liệu",
            "peak_count": 0,
            "peak_delta_pct": None,
        }

    ts = df["order_purchase_timestamp"]
    if granularity == "week":
        periods = ts.dt.to_period("W-MON")
        grouped = df.groupby(periods)["order_id"].count().sort_index()
        labels = [p.start_time.strftime("%d/%m/%y") for p in grouped.index]
    else:
        periods = ts.dt.to_period("M")
        grouped = df.groupby(periods)["order_id"].count().sort_index()
        labels = [p.strftime("%m/%Y") for p in grouped.index]

    counts = [int(v) for v in grouped.values]
    peak_idx = int(np.argmax(counts))
    peak_count = counts[peak_idx]
    peak_label = labels[peak_idx]
    peak_delta_pct = None
    if peak_idx > 0 and counts[peak_idx - 1] > 0:
        peak_delta_pct = round(
            (peak_count - counts[peak_idx - 1]) * 100.0 / counts[peak_idx - 1], 1
        )

    return {
        "granularity": granularity,
        "labels": labels,
        "counts": counts,
        "peak_label": peak_label,
        "peak_count": peak_count,
        "peak_delta_pct": peak_delta_pct,
    }


def _build_order_value_distribution(df: pd.DataFrame, currency: str = "BRL") -> dict[str, Any]:
    """Tính phân bố giá trị đơn hàng theo 5 bậc và các chỉ số AOV/Trung vị toàn bộ."""
    if len(df) == 0:
        return {
            "currency": currency,
            "median_value": 0.0,
            "mean_aov": 0.0,
            "buckets": [],
            "dominant_share_pct": 0.0,
            "dominant_range_label": "",
        }

    vals = df["order_value"].astype(float)
    median_val = round(float(vals.median()), 2)
    mean_aov = round(float(vals.mean()), 2)
    total_gmv = float(vals.sum())

    order_value_configs: dict[str, dict[str, Any]] = {
        "VND": {
            "bins": [-np.inf, 200_000.0, 500_000.0, 1_000_000.0, 2_000_000.0, np.inf],
            "bucket_defs": [
                ("< 200.000 ₫", "Đơn giá nhỏ"),
                ("200.000 - 500.000 ₫", "Phổ thông thấp"),
                ("500.000 - 1.000.000 ₫", "Phân khúc chủ đạo"),
                ("1.000.000 - 2.000.000 ₫", "Giá trị cao"),
                (">= 2.000.000 ₫", "Đơn hàng lớn"),
            ],
            "pair_labels": (
                "< 500.000 ₫",
                "200.000 - 1.000.000 ₫",
                "500.000 - 2.000.000 ₫",
                ">= 1.000.000 ₫",
            ),
        },
        "USD": {
            "bins": [-np.inf, 25.0, 50.0, 100.0, 250.0, np.inf],
            "bucket_defs": [
                ("< 25 USD", "Đơn giá nhỏ"),
                ("25 - 50 USD", "Phổ thông thấp"),
                ("50 - 100 USD", "Phân khúc chủ đạo"),
                ("100 - 250 USD", "Giá trị cao"),
                (">= 250 USD", "Đơn hàng lớn"),
            ],
            "pair_labels": (
                "< 50 USD",
                "25 - 100 USD",
                "50 - 250 USD",
                ">= 100 USD",
            ),
        },
        "GBP": {
            "bins": [-np.inf, 50.0, 100.0, 250.0, 500.0, np.inf],
            "bucket_defs": [
                ("< 50 GBP", "Đơn giá nhỏ"),
                ("50 - 100 GBP", "Phổ thông thấp"),
                ("100 - 250 GBP", "Phân khúc chủ đạo"),
                ("250 - 500 GBP", "Giá trị cao"),
                (">= 500 GBP", "Đơn hàng lớn"),
            ],
            "pair_labels": (
                "< 100 GBP",
                "50 - 250 GBP",
                "100 - 500 GBP",
                ">= 250 GBP",
            ),
        },
        "EUR": {
            "bins": [-np.inf, 50.0, 100.0, 250.0, 500.0, np.inf],
            "bucket_defs": [
                ("< 50 EUR", "Đơn giá nhỏ"),
                ("50 - 100 EUR", "Phổ thông thấp"),
                ("100 - 250 EUR", "Phân khúc chủ đạo"),
                ("250 - 500 EUR", "Giá trị cao"),
                (">= 500 EUR", "Đơn hàng lớn"),
            ],
            "pair_labels": (
                "< 100 EUR",
                "50 - 250 EUR",
                "100 - 500 EUR",
                ">= 250 EUR",
            ),
        },
        "BRL": {
            "bins": [-np.inf, 50.0, 100.0, 250.0, 500.0, np.inf],
            "bucket_defs": [
                ("< 50 BRL", "Đơn giá nhỏ"),
                ("50 - 100 BRL", "Phổ thông thấp"),
                ("100 - 250 BRL", "Phân khúc chủ đạo"),
                ("250 - 500 BRL", "Giá trị cao"),
                (">= 500 BRL", "Đơn hàng lớn"),
            ],
            "pair_labels": (
                "< 100 BRL",
                "50 - 250 BRL",
                "100 - 500 BRL",
                ">= 250 BRL",
            ),
        },
    }

    cfg = order_value_configs.get(currency, order_value_configs["USD"])
    bins = cfg["bins"]
    bucket_defs = cfg["bucket_defs"]
    pair_labels = cfg["pair_labels"]

    cats = pd.cut(vals, bins=bins, labels=range(len(bucket_defs)), right=False)
    counts = cats.value_counts().reindex(range(len(bucket_defs)), fill_value=0)
    total = int(len(vals))
    max_cnt = int(counts.max()) if total > 0 else 0

    buckets = []
    for idx, (label, note) in enumerate(bucket_defs):
        cnt = int(counts.iloc[idx])
        pct = _safe_pct(cnt, total, 1)
        gmv_val = float(vals[cats == idx].sum()) if total > 0 else 0.0
        gmv_pct = _safe_pct(gmv_val, total_gmv, 1)
        buckets.append(
            {
                "label": label,
                "note": note,
                "count": cnt,
                "pct": pct,
                "gmv_pct": gmv_pct,
                "is_dominant": cnt == max_cnt and cnt > 0,
            }
        )

    if total > 0:
        pair_sums = [
            buckets[i]["count"] + buckets[i + 1]["count"]
            for i in range(len(buckets) - 1)
        ]
        best_pair_idx = int(np.argmax(pair_sums))
        dominant_core = _safe_pct(pair_sums[best_pair_idx], total, 1)
        dominant_range_label = pair_labels[best_pair_idx]
    else:
        dominant_core = 0.0
        dominant_range_label = ""

    return {
        "currency": currency,
        "median_value": median_val,
        "mean_aov": mean_aov,
        "buckets": buckets,
        "dominant_share_pct": dominant_core,
        "dominant_range_label": dominant_range_label,
    }


def _build_dynamic_stages(gaps: pd.Series, window_days: int) -> list[dict[str, Any]]:
    """Tạo 4 mốc thời gian đến lần mua thứ 2 đồng bộ với window_days đang áp dụng."""
    n_gaps = int(len(gaps))
    w = int(window_days)

    if w <= 7:
        specs = [
            ("<= 1 ngày", "Mua lặp rất nhanh", gaps <= 1),
            ("2 - 3 ngày", "Trong 3 ngày đầu", (gaps > 1) & (gaps <= 3)),
            (f"4 - {w} ngày", "Nửa cuối chu kỳ", (gaps > 3) & (gaps <= w)),
            (f"> {w} ngày", f"Ngoài mốc {w} ngày", gaps > w),
        ]
    elif w <= 14:
        specs = [
            ("<= 3 ngày", "Mua lặp rất nhanh", gaps <= 3),
            ("4 - 7 ngày", "Trong tuần đầu", (gaps > 3) & (gaps <= 7)),
            (f"8 - {w} ngày", "Nửa cuối chu kỳ", (gaps > 7) & (gaps <= w)),
            (f"> {w} ngày", f"Ngoài mốc {w} ngày", gaps > w),
        ]
    elif w <= 30:
        specs = [
            ("<= 7 ngày", "Mua lặp rất nhanh", gaps <= 7),
            ("8 - 14 ngày", "Trong 2 tuần đầu", (gaps > 7) & (gaps <= 14)),
            (f"15 - {w} ngày", "Cuối tháng đầu", (gaps > 14) & (gaps <= w)),
            (f"> {w} ngày", f"Ngoài mốc {w} ngày", gaps > w),
        ]
    elif w <= 90:
        specs = [
            ("<= 14 ngày", "Mua lặp rất nhanh", gaps <= 14),
            ("15 - 30 ngày", "Trong tháng đầu", (gaps > 14) & (gaps <= 30)),
            (f"31 - {w} ngày", "Giai đoạn trung hạn", (gaps > 30) & (gaps <= w)),
            (f"> {w} ngày", f"Ngoài mốc {w} ngày", gaps > w),
        ]
    elif w <= 120:
        specs = [
            ("<= 30 ngày", "Trong tháng đầu", gaps <= 30),
            ("31 - 60 ngày", "Tháng thứ hai", (gaps > 30) & (gaps <= 60)),
            (f"61 - {w} ngày", "Cuối chu kỳ mục tiêu", (gaps > 60) & (gaps <= w)),
            (f"> {w} ngày", f"Ngoài mốc {w} ngày", gaps > w),
        ]
    else:
        specs = [
            ("<= 30 ngày", "Trong tháng đầu", gaps <= 30),
            ("31 - 90 ngày", "Giai đoạn trung hạn", (gaps > 30) & (gaps <= 90)),
            (f"91 - {w} ngày", "Ngưỡng muộn trong kỳ", (gaps > 90) & (gaps <= w)),
            (f"> {w} ngày", f"Ngoài mốc {w} ngày", gaps > w),
        ]

    stages = []
    for title, desc, mask in specs:
        cnt = int(mask.sum()) if n_gaps > 0 else 0
        stages.append(
            {
                "label": title,
                "desc": desc,
                "count": cnt,
                "pct": _safe_pct(cnt, n_gaps, 2),
            }
        )
    return stages


def _build_behavior_matrix(
    first_orders: pd.DataFrame,
    gaps: pd.Series,
    window_days: int,
    max_ts: pd.Timestamp,
    available_signals: dict[str, bool] | None = None,
) -> dict[str, Any]:
    """Tính Ma trận Hành vi 4 chiều trên nhóm đơn đầu đủ thời hạn theo dõi."""
    sig = available_signals or {
        "state": True,
        "freight": True,
        "review": True,
        "installments": True,
    }

    stages = _build_dynamic_stages(gaps, window_days)

    cutoff_ts = max_ts - pd.Timedelta(days=window_days)
    cohort = first_orders[first_orders["order_purchase_timestamp"] <= cutoff_ts].copy()
    cohort_mode = "fair_cohort"
    if len(cohort) < 25 and len(first_orders) > 0:
        cohort = first_orders.copy()
        cohort_mode = "full_filtered"

    n_cohort = int(len(cohort))
    if cohort_mode == "fair_cohort":
        is_ret = (cohort["obs_gap_days"].notna()) & (cohort["obs_gap_days"] <= window_days)
    else:
        is_ret = cohort["obs_is_repeat"]

    cohort["target_ret"] = is_ret.astype(int)
    excluded_late = int(max(0, len(first_orders) - n_cohort)) if cohort_mode == "fair_cohort" else 0
    cohort_ret_count = int(cohort["target_ret"].sum()) if n_cohort > 0 else 0
    cohort_ret_rate = _safe_pct(cohort_ret_count, n_cohort, 2)
    is_small_sample = bool(n_cohort < 30 or cohort_ret_count < 3)

    if n_cohort == 0:
        cohort_desc = "Chưa có đơn hàng đầu tiên nào trong kỳ lọc để lập Cohort theo dõi."
    elif cohort_mode == "fair_cohort":
        cohort_desc = (
            f"Tính trên {_fmt_int_vi(n_cohort)} khách hàng đơn đầu đặt trước {cutoff_ts.strftime('%d/%m/%Y')} "
            f"(đủ ít nhất {window_days} ngày theo dõi; {_fmt_int_vi(cohort_ret_count)} khách quay lại trong {window_days} ngày = {_fmt_dec_vi(cohort_ret_rate, 2)}%)."
        )
    else:
        cohort_desc = (
            f"Cảnh báo cỡ mẫu nhỏ: Nhóm đủ {window_days} ngày theo dõi có dưới 25 khách, "
            f"hệ thống tạm tính mô tả trên toàn bộ {_fmt_int_vi(n_cohort)} khách đơn đầu trong lát cắt "
            f"({_fmt_int_vi(cohort_ret_count)} khách lặp = {_fmt_dec_vi(cohort_ret_rate, 2)}%); số liệu chỉ mang tính tham khảo."
        )

    # Phí vận chuyển (Freight Ratio = freight / (price + freight))
    has_freight = bool(sig.get("freight", True)) and bool(
        (cohort["freight_value"] > 0).any() if len(cohort) > 0 else False
    )
    freight_items = []
    if has_freight:
        fr_bins = [-np.inf, 0.10, 0.20, 0.30, np.inf]
        fr_defs = [
            ("<= 10% tổng đơn", "Cước nhẹ / Hàng giá trị cao"),
            ("10 - 20% tổng đơn", "Mức phổ biến"),
            ("20 - 30% tổng đơn", "Cước bắt đầu cao"),
            ("> 30% tổng đơn", "Cước cao so với giá hàng"),
        ]
        cohort_valid_fr = cohort[(cohort["price"] + cohort["freight_value"]) > 0].copy()
        fr_cats = pd.cut(
            cohort_valid_fr["freight_ratio"],
            bins=fr_bins,
            labels=range(len(fr_defs)),
            right=True,
        )
        cohort_valid_fr["fr_bucket"] = fr_cats
        for idx, (label, desc) in enumerate(fr_defs):
            sub = cohort_valid_fr[cohort_valid_fr["fr_bucket"] == idx]
            cnt = int(len(sub))
            freight_items.append(
                {
                    "label": label,
                    "desc": desc,
                    "count": cnt,
                    "share_pct": _safe_pct(cnt, len(cohort_valid_fr), 2),
                    "repeat_rate": _safe_pct(int(sub["target_ret"].sum()), cnt, 2) if cnt else 0.0,
                    "avg_price": round(float(sub["price"].mean()), 2) if cnt else 0.0,
                    "avg_freight": round(float(sub["freight_value"].mean()), 2) if cnt else 0.0,
                }
            )

    # Đánh giá sao (1 - 5 Sao)
    cohort_rev = cohort.dropna(subset=["review_score"]).copy()
    has_review = bool(sig.get("review", True)) and len(cohort_rev) > 0
    review_items = []
    n_rev = 0
    low_star_cnt = 0
    low_star_share = 0.0
    low_star_ret = 0.0
    if has_review:
        cohort_rev["star"] = cohort_rev["review_score"].round().clip(1, 5).astype(int)
        n_rev = int(len(cohort_rev))
        star_labels = {
            5: "5 Sao",
            4: "4 Sao",
            3: "3 Sao",
            2: "2 Sao",
            1: "1 Sao",
        }
        for star in (5, 4, 3, 2, 1):
            sub = cohort_rev[cohort_rev["star"] == star]
            cnt = int(len(sub))
            review_items.append(
                {
                    "star": star,
                    "label": star_labels[star],
                    "short_label": f"{star} Sao",
                    "count": cnt,
                    "share_pct": _safe_pct(cnt, n_rev, 2),
                    "repeat_rate": _safe_pct(int(sub["target_ret"].sum()), cnt, 2) if cnt else 0.0,
                }
            )
        low_star_cnt = int(cohort_rev["star"].isin([1, 2]).sum()) if n_rev > 0 else 0
        low_star_share = _safe_pct(low_star_cnt, n_rev, 2)
        low_star_ret = (
            _safe_pct(int(cohort_rev.loc[cohort_rev["star"].isin([1, 2]), "target_ret"].sum()), low_star_cnt, 2)
            if low_star_cnt
            else 0.0
        )

    review_chi2_p: float | None = None
    if has_review and len(review_items) >= 2:
        ct = pd.crosstab(cohort_rev["star"], cohort_rev["target_ret"])
        if ct.shape[0] >= 2 and ct.shape[1] >= 2 and int(ct.values.sum()) >= 20:
            try:
                _, p_val, _, _ = chi2_contingency(ct.values)
                review_chi2_p = round(float(p_val), 4)
            except Exception:
                review_chi2_p = None

    # Hình thức trả góp (Installments)
    cohort_pay = cohort[cohort["max_installments"] > 0].copy()
    has_installments = bool(sig.get("installments", True)) and len(cohort_pay) > 0
    installment_items = []
    n_pay = 0
    if has_installments:
        pay_bins = [0, 1, 3, 6, np.inf]
        pay_defs = [
            ("1 kỳ", "Trả thẳng toàn bộ"),
            ("2 - 3 kỳ", "Trả góp ngắn hạn"),
            ("4 - 6 kỳ", "Trả góp trung hạn"),
            (">= 7 kỳ", "Trả góp dài hạn"),
        ]
        cohort_pay["pay_bucket"] = pd.cut(
            cohort_pay["max_installments"],
            bins=pay_bins,
            labels=range(len(pay_defs)),
            right=True,
        )
        n_pay = int(len(cohort_pay))
        for idx, (label, desc) in enumerate(pay_defs):
            sub = cohort_pay[cohort_pay["pay_bucket"] == idx]
            cnt = int(len(sub))
            installment_items.append(
                {
                    "label": label,
                    "desc": desc,
                    "count": cnt,
                    "share_pct": _safe_pct(cnt, n_pay, 2),
                    "repeat_rate": _safe_pct(int(sub["target_ret"].sum()), cnt, 2) if cnt else 0.0,
                    "avg_order_value": round(float(sub["order_value"].mean()), 2) if cnt else 0.0,
                }
            )

    return {
        "cohort_info": {
            "mode": cohort_mode,
            "is_small_sample": is_small_sample,
            "has_cohort_data": n_cohort > 0,
            "size": n_cohort,
            "excluded_late": excluded_late,
            "cutoff_date_vi": cutoff_ts.strftime("%d/%m/%Y"),
            "window_days": int(window_days),
            "repeat_count": cohort_ret_count,
            "repeat_rate": cohort_ret_rate,
            "description": cohort_desc,
        },
        "available_signals": {
            "state": bool(sig.get("state", True)),
            "freight": has_freight,
            "review": has_review,
            "installments": has_installments,
        },
        "dropoff_stages": stages,
        "freight_groups": freight_items,
        "review_groups": review_items,
        "review_summary": {
            "total_reviewed": n_rev,
            "low_star_count": low_star_cnt,
            "low_star_share_pct": low_star_share,
            "low_star_repeat_rate": low_star_ret,
            "chi2_p_value": review_chi2_p,
            "is_significant": bool(review_chi2_p is not None and review_chi2_p < 0.05),
        },
        "installment_groups": installment_items,
        "installment_total": n_pay,
    }


def build_overview_trend_only(
    df: pd.DataFrame,
    date_preset: str = "all",
    state: str = "ALL",
    granularity: str = "month",
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """Tính nhanh riêng chuỗi xu hướng đơn hàng để chuyển Theo tháng/Theo tuần mượt không chớp trang."""
    filtered, _ = apply_filters(
        df,
        date_preset=date_preset,
        state=state,
        start_date=start_date,
        end_date=end_date,
    )
    gran = "week" if granularity == "week" else "month"
    return {"trend": _build_trend_series(filtered, gran)}


def build_overview_payload(
    df: pd.DataFrame,
    db_meta: dict[str, Any],
    date_preset: str = "all",
    state: str = "ALL",
    granularity: str = "month",
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """Tổng hợp toàn bộ JSON cho Trang 1 (Tổng quan Khách hàng).

    Đảm bảo đánh số đơn hàng lịch sử (hist_order_seq) trên toàn bộ lịch sử trước khi lọc kỳ
    để tránh nhận nhầm đơn quay lại thành 'đơn đầu tiên' khi chọn bộ lọc con theo năm/tháng.
    """
    full_sorted = df.sort_values(
        ["customer_unique_id", "order_purchase_timestamp", "order_id"]
    ).reset_index(drop=True)
    full_sorted["hist_order_seq"] = full_sorted.groupby("customer_unique_id").cumcount() + 1

    first_ts_global = full_sorted.loc[
        full_sorted["hist_order_seq"] == 1,
        ["customer_unique_id", "order_purchase_timestamp"],
    ].rename(columns={"order_purchase_timestamp": "hist_first_order_ts"})
    second_orders_global = full_sorted.loc[
        full_sorted["hist_order_seq"] == 2,
        ["customer_unique_id", "order_purchase_timestamp"],
    ].rename(columns={"order_purchase_timestamp": "hist_second_order_ts"})

    subsequent_orders = full_sorted.loc[
        full_sorted["hist_order_seq"] >= 2,
        ["customer_unique_id", "order_purchase_timestamp"],
    ].merge(first_ts_global, on="customer_unique_id", how="left")
    subsequent_orders["gap_days_from_first"] = (
        subsequent_orders["order_purchase_timestamp"] - subsequent_orders["hist_first_order_ts"]
    ).dt.total_seconds() / 86400.0
    first_24h_orders_global = (
        subsequent_orders[subsequent_orders["gap_days_from_first"] >= 1.0]
        .groupby("customer_unique_id", as_index=False)["order_purchase_timestamp"]
        .min()
        .rename(columns={"order_purchase_timestamp": "hist_first_24h_ts"})
    )

    full_sorted = full_sorted.merge(second_orders_global, on="customer_unique_id", how="left")
    full_sorted = full_sorted.merge(first_24h_orders_global, on="customer_unique_id", how="left")

    filtered, filter_info = apply_filters(
        full_sorted,
        date_preset=date_preset,
        state=state,
        start_date=start_date,
        end_date=end_date,
    )

    currency = str(db_meta.get("currency", "BRL") or "BRL")
    available_signals = db_meta.get(
        "available_signals",
        {"state": True, "freight": True, "review": True, "installments": True},
    )

    total_orders = int(len(filtered))
    if total_orders == 0:
        return {
            "empty": True,
            "db_meta": db_meta,
            "filters": filter_info,
            "kpis": {
                "total_orders": 0,
                "unique_customers": 0,
                "new_customers": 0,
                "returning_prior_customers": 0,
                "one_time_customers": 0,
                "one_time_pct": 0.0,
                "repeat_customers": 0,
                "repeat_rate_pct": 0.0,
                "window_days": 180,
                "window_coverage_pct": 0.0,
                "median_gap_days": 0.0,
                "mean_gap_days": 0.0,
            },
            "trend": _build_trend_series(filtered, granularity),
            "order_value_distribution": _build_order_value_distribution(filtered, currency),
            "cumulative_curve": [],
            "behavior_matrix": _build_behavior_matrix(
                filtered.assign(obs_gap_days=np.nan, obs_is_repeat=False),
                pd.Series(dtype=float),
                180,
                df["order_purchase_timestamp"].max(),
                available_signals,
            ),
            "highlights": [],
        }

    min_ts = filtered["order_purchase_timestamp"].min()
    max_ts = filtered["order_purchase_timestamp"].max()

    # Tổng số khách duy nhất có ít nhất 1 giao dịch trong kỳ/khu vực đang xem
    unique_customers = int(filtered["customer_unique_id"].nunique())

    # Tập khách CÓ ĐƠN ĐẦU TIÊN TRONG LỊCH SỬ nằm trong lát cắt đang chọn (tránh nhận nhầm khách cũ thành đơn 1)
    first_orders = filtered[filtered["hist_order_seq"] == 1].copy()
    # Chỉ quan sát đơn lặp xảy ra trước hoặc bằng mốc kết thúc của lát cắt hiện tại (tránh rò rỉ tương lai)
    valid_second = first_orders["hist_second_order_ts"].notna() & (
        first_orders["hist_second_order_ts"] <= max_ts
    )
    first_orders["obs_is_repeat"] = valid_second
    first_orders["obs_gap_days"] = np.where(
        valid_second,
        (first_orders["hist_second_order_ts"] - first_orders["order_purchase_timestamp"])
        .dt.total_seconds()
        / 86400.0,
        np.nan,
    )

    new_customers = int(len(first_orders))
    returning_prior_customers = max(0, unique_customers - new_customers)
    repeat_customers = int(first_orders["obs_is_repeat"].sum())
    one_time_customers = new_customers - repeat_customers
    repeat_rate_pct = _safe_pct(repeat_customers, new_customers, 2)
    one_time_pct = _safe_pct(one_time_customers, new_customers, 2)

    valid_gaps = pd.Series(first_orders["obs_gap_days"]).dropna()
    valid_gaps = valid_gaps[valid_gaps >= 0]
    median_gap = round(float(valid_gaps.median()), 1) if len(valid_gaps) > 0 else 0.0
    mean_gap = round(float(valid_gaps.mean()), 1) if len(valid_gaps) > 0 else 0.0

    # Phân tách cặp Đơn 1-Đơn 2 phát sinh gần nhau (< 24h) và lần quay lại sau 24h (xét đủ Đơn 2, 3+)
    split_24h_count = int((valid_gaps < 1.0).sum()) if len(valid_gaps) > 0 else 0
    split_24h_pct = _safe_pct(split_24h_count, len(valid_gaps), 2)
    valid_first_24h = first_orders["hist_first_24h_ts"].notna() & (
        first_orders["hist_first_24h_ts"] <= max_ts
    )
    true_gaps = (
        (
            first_orders.loc[valid_first_24h, "hist_first_24h_ts"]
            - first_orders.loc[valid_first_24h, "order_purchase_timestamp"]
        ).dt.total_seconds()
        / 86400.0
    )
    true_gaps = true_gaps[true_gaps >= 1.0]
    true_repeat_count = int(len(true_gaps))
    true_median_gap = round(float(true_gaps.median()), 1) if true_repeat_count > 0 else 0.0
    true_mean_gap = round(float(true_gaps.mean()), 1) if true_repeat_count > 0 else 0.0

    total_span_days = max(1.0, (max_ts - min_ts).total_seconds() / 86400.0)
    window_days, window_coverage_pct, cumulative_curve = _suggest_repurchase_window(
        valid_gaps, total_span_days, target_coverage=0.80
    )

    window_override = db_meta.get("window_override")
    if window_override and int(window_override) >= 7 and date_preset == "all" and state == "ALL":
        window_days = int(window_override)
        window_coverage_pct = (
            _safe_pct(int((valid_gaps <= window_days).sum()), len(valid_gaps), 2)
            if len(valid_gaps) > 0
            else 0.0
        )

    true_window_cov_pct = (
        _safe_pct(int((true_gaps <= window_days).sum()), true_repeat_count, 2)
        if true_repeat_count > 0
        else 0.0
    )

    kpis = {
        "total_orders": total_orders,
        "unique_customers": unique_customers,
        "new_customers": new_customers,
        "returning_prior_customers": returning_prior_customers,
        "one_time_customers": one_time_customers,
        "one_time_pct": one_time_pct,
        "repeat_customers": repeat_customers,
        "repeat_rate_pct": repeat_rate_pct,
        "window_days": window_days,
        "window_coverage_pct": window_coverage_pct,
        "median_gap_days": median_gap,
        "mean_gap_days": mean_gap,
        "split_order_24h_customers": split_24h_count,
        "split_order_24h_pct": split_24h_pct,
        "true_repeat_customers": true_repeat_count,
        "true_repeat_median_gap_days": true_median_gap,
        "true_repeat_mean_gap_days": true_mean_gap,
        "true_repeat_window_coverage_pct": true_window_cov_pct,
    }

    behavior = _build_behavior_matrix(
        first_orders, valid_gaps, window_days, max_ts, available_signals
    )

    return {
        "empty": False,
        "db_meta": db_meta,
        "filters": filter_info,
        "kpis": kpis,
        "trend": _build_trend_series(filtered, granularity),
        "order_value_distribution": _build_order_value_distribution(filtered, currency),
        "cumulative_curve": cumulative_curve,
        "behavior_matrix": behavior,
    }


def _excel_safe_text(value: Any) -> str:
    """Chống chèn công thức Excel khi xuất chuỗi từ dữ liệu người dùng tải lên."""
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


def export_overview_csv(payload: dict[str, Any]) -> bytes:
    """Xuất báo cáo tóm tắt Trang 1 sang định dạng CSV UTF-8-SIG có dấu đầy đủ."""
    buf = io.StringIO()
    writer = csv.writer(buf)

    db_meta = payload.get("db_meta", {})
    currency = str(db_meta.get("currency", "BRL") or "BRL")
    flt = payload.get("filters", {})
    kpis = payload.get("kpis", {})
    bm = payload.get("behavior_matrix", {})
    cohort = bm.get("cohort_info", {})
    win_days = int(kpis.get("window_days", cohort.get("window_days", 180)) or 180)

    writer.writerow(["BÁO CÁO TỔNG QUAN HÀNH VI KHÁCH HÀNG"])
    writer.writerow(safe_csv_row(["Nguồn dữ liệu", db_meta.get("source_name", "")]))
    writer.writerow(safe_csv_row(["Đơn vị tiền tệ", currency]))
    writer.writerow(safe_csv_row(["Khoảng thời gian", f"{flt.get('start_date_vi', '')} - {flt.get('end_date_vi', '')}"]))
    writer.writerow(safe_csv_row(["Khu vực", flt.get("state_label", "")]))
    writer.writerow([])

    writer.writerow(["CHỈ SỐ KPI & MẪU SỐ", "GIÁ TRỊ"])
    writer.writerow(["Tổng đơn hàng hoàn thành", kpis.get("total_orders", 0)])
    writer.writerow(["Tổng khách hàng trong kỳ", kpis.get("unique_customers", 0)])
    writer.writerow(["Khách đặt đơn đầu tiên trong kỳ (mẫu số tính mua lại)", kpis.get("new_customers", 0)])
    writer.writerow(["Số khách phát sinh đơn thứ 2 quan sát được", kpis.get("repeat_customers", 0)])
    writer.writerow(["Tỷ lệ khách mua lại toàn lát cắt (%)", kpis.get("repeat_rate_pct", 0.0)])
    writer.writerow(["Khách có 2 đơn đầu cách nhau dưới 24 giờ", kpis.get("split_order_24h_customers", 0)])
    writer.writerow(["Khách quay lại cách đơn đầu từ 24 giờ trở lên", kpis.get("true_repeat_customers", 0)])
    writer.writerow(["Trung vị thời gian quay lại từ 24 giờ trở lên (ngày)", kpis.get("true_repeat_median_gap_days", 0.0)])
    writer.writerow([f"Tỷ lệ quay lại trong {win_days} ngày (nhóm từ 24 giờ trở lên) (%)", kpis.get("true_repeat_window_coverage_pct", 0.0)])
    writer.writerow([f"Tập Cohort đủ {cohort.get('window_days', 180)} ngày theo dõi (khách)", cohort.get("size", 0)])
    writer.writerow([f"Tỷ lệ mua lại trong {cohort.get('window_days', 180)} ngày của Cohort (%)", cohort.get("repeat_rate", 0.0)])
    writer.writerow([])

    writer.writerow(["XU HƯỚNG ĐƠN HÀNG THEO THỜI GIAN", "SỐ ĐƠN HÀNG"])
    trend = payload.get("trend", {})
    for lbl, cnt in zip(trend.get("labels", []), trend.get("counts", [])):
        writer.writerow([f"'{lbl}", cnt])
    writer.writerow([])

    val_dist = payload.get("order_value_distribution", {})
    writer.writerow([f"PHÂN BỐ GIÁ TRỊ ĐƠN HÀNG ({currency})", "GIÁ TRỊ"])
    writer.writerow([f"Trung vị giá trị đơn ({currency})", val_dist.get("median_value", 0.0)])
    writer.writerow([f"Giá trị đơn trung bình - AOV ({currency})", val_dist.get("mean_aov", 0.0)])
    writer.writerow([f"Nhóm chủ đạo ({val_dist.get('dominant_range_label', '')}) (%)", val_dist.get("dominant_share_pct", 0.0)])
    writer.writerow(["NHÓM GIÁ TRỊ ĐƠN HÀNG", "SỐ ĐƠN HÀNG", "TỶ LỆ ĐƠN (%)", "TỶ TRỌNG DOANH THU (%)"])
    for row in val_dist.get("buckets", []):
        writer.writerow([row["label"], row["count"], row["pct"], row.get("gmv_pct", 0.0)])
    writer.writerow([])

    writer.writerow(["THỜI GIAN ĐẾN LẦN MUA TIẾP THEO", "SỐ KHÁCH QUAY LẠI", "TỶ TRỌNG (%)"])
    for row in bm.get("dropoff_stages", []):
        writer.writerow([row["label"], row["count"], row["pct"]])
    writer.writerow([])

    writer.writerow(["TỶ LỆ PHÍ VẬN CHUYỂN / GIÁ TRỊ ĐƠN", "SỐ KHÁCH COHORT", "TỶ LỆ MUA LẠI (%)"])
    for row in bm.get("freight_groups", []):
        writer.writerow([row["label"], row["count"], row["repeat_rate"]])
    writer.writerow([])

    writer.writerow(["ĐÁNH GIÁ SAO ĐƠN ĐẦU", "SỐ KHÁCH COHORT", "TỶ TRỌNG COHORT (%)", "TỶ LỆ MUA LẠI (%)"])
    for row in bm.get("review_groups", []):
        writer.writerow([row["short_label"], row["count"], row["share_pct"], row["repeat_rate"]])
    writer.writerow([])

    writer.writerow(["KỲ HẠN TRẢ GÓP", "SỐ KHÁCH COHORT", f"AOV ({currency})", "TỶ LỆ MUA LẠI (%)"])
    for row in bm.get("installment_groups", []):
        writer.writerow([row["label"], row["count"], row["avg_order_value"], row["repeat_rate"]])

    return buf.getvalue().encode("utf-8-sig")


def export_overview_excel(payload: dict[str, Any]) -> bytes:
    """Xuất báo cáo tổng quan Trang 1 sang tệp Excel (.xlsx) chuẩn định dạng trình bày."""
    wb = Workbook()

    db_meta = payload.get("db_meta", {})
    currency = str(db_meta.get("currency", "BRL") or "BRL")
    flt = payload.get("filters", {})
    kpis = payload.get("kpis", {})
    bm = payload.get("behavior_matrix", {})
    cohort = bm.get("cohort_info", {})
    trend = payload.get("trend", {})
    val_dist = payload.get("order_value_distribution", {})
    win_days = int(kpis.get("window_days", cohort.get("window_days", 180)) or 180)
    cohort_win = int(cohort.get("window_days", 180) or 180)
    exported_at = datetime.now().strftime("%d/%m/%Y %H:%M")

    # Bảng màu & kiểu dáng thống nhất theo nhận diện PulseAI
    fill_title = PatternFill("solid", fgColor="16487B")
    fill_subtitle = PatternFill("solid", fgColor="EAF3FA")
    fill_section = PatternFill("solid", fgColor="D9EAF7")
    fill_header = PatternFill("solid", fgColor="2563A8")
    fill_zebra = PatternFill("solid", fgColor="F8FAFC")
    fill_total = PatternFill("solid", fgColor="EDF4FB")

    font_title = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    font_subtitle = Font(name="Calibri", size=10, italic=True, color="16487B")
    font_section = Font(name="Calibri", size=11, bold=True, color="16487B")
    font_header = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    font_body = Font(name="Calibri", size=11, color="1E293B")
    font_bold = Font(name="Calibri", size=11, bold=True, color="0F172A")
    font_note = Font(name="Calibri", size=10, color="475569")

    thin_side = Side(style="thin", color="CBD5E1")
    med_bottom = Side(style="medium", color="16487B")
    border_cell = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
    border_total = Border(left=thin_side, right=thin_side, top=thin_side, bottom=med_bottom)

    align_left = Alignment(horizontal="left", vertical="center", wrap_text=True)
    align_right = Alignment(horizontal="right", vertical="center")
    align_center = Alignment(horizontal="center", vertical="center", wrap_text=True)

    def _setup_sheet(ws, title_text: str, subtitle_text: str, max_col: int) -> int:
        ws.views.sheetView[0].showGridLines = False
        ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE if max_col >= 4 else ws.ORIENTATION_PORTRAIT
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True

        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=max_col)
        c1 = ws.cell(row=1, column=1, value=title_text)
        c1.font = font_title
        c1.fill = fill_title
        c1.alignment = align_center
        ws.row_dimensions[1].height = 34

        ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=max_col)
        c2 = ws.cell(row=2, column=1, value=subtitle_text)
        c2.font = font_subtitle
        c2.fill = fill_subtitle
        c2.alignment = align_center
        ws.row_dimensions[2].height = 22
        return 4

    def _add_section_bar(ws, row: int, text: str, max_col: int) -> int:
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=max_col)
        c = ws.cell(row=row, column=1, value=text)
        c.font = font_section
        c.fill = fill_section
        c.alignment = align_left
        for col in range(1, max_col + 1):
            ws.cell(row=row, column=col).border = border_cell
            ws.cell(row=row, column=col).fill = fill_section
        ws.row_dimensions[row].height = 24
        return row + 1

    def _add_table_header(ws, row: int, headers: list[str], alignments: list[Alignment]) -> int:
        for col, (h, al) in enumerate(zip(headers, alignments), start=1):
            c = ws.cell(row=row, column=col, value=h)
            c.font = font_header
            c.fill = fill_header
            c.alignment = al
            c.border = border_cell
        ws.row_dimensions[row].height = 24
        return row + 1

    def _add_data_row(
        ws,
        row: int,
        values: list[Any],
        alignments: list[Alignment],
        num_formats: list[str | None],
        is_zebra: bool = False,
        is_total: bool = False,
        note_cols: set[int] | None = None,
    ) -> int:
        note_cols = note_cols or set()
        for col, (val, al, nf) in enumerate(zip(values, alignments, num_formats), start=1):
            safe_val = _excel_safe_text(val) if isinstance(val, str) else val
            c = ws.cell(row=row, column=col, value=safe_val)
            if is_total:
                c.font = font_bold
                c.fill = fill_total
                c.border = border_total
            else:
                c.font = font_note if col in note_cols else font_body
                if is_zebra:
                    c.fill = fill_zebra
                c.border = border_cell
            c.alignment = al
            if nf:
                c.number_format = nf
        ws.row_dimensions[row].height = 22
        return row + 1

    def _apply_col_widths(ws, widths: dict[int, float]) -> None:
        for col_idx, w in widths.items():
            ws.column_dimensions[get_column_letter(col_idx)].width = w

    subtitle_common = (
        f"Nguồn: {_excel_safe_text(db_meta.get('source_name', ''))}  |  "
        f"Kỳ lọc: {flt.get('start_date_vi', '')} - {flt.get('end_date_vi', '')}  |  "
        f"Khu vực: {_excel_safe_text(flt.get('state_label', ''))}"
    )

    # ==================== SHEET 1: TỔNG QUAN KPI ====================
    ws1 = wb.active
    ws1.title = "1_Tong_Quan_KPI"
    r = _setup_sheet(ws1, "BÁO CÁO TỔNG QUAN HÀNH VI KHÁCH HÀNG", subtitle_common, max_col=3)

    r = _add_section_bar(ws1, r, "I. THÔNG TIN PHẠM VI BÁO CÁO", max_col=3)
    r = _add_table_header(ws1, r, ["Thông tin", "Giá trị", "Ghi chú"], [align_left, align_left, align_left])
    meta_rows = [
        ("Nguồn dữ liệu", str(db_meta.get("source_name", "")), "Nguồn đang kích hoạt trên hệ thống PulseAI"),
        ("Đơn vị tiền tệ", currency, "Áp dụng đồng nhất cho toàn bộ chỉ số doanh thu và AOV"),
        ("Khoảng thời gian lọc", f"{flt.get('start_date_vi', '')} - {flt.get('end_date_vi', '')}", "Tính trên các đơn hàng đã giao thành công"),
        ("Khu vực phân tích", str(flt.get("state_label", "")), "Phạm vi địa lý theo bộ lọc hiện tại"),
        ("Thời điểm xuất báo cáo", exported_at, "Xuất tự động từ PulseAI Analytics"),
    ]
    for idx, (k, v, n) in enumerate(meta_rows):
        r = _add_data_row(ws1, r, [k, v, n], [align_left, align_left, align_left], [None, "@", None], is_zebra=(idx % 2 == 1), note_cols={3})

    r += 1
    r = _add_section_bar(ws1, r, "II. CHỈ SỐ KPI VÀ MẪU SỐ PHÂN TÍCH", max_col=3)
    r = _add_table_header(ws1, r, ["Chỉ tiêu", "Giá trị", "Diễn giải / Mẫu số"], [align_left, align_right, align_left])

    kpi_rows = [
        ("Tổng đơn hàng hoàn thành", int(kpis.get("total_orders", 0)), "#,##0", "Số đơn giao thành công trong kỳ lọc"),
        ("Tổng khách hàng trong kỳ", int(kpis.get("unique_customers", 0)), "#,##0", "Khách hàng duy nhất phát sinh giao dịch"),
        ("Khách mua lần đầu trong kỳ", int(kpis.get("new_customers", 0)), "#,##0", "Mẫu số tính tỷ lệ khách mua lại"),
        ("Số khách phát sinh đơn thứ 2", int(kpis.get("repeat_customers", 0)), "#,##0", "Tất cả lượt mua lặp quan sát được"),
        ("Tỷ lệ khách mua lại toàn lát cắt (%)", float(kpis.get("repeat_rate_pct", 0.0)), '0.00"%"', "Tính trên toàn bộ khách mua lần đầu trong kỳ"),
        ("Khách có 2 đơn đầu cách nhau dưới 24 giờ", int(kpis.get("split_order_24h_customers", 0)), "#,##0", f"Chiếm {kpis.get('split_order_24h_pct', 0.0):.2f}% nhóm khách mua lại"),
        ("Khách quay lại cách đơn đầu từ 24 giờ trở lên", int(kpis.get("true_repeat_customers", 0)), "#,##0", "Mẫu phân tích chu kỳ quay lại thực (khớp giao diện Web)"),
        ("Trung vị thời gian quay lại từ 24 giờ trở lên (ngày)", float(kpis.get("true_repeat_median_gap_days", 0.0)), '#,##0.0" ngày"', "Khoảng thời gian từ đơn đầu đến lần mua cách ≥ 24 giờ"),
        (f"Tỷ lệ quay lại trong {win_days} ngày (nhóm ≥ 24 giờ)", float(kpis.get("true_repeat_window_coverage_pct", 0.0)), '0.00"%"', "Khớp chỉ số trên thẻ Chu kỳ mục tiêu tại giao diện Web"),
        (f"Tập Cohort đủ {cohort_win} ngày theo dõi", int(cohort.get("size", 0)), "#,##0", "Khách có đủ thời gian quan sát để phân tích gắn kết"),
        (f"Tỷ lệ mua lại trong {cohort_win} ngày của Cohort (%)", float(cohort.get("repeat_rate", 0.0)), '0.00"%"', "Tính riêng trên tập Cohort đủ thời gian theo dõi"),
        ("Trung vị khoảng cách đơn 1 - đơn 2 (toàn bộ)", float(kpis.get("median_gap_days", 0.0)), '#,##0.0" ngày"', "Tính gộp cả các lượt phát sinh dưới 24 giờ"),
        (f"Tỷ lệ lượt lặp rơi vào ≤ {win_days} ngày (toàn bộ)", float(kpis.get("window_coverage_pct", 0.0)), '0.00"%"', "Tính gộp cả các lượt phát sinh dưới 24 giờ"),
    ]
    for idx, (label, val, nf, note) in enumerate(kpi_rows):
        r = _add_data_row(ws1, r, [label, val, note], [align_left, align_right, align_left], [None, nf, None], is_zebra=(idx % 2 == 1), note_cols={3})

    _apply_col_widths(ws1, {1: 48, 2: 24, 3: 54})
    ws1.freeze_panes = "A4"

    # ==================== SHEET 2: XU HƯỚNG & GIÁ TRỊ ĐƠN ====================
    ws2 = wb.create_sheet(title="2_Xu_Huong_Gia_Tri")
    r = _setup_sheet(ws2, "PHÂN BỐ GIÁ TRỊ ĐƠN HÀNG VÀ XU HƯỚNG THEO THỜI GIAN", subtitle_common, max_col=4)

    r = _add_section_bar(ws2, r, f"I. PHÂN BỐ GIÁ TRỊ ĐƠN HÀNG ({currency})", max_col=4)
    r = _add_table_header(ws2, r, ["Chỉ tiêu tổng hợp", "Giá trị", "Đơn vị", "Ghi chú"], [align_left, align_right, align_center, align_left])
    val_summary = [
        ("Trung vị giá trị đơn hàng", float(val_dist.get("median_value", 0.0)), "#,##0.00", currency, "50% số đơn hàng có giá trị dưới mức này"),
        ("Giá trị đơn hàng trung bình (AOV)", float(val_dist.get("mean_aov", 0.0)), "#,##0.00", currency, "Tổng giá trị thanh toán chia cho số đơn hoàn thành"),
        (f"Tỷ trọng nhóm chủ đạo ({val_dist.get('dominant_range_label', '')})", float(val_dist.get("dominant_share_pct", 0.0)), '0.00"%"', "% đơn", "Phân khúc giá tập trung nhiều đơn hàng nhất"),
    ]
    for idx, (lbl, val, nf, unit, note) in enumerate(val_summary):
        r = _add_data_row(ws2, r, [lbl, val, unit, note], [align_left, align_right, align_center, align_left], [None, nf, "@", None], is_zebra=(idx % 2 == 1), note_cols={4})

    r += 1
    r = _add_table_header(
        ws2,
        r,
        [f"Nhóm giá trị đơn hàng ({currency})", "Số đơn hàng", "Tỷ lệ đơn (%)", "Tỷ trọng doanh thu (%)"],
        [align_left, align_right, align_right, align_right],
    )
    buckets = val_dist.get("buckets", [])
    total_b_cnt = 0
    total_b_pct = 0.0
    total_b_gmv = 0.0
    for idx, row in enumerate(buckets):
        cnt = int(row.get("count", 0))
        pct = float(row.get("pct", 0.0))
        gmv_pct = float(row.get("gmv_pct", 0.0))
        total_b_cnt += cnt
        total_b_pct += pct
        total_b_gmv += gmv_pct
        r = _add_data_row(
            ws2,
            r,
            [str(row.get("label", "")), cnt, pct, gmv_pct],
            [align_left, align_right, align_right, align_right],
            ["@", "#,##0", '0.00"%"', '0.00"%"'],
            is_zebra=(idx % 2 == 1),
        )
    if buckets:
        r = _add_data_row(
            ws2,
            r,
            ["Tổng cộng", total_b_cnt, round(total_b_pct, 1), round(total_b_gmv, 1)],
            [align_left, align_right, align_right, align_right],
            [None, "#,##0", '0.0"%"', '0.0"%"'],
            is_total=True,
        )

    r += 2
    gran_vi = "THEO TUẦN" if trend.get("granularity") == "week" else "THEO THÁNG"
    r = _add_section_bar(ws2, r, f"II. XU HƯỚNG SỐ LƯỢNG ĐƠN HÀNG {gran_vi}", max_col=4)
    r = _add_table_header(
        ws2,
        r,
        ["Kỳ thời gian", "Số đơn hàng", "Tỷ trọng so với tổng (%)", "Ghi chú"],
        [align_center, align_right, align_right, align_left],
    )
    t_labels = trend.get("labels", [])
    t_counts = trend.get("counts", [])
    t_total = sum(int(x) for x in t_counts) if t_counts else 0
    peak_label = trend.get("peak_label", "")
    for idx, (lbl, cnt) in enumerate(zip(t_labels, t_counts)):
        c_int = int(cnt)
        share = round(c_int * 100.0 / t_total, 2) if t_total > 0 else 0.0
        note = "Đỉnh lượng đơn trong kỳ" if str(lbl) == str(peak_label) and c_int > 0 else ""
        r = _add_data_row(
            ws2,
            r,
            [str(lbl), c_int, share, note],
            [align_center, align_right, align_right, align_left],
            ["@", "#,##0", '0.00"%"', None],
            is_zebra=(idx % 2 == 1),
            note_cols={4},
        )
    if t_labels:
        r = _add_data_row(
            ws2,
            r,
            ["Tổng cộng", t_total, 100.0, f"{len(t_labels)} kỳ thống kê"],
            [align_center, align_right, align_right, align_left],
            [None, "#,##0", '0.0"%"', None],
            is_total=True,
        )

    _apply_col_widths(ws2, {1: 34, 2: 20, 3: 24, 4: 44})
    ws2.freeze_panes = "A4"

    # ==================== SHEET 3: HÀNH VI MUA LẠI ====================
    ws3 = wb.create_sheet(title="3_Hanh_Vi_Mua_Lai")
    r = _setup_sheet(ws3, "PHÂN TÍCH HÀNH VI GẮN KẾT VÀ CÁC YẾU TỐ LIÊN QUAN", subtitle_common, max_col=4)

    # Bảng 1: Thời gian quay lại
    r = _add_section_bar(ws3, r, "I. PHÂN BỐ THỜI GIAN ĐẾN LẦN MUA TIẾP THEO", max_col=4)
    r = _add_table_header(ws3, r, ["Khoảng thời gian", "Số khách quay lại", "Tỷ trọng (%)", "Ghi chú"], [align_left, align_right, align_right, align_left])
    stages = bm.get("dropoff_stages", [])
    for idx, row in enumerate(stages):
        r = _add_data_row(
            ws3,
            r,
            [str(row.get("label", "")), int(row.get("count", 0)), float(row.get("pct", 0.0)), "Tính trên nhóm khách phát sinh mua lại"],
            [align_left, align_right, align_right, align_left],
            ["@", "#,##0", '0.00"%"', None],
            is_zebra=(idx % 2 == 1),
            note_cols={4},
        )
    if not stages:
        r = _add_data_row(ws3, r, ["Chưa đủ dữ liệu lượt quay lại trong kỳ lọc", "", "", ""], [align_left, align_right, align_right, align_left], [None, None, None, None], note_cols={1})

    # Bảng 2: Phí vận chuyển
    r += 1
    r = _add_section_bar(ws3, r, "II. TỶ LỆ PHÍ VẬN CHUYỂN / GIÁ TRỊ ĐƠN HÀNG (TẬP COHORT)", max_col=4)
    r = _add_table_header(ws3, r, ["Nhóm tỷ lệ phí vận chuyển", "Số khách Cohort", "Tỷ lệ mua lại (%)", "Ghi chú"], [align_left, align_right, align_right, align_left])
    freight_rows = bm.get("freight_groups", [])
    for idx, row in enumerate(freight_rows):
        r = _add_data_row(
            ws3,
            r,
            [str(row.get("label", "")), int(row.get("count", 0)), float(row.get("repeat_rate", 0.0)), f"Theo dõi mua lại trong {cohort_win} ngày"],
            [align_left, align_right, align_right, align_left],
            ["@", "#,##0", '0.00"%"', None],
            is_zebra=(idx % 2 == 1),
            note_cols={4},
        )
    if not freight_rows:
        r = _add_data_row(ws3, r, ["Nguồn dữ liệu không có cột phí vận chuyển", "", "", ""], [align_left, align_right, align_right, align_left], [None, None, None, None], note_cols={1})

    # Bảng 3: Đánh giá sao
    r += 1
    r = _add_section_bar(ws3, r, "III. ĐIỂM ĐÁNH GIÁ SAO ĐƠN ĐẦU (TẬP COHORT)", max_col=4)
    r = _add_table_header(ws3, r, ["Mức điểm đánh giá", "Số khách Cohort", "Tỷ trọng Cohort (%)", "Tỷ lệ mua lại (%)"], [align_left, align_right, align_right, align_right])
    review_rows = bm.get("review_groups", [])
    for idx, row in enumerate(review_rows):
        r = _add_data_row(
            ws3,
            r,
            [str(row.get("short_label", row.get("label", ""))), int(row.get("count", 0)), float(row.get("share_pct", 0.0)), float(row.get("repeat_rate", 0.0))],
            [align_left, align_right, align_right, align_right],
            ["@", "#,##0", '0.00"%"', '0.00"%"'],
            is_zebra=(idx % 2 == 1),
        )
    if not review_rows:
        r = _add_data_row(ws3, r, ["Nguồn dữ liệu không có cột điểm đánh giá sao", "", "", ""], [align_left, align_right, align_right, align_right], [None, None, None, None], note_cols={1})

    # Bảng 4: Kỳ hạn trả góp
    r += 1
    r = _add_section_bar(ws3, r, "IV. KỲ HẠN THANH TOÁN TRẢ GÓP (TẬP COHORT)", max_col=4)
    r = _add_table_header(ws3, r, ["Nhóm kỳ hạn trả góp", "Số khách Cohort", f"Giá trị đơn TB ({currency})", "Tỷ lệ mua lại (%)"], [align_left, align_right, align_right, align_right])
    inst_rows = bm.get("installment_groups", [])
    for idx, row in enumerate(inst_rows):
        r = _add_data_row(
            ws3,
            r,
            [str(row.get("label", "")), int(row.get("count", 0)), float(row.get("avg_order_value", 0.0)), float(row.get("repeat_rate", 0.0))],
            [align_left, align_right, align_right, align_right],
            ["@", "#,##0", "#,##0.00", '0.00"%"'],
            is_zebra=(idx % 2 == 1),
        )
    if not inst_rows:
        r = _add_data_row(ws3, r, ["Nguồn dữ liệu không có cột số kỳ trả góp", "", "", ""], [align_left, align_right, align_right, align_right], [None, None, None, None], note_cols={1})

    _apply_col_widths(ws3, {1: 36, 2: 20, 3: 24, 4: 38})
    ws3.freeze_panes = "A4"

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
