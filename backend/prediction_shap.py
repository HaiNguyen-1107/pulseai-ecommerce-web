"""Dự báo khả năng mua lại trong 180 ngày và giải thích SHAP (Global, Beeswarm & Local Waterfall) cho Trang 4."""

from __future__ import annotations

import csv
import io
import math
import threading
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import shap
from sklearn.model_selection import train_test_split

from backend.csv_utils import safe_csv_row
from backend.db import (
    fetch_all_customers_ml_extras_df,
    fetch_customer_real_ml_extras,
    load_orders_data,
    resolve_analysis_cutoff_ts,
)

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "models"
DATA_PATH = BASE_DIR / "data" / "customer_features_ml.csv"

_PRED_LOCK = threading.Lock()
_OLIST_PRED_CACHE: dict[str, Any] | None = None
_CUSTOM_MODEL_BUNDLES: dict[str, dict[str, Any]] = {}
_CUSTOM_PRED_CACHES: dict[str, dict[str, Any]] = {}
_MAX_CUSTOM_BUNDLES = 6

FEATURE_LABELS_VI: dict[str, str] = {
    "recency": "Số ngày chưa mua",
    "category": "Ngành hàng chính",
    "n_items_sum": "Tổng số sản phẩm",
    "state": "Khu vực / Bang",
    "avg_review": "Điểm đánh giá TB",
    "freight_ratio": "Tỷ lệ phí giao hàng",
    "frequency": "Số đơn lịch sử",
    "monetary": "Tổng chi tiêu",
    "installments_max": "Kỳ trả góp tối đa",
    "avg_delivery_days": "Thời gian giao TB",
    "n_sellers_sum": "Số nhà bán",
    "n_categories": "Số ngành hàng đã mua",
}

FEATURE_SHORT_VI: dict[str, str] = {
    "recency": "Số ngày chưa mua",
    "category": "Ngành hàng",
    "n_items_sum": "Số sản phẩm",
    "state": "Khu vực",
    "avg_review": "Đánh giá TB",
    "freight_ratio": "Tỷ lệ phí ship",
    "frequency": "Số đơn lịch sử",
    "monetary": "Tổng chi tiêu",
    "installments_max": "Kỳ trả góp",
    "avg_delivery_days": "Ngày giao TB",
    "n_sellers_sum": "Số nhà bán",
    "n_categories": "Số ngành hàng",
}

CATEGORY_LABELS_VI: dict[str, str] = {
    "agro_industria_e_comercio": "Nông nghiệp & Công thương",
    "alimentos": "Thực phẩm",
    "alimentos_bebidas": "Thực phẩm & Đồ uống",
    "artes": "Nghệ thuật",
    "artes_e_artesanato": "Thủ công mỹ nghệ",
    "artigos_de_festas": "Đồ tiệc & Sự kiện",
    "artigos_de_natal": "Đồ trang trí Giáng sinh",
    "audio": "Thiết bị âm thanh",
    "automotivo": "Ô tô & Xe máy",
    "bebes": "Mẹ & Bé",
    "bebidas": "Đồ uống",
    "beleza_saude": "Làm đẹp & Sức khỏe",
    "brinquedos": "Đồ chơi",
    "cama_mesa_banho": "Chăn ga gối & Phòng tắm",
    "casa_conforto": "Tiện ích gia đình",
    "casa_conforto_2": "Tiện ích gia đình (nhóm 2)",
    "casa_construcao": "Nhà cửa & Xây dựng",
    "cds_dvds_musicais": "CD & DVD âm nhạc",
    "cine_foto": "Máy ảnh & Quay phim",
    "climatizacao": "Điều hòa & Làm mát",
    "consoles_games": "Máy chơi game & Trò chơi",
    "construcao_ferramentas_construcao": "Vật liệu & Dụng cụ xây dựng",
    "construcao_ferramentas_ferramentas": "Dụng cụ cầm tay",
    "construcao_ferramentas_iluminacao": "Đèn & Chiếu sáng",
    "construcao_ferramentas_jardim": "Dụng cụ làm vườn",
    "construcao_ferramentas_seguranca": "Thiết bị an ninh & Bảo hộ",
    "cool_stuff": "Đồ sáng tạo & Quà tặng độc",
    "dvds_blu_ray": "DVD & Blu-ray",
    "eletrodomesticos": "Điện gia dụng",
    "eletrodomesticos_2": "Điện gia dụng lớn",
    "eletronicos": "Thiết bị điện tử",
    "eletroportateis": "Đồ điện gia dụng nhỏ",
    "esporte_lazer": "Thể thao & Giải trí",
    "fashion_bolsas_e_acessorios": "Túi xách & Phụ kiện thời trang",
    "fashion_calcados": "Giày dép thời trang",
    "fashion_esporte": "Thời trang thể thao",
    "fashion_roupa_feminina": "Thời trang nữ",
    "fashion_roupa_infanto_juvenil": "Thời trang trẻ em",
    "fashion_roupa_masculina": "Thời trang nam",
    "fashion_underwear_e_moda_praia": "Đồ lót & Đồ đi biển",
    "ferramentas_jardim": "Làm vườn & Ngoại thất",
    "flores": "Hoa tươi & Cây cảnh",
    "fraldas_higiene": "Tã bỉm & Vệ sinh cá nhân",
    "industria_comercio_e_negocios": "Thiết bị công nghiệp & Kinh doanh",
    "informatica_acessorios": "Phụ kiện máy tính",
    "instrumentos_musicais": "Nhạc cụ",
    "la_cuisine": "Đồ dùng nhà bếp",
    "livros_importados": "Sách ngoại văn",
    "livros_interesse_geral": "Sách tổng hợp",
    "livros_tecnicos": "Sách chuyên ngành",
    "malas_acessorios": "Vali & Phụ kiện du lịch",
    "market_place": "Bách hóa tổng hợp",
    "moveis_colchao_e_estofado": "Nệm & Nội thất bọc vải",
    "moveis_cozinha_area_de_servico_jantar_e_jardim": "Nội thất bếp & Phòng ăn",
    "moveis_decoracao": "Nội thất & Trang trí nhà",
    "moveis_escritorio": "Nội thất văn phòng",
    "moveis_quarto": "Nội thất phòng ngủ",
    "moveis_sala": "Nội thất phòng khách",
    "musica": "Âm nhạc",
    "papelaria": "Văn phòng phẩm",
    "pc_gamer": "Máy tính chơi game",
    "pcs": "Máy tính để bàn",
    "perfumaria": "Nước hoa",
    "pet_shop": "Thú cưng",
    "portateis_casa_forno_e_cafe": "Lò nướng & Máy pha cà phê",
    "relogios_presentes": "Đồng hồ & Quà tặng",
    "seguros_e_servicos": "Bảo hiểm & Dịch vụ",
    "sinalizacao_e_seguranca": "Biển báo & An toàn",
    "tablets_impressao_imagem": "Máy tính bảng & In ấn",
    "telefonia": "Điện thoại & Phụ kiện",
    "telefonia_fixa": "Điện thoại cố định",
    "utilidades_domesticas": "Đồ gia dụng thiết yếu",
    "missing": "Chưa phân loại ngành hàng",
}


def format_category_vi(cat_raw: str) -> str:
    """Chuyển mã ngành hàng gốc sang tên tiếng Việt dễ hiểu cho nhà quản lý TMĐT."""
    key = str(cat_raw or "").strip()
    if not key or key.lower() == "nan":
        return "Chưa phân loại ngành hàng"
    return CATEGORY_LABELS_VI.get(key, key.replace("_", " ").capitalize())


def _sigmoid(x: float) -> float:
    x_clamped = max(-30.0, min(30.0, float(x)))
    return 1.0 / (1.0 + math.exp(-x_clamped))


def _format_raw_feature_val(key: str, val: Any, currency: str = "BRL") -> str:
    """Định dạng giá trị gốc thân thiện với người quản lý bên cạnh tên đặc trưng SHAP."""
    if val is None or (isinstance(val, float) and np.isnan(val)):
        return "--"
    if key == "category":
        return format_category_vi(str(val))
    if key == "state":
        return str(val)
    num = float(val)
    if key == "recency":
        return f"{num:,.1f} ngày".replace(",", "X").replace(".", ",").replace("X", ".")
    if key == "avg_delivery_days":
        return f"{num:,.1f} ngày".replace(",", "X").replace(".", ",").replace("X", ".")
    if key == "monetary":
        if currency == "VND":
            return f"{round(num):,} ₫".replace(",", ".")
        return f"{num:,.1f} {currency}".replace(",", "X").replace(".", ",").replace("X", ".")
    if key == "freight_ratio":
        return f"{num * 100.0:.1f}%"
    if key == "avg_review":
        return f"{num:.1f} sao"
    if key in {"frequency", "installments_max", "n_items_sum", "n_sellers_sum", "n_categories"}:
        unit = {
            "frequency": "đơn",
            "installments_max": "kỳ",
            "n_items_sum": "sp",
            "n_sellers_sum": "shop",
            "n_categories": "nhóm",
        }[key]
        return f"{int(round(num))} {unit}"
    return f"{num:.2f}"


def _priority_tier(prob_pct: float) -> dict[str, str]:
    if prob_pct >= 65.0:
        return {"label": "Ưu tiên cao", "tone": "high"}
    if prob_pct >= 50.0:
        return {"label": "Ưu tiên trung bình", "tone": "medium"}
    return {"label": "Ưu tiên thấp", "tone": "low"}


def _preprocess_raw_df(raw_df: pd.DataFrame, artifacts: dict[str, Any], scaler: Any) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Áp dụng đúng pipeline tiền xử lý của Notebook 02 & 05 (impute -> log1p -> TargetEncoder -> StandardScaler)."""
    num_cols: list[str] = artifacts["num_cols"]
    cat_cols: list[str] = artifacts["cat_cols"]
    log_cols: list[str] = artifacts["log_cols"]
    feature_cols: list[str] = artifacts["feature_cols"]
    medians: dict[str, float] = artifacts.get("impute_medians", {})
    target_encoder = artifacts.get("target_encoder")

    display_df = pd.DataFrame(index=raw_df.index)
    proc_df = pd.DataFrame(index=raw_df.index)

    for col in num_cols:
        series = pd.to_numeric(raw_df[col], errors="coerce") if col in raw_df.columns else pd.Series(np.nan, index=raw_df.index)
        filled = series.fillna(float(medians.get(col, 0.0)))
        display_df[col] = filled.round(2)
        proc_col = filled.copy()
        if col in log_cols:
            proc_col = np.log1p(proc_col.clip(lower=0.0))
        proc_df[col] = proc_col.astype(float)

    for col in cat_cols:
        s_cat = raw_df[col].fillna("missing").astype(str) if col in raw_df.columns else pd.Series("missing", index=raw_df.index)
        display_df[col] = s_cat
        proc_df[col] = s_cat

    if len(cat_cols) > 0:
        if target_encoder is not None:
            enc_vals = target_encoder.transform(proc_df[cat_cols])
            for j, col in enumerate(cat_cols):
                proc_df[col] = enc_vals[:, j].astype(float)
        else:
            for col in cat_cols:
                proc_df[col] = 0.0

    proc_ordered = proc_df[feature_cols]
    scaled_arr = scaler.transform(proc_ordered)
    scaled_df = pd.DataFrame(scaled_arr, columns=feature_cols, index=raw_df.index)
    return display_df[feature_cols], scaled_df


def set_active_predict_bundle(
    xgb_model: Any,
    scaler: Any,
    artifacts: dict[str, Any],
    df_ml: pd.DataFrame,
    currency: str = "VND",
    source_mode: str = "custom_csv",
    source_name: str = "CSV Cửa hàng",
    snapshot_date: str = "",
    window_days: int = 90,
    orders_df: pd.DataFrame | None = None,
    cal_model: Any = None,
    balancing_method: str = "",
    dataset_id: str | None = None,
) -> None:
    """Cập nhật bộ mô hình XGBoost vừa huấn luyện ở Trang 5 gắn chặt với đúng dataset_id của cửa hàng."""
    if not dataset_id:
        _, active_meta = load_orders_data(force_refresh=False)
        dataset_id = str(active_meta.get("dataset_id", "olist_baseline"))
    bundle_key = str(dataset_id)
    with _PRED_LOCK:
        if bundle_key not in _CUSTOM_MODEL_BUNDLES and len(_CUSTOM_MODEL_BUNDLES) >= _MAX_CUSTOM_BUNDLES:
            evict_k = next(iter(_CUSTOM_MODEL_BUNDLES))
            _CUSTOM_MODEL_BUNDLES.pop(evict_k, None)
            _CUSTOM_PRED_CACHES.pop(evict_k, None)
        _CUSTOM_MODEL_BUNDLES[bundle_key] = {
            "dataset_id": bundle_key,
            "model": xgb_model,
            "cal_model": cal_model,
            "scaler": scaler,
            "artifacts": artifacts,
            "df_ml": df_ml.copy(),
            "currency": currency,
            "source_mode": source_mode,
            "source_name": source_name,
            "snapshot_date": snapshot_date,
            "window_days": int(window_days),
            "orders_df": orders_df,
            "balancing_method": balancing_method,
        }
        _CUSTOM_PRED_CACHES.pop(bundle_key, None)


def reset_active_predict_bundle() -> None:
    """Khôi phục riêng bộ mô hình dự báo Trang 4 của phiên hiện tại về trọng số chuẩn Olist."""
    _, active_meta = load_orders_data(force_refresh=False)
    bundle_key = str(active_meta.get("dataset_id", "olist_baseline"))
    with _PRED_LOCK:
        _CUSTOM_MODEL_BUNDLES.pop(bundle_key, None)
        _CUSTOM_PRED_CACHES.pop(bundle_key, None)


def _predict_calibrated_proba(cal_model: Any, scaled_df: pd.DataFrame, raw_probs: np.ndarray | float) -> np.ndarray:
    """Tính xác suất hiệu chuẩn Platt hỗ trợ cả bộ 5-Fold OOF tách sạch (oof_platt_logit) lẫn CalibratedClassifierCV."""
    if isinstance(cal_model, dict) and cal_model.get("type") == "oof_platt_logit":
        p_arr = np.clip(np.asarray(raw_probs, dtype=float).ravel(), 1e-6, 1.0 - 1e-6)
        logits = np.log(p_arr / (1.0 - p_arr)).reshape(-1, 1)
        return cal_model["platt_lr"].predict_proba(logits)[:, 1]
    return cal_model.predict_proba(scaled_df)[:, 1]


def _ensure_predict_cache() -> dict[str, Any]:
    """Nạp mô hình XGBoost, tập kiểm định và tính sẵn Global SHAP + Beeswarm cô lập theo dataset_id."""
    global _OLIST_PRED_CACHE

    _, active_meta = load_orders_data(force_refresh=False)
    active_mode = active_meta.get("source_mode", "olist")
    dataset_id = str(active_meta.get("dataset_id", "olist_baseline"))

    with _PRED_LOCK:
        custom = _CUSTOM_MODEL_BUNDLES.get(dataset_id)
        if custom is not None and custom.get("source_mode") != active_mode:
            _CUSTOM_MODEL_BUNDLES.pop(dataset_id, None)
            _CUSTOM_PRED_CACHES.pop(dataset_id, None)
            custom = None

        if custom is not None:
            cached_custom = _CUSTOM_PRED_CACHES.get(dataset_id)
            if cached_custom is not None:
                return cached_custom
        else:
            if _OLIST_PRED_CACHE is not None:
                return _OLIST_PRED_CACHE

        if custom is not None:
            model = custom["model"]
            cal_model = custom.get("cal_model")
            scaler = custom["scaler"]
            artifacts = custom["artifacts"]
            df_ml = custom["df_ml"]
            currency = str(custom.get("currency", "VND"))
            snapshot_date = str(custom.get("snapshot_date") or artifacts.get("snapshot_date", ""))
            window_days = int(custom.get("window_days") or artifacts.get("window_days", 90))
            is_retrained = True
            bound_source_mode = str(custom.get("source_mode", active_mode))
            bound_source_name = str(custom.get("source_name", "Mô hình huấn luyện mới"))
            balancing_method = str(custom.get("balancing_method") or "scale_pos_weight (trọng số lớp)")
        else:
            model = joblib.load(MODELS_DIR / "best_model_xgboost.joblib")
            cal_path = MODELS_DIR / "xgb_calibrated.joblib"
            cal_model = joblib.load(cal_path) if cal_path.exists() else None
            scaler = joblib.load(MODELS_DIR / "scaler.joblib")
            artifacts = joblib.load(MODELS_DIR / "preprocess_artifacts.joblib")
            df_ml = pd.read_csv(DATA_PATH)
            currency = "BRL"
            snapshot_date = str(artifacts.get("snapshot_date", "2018-02-28"))
            window_days = int(artifacts.get("window_days", 180))
            is_retrained = False
            bound_source_mode = "olist"
            bound_source_name = "Dữ liệu gốc Olist"
            spw = float(getattr(model, "scale_pos_weight", 86.8) or 86.8)
            balancing_method = f"scale_pos_weight={spw:.1f}"

        num_cols: list[str] = list(artifacts["num_cols"])
        cat_cols: list[str] = list(artifacts["cat_cols"])
        feature_cols: list[str] = list(artifacts["feature_cols"])
        cv_scores = dict(artifacts.get("cv_scores", {}))

        X_all = df_ml[num_cols + cat_cols].copy()
        y_all = pd.to_numeric(df_ml["label"], errors="coerce").fillna(0).astype(int)
        base_rate_pct = round(float(y_all.mean() * 100.0), 2) if len(y_all) > 0 else 0.0

        strat_arg = y_all if (y_all.value_counts().min() >= 2 and int(len(y_all) * 0.2) >= 2) else None
        _, X_test, _, y_test = train_test_split(
            X_all, y_all, test_size=0.2, random_state=42, stratify=strat_arg
        )

        # Tiền xử lý tập Test và tính đồng thời điểm ưu tiên thô + xác suất hiệu chỉnh Platt
        test_disp, test_scaled = _preprocess_raw_df(X_test, artifacts, scaler)
        test_probs = model.predict_proba(test_scaled)[:, 1]
        test_cal_probs = (
            _predict_calibrated_proba(cal_model, test_scaled, test_probs)
            if cal_model is not None
            else None
        )
        test_ids = df_ml.loc[X_test.index, "customer_unique_id"].astype(str).to_numpy()

        test_lookup: dict[str, int] = {cid: i for i, cid in enumerate(test_ids)}
        ml_ids = df_ml["customer_unique_id"].astype(str).to_numpy()
        ml_lookup: dict[str, int] = {cid: i for i, cid in enumerate(ml_ids)}

        # TreeExplainer tính trên toàn bộ tập Test (10.403 khách trên Olist, khớp 100% Notebook 05)
        explainer = shap.TreeExplainer(model)

        sample_size = min(25000, len(test_scaled))
        rng = np.random.RandomState(42)
        if sample_size < len(test_scaled):
            sample_pos = np.sort(rng.choice(len(test_scaled), size=sample_size, replace=False))
            sample_scaled = test_scaled.iloc[sample_pos]
            sample_disp = test_disp.iloc[sample_pos]
        else:
            sample_scaled = test_scaled
            sample_disp = test_disp

        sv_matrix = explainer.shap_values(sample_scaled)
        sv_values = np.asarray(sv_matrix)
        if sv_values.ndim == 3:
            sv_values = sv_values[:, :, 1]

        # Đọc expected_value sau khi explainer đã chạy tree_shap để nhận đúng Base Value log-odds
        exp_raw = explainer.expected_value
        base_value = float(np.asarray(exp_raw).ravel()[-1]) if isinstance(exp_raw, (list, tuple, np.ndarray)) else float(exp_raw)

        mean_abs = np.abs(sv_values).mean(axis=0)
        total_imp = float(mean_abs.sum()) if float(mean_abs.sum()) > 0 else 1.0

        global_importance: list[dict[str, Any]] = []
        for idx, col in enumerate(feature_cols):
            val = float(mean_abs[idx])
            global_importance.append(
                {
                    "feature": col,
                    "label_vi": FEATURE_LABELS_VI.get(col, col),
                    "short_vi": FEATURE_SHORT_VI.get(col, col),
                    "mean_abs_shap": round(val, 4),
                    "share_pct": round(val * 100.0 / total_imp, 2),
                }
            )
        global_importance.sort(key=lambda r: r["mean_abs_shap"], reverse=True)

        # Beeswarm sample (320 khách đại diện theo thứ tự Global Importance)
        bee_n = min(320, len(sample_scaled))
        bee_idx = rng.choice(len(sample_scaled), size=bee_n, replace=False)
        bee_scaled = sample_scaled.iloc[bee_idx].reset_index(drop=True)
        bee_disp = sample_disp.iloc[bee_idx].reset_index(drop=True)
        bee_sv = sv_values[bee_idx]

        # Rank chuẩn hóa [0, 1] theo từng cột đã tiền xử lý để tô màu Thấp -> Cao chuẩn SHAP
        beeswarm_series: list[dict[str, Any]] = []
        feat_index_map = {col: i for i, col in enumerate(feature_cols)}

        for rank_idx, imp_item in enumerate(global_importance):
            col = imp_item["feature"]
            j = feat_index_map[col]
            col_vals_scaled = bee_scaled[col].to_numpy(dtype=float)
            s_ranks = pd.Series(col_vals_scaled).rank(pct=True).to_numpy()
            y_jitters = rng.uniform(-0.28, 0.28, size=bee_n)

            beeswarm_series.append(
                {
                    "feature": col,
                    "label_vi": imp_item["label_vi"],
                    "short_vi": imp_item["short_vi"],
                    "share_pct": imp_item["share_pct"],
                    "y_base": len(global_importance) - 1 - rank_idx,
                    "shap_vals": [round(float(v), 4) for v in bee_sv[:, j]],
                    "y_vals": [round(float((len(global_importance) - 1 - rank_idx) + jy), 3) for jy in y_jitters],
                    "color_norm": [round(float(r), 3) for r in s_ranks],
                    "raw_texts": [_format_raw_feature_val(col, v, currency) for v in bee_disp[col].tolist()],
                }
            )

        # Chỉ mục hàng đầu cho nút "Khách điểm dự báo cao" / "Khách điểm dự báo thấp" & Priority Queue
        order_desc = np.argsort(-test_probs)
        high_sample_id = str(test_ids[order_desc[0]])
        low_sample_id = str(test_ids[order_desc[-1]])

        # Danh sách bang và ngành hàng phổ biến cho What-If Simulator (kèm nhãn tiếng Việt)
        top_states = (
            df_ml["state"].dropna().astype(str).value_counts().index.tolist()[:30]
            if "state" in df_ml.columns
            else []
        )
        top_categories = (
            df_ml["category"].dropna().astype(str).value_counts().index.tolist()[:75]
            if "category" in df_ml.columns
            else []
        )
        top_category_options = [
            {"value": c, "label": f"{format_category_vi(c)} ({c})"}
            for c in top_categories
        ]

        medians = artifacts.get("impute_medians", {})
        what_if_defaults = {
            "recency": round(float(medians.get("recency", 146.3)), 1),
            "frequency": int(round(float(medians.get("frequency", 1.0)))),
            "monetary": round(float(medians.get("monetary", 106.0)), 2),
            "avg_review": round(float(medians.get("avg_review", 5.0)), 1),
            "freight_ratio": round(float(medians.get("freight_ratio", 0.22)), 2),
            "installments_max": int(round(float(medians.get("installments_max", 2.0)))),
            "n_items_sum": int(round(float(medians.get("n_items_sum", 1.0)))),
            "n_sellers_sum": int(round(float(medians.get("n_sellers_sum", 1.0)))),
            "n_categories": int(round(float(medians.get("n_categories", 1.0)))),
            "avg_delivery_days": round(float(medians.get("avg_delivery_days", 11.1)), 1),
            "state": top_states[0] if top_states else "SP",
            "category": top_categories[0] if top_categories else "cama_mesa_banho",
        }

        snap_vi = pd.Timestamp(snapshot_date).strftime("%d/%m/%Y") if snapshot_date else "--"

        built_cache = {
            "dataset_id": dataset_id if custom is not None else "olist_baseline",
            "model": model,
            "cal_model": cal_model,
            "scaler": scaler,
            "artifacts": artifacts,
            "explainer": explainer,
            "base_value": base_value,
            "base_rate_pct": base_rate_pct,
            "balancing_method": balancing_method,
            "feature_cols": feature_cols,
            "currency": currency,
            "is_retrained": is_retrained,
            "bound_source_mode": bound_source_mode,
            "bound_source_name": bound_source_name,
            "snapshot_date": snapshot_date,
            "snapshot_date_vi": snap_vi,
            "window_days": window_days,
            "cv_scores": cv_scores,
            "df_ml": df_ml,
            "test_ids": test_ids,
            "test_probs": test_probs,
            "test_cal_probs": test_cal_probs,
            "test_disp": test_disp,
            "test_scaled": test_scaled,
            "test_y": y_test.to_numpy(),
            "test_lookup": test_lookup,
            "ml_lookup": ml_lookup,
            "order_desc": order_desc,
            "high_sample_id": high_sample_id,
            "low_sample_id": low_sample_id,
            "sample_size_shap": sample_size,
            "global_importance": global_importance,
            "beeswarm_series": beeswarm_series,
            "top_states": top_states,
            "top_categories": top_categories,
            "top_category_options": top_category_options,
            "what_if_defaults": what_if_defaults,
        }
        if custom is not None:
            if dataset_id not in _CUSTOM_PRED_CACHES and len(_CUSTOM_PRED_CACHES) >= _MAX_CUSTOM_BUNDLES:
                _CUSTOM_PRED_CACHES.pop(next(iter(_CUSTOM_PRED_CACHES)), None)
            _CUSTOM_PRED_CACHES[dataset_id] = built_cache
        else:
            _OLIST_PRED_CACHE = built_cache
        return built_cache


def _build_local_explanation_payload(
    cache: dict[str, Any],
    raw_row_df: pd.DataFrame,
    disp_row_df: pd.DataFrame,
    scaled_row_df: pd.DataFrame,
    customer_id: str | None,
    data_partition: str,
    actual_label: int | None = None,
    imputed_fields: list[str] | None = None,
) -> dict[str, Any]:
    """Tính điểm xếp hạng XGBoost, xác suất thực Platt, SHAP Waterfall khớp phương trình và 3 lý do tiếng Việt."""
    model = cache["model"]
    cal_model = cache.get("cal_model")
    explainer = cache["explainer"]
    base_val = float(cache["base_value"])
    base_rate_pct = float(cache.get("base_rate_pct", 1.14) or 1.14)
    feature_cols: list[str] = cache["feature_cols"]

    prob = float(model.predict_proba(scaled_row_df)[0, 1])
    cal_prob_pct: float | None = None
    lift_vs_baseline: float | None = None
    if cal_model is not None:
        c_p = float(_predict_calibrated_proba(cal_model, scaled_row_df, prob)[0])
        cal_prob_pct = round(c_p * 100.0, 2)
        if base_rate_pct > 0:
            lift_vs_baseline = round(cal_prob_pct / base_rate_pct, 2)

    test_probs_arr = cache.get("test_probs")
    rank_top_pct: float | None = None
    if test_probs_arr is not None and len(test_probs_arr) > 0:
        higher_ratio = float(np.mean(test_probs_arr >= prob))
        rank_top_pct = round(max(0.1, min(100.0, higher_ratio * 100.0)), 1)

    sv_raw = explainer.shap_values(scaled_row_df)
    sv_arr = np.asarray(sv_raw)
    if sv_arr.ndim == 3:
        sv_arr = sv_arr[0, :, 1]
    else:
        sv_arr = sv_arr[0]

    # Xác minh toán học log-odds
    sum_shap = float(np.sum(sv_arr))
    out_log_odds = base_val + sum_shap
    base_prob_pct = round(_sigmoid(base_val) * 100.0, 2)
    prob_pct = round(_sigmoid(out_log_odds) * 100.0, 2)

    # Sắp xếp toàn bộ biến theo độ lớn |SHAP| giảm dần
    items = []
    for j, col in enumerate(feature_cols):
        s_val = float(sv_arr[j])
        raw_val = disp_row_df.iloc[0][col]
        items.append(
            {
                "feature": col,
                "label_vi": FEATURE_LABELS_VI.get(col, col),
                "short_vi": FEATURE_SHORT_VI.get(col, col),
                "raw_value": None if pd.isna(raw_val) else (str(raw_val) if isinstance(raw_val, str) else float(raw_val)),
                "display_value": _format_raw_feature_val(col, raw_val, cache.get("currency", "BRL")),
                "shap_val": s_val,
                "abs_shap": abs(s_val),
            }
        )
    items.sort(key=lambda r: r["abs_shap"], reverse=True)

    # Giữ Top 8 biến rõ ràng + gộp các biến còn lại để Waterfall tổng khớp đúng f(x)
    top_k = items[:8]
    rest = items[8:]
    waterfall_items = list(top_k)
    if rest:
        rest_sum = sum(r["shap_val"] for r in rest)
        waterfall_items.append(
            {
                "feature": "_others",
                "label_vi": f"Các đặc trưng khác ({len(rest)} biến)",
                "short_vi": f"Khác ({len(rest)} biến)",
                "raw_value": None,
                "display_value": f"{len(rest)} biến phụ",
                "shap_val": rest_sum,
                "abs_shap": abs(rest_sum),
            }
        )

    # Dựng các bước Waterfall từ dưới lên (tính từ phần nhỏ -> lớn lên tới f(x))
    ordered_bottom_to_top = list(reversed(waterfall_items))
    running = base_val
    waterfall_steps: list[dict[str, Any]] = []
    for step in ordered_bottom_to_top:
        s_val = float(step["shap_val"])
        start_val = running
        end_val = running + s_val
        running = end_val
        label_short = (
            f"{step['short_vi']}: {step['display_value']}"
            if step["feature"] != "_others"
            else step["label_vi"]
        )
        waterfall_steps.append(
            {
                "feature": step["feature"],
                "label_axis": label_short,
                "label_vi": step["label_vi"],
                "short_vi": step["short_vi"],
                "display_value": step["display_value"],
                "shap_val": round(s_val, 4),
                "start_log_odds": round(start_val, 4),
                "end_log_odds": round(end_val, 4),
                "direction": "positive" if s_val >= 0 else "negative",
            }
        )

    # Top 3 lý do bằng ngôn ngữ Quản lý TMĐT
    reasons: list[dict[str, Any]] = []
    for top in items[:3]:
        s_val = top["shap_val"]
        direction = "tăng" if s_val >= 0 else "giảm"
        reasons.append(
            {
                "feature": top["feature"],
                "label_vi": top["label_vi"],
                "short_vi": top["short_vi"],
                "display_value": top["display_value"],
                "shap_val": round(s_val, 4),
                "direction": "positive" if s_val >= 0 else "negative",
                "sentence": f"{top['label_vi']} = {top['display_value']} đẩy điểm dự báo {direction} ({s_val:+.3f} log-odds).",
            }
        )

    tier = _priority_tier(prob_pct)
    raw_inputs = {}
    for col in feature_cols:
        v = disp_row_df.iloc[0][col]
        raw_inputs[col] = str(v) if col in {"state", "category"} else (int(round(float(v))) if col in {"frequency", "installments_max", "n_items_sum", "n_sellers_sum", "n_categories"} else round(float(v), 2))

    return {
        "customer_unique_id": customer_id,
        "data_partition": data_partition,
        "actual_label": actual_label,
        "n_features": len(feature_cols),
        "balancing_method": cache.get("balancing_method", "scale_pos_weight=86.8"),
        "prob_pct": prob_pct,
        "raw_model_prob_pct": round(prob * 100.0, 2),
        "has_calibration": cal_prob_pct is not None,
        "calibrated_prob_pct": cal_prob_pct,
        "base_rate_pct": base_rate_pct,
        "lift_vs_baseline": lift_vs_baseline,
        "rank_top_pct": rank_top_pct,
        "priority_tier": tier,
        "base_value_log_odds": round(base_val, 4),
        "base_prob_pct": base_prob_pct,
        "output_log_odds": round(out_log_odds, 4),
        "sum_shap_log_odds": round(sum_shap, 4),
        "reasons": reasons,
        "waterfall_steps": waterfall_steps,
        "features": raw_inputs,
        "imputed_fields": imputed_fields or [],
    }


class DomainMismatchError(ValueError):
    """Ngoại lệ khi dữ liệu cửa hàng đang kích hoạt chưa khớp miền với mô hình AI hiện hành."""


def _is_model_matched_with_active(cache: dict[str, Any], db_meta: dict[str, Any]) -> bool:
    """Kiểm tra chặt mô hình trong cache có khớp đúng miền và dataset_id của nguồn dữ liệu đang kích hoạt hay không."""
    active_mode = str(db_meta.get("source_mode", "olist"))
    active_dataset_id = str(db_meta.get("dataset_id", "olist_baseline"))
    if active_mode == "olist":
        return (not bool(cache.get("is_retrained"))) or str(cache.get("bound_source_mode", "olist")) == "olist"
    return (
        bool(cache.get("is_retrained"))
        and str(cache.get("bound_source_mode", "")) == active_mode
        and str(cache.get("dataset_id", "")) == active_dataset_id
    )


def get_predict_overview(preselect_customer_id: str | None = None) -> dict[str, Any]:
    """Trả về thông tin tổng quan Trang 4, Global SHAP, Beeswarm và hồ sơ mặc định."""
    cache = _ensure_predict_cache()
    _, db_meta = load_orders_data(force_refresh=False)
    is_olist_domain = db_meta.get("source_mode", "olist") == "olist"
    is_model_matched = _is_model_matched_with_active(cache, db_meta)

    default_cid = cache["high_sample_id"]
    if preselect_customer_id and preselect_customer_id.strip():
        default_cid = preselect_customer_id.strip()

    default_explanation = explain_customer_by_id(default_cid)

    # Danh sách nhanh 10 mã kiểm định đại diện (cao -> thấp) cho Dropdown tiện chọn
    order_desc = cache["order_desc"]
    test_ids = cache["test_ids"]
    test_probs = cache["test_probs"]
    sample_picks_idx = list(order_desc[:6]) + list(order_desc[-4:])
    quick_customers = [
        {
            "customer_unique_id": str(test_ids[i]),
            "prob_pct": round(float(test_probs[i] * 100.0), 1),
        }
        for i in sample_picks_idx
    ]

    cv_map = cache.get("cv_scores") or {}
    xgb_cv = round(float(cv_map["XGBoost"]), 4) if cv_map.get("XGBoost") is not None else None
    mlp_cv = round(float(cv_map["Neural Network (MLP)"]), 4) if cv_map.get("Neural Network (MLP)") is not None else None
    lr_cv = round(float(cv_map["Logistic Regression"]), 4) if cv_map.get("Logistic Regression") is not None else None
    best_cv_model = (
        max(
            ((k, float(v)) for k, v in cv_map.items() if v is not None),
            key=lambda kv: kv[1],
            default=(None, None),
        )[0]
        if cv_map
        else None
    )

    return {
        "db_meta": db_meta,
        "is_olist_domain": is_olist_domain,
        "is_model_matched_domain": is_model_matched,
        "is_retrained_active": bool(cache.get("is_retrained")),
        "bound_source_name": cache.get("bound_source_name", "Dữ liệu gốc Olist"),
        "currency": cache.get("currency", "BRL"),
        "model_info": {
            "model_name": "XGBoost (XGBClassifier)",
            "explainer_name": "SHAP TreeExplainer",
            "balancing_method": cache.get("balancing_method", "scale_pos_weight=86.8"),
            "has_calibration": cache.get("cal_model") is not None,
            "has_cv_scores": xgb_cv is not None,
            "best_cv_model_name": best_cv_model,
            "base_rate_pct": cache.get("base_rate_pct", 1.14),
            "snapshot_date_vi": cache["snapshot_date_vi"],
            "window_days": cache["window_days"],
            "n_features": len(cache["feature_cols"]),
            "feature_cols": list(cache["feature_cols"]),
            "test_total": int(len(cache["test_ids"])),
            "test_positives": int(cache["test_y"].sum()),
            "sample_size_shap": int(cache["sample_size_shap"]),
            "xgb_cv_roc_auc": xgb_cv,
            "mlp_cv_roc_auc": mlp_cv,
            "lr_cv_roc_auc": lr_cv,
            "high_sample_id": cache["high_sample_id"],
            "low_sample_id": cache["low_sample_id"],
        },
        "global_importance": cache["global_importance"],
        "beeswarm_series": cache["beeswarm_series"],
        "quick_customers": quick_customers,
        "what_if_options": {
            "defaults": cache["what_if_defaults"],
            "states": cache["top_states"],
            "categories": cache["top_categories"],
            "category_options": cache.get("top_category_options", []),
            "feature_cols": list(cache["feature_cols"]),
        },
        "default_explanation": default_explanation,
    }


def explain_customer_by_id(customer_id: str, scope: str = "test") -> dict[str, Any]:
    """Chấm điểm & giải thích SHAP cho một mã khách hàng (hỗ trợ cả Test lịch sử, Train và chấm điểm toàn bộ tại ngày mới nhất)."""
    cache = _ensure_predict_cache()
    cid = (customer_id or "").strip()
    if not cid:
        raise ValueError("Mã khách hàng không được để trống.")

    artifacts = cache["artifacts"]
    scaler = cache["scaler"]

    if scope == "latest":
        latest_bundle = _ensure_latest_scoring_cache(cache)
        if cid in latest_bundle["lookup"]:
            pos = latest_bundle["lookup"][cid]
            disp_row = latest_bundle["disp"].iloc[[pos]]
            scaled_row = latest_bundle["scaled"].iloc[[pos]]
            return _build_local_explanation_payload(
                cache,
                disp_row,
                disp_row,
                scaled_row,
                cid,
                f"Chấm điểm vận hành tại {latest_bundle['latest_date_vi']}",
                None,
            )

    if cid in cache["test_lookup"]:
        pos = cache["test_lookup"][cid]
        disp_row = cache["test_disp"].iloc[[pos]]
        scaled_row = cache["test_scaled"].iloc[[pos]]
        actual_lbl = int(cache["test_y"][pos])
        return _build_local_explanation_payload(
            cache, disp_row, disp_row, scaled_row, cid, "Tập kiểm định (Test)", actual_lbl
        )

    if cid in cache["ml_lookup"]:
        idx = cache["ml_lookup"][cid]
        raw_row = cache["df_ml"].iloc[[idx]]
        disp_row, scaled_row = _preprocess_raw_df(raw_row, artifacts, scaler)
        actual_lbl = int(raw_row["label"].iloc[0])
        return _build_local_explanation_payload(
            cache, raw_row, disp_row, scaled_row, cid, "Tập huấn luyện (Cohort 28/02/2018)", actual_lbl
        )

    # Nếu khách đến từ Trang 3 nhưng nằm sau mốc snapshot 28/02/2018 trên Olist
    orders_df, db_meta = load_orders_data(force_refresh=False)
    if db_meta.get("source_mode", "olist") == "olist":
        max_global = orders_df["order_purchase_timestamp"].max()
        sub = orders_df[orders_df["customer_unique_id"] == cid]
        if len(sub) > 0 and "order_delivered_timestamp" in sub.columns:
            sub = sub[
                sub["order_delivered_timestamp"].notna()
                & (sub["order_delivered_timestamp"] <= max_global)
            ]
        if len(sub) > 0:
            ref_date = max_global
            medians = artifacts.get("impute_medians", {})
            rec = max(0.0, float((ref_date - sub["order_purchase_timestamp"].max()).total_seconds() / 86400.0))
            freq = int(len(sub))
            mon = float(sub["order_value"].sum())
            imputed_fields: list[str] = []
            rev_col = "review_score_at_cutoff" if "review_score_at_cutoff" in sub.columns else "review_score"
            if sub[rev_col].notna().any():
                rev = float(sub[rev_col].mean())
            else:
                rev = float(medians.get("avg_review", 5.0))
                imputed_fields.append("Điểm đánh giá TB")
            if "freight_value" in sub.columns and "price" in sub.columns:
                pr_sum = float(sub["price"].fillna(0.0).sum())
                fr_sum = float(sub["freight_value"].fillna(0.0).sum())
                denom = pr_sum + fr_sum
                fr_mean = (fr_sum / denom) if denom > 0 else 0.0
            elif "freight_ratio" in sub.columns and sub["freight_ratio"].notna().any():
                fr_mean = float(sub["freight_ratio"].mean())
            else:
                fr_mean = float(medians.get("freight_ratio", 0.22))
            inst_max = float(sub["max_installments"].max()) if sub["max_installments"].max() > 0 else float(medians.get("installments_max", 2.0))
            n_it = int(max(1, sub["n_items"].sum()))
            st_val = str(sub["customer_state"].iloc[-1] or "SP")

            # Truy vấn ngành hàng thật, số ngành hàng và ngày giao hàng thật từ PostgreSQL 17
            real_extras = fetch_customer_real_ml_extras(cid)
            real_cat = real_extras.get("category")
            real_ncat = int(real_extras.get("n_categories") or 0)
            real_deliv = real_extras.get("avg_delivery_days")

            if real_cat:
                cat_val = str(real_cat)
            else:
                cat_val = "missing"
                imputed_fields.append("Ngành hàng (khuyết trong CSDL gốc)")

            if real_deliv is not None:
                deliv_val = float(real_deliv)
            else:
                deliv_val = float(medians.get("avg_delivery_days", 11.1))
                imputed_fields.append("Thời gian giao TB")

            raw_row = pd.DataFrame(
                [
                    {
                        "recency": max(0.0, rec),
                        "frequency": freq,
                        "monetary": max(0.0, mon),
                        "avg_review": rev,
                        "freight_ratio": fr_mean,
                        "installments_max": inst_max,
                        "n_items_sum": n_it,
                        "n_sellers_sum": 1,
                        "n_categories": max(1, real_ncat) if real_cat else 1,
                        "avg_delivery_days": deliv_val,
                        "state": st_val,
                        "category": cat_val,
                    }
                ]
            )
            disp_row, scaled_row = _preprocess_raw_df(raw_row, artifacts, scaler)
            return _build_local_explanation_payload(
                cache,
                raw_row,
                disp_row,
                scaled_row,
                cid,
                "Khách sau mốc 28/02/2018 (Dữ liệu lịch sử thực từ PostgreSQL)",
                None,
                imputed_fields=imputed_fields,
            )

    raise KeyError(f"Không tìm thấy mã khách hàng '{cid}' trong dữ liệu Olist.")


def simulate_what_if(features: dict[str, Any]) -> dict[str, Any]:
    """Chấm điểm và giải thích SHAP thời gian thực cho kịch bản What-If do Quản lý nhập."""
    cache = _ensure_predict_cache()
    defaults = cache["what_if_defaults"]

    row_dict: dict[str, Any] = {}
    for col in cache["feature_cols"]:
        val = features.get(col, defaults.get(col))
        if col in {"state", "category"}:
            row_dict[col] = str(val or defaults.get(col, "missing")).strip()
        else:
            try:
                num = float(val)
                row_dict[col] = max(0.0, num)
            except (TypeError, ValueError):
                row_dict[col] = float(defaults.get(col, 0.0))

    raw_row = pd.DataFrame([row_dict])
    disp_row, scaled_row = _preprocess_raw_df(raw_row, cache["artifacts"], cache["scaler"])
    return _build_local_explanation_payload(
        cache, raw_row, disp_row, scaled_row, None, "Kịch bản mô phỏng (What-If)", None
    )


def _ensure_latest_scoring_cache(cache: dict[str, Any]) -> dict[str, Any]:
    """Xây dựng & lưu đệm bảng chấm điểm vận hành cho 100% khách hàng đủ điều kiện tại ngày mới nhất của dữ liệu."""
    orders_df, db_meta = load_orders_data(force_refresh=False)
    if not _is_model_matched_with_active(cache, db_meta):
        src_name = db_meta.get("source_name", "dữ liệu cửa hàng hiện tại")
        raise DomainMismatchError(
            f"Chưa có mô hình huấn luyện riêng cho {src_name}. Hệ thống chặn dùng mô hình Olist (BRL) để chấm trực tiếp cho dữ liệu cửa hàng nhằm tránh sai lệch thang đo tiền tệ và đặc trưng. Vui lòng huấn luyện và áp dụng mô hình riêng tại Trang Đánh giá & Huấn luyện."
        )
    active_key = (
        str(db_meta.get("dataset_id", "olist_baseline")),
        db_meta.get("source_mode", "olist"),
        db_meta.get("source_name", "olist"),
        len(orders_df),
        str(orders_df["order_purchase_timestamp"].max()) if len(orders_df) > 0 else "",
    )
    cached_latest = cache.get("_latest_scoring")
    if cached_latest is not None and cached_latest.get("key") == active_key:
        return cached_latest

    artifacts = cache["artifacts"]
    scaler = cache["scaler"]
    model = cache["model"]
    cal_model = cache.get("cal_model")
    medians = artifacts.get("impute_medians", {})
    feature_cols: list[str] = list(cache["feature_cols"])

    df_ord = orders_df.copy()
    if len(df_ord) == 0:
        empty_df = pd.DataFrame(columns=feature_cols)
        bundle = {
            "key": active_key,
            "ids": np.array([], dtype=str),
            "probs": np.array([], dtype=float),
            "cal_probs": None,
            "disp": empty_df,
            "scaled": empty_df,
            "order_desc": np.array([], dtype=int),
            "lookup": {},
            "latest_date_vi": cache["snapshot_date_vi"],
        }
        cache["_latest_scoring"] = bundle
        return bundle

    df_ord = df_ord.sort_values("order_purchase_timestamp")
    max_ts = resolve_analysis_cutoff_ts(df_ord, db_meta)
    # Đồng nhất 100% với model_trainer.py và Notebook 01: tính recency đến đúng mốc chốt phân tích
    ref_ts = max_ts
    latest_date_vi = max_ts.strftime("%d/%m/%Y")
    is_olist_mode = db_meta.get("source_mode", "olist") == "olist"

    if is_olist_mode:
        # Chống rò rỉ thời điểm tại mốc latest Olist (29/08/2018):
        # 1) Chỉ giữ đơn đã giao xong <= max_ts (loại 745 đơn giao sau mốc + 8 đơn thiếu ngày giao).
        # 2) Chỉ dùng review_score_at_cutoff (đánh giá có review_answer_timestamp <= max_ts, loại 1.490 đánh giá sau mốc).
        if "order_delivered_timestamp" in df_ord.columns and df_ord["order_delivered_timestamp"].notna().any():
            deliv_olist = pd.to_datetime(df_ord["order_delivered_timestamp"], errors="coerce")
            df_ord = df_ord.loc[deliv_olist.notna() & (deliv_olist <= max_ts)].copy()
        if "review_score_at_cutoff" in df_ord.columns:
            df_ord["review_score"] = df_ord["review_score_at_cutoff"]
    else:
        # Với CSV cửa hàng: lọc ngày giao & ngày đánh giá theo TỪNG DÒNG (đồng nhất 100% với model_trainer.py)
        deliv_col_pre = (
            "order_delivered_timestamp"
            if "order_delivered_timestamp" in df_ord.columns
            else ("order_delivered_customer_date" if "order_delivered_customer_date" in df_ord.columns else None)
        )
        if deliv_col_pre is not None and df_ord[deliv_col_pre].notna().any():
            deliv_ts_pre = pd.to_datetime(df_ord[deliv_col_pre], errors="coerce")
            df_ord = df_ord.loc[deliv_ts_pre.notna() & (deliv_ts_pre <= max_ts)].copy()

        strict_rev = bool(db_meta.get("strict_review_leakage", True))
        if "review_score" in df_ord.columns:
            if "review_creation_timestamp" in df_ord.columns:
                rev_ts = pd.to_datetime(df_ord["review_creation_timestamp"], errors="coerce")
                fut_rev_mask = (rev_ts.isna() | (rev_ts > max_ts)) if strict_rev else (rev_ts.notna() & (rev_ts > max_ts))
                if fut_rev_mask.any():
                    df_ord.loc[fut_rev_mask, "review_score"] = np.nan
            elif strict_rev:
                df_ord["review_score"] = np.nan

    if len(df_ord) == 0:
        empty_df = pd.DataFrame(columns=feature_cols)
        bundle = {
            "key": active_key,
            "ids": np.array([], dtype=str),
            "probs": np.array([], dtype=float),
            "cal_probs": None,
            "disp": empty_df,
            "scaled": empty_df,
            "order_desc": np.array([], dtype=int),
            "lookup": {},
            "latest_date_vi": latest_date_vi,
        }
        cache["_latest_scoring"] = bundle
        return bundle

    grp = df_ord.groupby("customer_unique_id", sort=False)
    last_ts = grp["order_purchase_timestamp"].max()

    # Đồng nhất 100% công thức freight_ratio có trọng số với Notebook 01: sum(freight_value) / (sum(price + freight_value) + 1e-9)
    if "freight_value" in df_ord.columns and "price" in df_ord.columns:
        price_sum = grp["price"].sum().to_numpy(dtype=float)
        freight_sum = grp["freight_value"].sum().to_numpy(dtype=float)
        total_order_cost = price_sum + freight_sum
        freight_ratio_arr = np.where(total_order_cost > 0, freight_sum / (total_order_cost + 1e-9), 0.0)
    elif "freight_ratio" in df_ord.columns:
        freight_ratio_arr = grp["freight_ratio"].mean().to_numpy(dtype=float)
    else:
        freight_ratio_arr = np.nan

    if is_olist_mode and "payment_value" in df_ord.columns:
        monetary_arr = grp["payment_value"].sum().to_numpy(dtype=float)
    else:
        monetary_arr = grp["order_value"].sum().to_numpy(dtype=float)

    if "max_installments" in df_ord.columns:
        if is_olist_mode and "payment_value" in df_ord.columns:
            # Chỉ coi là thiếu (NaN) với đơn không có dòng thanh toán (payment_value == 0 & max_installments == 0);
            # giữ nguyên giá trị 0 hợp lệ ở 2 đơn có thanh toán thực nhưng payment_installments = 0.
            has_pay = (df_ord["payment_value"] > 0) | (df_ord["max_installments"] > 0)
            inst_clean = df_ord["max_installments"].where(has_pay, np.nan)
            installments_arr = inst_clean.groupby(df_ord["customer_unique_id"], sort=False).max().to_numpy(dtype=float)
        else:
            installments_arr = grp["max_installments"].max().to_numpy(dtype=float)
    else:
        installments_arr = np.nan

    agg = pd.DataFrame(
        {
            "customer_unique_id": last_ts.index.astype(str),
            "recency": ((ref_ts - last_ts).dt.total_seconds() / 86400.0).clip(lower=0.0).to_numpy(dtype=float),
            "frequency": grp["order_id"].count().to_numpy(dtype=float),
            "monetary": monetary_arr,
            "avg_review": grp["review_score"].mean().to_numpy(dtype=float) if "review_score" in df_ord.columns else np.nan,
            "freight_ratio": freight_ratio_arr,
            "installments_max": installments_arr,
            "n_items_sum": grp["n_items"].sum().to_numpy(dtype=float) if "n_items" in df_ord.columns else 1.0,
            "state": grp["customer_state"].last().fillna("missing").astype(str).to_numpy() if "customer_state" in df_ord.columns else "missing",
        }
    )

    if db_meta.get("source_mode", "olist") == "olist":
        extras_df = fetch_all_customers_ml_extras_df()
        if len(extras_df) > 0:
            agg = agg.merge(extras_df, on="customer_unique_id", how="left")
        else:
            agg["avg_delivery_days"] = float(medians.get("avg_delivery_days", 11.1))
            agg["n_categories"] = 1.0
            agg["category"] = "missing"
    else:
        if "category" in df_ord.columns:
            agg["category"] = grp["category"].last().fillna("missing").astype(str).to_numpy()
            agg["n_categories"] = grp["category"].nunique().to_numpy(dtype=float)
        else:
            agg["category"] = "missing"
            agg["n_categories"] = 1.0
        deliv_col = (
            "order_delivered_timestamp"
            if "order_delivered_timestamp" in df_ord.columns
            else ("order_delivered_customer_date" if "order_delivered_customer_date" in df_ord.columns else None)
        )
        if deliv_col is not None and df_ord[deliv_col].notna().any():
            deliv_ts = pd.to_datetime(df_ord[deliv_col], errors="coerce")
            deliv_ts = deliv_ts.where(deliv_ts <= max_ts)
            deliv_days = ((deliv_ts - df_ord["order_purchase_timestamp"]).dt.total_seconds() / 86400.0).clip(lower=0.0)
            df_ord_deliv = df_ord.assign(_deliv_days=deliv_days)
            agg["avg_delivery_days"] = (
                df_ord_deliv.groupby("customer_unique_id", sort=False)["_deliv_days"]
                .mean()
                .reindex(last_ts.index)
                .to_numpy(dtype=float)
            )
        else:
            agg["avg_delivery_days"] = float(medians.get("avg_delivery_days", 11.1))

    for col in feature_cols:
        if col not in agg.columns:
            agg[col] = "missing" if col in artifacts.get("cat_cols", []) else float(medians.get(col, 0.0))

    disp_df, scaled_df = _preprocess_raw_df(agg[feature_cols], artifacts, scaler)
    probs = model.predict_proba(scaled_df)[:, 1]
    cal_probs = (
        _predict_calibrated_proba(cal_model, scaled_df, probs)
        if cal_model is not None
        else None
    )
    ids = agg["customer_unique_id"].astype(str).to_numpy()
    order_desc = np.argsort(probs)[::-1]
    lookup = {cid: i for i, cid in enumerate(ids)}

    bundle = {
        "key": active_key,
        "ids": ids,
        "probs": probs,
        "cal_probs": cal_probs,
        "disp": disp_df,
        "scaled": scaled_df,
        "order_desc": order_desc,
        "lookup": lookup,
        "latest_date_vi": latest_date_vi,
    }
    cache["_latest_scoring"] = bundle
    return bundle


def query_priority_queue(
    min_prob_pct: float = 50.0,
    search: str | None = None,
    page: int = 1,
    page_size: int = 6,
    scope: str = "test",
) -> dict[str, Any]:
    """Lọc danh sách khách hàng ưu tiên theo phạm vi: tập kiểm định lịch sử (20%) hoặc toàn bộ khách tại ngày mới nhất (100%)."""
    cache = _ensure_predict_cache()
    _, db_meta = load_orders_data(force_refresh=False)
    use_latest = (scope or "test").strip().lower() == "latest"
    if use_latest and not _is_model_matched_with_active(cache, db_meta):
        src_name = db_meta.get("source_name", "dữ liệu cửa hàng hiện tại")
        return {
            "scope": "latest",
            "scope_label": "Toàn bộ khách hiện hữu (100%)",
            "domain_blocked": True,
            "domain_block_reason": (
                f"Chưa có mô hình huấn luyện riêng cho {src_name}. Hệ thống chặn dùng mô hình Olist (BRL) "
                "để chấm 100% khách cửa hàng nhằm tránh sai lệch đơn vị tiền tệ và đặc trưng. "
                "Hãy huấn luyện và áp dụng mô hình riêng tại Trang Đánh giá & Huấn luyện."
            ),
            "min_prob_pct": round(max(0.0, min(100.0, float(min_prob_pct))), 1),
            "matched_count": 0,
            "test_total": 0,
            "pool_total": 0,
            "snapshot_date_vi": db_meta.get("cutoff_date_vi", cache["snapshot_date_vi"]),
            "window_days": cache["window_days"],
            "currency": db_meta.get("currency", "VND"),
            "page": 1,
            "page_size": max(1, min(30, int(page_size))),
            "total_pages": 1,
            "items": [],
        }
    if use_latest:
        lb = _ensure_latest_scoring_cache(cache)
        target_ids = lb["ids"]
        target_probs = lb["probs"]
        target_cal_probs = lb["cal_probs"]
        target_disp = lb["disp"]
        target_scaled = lb["scaled"]
        order_desc = lb["order_desc"]
        scoring_date_vi = lb["latest_date_vi"]
        scope_label = "Toàn bộ khách hiện hữu (100%)"
    else:
        target_ids = cache["test_ids"]
        target_probs = cache["test_probs"]
        target_cal_probs = cache.get("test_cal_probs")
        target_disp = cache["test_disp"]
        target_scaled = cache["test_scaled"]
        order_desc = cache["order_desc"]
        scoring_date_vi = cache["snapshot_date_vi"]
        scope_label = "Tập kiểm định lịch sử (20%)"

    min_prob = max(0.0, min(100.0, float(min_prob_pct))) / 100.0
    q = (search or "").strip().lower()

    matched_positions: list[int] = []
    for pos in order_desc:
        if float(target_probs[pos]) < min_prob:
            break
        if q and q not in str(target_ids[pos]).lower():
            continue
        matched_positions.append(int(pos))

    total_matched = len(matched_positions)
    size = max(1, min(30, int(page_size)))
    total_pages = max(1, (total_matched + size - 1) // size)
    cur_page = max(1, min(int(page), total_pages))
    start_idx = (cur_page - 1) * size
    page_positions = matched_positions[start_idx : start_idx + size]

    items: list[dict[str, Any]] = []
    if page_positions:
        sub_scaled = target_scaled.iloc[page_positions]
        sv_batch = cache["explainer"].shap_values(sub_scaled)
        sv_arr = np.asarray(sv_batch)
        if sv_arr.ndim == 3:
            sv_arr = sv_arr[:, :, 1]
        feature_cols: list[str] = cache["feature_cols"]

        cur = cache.get("currency", "BRL")
        base_rate_pct = float(cache.get("base_rate_pct", 1.14) or 1.14)
        for local_i, pos in enumerate(page_positions):
            p_pct = round(float(target_probs[pos] * 100.0), 1)
            cal_pct = (
                round(float(target_cal_probs[pos] * 100.0), 2)
                if target_cal_probs is not None
                else None
            )
            lift_val = round(cal_pct / base_rate_pct, 2) if (cal_pct is not None and base_rate_pct > 0) else None
            row_disp = target_disp.iloc[pos]
            row_sv = sv_arr[local_i]
            top_j = int(np.argmax(np.abs(row_sv)))
            top_feat = feature_cols[top_j]
            top_sv = float(row_sv[top_j])
            top_disp_val = _format_raw_feature_val(top_feat, row_disp[top_feat], cur)
            top_lbl = FEATURE_SHORT_VI.get(top_feat, top_feat)

            items.append(
                {
                    "customer_unique_id": str(target_ids[pos]),
                    "prob_pct": p_pct,
                    "calibrated_prob_pct": cal_pct,
                    "lift_vs_baseline": lift_val,
                    "priority_tier": _priority_tier(p_pct),
                    "recency": round(float(row_disp["recency"]), 1) if "recency" in row_disp else 0.0,
                    "monetary": round(float(row_disp["monetary"]), 2) if "monetary" in row_disp else 0.0,
                    "top_reason": f"{top_lbl}: {top_disp_val} ({top_sv:+.2f})",
                    "top_reason_positive": top_sv >= 0,
                }
            )

    return {
        "scope": "latest" if use_latest else "test",
        "scope_label": scope_label,
        "domain_blocked": False,
        "min_prob_pct": round(min_prob * 100.0, 1),
        "matched_count": total_matched,
        "test_total": int(len(target_ids)),
        "pool_total": int(len(target_ids)),
        "snapshot_date_vi": scoring_date_vi,
        "window_days": cache["window_days"],
        "currency": cache.get("currency", "BRL"),
        "page": cur_page,
        "page_size": size,
        "total_pages": total_pages,
        "items": items,
    }


def export_priority_queue_csv(min_prob_pct: float = 50.0, search: str | None = None, scope: str = "test") -> bytes:
    """Xuất danh sách khách hàng ưu tiên AI thỏa ngưỡng điểm dự báo sang CSV UTF-8-SIG (hỗ trợ cả Test 20% và Toàn bộ 100%)."""
    cache = _ensure_predict_cache()
    use_latest = (scope or "test").strip().lower() == "latest"
    if use_latest:
        lb = _ensure_latest_scoring_cache(cache)
        target_ids = lb["ids"]
        target_probs = lb["probs"]
        target_cal_probs = lb["cal_probs"]
        target_disp = lb["disp"]
        order_desc = lb["order_desc"]
        scoring_date_vi = lb["latest_date_vi"]
        scope_txt = f"Cham diem van hanh toan bo khach hang (100% - {len(target_ids):,} khach)"
    else:
        target_ids = cache["test_ids"]
        target_probs = cache["test_probs"]
        target_cal_probs = cache.get("test_cal_probs")
        target_disp = cache["test_disp"]
        order_desc = cache["order_desc"]
        scoring_date_vi = cache["snapshot_date_vi"]
        scope_txt = f"Tap kiem dinh lich su Test (20% - {len(target_ids):,} khach)"
    cur = cache.get("currency", "BRL")

    min_prob = max(0.0, min(100.0, float(min_prob_pct))) / 100.0
    q = (search or "").strip().lower()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["DANH SACH KHACH HANG UU TIEN DU BAO MUA LAI (XGBOOST + SHAP)"])
    writer.writerow(["Pham vi cham diem", scope_txt])
    writer.writerow(["Moc cham diem (Snapshot)", scoring_date_vi])
    writer.writerow(["Ky du bao", f"{cache['window_days']} ngay tiep theo"])
    writer.writerow(["Mo hinh", f"XGBClassifier ({cache.get('bound_source_name', 'Olist')})"])
    writer.writerow(["Nguong loc toi thieu", f">= {min_prob * 100.0:.1f}%"])
    writer.writerow([])
    writer.writerow(
        [
            "customer_unique_id",
            "priority_ranking_score_%",
            "calibrated_repurchase_prob_platt_%",
            "priority_tier",
            "recency_days",
            "frequency",
            f"monetary_{cur}",
            "avg_review",
            "state",
            "category",
        ]
    )

    for pos in order_desc:
        prob = float(target_probs[pos])
        if prob < min_prob:
            break
        cid = str(target_ids[pos])
        if q and q not in cid.lower():
            continue
        p_pct = round(prob * 100.0, 2)
        cal_pct = round(float(target_cal_probs[pos] * 100.0), 2) if target_cal_probs is not None else ""
        d = target_disp.iloc[pos]
        writer.writerow(
            safe_csv_row(
                [
                    cid,
                    p_pct,
                    cal_pct,
                    _priority_tier(p_pct)["label"],
                    round(float(d["recency"]), 1) if "recency" in d else "--",
                    int(round(float(d["frequency"]))) if "frequency" in d else "--",
                    round(float(d["monetary"]), 2) if "monetary" in d else "--",
                    round(float(d["avg_review"]), 1) if "avg_review" in d else "--",
                    d["state"] if "state" in d else "--",
                    format_category_vi(str(d["category"])) if "category" in d else "--",
                ]
            )
        )

    return buf.getvalue().encode("utf-8-sig")
