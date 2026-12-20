"""Quản lý kết nối CSDL PostgreSQL 17 (datn_olist) và nguồn dữ liệu đang kích hoạt cho toàn Dashboard."""

from __future__ import annotations

import os
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import pandas as pd
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

from backend.session_ctx import generate_dataset_id, get_session_id

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"

_CACHE_LOCK = threading.Lock()
_OLIST_ORDERS: pd.DataFrame | None = None
_OLIST_META: dict[str, Any] = {}

_SESSION_SOURCES: dict[str, dict[str, Any]] = {}
_MAX_CUSTOM_SESSIONS = 6
_SESSION_TTL_SECONDS = 1800.0


def _purge_expired_custom_sessions_locked(now_ts: float) -> None:
    """Dọn các phiên dữ liệu CSV không hoạt động quá hạn TTL (gọi trong _CACHE_LOCK)."""
    expired = [
        sid
        for sid, rec in _SESSION_SOURCES.items()
        if (now_ts - float(rec.get("last_access", 0.0))) > _SESSION_TTL_SECONDS
    ]
    for sid in expired:
        del _SESSION_SOURCES[sid]


def _load_dotenv_if_present() -> None:
    """Nạp biến môi trường từ tệp .env cục bộ nếu tồn tại (không ghi đè biến đã có sẵn)."""
    env_path = BASE_DIR / ".env"
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            key = k.strip()
            val = v.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


def _get_pg_config() -> dict[str, str]:
    """Lấy thông số kết nối PostgreSQL từ biến môi trường hoặc tệp .env cục bộ."""
    _load_dotenv_if_present()
    return {
        "host": os.environ.get("PGHOST", "localhost"),
        "port": os.environ.get("PGPORT", "5432"),
        "database": os.environ.get("PGDATABASE", "datn_olist"),
        "user": os.environ.get("PGUSER", "postgres"),
        "password": os.environ.get("PGPASSWORD", ""),
    }


def get_engine() -> Engine:
    """Khởi tạo SQLAlchemy Engine kết nối tới PostgreSQL 17."""
    cfg = _get_pg_config()
    url = (
        f"postgresql+psycopg2://{cfg['user']}:{cfg['password']}"
        f"@{cfg['host']}:{cfg['port']}/{cfg['database']}"
    )
    return create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 5})


_SQL_DELIVERED_ORDERS = """
WITH cutoff AS (
    SELECT MAX(order_purchase_timestamp) AS max_ts
    FROM orders
    WHERE order_status = 'delivered'
      AND order_purchase_timestamp IS NOT NULL
),
item_agg AS (
    SELECT
        order_id,
        COALESCE(SUM(price), 0.0)::double precision AS price,
        COALESCE(SUM(freight_value), 0.0)::double precision AS freight_value,
        COUNT(*)::int AS n_items
    FROM order_items
    GROUP BY order_id
),
pay_agg AS (
    SELECT
        order_id,
        COALESCE(MAX(payment_installments), 1)::double precision AS max_installments,
        COALESCE(SUM(payment_value), 0.0)::double precision AS payment_value
    FROM order_payments
    GROUP BY order_id
),
rev_agg AS (
    SELECT
        r.order_id,
        AVG(r.review_score)::double precision AS review_score
    FROM order_reviews r
    GROUP BY r.order_id
),
rev_first AS (
    SELECT DISTINCT ON (r.order_id)
        r.order_id,
        CASE
            WHEN r.review_answer_timestamp IS NOT NULL
             AND r.review_answer_timestamp <= c.max_ts
            THEN r.review_score::double precision
        END AS review_score_at_cutoff
    FROM order_reviews r
    CROSS JOIN cutoff c
    ORDER BY r.order_id, r.ctid
)
SELECT
    o.order_id,
    c.customer_unique_id,
    c.customer_state,
    o.order_purchase_timestamp,
    o.order_delivered_customer_date AS order_delivered_timestamp,
    COALESCE(i.price, 0.0) AS price,
    COALESCE(i.freight_value, 0.0) AS freight_value,
    COALESCE(i.n_items, 0) AS n_items,
    COALESCE(p.max_installments, 0.0) AS max_installments,
    COALESCE(p.payment_value, 0.0) AS payment_value,
    r.review_score,
    rf.review_score_at_cutoff
FROM orders o
JOIN customers c ON o.customer_id = c.customer_id
LEFT JOIN item_agg i ON o.order_id = i.order_id
LEFT JOIN pay_agg p ON o.order_id = p.order_id
LEFT JOIN rev_agg r ON o.order_id = r.order_id
LEFT JOIN rev_first rf ON o.order_id = rf.order_id
WHERE o.order_status = 'delivered'
  AND o.order_purchase_timestamp IS NOT NULL
"""


def _load_from_postgresql() -> pd.DataFrame:
    """Nạp toàn bộ đơn hàng giao thành công trực tiếp từ PostgreSQL 17."""
    engine = get_engine()
    try:
        with engine.connect() as conn:
            df = pd.read_sql_query(text(_SQL_DELIVERED_ORDERS), conn)
    finally:
        engine.dispose()
    return df


def _load_from_csv_fallback() -> pd.DataFrame:
    """Dự phòng nạp từ tập Olist CSV trong thư mục data/ nếu PostgreSQL không sẵn sàng."""
    prejoined = DATA_DIR / "olist_delivered_orders.csv.gz"
    if prejoined.exists():
        return pd.read_csv(prejoined)
    orders = pd.read_csv(DATA_DIR / "olist_orders_dataset.csv")
    customers = pd.read_csv(DATA_DIR / "olist_customers_dataset.csv")
    items = pd.read_csv(DATA_DIR / "olist_order_items_dataset.csv")
    payments = pd.read_csv(DATA_DIR / "olist_order_payments_dataset.csv")
    reviews = pd.read_csv(DATA_DIR / "olist_order_reviews_dataset.csv")

    delivered = orders.loc[
        orders["order_status"] == "delivered",
        ["order_id", "customer_id", "order_purchase_timestamp", "order_delivered_customer_date"],
    ].copy()
    delivered = delivered.dropna(subset=["order_purchase_timestamp"])
    delivered = delivered.rename(columns={"order_delivered_customer_date": "order_delivered_timestamp"})
    max_ts = pd.to_datetime(delivered["order_purchase_timestamp"], errors="coerce").max()
    delivered = delivered.merge(
        customers[["customer_id", "customer_unique_id", "customer_state"]],
        on="customer_id",
        how="inner",
    )

    item_agg = items.groupby("order_id", as_index=False).agg(
        price=("price", "sum"),
        freight_value=("freight_value", "sum"),
        n_items=("order_item_id", "count"),
    )
    pay_agg = payments.groupby("order_id", as_index=False).agg(
        max_installments=("payment_installments", "max"),
        payment_value=("payment_value", "sum"),
    )
    rev_agg = reviews.groupby("order_id", as_index=False).agg(
        review_score=("review_score", "mean"),
    )
    rev_first = reviews.drop_duplicates(subset="order_id", keep="first")[
        ["order_id", "review_score", "review_answer_timestamp"]
    ].copy()
    rev_ans = pd.to_datetime(rev_first["review_answer_timestamp"], errors="coerce")
    rev_first["review_score_at_cutoff"] = rev_first["review_score"].where(
        rev_ans.notna() & (rev_ans <= max_ts)
    )
    rev_agg = rev_agg.merge(
        rev_first[["order_id", "review_score_at_cutoff"]], on="order_id", how="left"
    )

    df = (
        delivered.merge(item_agg, on="order_id", how="left")
        .merge(pay_agg, on="order_id", how="left")
        .merge(rev_agg, on="order_id", how="left")
    )
    df["price"] = df["price"].fillna(0.0)
    df["freight_value"] = df["freight_value"].fillna(0.0)
    df["n_items"] = df["n_items"].fillna(0).astype(int)
    df["max_installments"] = df["max_installments"].fillna(0.0)
    df["payment_value"] = df["payment_value"].fillna(0.0)
    return df[
        [
            "order_id",
            "customer_unique_id",
            "customer_state",
            "order_purchase_timestamp",
            "order_delivered_timestamp",
            "price",
            "freight_value",
            "n_items",
            "max_installments",
            "payment_value",
            "review_score",
            "review_score_at_cutoff",
        ]
    ]


def normalize_orders_df(df: pd.DataFrame) -> pd.DataFrame:
    """Chuẩn hóa kiểu dữ liệu và tính các cột dẫn xuất phục vụ toàn hệ thống."""
    out = df.copy()
    out["order_id"] = out["order_id"].astype(str).str.strip()
    out["customer_unique_id"] = out["customer_unique_id"].astype(str).str.strip()
    out["order_purchase_timestamp"] = pd.to_datetime(
        out["order_purchase_timestamp"], errors="coerce"
    )
    out = out.dropna(subset=["order_purchase_timestamp", "customer_unique_id"])
    out = out[(out["order_id"] != "") & (out["customer_unique_id"] != "")]
    out = out.drop_duplicates(subset=["order_id"]).copy()

    for col in ["price", "freight_value", "payment_value", "max_installments"]:
        if col not in out.columns:
            out[col] = 0.0
        out[col] = pd.to_numeric(out[col], errors="coerce").fillna(0.0)

    if "n_items" not in out.columns:
        out["n_items"] = 1
    out["n_items"] = pd.to_numeric(out["n_items"], errors="coerce").fillna(1).astype(int)

    if "review_score" not in out.columns:
        out["review_score"] = float("nan")
    out["review_score"] = pd.to_numeric(out["review_score"], errors="coerce")
    if "review_score_at_cutoff" in out.columns:
        out["review_score_at_cutoff"] = pd.to_numeric(out["review_score_at_cutoff"], errors="coerce")
    if "order_delivered_timestamp" in out.columns:
        out["order_delivered_timestamp"] = pd.to_datetime(out["order_delivered_timestamp"], errors="coerce")

    if "customer_state" not in out.columns:
        out["customer_state"] = "KHAC"
    out["customer_state"] = (
        out["customer_state"].fillna("KHAC").astype(str).str.strip().str.upper()
    )
    out.loc[out["customer_state"] == "", "customer_state"] = "KHAC"

    # Giá trị đơn hàng chuẩn (ưu tiên payment_value nếu > 0, dự phòng price + freight_value)
    calc_total = out["price"] + out["freight_value"]
    out["order_value"] = out["payment_value"].where(out["payment_value"] > 0, calc_total)

    # Tỷ lệ phí ship trên tổng giá trị đơn hàng (đồng nhất công thức Notebook 03)
    out["freight_ratio"] = 0.0
    pos_total = calc_total > 0
    out.loc[pos_total, "freight_ratio"] = (
        out.loc[pos_total, "freight_value"] / calc_total.loc[pos_total]
    )
    return out.sort_values(
        ["customer_unique_id", "order_purchase_timestamp", "order_id"]
    ).reset_index(drop=True)


def _compute_olist_summary_stats(df: pd.DataFrame) -> dict[str, Any]:
    """Tính nhanh bộ tóm tắt Olist để Trang 2 luôn hiển thị số liệu chuẩn xác."""
    unique_cust = int(df["customer_unique_id"].nunique())
    orders_per_cust = df.groupby("customer_unique_id")["order_id"].count()
    repeat_cust = int((orders_per_cust >= 2).sum())
    repeat_rate = round(repeat_cust * 100.0 / unique_cust, 2) if unique_cust else 0.0
    max_ts = df["order_purchase_timestamp"].max()
    min_ts = df["order_purchase_timestamp"].min()
    return {
        "total_orders": int(len(df)),
        "unique_customers": unique_cust,
        "repeat_customers": repeat_cust,
        "repeat_rate_pct": repeat_rate,
        "min_date_vi": min_ts.strftime("%d/%m/%Y"),
        "max_date_vi": max_ts.strftime("%d/%m/%Y"),
        "cutoff_date": max_ts.strftime("%Y-%m-%d"),
        "cutoff_date_vi": max_ts.strftime("%d/%m/%Y"),
    }


def _ensure_olist_loaded(force_refresh: bool = False) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Nạp hoặc lấy bộ dữ liệu gốc Olist từ bộ nhớ đệm (thread-safe trong lock)."""
    global _OLIST_ORDERS, _OLIST_META

    if _OLIST_ORDERS is not None and not force_refresh:
        return _OLIST_ORDERS, dict(_OLIST_META)

    t0 = time.perf_counter()
    source_engine = "PostgreSQL 17 (datn_olist)"
    source_status = "Live DB"
    fallback_reason = None

    try:
        raw_df = _load_from_postgresql()
    except Exception as exc:
        source_engine = "CSV Olist (Dự phòng)"
        source_status = "CSV Fallback"
        fallback_reason = str(exc)
        raw_df = _load_from_csv_fallback()

    df = normalize_orders_df(raw_df)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    summary = _compute_olist_summary_stats(df)

    meta: dict[str, Any] = {
        "dataset_id": "olist_baseline",
        "source_mode": "olist",
        "source_name": "Dữ liệu gốc Olist",
        "source_engine": source_engine,
        "source_status": source_status,
        "latency_ms": elapsed_ms,
        "synced_at": datetime.now().strftime("%H:%M:%S %d/%m/%Y"),
        "total_rows": int(len(df)),
        "currency": "BRL",
        "window_override": None,
        "cutoff_date": summary["cutoff_date"],
        "cutoff_date_vi": summary["cutoff_date_vi"],
        "valid_statuses": ["delivered"],
        "available_signals": {
            "state": True,
            "freight": True,
            "review": True,
            "installments": True,
        },
        "olist_summary": summary,
        "fallback_reason": fallback_reason,
    }

    _OLIST_ORDERS = df
    _OLIST_META = meta
    return df, dict(meta)


def load_orders_data(force_refresh: bool = False) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Trả về bộ dữ liệu ĐANG KÍCH HOẠT riêng cho phiên hiện tại (Olist mặc định hoặc CSV của chính phiên đó)."""
    sid = get_session_id()
    now_ts = time.time()
    with _CACHE_LOCK:
        _purge_expired_custom_sessions_locked(now_ts)
        rec = _SESSION_SOURCES.get(sid)
        is_custom = rec is not None and rec.get("mode") == "custom_csv" and rec.get("orders") is not None
        olist_df, olist_meta = _ensure_olist_loaded(
            force_refresh=force_refresh and not is_custom
        )
        if is_custom and rec is not None:
            rec["last_access"] = now_ts
            meta = dict(rec["meta"])
            meta["olist_summary"] = olist_meta["olist_summary"]
            if force_refresh:
                meta["synced_at"] = datetime.now().strftime("%H:%M:%S %d/%m/%Y")
                rec["meta"]["synced_at"] = meta["synced_at"]
            return rec["orders"], meta
        return olist_df, olist_meta


def activate_custom_dataset(
    clean_df: pd.DataFrame, custom_meta: dict[str, Any]
) -> dict[str, Any]:
    """Kích hoạt tệp CSV cửa hàng cô lập riêng cho phiên hiện tại kèm mã dataset_id duy nhất."""
    sid = get_session_id()
    now_ts = time.time()
    with _CACHE_LOCK:
        _purge_expired_custom_sessions_locked(now_ts)
        _, olist_meta = _ensure_olist_loaded(force_refresh=False)
        if sid not in _SESSION_SOURCES and len(_SESSION_SOURCES) >= _MAX_CUSTOM_SESSIONS:
            oldest_sid = min(
                _SESSION_SOURCES,
                key=lambda k: float(_SESSION_SOURCES[k].get("last_access", 0.0)),
            )
            del _SESSION_SOURCES[oldest_sid]
        meta = dict(custom_meta)
        meta["dataset_id"] = generate_dataset_id()
        meta["client_session_id"] = sid
        meta["source_mode"] = "custom_csv"
        meta["olist_summary"] = olist_meta["olist_summary"]
        meta["synced_at"] = datetime.now().strftime("%H:%M:%S %d/%m/%Y")
        _SESSION_SOURCES[sid] = {
            "mode": "custom_csv",
            "orders": clean_df,
            "meta": meta,
            "last_access": now_ts,
        }
        return dict(meta)


def reset_to_olist(force_refresh: bool = False) -> dict[str, Any]:
    """Khôi phục nguồn dữ liệu của RIÊNG phiên hiện tại về tập chuẩn Olist (không ảnh hưởng phiên khác)."""
    sid = get_session_id()
    with _CACHE_LOCK:
        _SESSION_SOURCES.pop(sid, None)
        _, olist_meta = _ensure_olist_loaded(force_refresh=force_refresh)
        return dict(olist_meta)


def get_olist_baseline_info() -> dict[str, Any]:
    """Lấy tóm tắt tập gốc Olist để luôn hiển thị đối chiếu trên Trang 2."""
    with _CACHE_LOCK:
        _, olist_meta = _ensure_olist_loaded(force_refresh=False)
        return dict(olist_meta)


def resolve_analysis_cutoff_ts(
    orders_df: pd.DataFrame, db_meta: dict[str, Any] | None = None
) -> pd.Timestamp:
    """Xác định mốc thời gian chốt phân tích thống nhất cho toàn hệ thống.

    - Với Olist gốc: dùng đúng max(order_purchase_timestamp) (29/08/2018) khớp 100% Notebook 01.
    - Với CSV cửa hàng: tôn trọng ngày chốt phân tích cutoff_date (23:59:59) nếu >= max_ts
      để không tự động lùi mốc về ngày phát sinh đơn hợp lệ cuối cùng.
    """
    max_ts = pd.to_datetime(orders_df["order_purchase_timestamp"], errors="coerce").max()
    if db_meta and db_meta.get("source_mode") == "custom_csv":
        raw_cut = str(db_meta.get("cutoff_date") or "").strip()
        if raw_cut:
            cut_dt = pd.to_datetime(raw_cut, errors="coerce")
            if pd.notna(cut_dt):
                cut_end = cut_dt + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)
                if pd.isna(max_ts) or cut_end >= max_ts:
                    return cut_end
    return max_ts


_SQL_CUSTOMER_ML_EXTRAS = """
WITH cutoff AS (
    SELECT MAX(order_purchase_timestamp) AS max_ts
    FROM orders
    WHERE order_status = 'delivered'
      AND order_purchase_timestamp IS NOT NULL
),
order_cat AS (
    SELECT
        oi.order_id,
        (ARRAY_AGG(p.product_category_name ORDER BY oi.order_item_id ASC)
            FILTER (WHERE p.product_category_name IS NOT NULL))[1] AS category
    FROM order_items oi
    LEFT JOIN products p ON oi.product_id = p.product_id
    GROUP BY oi.order_id
)
SELECT
    o.order_id,
    o.order_purchase_timestamp,
    EXTRACT(EPOCH FROM (o.order_delivered_customer_date - o.order_purchase_timestamp)) / 86400.0 AS delivery_days,
    oc.category
FROM orders o
CROSS JOIN cutoff ct
JOIN customers c ON o.customer_id = c.customer_id
LEFT JOIN order_cat oc ON o.order_id = oc.order_id
WHERE c.customer_unique_id = :cid
  AND o.order_status = 'delivered'
  AND o.order_delivered_customer_date IS NOT NULL
  AND o.order_delivered_customer_date <= ct.max_ts
ORDER BY o.order_purchase_timestamp ASC, o.order_id ASC
"""

_SQL_ALL_CUSTOMERS_ML_EXTRAS = """
WITH cutoff AS (
    SELECT MAX(order_purchase_timestamp) AS max_ts
    FROM orders
    WHERE order_status = 'delivered'
      AND order_purchase_timestamp IS NOT NULL
),
order_cat AS (
    SELECT
        oi.order_id,
        (ARRAY_AGG(p.product_category_name ORDER BY oi.order_item_id ASC)
            FILTER (WHERE p.product_category_name IS NOT NULL))[1] AS category
    FROM order_items oi
    LEFT JOIN products p ON oi.product_id = p.product_id
    GROUP BY oi.order_id
),
valid_orders AS (
    SELECT
        o.order_id,
        c.customer_unique_id,
        o.order_purchase_timestamp,
        EXTRACT(EPOCH FROM (o.order_delivered_customer_date - o.order_purchase_timestamp)) / 86400.0 AS delivery_days,
        oc.category
    FROM orders o
    CROSS JOIN cutoff ct
    JOIN customers c ON o.customer_id = c.customer_id
    LEFT JOIN order_cat oc ON o.order_id = oc.order_id
    WHERE o.order_status = 'delivered'
      AND o.order_delivered_customer_date IS NOT NULL
      AND o.order_delivered_customer_date <= ct.max_ts
)
SELECT
    customer_unique_id,
    AVG(delivery_days) AS avg_delivery_days,
    COUNT(DISTINCT category) AS n_categories,
    (ARRAY_AGG(category ORDER BY order_purchase_timestamp DESC, order_id DESC)
        FILTER (WHERE category IS NOT NULL))[1] AS category
FROM valid_orders
GROUP BY customer_unique_id
"""

_ALL_EXTRAS_DF_CACHE: dict[str, Any] = {"df": None}
_CSV_EXTRAS_CACHE: dict[str, Any] = {"loaded": False, "map": {}}


def fetch_all_customers_ml_extras_df() -> pd.DataFrame:
    """Truy vấn hàng loạt (1 câu SQL) ngành hàng, số ngành và ngày giao cho toàn bộ 93.358 khách Olist."""
    if _ALL_EXTRAS_DF_CACHE["df"] is not None:
        return _ALL_EXTRAS_DF_CACHE["df"]
    try:
        engine = get_engine()
        try:
            df_ex = pd.read_sql(text(_SQL_ALL_CUSTOMERS_ML_EXTRAS), engine)
        finally:
            engine.dispose()
        _ALL_EXTRAS_DF_CACHE["df"] = df_ex
        return df_ex
    except Exception:
        fmap = _load_csv_extras_fallback_map()
        if not fmap:
            return pd.DataFrame(columns=["customer_unique_id", "avg_delivery_days", "n_categories", "category"])
        df_ex = pd.DataFrame([{"customer_unique_id": k, **v} for k, v in fmap.items()])
        _ALL_EXTRAS_DF_CACHE["df"] = df_ex
        return df_ex


def _load_csv_extras_fallback_map() -> dict[str, dict[str, Any]]:
    """Chỉ nạp dự phòng ánh xạ ngành hàng & thời gian giao từ CSV Olist khi PostgreSQL không khả dụng."""
    if _CSV_EXTRAS_CACHE["loaded"]:
        return _CSV_EXTRAS_CACHE["map"]

    pre_ex = DATA_DIR / "olist_customer_extras.csv.gz"
    if pre_ex.exists():
        df_ex = pd.read_csv(pre_ex)
        out_map: dict[str, dict[str, Any]] = {}
        for row in df_ex.itertuples(index=False):
            c_val = getattr(row, "category")
            d_val = getattr(row, "avg_delivery_days")
            out_map[str(getattr(row, "customer_unique_id"))] = {
                "category": str(c_val) if pd.notna(c_val) else None,
                "n_categories": int(getattr(row, "n_categories")),
                "avg_delivery_days": float(d_val) if pd.notna(d_val) else None,
            }
        _CSV_EXTRAS_CACHE["loaded"] = True
        _CSV_EXTRAS_CACHE["map"] = out_map
        return out_map

    orders = pd.read_csv(
        DATA_DIR / "olist_orders_dataset.csv",
        usecols=["order_id", "customer_id", "order_status", "order_purchase_timestamp", "order_delivered_customer_date"],
    )
    orders = orders[orders["order_status"] == "delivered"].copy()
    ts_p_all = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    ts_d_all = pd.to_datetime(orders["order_delivered_customer_date"], errors="coerce")
    max_p_ts = ts_p_all.max()
    orders = orders[ts_d_all.notna() & (ts_d_all <= max_p_ts)].copy()
    customers = pd.read_csv(
        DATA_DIR / "olist_customers_dataset.csv",
        usecols=["customer_id", "customer_unique_id"],
    )
    items = pd.read_csv(
        DATA_DIR / "olist_order_items_dataset.csv",
        usecols=["order_id", "order_item_id", "product_id"],
    )
    products = pd.read_csv(
        DATA_DIR / "olist_products_dataset.csv",
        usecols=["product_id", "product_category_name"],
    )

    order_cat = (
        items.sort_values(["order_id", "order_item_id"])
        .merge(products, on="product_id", how="left")
        .groupby("order_id", as_index=False)
        .agg(category=("product_category_name", "first"))
    )
    merged = (
        orders.merge(customers, on="customer_id", how="inner")
        .merge(order_cat, on="order_id", how="left")
    )
    ts_p = pd.to_datetime(merged["order_purchase_timestamp"], errors="coerce")
    ts_d = pd.to_datetime(merged["order_delivered_customer_date"], errors="coerce")
    merged["delivery_days"] = (ts_d - ts_p).dt.total_seconds() / 86400.0
    merged = merged.sort_values(["order_purchase_timestamp", "order_id"])

    agg_ex = merged.groupby("customer_unique_id").agg(
        avg_delivery_days=("delivery_days", "mean"),
        n_categories=("category", "nunique"),
        category=("category", "last"),
    )

    out_map: dict[str, dict[str, Any]] = {}
    for cid, row in agg_ex.iterrows():
        d_val = row["avg_delivery_days"]
        c_val = row["category"]
        out_map[str(cid)] = {
            "category": str(c_val) if pd.notna(c_val) else None,
            "n_categories": int(row["n_categories"]),
            "avg_delivery_days": float(d_val) if pd.notna(d_val) else None,
        }

    _CSV_EXTRAS_CACHE["loaded"] = True
    _CSV_EXTRAS_CACHE["map"] = out_map
    return out_map


def fetch_customer_real_ml_extras(customer_id: str) -> dict[str, Any]:
    """Truy vấn ngành hàng thực, số ngành hàng và thời gian giao hàng thực của 1 khách Olist từ PostgreSQL."""
    cid = str(customer_id or "").strip()
    if not cid:
        return {"category": None, "n_categories": 0, "avg_delivery_days": None}

    try:
        engine = get_engine()
        try:
            with engine.connect() as conn:
                rows = conn.execute(text(_SQL_CUSTOMER_ML_EXTRAS), {"cid": cid}).fetchall()
        finally:
            engine.dispose()

        if not rows:
            return {"category": None, "n_categories": 0, "avg_delivery_days": None}

        deliv_vals: list[float] = []
        cats_seen: set[str] = set()
        last_cat: str | None = None
        for _oid, _ts, d_days, cat in rows:
            if d_days is not None and pd.notna(d_days):
                deliv_vals.append(float(d_days))
            if cat is not None and str(cat).strip():
                c_str = str(cat).strip()
                cats_seen.add(c_str)
                last_cat = c_str

        avg_deliv = sum(deliv_vals) / len(deliv_vals) if deliv_vals else None
        return {
            "category": last_cat,
            "n_categories": len(cats_seen),
            "avg_delivery_days": round(avg_deliv, 2) if avg_deliv is not None else None,
        }
    except Exception:
        fallback_map = _load_csv_extras_fallback_map()
        return dict(fallback_map.get(cid, {"category": None, "n_categories": 0, "avg_delivery_days": None}))
