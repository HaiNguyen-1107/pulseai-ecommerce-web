"""Định nghĩa các đường dẫn REST API FastAPI phục vụ giao diện Frontend (Trang 1 - Trang 5)."""

from __future__ import annotations

import re
import threading
from collections import OrderedDict
from typing import Any

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from backend.analytics import (
    build_overview_payload,
    build_overview_trend_only,
    export_overview_csv,
    export_overview_excel,
    get_overview_meta,
)
from backend.data_processor import (
    activate_staged_csv,
    generate_sample_csv_bytes,
    get_pipeline_overview_state,
    run_staged_audit,
    stage_uploaded_csv,
)
from backend.db import load_orders_data, reset_to_olist
from backend.session_ctx import get_session_id
from backend.model_trainer import (
    apply_trained_to_predict,
    export_models_comparison_csv,
    get_confusion_matrix_detail,
    get_models_overview,
    reset_models_to_olist_baseline,
    run_training_pipeline,
)
from backend.segmentation import (
    export_segmented_customers_csv,
    get_customer_detail,
    get_segments_overview,
    query_segmented_customers,
)
from backend.prediction_shap import (
    DomainMismatchError,
    explain_customer_by_id,
    export_priority_queue_csv,
    get_predict_overview,
    query_priority_queue,
    simulate_what_if,
)

router = APIRouter(prefix="/api", tags=["analytics"])

_CACHE_LOCK = threading.Lock()
_OVERVIEW_CACHE: OrderedDict[tuple[Any, ...], dict[str, Any]] = OrderedDict()
_OVERVIEW_META_CACHE: OrderedDict[tuple[Any, ...], dict[str, Any]] = OrderedDict()
_OVERVIEW_TREND_CACHE: OrderedDict[tuple[Any, ...], dict[str, Any]] = OrderedDict()
_MAX_OVERVIEW_CACHE = 48


def _overview_scope_key(meta: dict[str, Any]) -> tuple[Any, ...]:
    source_mode = str(meta.get("source_mode", "olist"))
    scope_id = get_session_id() if source_mode == "custom_csv" else "olist"
    return (
        scope_id,
        source_mode,
        str(meta.get("source_name", "")),
        int(meta.get("total_rows", 0) or 0),
        str(meta.get("synced_at", "")),
    )


def _lru_get(store: OrderedDict[tuple[Any, ...], dict[str, Any]], key: tuple[Any, ...]) -> dict[str, Any] | None:
    with _CACHE_LOCK:
        val = store.get(key)
        if val is not None:
            store.move_to_end(key)
        return val


def _lru_set(
    store: OrderedDict[tuple[Any, ...], dict[str, Any]],
    key: tuple[Any, ...],
    val: dict[str, Any],
    max_items: int = _MAX_OVERVIEW_CACHE,
) -> None:
    with _CACHE_LOCK:
        store[key] = val
        store.move_to_end(key)
        while len(store) > max_items:
            store.popitem(last=False)


def clear_overview_cache(session_only: bool = False) -> None:
    """Xóa bộ nhớ đệm Trang 1 (toàn bộ hoặc chỉ của phiên hiện tại)."""
    sid = get_session_id()
    with _CACHE_LOCK:
        for store in (_OVERVIEW_CACHE, _OVERVIEW_META_CACHE, _OVERVIEW_TREND_CACHE):
            if not session_only:
                store.clear()
            else:
                for k in [key for key in store if key and key[0] == sid]:
                    store.pop(k, None)


def warm_default_overview_cache() -> None:
    """Tính trước JSON Tổng quan mặc định Olist khi khởi động để lần mở đầu tiên phản hồi tức thì."""
    df, meta = load_orders_data(force_refresh=False)
    scope = _overview_scope_key(meta)
    meta_payload = get_overview_meta(df, meta)
    _lru_set(_OVERVIEW_META_CACHE, scope, meta_payload, max_items=24)

    default_key = (scope, "all", "ALL", "month", None, None)
    ov_payload = build_overview_payload(
        df=df,
        db_meta=meta,
        date_preset="all",
        state="ALL",
        granularity="month",
        start_date=None,
        end_date=None,
    )
    _lru_set(_OVERVIEW_CACHE, default_key, ov_payload)


class AuditRequest(BaseModel):
    session_id: str
    mapping: dict[str, str] = Field(default_factory=dict)
    cutoff_date: str | None = None
    valid_statuses: list[str] | None = None
    window_mode: str = "auto"
    window_days: int | None = None
    currency: str = "VND"
    auto_remap: bool = False
    duplicate_order_mode: str = "dedup"
    strict_review_leakage: bool = True


@router.get("/health")
def health_check() -> dict[str, object]:
    """Kiểm tra tình trạng kết nối CSDL và nguồn dữ liệu đang kích hoạt."""
    df, meta = load_orders_data(force_refresh=False)
    return {
        "status": "ok",
        "rows": int(len(df)),
        "source_mode": meta.get("source_mode", "olist"),
        "source_name": meta.get("source_name"),
        "source_engine": meta.get("source_engine"),
        "source_status": meta.get("source_status"),
        "latency_ms": meta.get("latency_ms"),
        "synced_at": meta.get("synced_at"),
    }


@router.get("/overview/meta")
def overview_meta() -> dict[str, object]:
    """Lấy danh sách bộ lọc (bang, mốc thời gian) và trạng thái nguồn dữ liệu."""
    df, meta = load_orders_data(force_refresh=False)
    key = _overview_scope_key(meta)
    cached = _lru_get(_OVERVIEW_META_CACHE, key)
    if cached is not None:
        return cached
    payload = get_overview_meta(df, meta)
    _lru_set(_OVERVIEW_META_CACHE, key, payload, max_items=24)
    return payload


@router.get("/overview")
def overview_data(
    date_preset: str = Query(default="all", description="Khoảng thời gian chọn sẵn"),
    state: str = Query(default="ALL", description="Mã bang/khu vực khách hàng"),
    granularity: str = Query(default="month", description="Độ chi tiết chuỗi thời gian: month hoặc week"),
    start_date: str | None = Query(default=None, description="Ngày bắt đầu YYYY-MM-DD"),
    end_date: str | None = Query(default=None, description="Ngày kết thúc YYYY-MM-DD"),
) -> dict[str, object]:
    """Trả về toàn bộ chỉ số, chuỗi thời gian và ma trận hành vi cho Trang 1."""
    df, meta = load_orders_data(force_refresh=False)
    gran = "week" if granularity == "week" else "month"
    key = (_overview_scope_key(meta), date_preset, state, gran, start_date, end_date)
    cached = _lru_get(_OVERVIEW_CACHE, key)
    if cached is not None:
        return cached
    payload = build_overview_payload(
        df=df,
        db_meta=meta,
        date_preset=date_preset,
        state=state,
        granularity=gran,
        start_date=start_date,
        end_date=end_date,
    )
    _lru_set(_OVERVIEW_CACHE, key, payload)
    return payload


@router.get("/overview/trend")
def overview_trend_only(
    date_preset: str = Query(default="all"),
    state: str = Query(default="ALL"),
    granularity: str = Query(default="month"),
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
) -> dict[str, object]:
    """Trả về nhanh riêng chuỗi xu hướng đơn hàng theo tháng hoặc theo tuần."""
    df, meta = load_orders_data(force_refresh=False)
    gran = "week" if granularity == "week" else "month"
    key = (_overview_scope_key(meta), date_preset, state, gran, start_date, end_date)
    cached = _lru_get(_OVERVIEW_TREND_CACHE, key)
    if cached is not None:
        return cached
    payload = build_overview_trend_only(
        df=df,
        date_preset=date_preset,
        state=state,
        granularity=gran,
        start_date=start_date,
        end_date=end_date,
    )
    _lru_set(_OVERVIEW_TREND_CACHE, key, payload)
    return payload


@router.post("/refresh")
def refresh_data() -> dict[str, object]:
    """Làm mới bộ nhớ đệm dữ liệu đang kích hoạt."""
    clear_overview_cache(session_only=False)
    df, meta = load_orders_data(force_refresh=True)
    return {
        "status": "refreshed",
        "rows": int(len(df)),
        "db_meta": meta,
    }


@router.get("/overview/export")
def export_overview(
    date_preset: str = Query(default="all"),
    state: str = Query(default="ALL"),
    granularity: str = Query(default="month"),
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    format: str = Query(default="xlsx"),
) -> Response:
    """Tải về báo cáo phân tích Trang 1 (mặc định Excel .xlsx định dạng chuẩn; hỗ trợ ?format=csv)."""
    df, meta = load_orders_data(force_refresh=False)
    gran = "week" if granularity == "week" else "month"
    payload = build_overview_payload(
        df=df,
        db_meta=meta,
        date_preset=date_preset,
        state=state,
        granularity=gran,
        start_date=start_date,
        end_date=end_date,
    )
    raw_tag = (state or "ALL").strip().upper()
    state_tag = re.sub(r"[^A-Z0-9_-]", "", raw_tag) or "ALL"

    if format.strip().lower() == "csv":
        csv_bytes = export_overview_csv(payload)
        filename = f"bao_cao_tong_quan_{state_tag}.csv"
        return Response(
            content=csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    xlsx_bytes = export_overview_excel(payload)
    filename = f"bao_cao_tong_quan_{state_tag}.xlsx"
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ==================== ENDPOINTS TRANG 2: NẠP & CHUẨN HÓA DỮ LIỆU ====================


@router.get("/data/state")
def data_pipeline_state() -> dict[str, Any]:
    """Lấy thông tin nguồn dữ liệu đang chạy và cấu hình chuẩn hóa cho Trang 2."""
    return get_pipeline_overview_state()


@router.get("/data/sample-csv")
def download_sample_csv() -> Response:
    """Cho phép tải tệp CSV mẫu cửa hàng TMĐT Việt Nam để kiểm thử tính năng nạp dữ liệu."""
    csv_bytes = generate_sample_csv_bytes()
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="mau_don_hang_cua_hang.csv"'},
    )


@router.post("/data/upload")
async def upload_store_csv(file: UploadFile = File(...)) -> dict[str, Any]:
    """Nhận tệp CSV tải lên, phân tích cột và trả về kết quả ánh xạ + kiểm toán ban đầu."""
    filename = (file.filename or "du_lieu_cua_hang.csv").strip()
    if not filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Hệ thống hiện chỉ hỗ trợ định dạng tệp .csv.")

    raw_bytes = await file.read()
    if len(raw_bytes) > 100 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Dung lượng tệp vượt quá giới hạn 100 MB.")

    try:
        return stage_uploaded_csv(filename=filename, raw_bytes=raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/data/audit")
def audit_store_csv(req: AuditRequest) -> dict[str, Any]:
    """Chạy kiểm toán lại sau khi người dùng thay đổi ánh xạ cột, ngày chốt hoặc trạng thái."""
    try:
        return run_staged_audit(
            session_id=req.session_id,
            mapping=req.mapping,
            cutoff_date=req.cutoff_date,
            valid_statuses=req.valid_statuses,
            window_mode=req.window_mode,
            window_days=req.window_days,
            currency=req.currency,
            auto_remap=req.auto_remap,
            duplicate_order_mode=req.duplicate_order_mode,
            strict_review_leakage=req.strict_review_leakage,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/data/activate")
def activate_store_csv(req: AuditRequest) -> dict[str, Any]:
    """Chuẩn hóa lần cuối và kích hoạt tệp CSV thành nguồn dữ liệu chính cho toàn Dashboard."""
    try:
        res = activate_staged_csv(
            session_id=req.session_id,
            mapping=req.mapping,
            cutoff_date=req.cutoff_date,
            valid_statuses=req.valid_statuses,
            window_mode=req.window_mode,
            window_days=req.window_days,
            currency=req.currency,
            duplicate_order_mode=req.duplicate_order_mode,
            strict_review_leakage=req.strict_review_leakage,
        )
        clear_overview_cache(session_only=True)
        return res
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/data/reset-olist")
def reset_dataset_to_olist() -> dict[str, Any]:
    """Khôi phục nguồn dữ liệu đang chạy về tập chuẩn Olist (PostgreSQL 17)."""
    clear_overview_cache(session_only=True)
    meta = reset_to_olist(force_refresh=False)
    return {
        "status": "reset",
        "db_meta": meta,
    }


# ==================== ENDPOINTS TRANG 3: PHÂN KHÚC KHÁCH HÀNG RFM & K-MEANS ====================


@router.get("/segments/overview")
def segments_overview() -> dict[str, Any]:
    """Lấy tổng quan 4 cụm RFM, đường cong Elbow/Silhouette và mẫu phân tán Scatter."""
    return get_segments_overview()


@router.get("/segments/customers")
def segments_customers(
    segment: str = Query(default="ALL"),
    min_recency: float | None = Query(default=None),
    max_recency: float | None = Query(default=None),
    min_monetary: float | None = Query(default=None),
    state: str = Query(default="ALL"),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="monetary_desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=8, ge=1, le=50),
) -> dict[str, Any]:
    """Lọc, tìm kiếm và phân trang danh sách khách hàng theo các điều kiện RFM."""
    return query_segmented_customers(
        segment=segment,
        min_recency=min_recency,
        max_recency=max_recency,
        min_monetary=min_monetary,
        state=state,
        search=search,
        sort_by=sort_by,
        page=page,
        page_size=page_size,
    )


@router.get("/segments/customer/{customer_id}")
def segment_customer_detail(customer_id: str) -> dict[str, Any]:
    """Xem hồ sơ chi tiết 1 khách hàng kèm so sánh chuẩn cụm và lịch sử đơn."""
    try:
        return get_customer_detail(customer_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/segments/export")
def export_segments_csv_endpoint(
    segment: str = Query(default="ALL"),
    min_recency: float | None = Query(default=None),
    max_recency: float | None = Query(default=None),
    min_monetary: float | None = Query(default=None),
    state: str = Query(default="ALL"),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="monetary_desc"),
) -> Response:
    """Xuất danh sách mã khách hàng thỏa bộ lọc RFM sang CSV UTF-8-SIG."""
    csv_bytes = export_segmented_customers_csv(
        segment=segment,
        min_recency=min_recency,
        max_recency=max_recency,
        min_monetary=min_monetary,
        state=state,
        search=search,
        sort_by=sort_by,
    )
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="danh_sach_phan_khuc_rfm.csv"'},
    )


# ==================== ENDPOINTS TRANG 4: DỰ BÁO & GIẢI THÍCH AI (SHAP) ====================


class WhatIfRequest(BaseModel):
    features: dict[str, Any] = Field(default_factory=dict)


@router.get("/predict/overview")
def predict_overview(customer_id: str | None = Query(default=None)) -> dict[str, Any]:
    """Lấy tổng quan Global SHAP, Beeswarm, tùy chọn What-If và giải thích khách hàng mặc định."""
    try:
        res = get_predict_overview(preselect_customer_id=customer_id)
        res["requested_customer_missing"] = None
        return res
    except (KeyError, ValueError) as exc:
        fallback = get_predict_overview(preselect_customer_id=None)
        fallback["requested_customer_missing"] = customer_id
        fallback["requested_customer_missing_reason"] = str(exc)
        return fallback


@router.get("/predict/queue")
def predict_queue(
    min_prob_pct: float = Query(default=50.0, ge=0.0, le=100.0),
    search: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=6, ge=1, le=30),
    scope: str = Query(default="test", pattern="^(test|latest)$"),
) -> dict[str, Any]:
    """Lọc danh sách khách hàng ưu tiên theo phạm vi: tập kiểm định lịch sử (20%) hoặc toàn bộ khách mới nhất (100%)."""
    return query_priority_queue(
        min_prob_pct=min_prob_pct,
        search=search,
        page=page,
        page_size=page_size,
        scope=scope,
    )


@router.get("/predict/customer/{customer_id}")
def predict_customer(
    customer_id: str,
    scope: str = Query(default="test", pattern="^(test|latest)$"),
) -> dict[str, Any]:
    """Chấm điểm dự báo và sinh giải thích SHAP Waterfall cho một mã khách hàng."""
    try:
        return explain_customer_by_id(customer_id, scope=scope)
    except DomainMismatchError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/predict/what-if")
def predict_what_if(req: WhatIfRequest) -> dict[str, Any]:
    """Chấm điểm và giải thích SHAP thời gian thực cho kịch bản What-If."""
    return simulate_what_if(req.features)


@router.get("/predict/export")
def export_predict_csv(
    min_prob_pct: float = Query(default=50.0, ge=0.0, le=100.0),
    search: str | None = Query(default=None),
    scope: str = Query(default="test", pattern="^(test|latest)$"),
) -> Response:
    """Xuất danh sách khách hàng ưu tiên theo điểm AI sang CSV UTF-8-SIG."""
    try:
        csv_bytes = export_priority_queue_csv(min_prob_pct=min_prob_pct, search=search, scope=scope)
    except DomainMismatchError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    fname = "danh_sach_uu_tien_toan_bo_ai_shap.csv" if scope == "latest" else "danh_sach_uu_tien_test_ai_shap.csv"
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


# ==================== ENDPOINTS TRANG 5: ĐÁNH GIÁ & HUẤN LUYỆN MÔ HÌNH ====================


class ModelTrainRequest(BaseModel):
    use_smote: bool = True
    threshold: float = Field(default=0.50, ge=0.05, le=0.95)
    run_cv: bool = True


@router.get("/models/overview")
def models_overview(
    threshold: float = Query(default=0.50, ge=0.05, le=0.95),
    selected_model: str = Query(default="XGBoost"),
) -> dict[str, Any]:
    """Lấy toàn bộ chỉ số đánh giá 4 mô hình, đường cong ROC, Ma trận nhầm lẫn và SMOTE."""
    return get_models_overview(threshold=threshold, selected_model=selected_model)


@router.get("/models/confusion-matrix")
def models_confusion_matrix(
    model_name: str = Query(default="XGBoost"),
    threshold: float = Query(default=0.50, ge=0.05, le=0.95),
) -> dict[str, Any]:
    """Cập nhật Ma trận nhầm lẫn và các chỉ số ngưỡng trượt theo mô hình đang chọn."""
    return get_confusion_matrix_detail(model_name=model_name, threshold=threshold)


@router.post("/models/train")
def models_train(req: ModelTrainRequest) -> dict[str, Any]:
    """Chạy Pipeline huấn luyện lại 4 mô hình (chống rò rỉ dữ liệu) trên nguồn đang kích hoạt."""
    try:
        return run_training_pipeline(
            use_smote=req.use_smote,
            threshold=req.threshold,
            run_cv=req.run_cv,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/models/apply-predict")
def models_apply_predict() -> dict[str, Any]:
    """Đẩy mô hình XGBoost vừa huấn luyện ở Trang 5 sang phân hệ Dự báo & Giải thích SHAP (Trang 4)."""
    return apply_trained_to_predict()


@router.post("/models/reset-olist")
def models_reset_olist() -> dict[str, Any]:
    """Khôi phục bộ trọng số chuẩn Olist cho cả Trang 5 và Trang 4."""
    return reset_models_to_olist_baseline()


@router.get("/models/export")
def models_export_csv(threshold: float = Query(default=0.50, ge=0.05, le=0.95)) -> Response:
    """Xuất bảng so sánh 4 mô hình, 5-Fold CV và thống kê SMOTE sang CSV UTF-8-SIG."""
    csv_bytes = export_models_comparison_csv(threshold=threshold)
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="bao_cao_danh_gia_4_mo_hinh.csv"'},
    )
