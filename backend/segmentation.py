"""Xử lý phân khúc khách hàng RFM + K-Means (Elbow, Silhouette, tra cứu & xuất danh sách) cho Trang 3."""

from __future__ import annotations

import csv
import io
import threading
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.metrics import calinski_harabasz_score, davies_bouldin_score, silhouette_score
from sklearn.preprocessing import StandardScaler

from backend.csv_utils import safe_csv_row
from backend.db import load_orders_data, resolve_analysis_cutoff_ts

BASE_DIR = Path(__file__).resolve().parent.parent
OLIST_SEGMENTS_CSV = BASE_DIR / "data" / "customer_segments.csv"

_SEG_LOCK = threading.Lock()
_SEG_CACHES: dict[str, dict[str, Any]] = {}
_MAX_SEG_CACHES = 6


def _short_segment_label(segment_name: str) -> str:
    """Rút gọn tên phân khúc để hiển thị gọn trên thẻ và bảng."""
    name = str(segment_name or "")
    if "(" in name:
        name = name.split("(", 1)[0].strip()
    if ". " in name:
        name = name.split(". ", 1)[1].strip()
    return name


def _segment_meta_style(
    segment_name: str,
    freeship_target: float,
    currency: str,
    frequency_mean: float | None = None,
    f2_share_pct: float | None = None,
) -> dict[str, str]:
    """Sinh nhãn phân loại trung tính và mô tả chiến lược bám sát dữ liệu thực tế của từng cụm."""
    name = str(segment_name or "")
    if currency == "VND":
        fs_txt = f"{round(freeship_target):,} ₫".replace(",", ".")
    else:
        fs_txt = f"{freeship_target:,.0f} {currency}"

    if name.startswith("1."):
        return {
            "short_name": "Champions",
            "subtitle": "VIP / Mua lặp (F >= 2)",
            "badge_label": "Tần suất cao",
            "tone": "amber",
            "strategy_title": "Giữ chân & Ưu đãi khách hàng thân thiết",
            "strategy_text": "Nhóm có tần suất mua lặp cao nhất trong lịch sử; ưu tiên quyền lợi thành viên, chăm sóc định kỳ và giới thiệu sản phẩm mới.",
        }
    if name.startswith("2b."):
        f_txt = f"{frequency_mean:.2f}" if frequency_mean is not None else "1,00"
        return {
            "short_name": _short_segment_label(name),
            "subtitle": "Chi tiêu trung bình",
            "badge_label": "Nhóm trung gian",
            "tone": "indigo",
            "strategy_title": "Kích thích mua lặp & Gợi ý nâng giỏ hàng",
            "strategy_text": f"Nhóm có mức chi tiêu trung bình (tần suất TB {f_txt} đơn); theo dõi biến động Recency và thử nghiệm gói sản phẩm bổ trợ hoặc ưu đãi theo ngưỡng đơn từ {fs_txt}.",
        }
    if name.startswith("2."):
        is_repeat_heavy = (
            (f2_share_pct is not None and f2_share_pct >= 50.0)
            or (frequency_mean is not None and frequency_mean >= 1.5)
        )
        if is_repeat_heavy:
            f_txt = f"{frequency_mean:.2f}" if frequency_mean is not None else "2,00"
            rep_txt = f"{f2_share_pct:.0f}%" if f2_share_pct is not None else "phần lớn"
            return {
                "short_name": "Potential Loyalists",
                "subtitle": "Tiềm năng giá trị cao",
                "badge_label": "Chi tiêu cao",
                "tone": "blue",
                "strategy_title": "Nâng tần suất mua lặp & Chăm sóc nâng hạng VIP",
                "strategy_text": f"Nhóm có giá trị chi tiêu cao và đã hình thành hành vi mua lặp (TB {f_txt} đơn, {rep_txt} khách có từ 2 đơn trở lên); tập trung gợi ý bán chéo (Cross-sell) và ưu đãi tích điểm để nâng hạng lên nhóm Champions.",
            }
        return {
            "short_name": "Potential Loyalists",
            "subtitle": "Tiềm năng giá trị cao",
            "badge_label": "Chi tiêu cao",
            "tone": "blue",
            "strategy_title": "Khuyến khích đơn thứ hai & Cross-sell",
            "strategy_text": "Giá trị đơn hàng cao nhưng phần lớn mới mua 1 lần; thử nghiệm gợi ý sản phẩm bổ trợ và nhắc quay lại theo chu kỳ cửa sổ mục tiêu.",
        }
    if name.startswith("3."):
        return {
            "short_name": "Recent Low-Spenders",
            "subtitle": "Khách mới / Đơn nhỏ",
            "badge_label": "Mới phát sinh",
            "tone": "sky",
            "strategy_title": "Nâng giá trị giỏ hàng (Bundle / Freeship)",
            "strategy_text": f"Mới giao dịch gần đây nhưng giá trị đơn còn thấp; có thể thử nghiệm gói combo hoặc ngưỡng Freeship từ {fs_txt} để nâng AOV.",
        }
    if name.startswith("4."):
        return {
            "short_name": "Hibernating / Lost",
            "subtitle": "Khách đã lâu chưa quay lại",
            "badge_label": "Lâu chưa quay lại",
            "tone": "slate",
            "strategy_title": "Tái kích hoạt chọn lọc chi phí thấp",
            "strategy_text": "Khoảng thời gian từ lần mua cuối kéo dài; tránh dồn ngân sách cao đại trà, chỉ thử nghiệm chiến dịch nhắc nhớ chi phí thấp theo nhóm ngành hàng.",
        }
    return {
        "short_name": _short_segment_label(name),
        "subtitle": "Nhóm hành vi mở rộng",
        "badge_label": "Phân nhóm RFM",
        "tone": "indigo",
        "strategy_title": "Theo dõi chuyển dịch hành vi",
        "strategy_text": "Theo dõi thêm biến động Recency và Monetary qua các kỳ tiếp theo để điều chỉnh thông điệp phù hợp.",
    }


def assign_rfm_segment_names(profile_df: pd.DataFrame) -> dict[int, str]:
    """Gán tên phân khúc động theo hành vi R-F-M thực tế (tương đồng Notebook 04)."""
    remaining = profile_df.copy()
    mapping: dict[int, str] = {}

    top_f_idx = remaining["frequency_mean"].idxmax()
    if remaining.loc[top_f_idx, "frequency_mean"] >= 1.5:
        c_id = int(remaining.loc[top_f_idx, "cluster_raw"])
        mapping[c_id] = "1. Champions (Khách hàng VIP / Trung thành)"
        remaining = remaining.drop(index=top_f_idx)

    if len(remaining) > 0:
        hib_idx = remaining["recency_mean"].idxmax()
        c_id = int(remaining.loc[hib_idx, "cluster_raw"])
        mapping[c_id] = "4. Hibernating / Lost (Khách đã lâu chưa quay lại)"
        remaining = remaining.drop(index=hib_idx)

    if len(remaining) > 0:
        remaining_sorted = remaining.sort_values("monetary_mean", ascending=False)
        n_rem = len(remaining_sorted)
        for rank_i, (_, row) in enumerate(remaining_sorted.iterrows()):
            c_id = int(row["cluster_raw"])
            if rank_i == 0:
                mapping[c_id] = "2. Potential Loyalists (Khách tiềm năng giá trị cao)"
            elif rank_i == n_rem - 1:
                mapping[c_id] = "3. Recent Low-Spenders (Khách mới / Đơn hàng nhỏ)"
            else:
                mapping[c_id] = f"2b. Khách mới chi tiêu trung bình ({rank_i})"
    return mapping


def _build_rfm_from_orders(orders_df: pd.DataFrame, db_meta: dict[str, Any] | None = None) -> pd.DataFrame:
    """Tổng hợp bảng RFM cấp khách hàng từ tập đơn hàng chuẩn hóa."""
    max_ts = resolve_analysis_cutoff_ts(orders_df, db_meta)
    ref_date = max_ts + pd.Timedelta(days=1)

    sorted_ord = orders_df.sort_values(["customer_unique_id", "order_purchase_timestamp", "order_id"])
    rfm = sorted_ord.groupby("customer_unique_id", as_index=False).agg(
        last_order_ts=("order_purchase_timestamp", "max"),
        frequency=("order_id", "count"),
        monetary=("order_value", "sum"),
        avg_review=("review_score", "mean"),
        state=("customer_state", "last"),
    )
    rfm["recency"] = (ref_date - rfm["last_order_ts"]).dt.total_seconds() / 86400.0
    rfm["recency"] = rfm["recency"].clip(lower=0.0).round(2)
    rfm["monetary"] = rfm["monetary"].clip(lower=0.0).round(2)
    rfm["frequency"] = rfm["frequency"].astype(int)
    rfm = rfm.drop(columns=["last_order_ts"])
    return rfm


_OLIST_VERIFIED_ELBOW: list[dict[str, Any]] = [
    {"k": 2, "wcss": 190197.0, "silhouette": 0.7034, "calinski_harabasz": 44115.1, "dbi": 0.4757, "is_optimal": False},
    {"k": 3, "wcss": 126273.1, "silhouette": 0.3601, "calinski_harabasz": 56854.2, "dbi": 0.9189, "is_optimal": False},
    {"k": 4, "wcss": 85782.0, "silhouette": 0.3736, "calinski_harabasz": 70481.1, "dbi": 0.7853, "is_optimal": True},
    {"k": 5, "wcss": 70389.5, "silhouette": 0.3585, "calinski_harabasz": 69523.2, "dbi": 0.8382, "is_optimal": False},
    {"k": 6, "wcss": 59334.9, "silhouette": 0.3461, "calinski_harabasz": 69459.4, "dbi": 0.8626, "is_optimal": False},
    {"k": 7, "wcss": 50740.5, "silhouette": 0.3595, "calinski_harabasz": 70321.1, "dbi": 0.7672, "is_optimal": False},
]


def _evaluate_elbow_and_silhouette(rfm_df: pd.DataFrame) -> tuple[list[dict[str, Any]], int, np.ndarray]:
    """Khảo sát K-Means trên không gian Log1p(F, M) + StandardScaler(R, F, M) từ k=2 đến min(7, N-1)."""
    rfm_log = rfm_df[["recency", "frequency", "monetary"]].fillna(0.0).clip(lower=0.0).copy()
    rfm_log["frequency"] = np.log1p(rfm_log["frequency"])
    rfm_log["monetary"] = np.log1p(rfm_log["monetary"])
    scaler = StandardScaler()
    rfm_scaled = scaler.fit_transform(rfm_log).astype(np.float32)

    n_rows = len(rfm_scaled)
    max_k = min(7, max(2, n_rows - 1))
    k_range = list(range(2, max_k + 1))

    sample_size = min(3500, n_rows)
    rng = np.random.RandomState(42)
    sample_idx = rng.choice(n_rows, sample_size, replace=False) if n_rows > sample_size else np.arange(n_rows)
    rfm_sample = rfm_scaled[sample_idx]

    wcss_list: list[float] = []
    sil_list: list[float] = []
    ch_list: list[float] = []
    dbi_list: list[float] = []

    for k in k_range:
        km = KMeans(n_clusters=k, random_state=42, n_init=10)
        labels_all = km.fit_predict(rfm_scaled)
        wcss_list.append(float(km.inertia_))
        sample_labels = labels_all[sample_idx]
        if len(np.unique(sample_labels)) > 1:
            sil = float(silhouette_score(rfm_sample, sample_labels))
        else:
            sil = 0.0
        if len(np.unique(labels_all)) > 1:
            ch = float(calinski_harabasz_score(rfm_scaled, labels_all))
            dbi = float(davies_bouldin_score(rfm_scaled, labels_all))
        else:
            ch = 0.0
            dbi = 0.0
        sil_list.append(sil)
        ch_list.append(ch)
        dbi_list.append(dbi)

    detail_indices = [i for i, k in enumerate(k_range) if k >= 3]
    best_idx = max(detail_indices, key=lambda i: ch_list[i]) if detail_indices else int(np.argmax(ch_list))
    optimal_k = int(k_range[best_idx])

    curve = []
    for i, k in enumerate(k_range):
        curve.append(
            {
                "k": int(k),
                "wcss": round(wcss_list[i], 1),
                "silhouette": round(sil_list[i], 4),
                "calinski_harabasz": round(ch_list[i], 1),
                "dbi": round(dbi_list[i], 4),
                "is_optimal": int(k) == optimal_k,
            }
        )
    return curve, optimal_k, rfm_scaled


def _build_scatter_sample(seg_df: pd.DataFrame, max_points: int = 1600) -> list[dict[str, Any]]:
    """Lấy mẫu đại diện có phân tầng trên từng cụm để vẽ Scatter R-M mượt trên trình duyệt."""
    if len(seg_df) == 0:
        return []

    rng = np.random.RandomState(42)
    parts = []
    seg_names = sorted(seg_df["segment_name"].unique())
    per_seg_base = max(120, max_points // max(1, len(seg_names)))

    for s_name in seg_names:
        sub = seg_df[seg_df["segment_name"] == s_name]
        take = min(len(sub), per_seg_base)
        idx = rng.choice(sub.index.to_numpy(), size=take, replace=False) if len(sub) > take else sub.index.to_numpy()
        parts.append(sub.loc[idx])

    sampled = pd.concat(parts, ignore_index=True)
    # Bảo đảm không quá max_points
    if len(sampled) > max_points:
        sampled = sampled.sample(n=max_points, random_state=42)

    points: list[dict[str, Any]] = []
    for _, r in sampled.iterrows():
        m_val = float(r["monetary"])
        points.append(
            {
                "customer_unique_id": str(r["customer_unique_id"]),
                "segment_name": str(r["segment_name"]),
                "short_name": _short_segment_label(str(r["segment_name"])),
                "recency": round(float(r["recency"]), 1),
                "frequency": int(r["frequency"]),
                "monetary": round(m_val, 2),
                "state": str(r.get("state", "KHAC") or "KHAC"),
            }
        )
    return points


def _compute_dataset_segmentation() -> dict[str, Any]:
    """Tính hoặc nạp từ bộ nhớ đệm bảng phân khúc RFM + K-Means theo mã dataset_id đang kích hoạt."""
    orders_df, db_meta = load_orders_data(force_refresh=False)
    cache_key = (
        f"{db_meta.get('dataset_id', 'olist_baseline')}|"
        f"{db_meta.get('source_mode')}|{db_meta.get('source_name')}|"
        f"{db_meta.get('total_rows')}|{db_meta.get('cutoff_date')}"
    )

    with _SEG_LOCK:
        cached = _SEG_CACHES.get(cache_key)
        if cached is not None:
            return cached

    currency = str(db_meta.get("currency", "BRL") or "BRL")
    available_signals = db_meta.get(
        "available_signals",
        {"state": True, "freight": True, "review": True, "installments": True},
    )

    unique_customers = int(orders_df["customer_unique_id"].nunique()) if len(orders_df) > 0 else 0
    if unique_customers < 20:
        res = {
            "eligible": False,
            "reason": (
                f"Tập dữ liệu hiện có {unique_customers} khách hàng duy nhất (< 20). "
                "Thuật toán phân cụm K-Means cần tối thiểu 20 khách hàng để chia cụm có ý nghĩa."
            ),
            "db_meta": db_meta,
            "currency": currency,
            "available_signals": available_signals,
            "seg_df": pd.DataFrame(),
            "elbow_curve": [],
            "optimal_k": 0,
            "optimal_silhouette": 0.0,
            "optimal_wcss": 0.0,
            "segments": [],
            "scatter_sample": [],
            "states": [],
        }
        with _SEG_LOCK:
            if cache_key not in _SEG_CACHES and len(_SEG_CACHES) >= _MAX_SEG_CACHES:
                evict_key = next((k for k in _SEG_CACHES if not k.startswith("olist_baseline|")), next(iter(_SEG_CACHES)))
                _SEG_CACHES.pop(evict_key, None)
            _SEG_CACHES[cache_key] = res
        return res

    # Với tập gốc Olist, dùng file customer_segments.csv đã kiểm chứng bởi Notebook 04 nếu khớp 93.358 KH
    use_precomputed = (
        db_meta.get("source_mode") == "olist"
        and OLIST_SEGMENTS_CSV.exists()
    )

    if use_precomputed:
        seg_df = pd.read_csv(OLIST_SEGMENTS_CSV)
        if len(seg_df) == unique_customers:
            elbow_curve = [dict(pt) for pt in _OLIST_VERIFIED_ELBOW]
            optimal_k = 4
        else:
            use_precomputed = False

    if not use_precomputed:
        rfm_df = _build_rfm_from_orders(orders_df, db_meta)
        elbow_curve, optimal_k, rfm_scaled = _evaluate_elbow_and_silhouette(rfm_df)
        km_opt = KMeans(n_clusters=optimal_k, random_state=42, n_init=10)
        seg_df = rfm_df.copy()
        seg_df["cluster_raw"] = km_opt.fit_predict(rfm_scaled)

        profile = (
            seg_df.groupby("cluster_raw")
            .agg(
                recency_mean=("recency", "mean"),
                frequency_mean=("frequency", "mean"),
                monetary_mean=("monetary", "mean"),
            )
            .reset_index()
        )
        name_map = assign_rfm_segment_names(profile)
        seg_df["segment_name"] = seg_df["cluster_raw"].map(name_map)

    seg_df["state"] = seg_df["state"].fillna("KHAC").astype(str).str.strip().str.upper()
    seg_df.loc[seg_df["state"] == "", "state"] = "KHAC"
    seg_df["_is_f2"] = seg_df["frequency"] >= 2

    opt_point = next((p for p in elbow_curve if p["is_optimal"]), elbow_curve[0])
    total_n = int(len(seg_df))

    if currency == "VND":
        raw_q65 = float(seg_df["monetary"].quantile(0.65))
        freeship_target = max(round(raw_q65 / 50000.0) * 50000.0, 100000.0)
    else:
        raw_q65 = float(seg_df["monetary"].quantile(0.65))
        freeship_target = max(round(raw_q65, -1), 10.0)

    total_gmv = float(seg_df["monetary"].sum()) if total_n > 0 else 0.0
    grp = (
        seg_df.groupby("segment_name", as_index=False)
        .agg(
            count=("customer_unique_id", "count"),
            recency_mean=("recency", "mean"),
            frequency_mean=("frequency", "mean"),
            monetary_mean=("monetary", "mean"),
            revenue_sum=("monetary", "sum"),
            avg_review_mean=("avg_review", "mean"),
            f2_share_pct=("_is_f2", lambda x: float(x.mean() * 100.0)),
        )
        .sort_values("segment_name")
        .reset_index(drop=True)
    )

    segments: list[dict[str, Any]] = []
    for _, row in grp.iterrows():
        s_name = str(row["segment_name"])
        f_mean_val = float(row["frequency_mean"])
        f2_pct_val = float(row["f2_share_pct"])
        meta_st = _segment_meta_style(
            s_name,
            freeship_target,
            currency,
            frequency_mean=f_mean_val,
            f2_share_pct=f2_pct_val,
        )
        cnt = int(row["count"])
        rev_sum = float(row["revenue_sum"])
        rev_share = round(rev_sum * 100.0 / total_gmv, 2) if total_gmv > 0 else 0.0
        rev_star = round(float(row["avg_review_mean"]), 2) if pd.notna(row["avg_review_mean"]) else None
        segments.append(
            {
                "segment_name": s_name,
                "short_name": meta_st["short_name"],
                "subtitle": meta_st["subtitle"],
                "badge_label": meta_st["badge_label"],
                "tone": meta_st["tone"],
                "count": cnt,
                "share_pct": round(cnt * 100.0 / total_n, 2) if total_n else 0.0,
                "revenue_sum": round(rev_sum, 2),
                "revenue_share_pct": rev_share,
                "avg_review_mean": rev_star,
                "recency_mean": round(float(row["recency_mean"]), 1),
                "frequency_mean": round(float(row["frequency_mean"]), 2),
                "monetary_mean": round(float(row["monetary_mean"]), 2),
                "f2_share_pct": round(float(row["f2_share_pct"]), 2),
                "strategy_title": meta_st["strategy_title"],
                "strategy_text": meta_st["strategy_text"],
            }
        )

    scatter_sample = _build_scatter_sample(seg_df, max_points=1600)

    states: list[dict[str, Any]] = []
    if available_signals.get("state", True):
        st_counts = seg_df["state"].value_counts()
        states = [{"value": "ALL", "label": "Tất cả khu vực", "count": total_n}]
        for code, cnt in st_counts.items():
            states.append({"value": str(code), "label": str(code), "count": int(cnt)})
    else:
        states = [{"value": "ALL", "label": "Không có cột Khu vực", "count": total_n}]

    result = {
        "eligible": True,
        "reason": None,
        "db_meta": db_meta,
        "currency": currency,
        "available_signals": available_signals,
        "seg_df": seg_df,
        "total_customers": total_n,
        "elbow_curve": elbow_curve,
        "optimal_k": int(optimal_k),
        "optimal_silhouette": opt_point["silhouette"],
        "optimal_wcss": opt_point["wcss"],
        "optimal_ch": opt_point.get("calinski_harabasz", 0.0),
        "optimal_dbi": opt_point.get("dbi", 0.0),
        "stability_ari": 0.9933 if use_precomputed else None,
        "segments": segments,
        "scatter_sample": scatter_sample,
        "states": states,
    }

    with _SEG_LOCK:
        if cache_key not in _SEG_CACHES and len(_SEG_CACHES) >= _MAX_SEG_CACHES:
            evict_key = next((k for k in _SEG_CACHES if not k.startswith("olist_baseline|")), next(iter(_SEG_CACHES)))
            _SEG_CACHES.pop(evict_key, None)
        _SEG_CACHES[cache_key] = result
    return result


def get_segments_overview() -> dict[str, Any]:
    """Trả về toàn bộ tổng quan, Elbow/Silhouette, 4 chân dung cụm và dữ liệu biểu đồ Trang 3."""
    res = _compute_dataset_segmentation()
    return {
        "eligible": res["eligible"],
        "reason": res["reason"],
        "db_meta": res["db_meta"],
        "currency": res["currency"],
        "available_signals": res["available_signals"],
        "total_customers": res.get("total_customers", 0),
        "optimal_k": res["optimal_k"],
        "optimal_silhouette": res["optimal_silhouette"],
        "optimal_wcss": res["optimal_wcss"],
        "optimal_ch": res.get("optimal_ch", 0.0),
        "optimal_dbi": res.get("optimal_dbi", 0.0),
        "stability_ari": res.get("stability_ari"),
        "elbow_curve": res["elbow_curve"],
        "segments": res["segments"],
        "scatter_sample": res["scatter_sample"],
        "states": res["states"],
    }


def _filter_customers_df(
    seg_df: pd.DataFrame,
    segment: str = "ALL",
    min_recency: float | None = None,
    max_recency: float | None = None,
    min_monetary: float | None = None,
    state: str = "ALL",
    search: str | None = None,
) -> pd.DataFrame:
    """Áp dụng kết hợp cả 6 bộ lọc lên bảng khách hàng đã phân cụm."""
    sub = seg_df
    if segment and segment != "ALL":
        sub = sub[sub["segment_name"] == segment]
    if min_recency is not None and min_recency > 0:
        sub = sub[sub["recency"] >= float(min_recency)]
    if max_recency is not None and max_recency >= 0:
        sub = sub[sub["recency"] <= float(max_recency)]
    if min_monetary is not None and min_monetary > 0:
        sub = sub[sub["monetary"] >= float(min_monetary)]
    st_clean = (state or "ALL").strip().upper()
    if st_clean != "ALL":
        sub = sub[sub["state"] == st_clean]
    if search and search.strip():
        q = search.strip().lower()
        sub = sub[sub["customer_unique_id"].astype(str).str.lower().str.contains(q, regex=False)]
    return sub


def query_segmented_customers(
    segment: str = "ALL",
    min_recency: float | None = None,
    max_recency: float | None = None,
    min_monetary: float | None = None,
    state: str = "ALL",
    search: str | None = None,
    sort_by: str = "monetary_desc",
    page: int = 1,
    page_size: int = 8,
) -> dict[str, Any]:
    """Lọc, sắp xếp và phân trang danh sách khách hàng phục vụ tra cứu và chiến dịch."""
    res = _compute_dataset_segmentation()
    if not res["eligible"]:
        return {
            "eligible": False,
            "matched_count": 0,
            "matched_pct": 0.0,
            "total_customers": 0,
            "page": 1,
            "total_pages": 1,
            "items": [],
        }

    seg_df: pd.DataFrame = res["seg_df"]
    total_all = int(len(seg_df))
    filtered = _filter_customers_df(
        seg_df,
        segment=segment,
        min_recency=min_recency,
        max_recency=max_recency,
        min_monetary=min_monetary,
        state=state,
        search=search,
    )

    sort_map = {
        "monetary_desc": ("monetary", False),
        "monetary_asc": ("monetary", True),
        "recency_desc": ("recency", False),
        "recency_asc": ("recency", True),
        "frequency_desc": ("frequency", False),
        "frequency_asc": ("frequency", True),
    }
    sort_col, asc = sort_map.get(sort_by, ("monetary", False))
    filtered = filtered.sort_values([sort_col, "customer_unique_id"], ascending=[asc, True])

    matched_count = int(len(filtered))
    matched_pct = round(matched_count * 100.0 / total_all, 2) if total_all else 0.0

    size = max(1, min(50, int(page_size)))
    total_pages = max(1, (matched_count + size - 1) // size)
    cur_page = max(1, min(int(page), total_pages))
    start_idx = (cur_page - 1) * size
    page_slice = filtered.iloc[start_idx : start_idx + size]

    items: list[dict[str, Any]] = []
    for _, r in page_slice.iterrows():
        rev = r.get("avg_review")
        items.append(
            {
                "customer_unique_id": str(r["customer_unique_id"]),
                "segment_name": str(r["segment_name"]),
                "short_name": _short_segment_label(str(r["segment_name"])),
                "recency": round(float(r["recency"]), 1),
                "frequency": int(r["frequency"]),
                "monetary": round(float(r["monetary"]), 2),
                "avg_review": round(float(rev), 2) if pd.notna(rev) else None,
                "state": str(r.get("state", "KHAC") or "KHAC"),
            }
        )

    return {
        "eligible": True,
        "currency": res["currency"],
        "available_signals": res["available_signals"],
        "matched_count": matched_count,
        "matched_pct": matched_pct,
        "total_customers": total_all,
        "page": cur_page,
        "page_size": size,
        "total_pages": total_pages,
        "items": items,
    }


def get_customer_detail(customer_id: str) -> dict[str, Any]:
    """Lấy hồ sơ chi tiết 1 khách hàng, đối chiếu với trung bình cụm và lịch sử đơn gần nhất."""
    res = _compute_dataset_segmentation()
    if not res["eligible"]:
        raise ValueError("Chưa có dữ liệu phân khúc hợp lệ.")

    seg_df: pd.DataFrame = res["seg_df"]
    matched = seg_df[seg_df["customer_unique_id"] == customer_id]
    if len(matched) == 0:
        raise KeyError(f"Không tìm thấy khách hàng '{customer_id}'.")

    row = matched.iloc[0]
    seg_name = str(row["segment_name"])
    seg_stats = next((s for s in res["segments"] if s["segment_name"] == seg_name), None)

    r_val = round(float(row["recency"]), 1)
    f_val = int(row["frequency"])
    m_val = round(float(row["monetary"]), 2)
    rev_val = round(float(row["avg_review"]), 2) if pd.notna(row["avg_review"]) else None

    r_mean = seg_stats["recency_mean"] if seg_stats else r_val
    f_mean = seg_stats["frequency_mean"] if seg_stats else f_val
    m_mean = seg_stats["monetary_mean"] if seg_stats else m_val

    m_diff_pct = round((m_val - m_mean) * 100.0 / max(m_mean, 1.0), 1)
    r_diff_pct = round((r_val - r_mean) * 100.0 / max(r_mean, 1.0), 1)

    orders_df, _ = load_orders_data(force_refresh=False)
    cust_orders = (
        orders_df[orders_df["customer_unique_id"] == customer_id]
        .sort_values("order_purchase_timestamp", ascending=False)
        .head(5)
    )

    recent_orders: list[dict[str, Any]] = []
    for _, ord_row in cust_orders.iterrows():
        ord_rev = ord_row.get("review_score")
        recent_orders.append(
            {
                "order_id": str(ord_row["order_id"]),
                "date_vi": pd.Timestamp(ord_row["order_purchase_timestamp"]).strftime("%d/%m/%Y %H:%M"),
                "order_value": round(float(ord_row["order_value"]), 2),
                "freight_value": round(float(ord_row["freight_value"]), 2),
                "review_score": round(float(ord_rev), 1) if pd.notna(ord_rev) else None,
            }
        )

    cust_strategy_title = seg_stats["strategy_title"] if seg_stats else ""
    cust_strategy_text = seg_stats["strategy_text"] if seg_stats else ""
    if seg_name.startswith("2.") and f_val >= 2 and "đơn thứ hai" in cust_strategy_title.lower():
        cust_strategy_title = "Duy trì mua lặp & Chăm sóc nâng hạng VIP"
        cust_strategy_text = (
            f"Khách hàng đã có {f_val} đơn hàng với giá trị chi tiêu cao; ưu tiên gợi ý sản phẩm bổ trợ (Cross-sell), "
            "chăm sóc hậu mãi và ưu đãi hội viên để giữ nhịp quay lại và chuyển hóa lên nhóm Champions."
        )

    return {
        "customer_unique_id": customer_id,
        "segment_name": seg_name,
        "short_name": _short_segment_label(seg_name),
        "tone": seg_stats["tone"] if seg_stats else "blue",
        "state": str(row.get("state", "KHAC") or "KHAC"),
        "currency": res["currency"],
        "available_signals": res["available_signals"],
        "metrics": {
            "recency": r_val,
            "frequency": f_val,
            "monetary": m_val,
            "avg_review": rev_val,
        },
        "cluster_benchmark": {
            "recency_mean": r_mean,
            "frequency_mean": f_mean,
            "monetary_mean": m_mean,
            "m_diff_pct": m_diff_pct,
            "r_diff_pct": r_diff_pct,
        },
        "strategy_title": cust_strategy_title,
        "strategy_text": cust_strategy_text,
        "recent_orders": recent_orders,
    }


def export_segmented_customers_csv(
    segment: str = "ALL",
    min_recency: float | None = None,
    max_recency: float | None = None,
    min_monetary: float | None = None,
    state: str = "ALL",
    search: str | None = None,
    sort_by: str = "monetary_desc",
) -> bytes:
    """Xuất toàn bộ danh sách khách hàng thỏa bộ lọc (kèm thông tin điều kiện lọc & ngày chốt)."""
    res = _compute_dataset_segmentation()
    buf = io.StringIO()
    writer = csv.writer(buf)

    db_meta = res.get("db_meta", {})
    currency = res.get("currency", "BRL")
    writer.writerow(["DANH SACH KHACH HANG PHAN KHU RFM & K-MEANS"])
    writer.writerow(safe_csv_row(["Nguon du lieu", db_meta.get("source_name", "")]))
    writer.writerow(safe_csv_row(["Ngay chot du lieu", db_meta.get("cutoff_date_vi", "")]))
    writer.writerow(
        safe_csv_row(
            [
                "Dieu kien loc",
                f"Nhom={segment} | Recency=[{min_recency or 0}..{max_recency if max_recency is not None else 'max'}] | Monetary>={min_monetary or 0} | Khu vuc={state} | Tim={search or ''}",
            ]
        )
    )
    writer.writerow([])

    if not res["eligible"]:
        writer.writerow(["Trang thai", res.get("reason", "Chua du dieu kien phan cum")])
        return buf.getvalue().encode("utf-8-sig")

    filtered = _filter_customers_df(
        res["seg_df"],
        segment=segment,
        min_recency=min_recency,
        max_recency=max_recency,
        min_monetary=min_monetary,
        state=state,
        search=search,
    )
    sort_map = {
        "monetary_desc": ("monetary", False),
        "monetary_asc": ("monetary", True),
        "recency_desc": ("recency", False),
        "recency_asc": ("recency", True),
        "frequency_desc": ("frequency", False),
        "frequency_asc": ("frequency", True),
    }
    sort_col, asc = sort_map.get(sort_by, ("monetary", False))
    filtered = filtered.sort_values([sort_col, "customer_unique_id"], ascending=[asc, True])

    writer.writerow(
        [
            "customer_unique_id",
            "segment_name",
            "recency_days",
            "frequency",
            f"monetary_{currency}",
            "avg_review",
            "state",
        ]
    )
    for _, r in filtered.iterrows():
        rev = r.get("avg_review")
        writer.writerow(
            safe_csv_row(
                [
                    r["customer_unique_id"],
                    r["segment_name"],
                    round(float(r["recency"]), 1),
                    int(r["frequency"]),
                    round(float(r["monetary"]), 2),
                    round(float(rev), 2) if pd.notna(rev) else "",
                    r.get("state", "KHAC"),
                ]
            )
        )

    return buf.getvalue().encode("utf-8-sig")
