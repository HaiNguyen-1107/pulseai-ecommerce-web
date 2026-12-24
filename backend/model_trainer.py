"""Đánh giá đa chiều 4 mô hình ML và chạy Pipeline huấn luyện lại chống rò rỉ dữ liệu cho Trang 5."""

from __future__ import annotations

import csv
import io
import threading
import time
import warnings
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from imblearn.over_sampling import SMOTE
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import StratifiedKFold, train_test_split
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler, TargetEncoder
from xgboost import XGBClassifier

from backend.csv_utils import safe_csv_row
from backend.db import load_orders_data, resolve_analysis_cutoff_ts
from backend.prediction_shap import reset_active_predict_bundle, set_active_predict_bundle

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "models"
DATA_ML_PATH = BASE_DIR / "data" / "customer_features_ml.csv"
OLIST_EVAL_CACHE_PATH = MODELS_DIR / "olist_eval_cache.joblib"

MODEL_ORDER = [
    "Logistic Regression",
    "XGBoost",
    "Random Forest",
    "Neural Network (MLP)",
]

MODEL_COLORS = {
    "Logistic Regression": "#2563EB",
    "XGBoost": "#EA580C",
    "Random Forest": "#16A34A",
    "Neural Network (MLP)": "#7C3AED",
}

_TRAINER_LOCK = threading.Lock()
_OLIST_BASELINE_MEM: dict[str, Any] | None = None
_CUSTOM_RUNS: dict[str, dict[str, Any]] = {}
_MAX_CUSTOM_RUNS = 6


def _active_source_signature(meta: dict[str, Any]) -> str:
    """Tạo khóa nhận diện duy nhất gắn với dataset_id của bộ dữ liệu đang kích hoạt."""
    win = meta.get("window_override") or meta.get("ml_compatibility", {}).get("cohort_window_days") or 180
    return "|".join(
        [
            str(meta.get("dataset_id", "olist_baseline")),
            str(meta.get("source_mode", "olist")),
            str(meta.get("source_name", "")),
            str(meta.get("total_rows", 0)),
            str(meta.get("cutoff_date", "")),
            str(win),
            str(meta.get("currency", "BRL")),
        ]
    )


def _downsample_roc(y_true: np.ndarray, y_proba: np.ndarray, max_points: int = 200) -> list[dict[str, float]]:
    """Tính đường cong ROC thực tế từ (y_true, y_proba) và giảm mật độ điểm mượt mà cho Plotly."""
    if len(np.unique(y_true)) < 2:
        return [{"fpr": 0.0, "tpr": 0.0}, {"fpr": 1.0, "tpr": 1.0}]
    fpr, tpr, _ = roc_curve(y_true, y_proba)
    if len(fpr) > max_points:
        idx = np.unique(np.linspace(0, len(fpr) - 1, max_points, dtype=int))
        fpr = fpr[idx]
        tpr = tpr[idx]
    return [{"fpr": round(float(f), 4), "tpr": round(float(t), 4)} for f, t in zip(fpr, tpr)]


def _downsample_pr(y_true: np.ndarray, y_proba: np.ndarray, max_points: int = 200) -> list[dict[str, float]]:
    """Tính đường cong Precision-Recall thực tế từ (y_true, y_proba) và giảm mật độ điểm mượt mà cho Plotly."""
    if len(np.unique(y_true)) < 2:
        base = float(np.mean(y_true)) if len(y_true) > 0 else 0.0
        return [{"recall": 0.0, "precision": base}, {"recall": 1.0, "precision": base}]
    precision, recall, _ = precision_recall_curve(y_true, y_proba)
    # Sắp theo recall tăng dần [0 -> 1]
    order = np.argsort(recall)
    recall = recall[order]
    precision = precision[order]
    if len(recall) > max_points:
        idx = np.unique(np.linspace(0, len(recall) - 1, max_points, dtype=int))
        recall = recall[idx]
        precision = precision[idx]
    return [{"recall": round(float(r), 4), "precision": round(float(p), 4)} for r, p in zip(recall, precision)]


def _compute_confusion_detail(
    y_true: np.ndarray, y_proba: np.ndarray, model_name: str, threshold: float = 0.50
) -> dict[str, Any]:
    """Tính chính xác Ma trận Nhầm lẫn 2x2 và các chỉ số dẫn xuất tại ngưỡng xác suất chỉ định."""
    thr = max(0.05, min(0.95, float(threshold)))
    y_pred = (y_proba >= thr).astype(int)
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1])
    total = max(1, tn + fp + fn + tp)
    actual_neg = tn + fp
    actual_pos = tp + fn
    pred_pos = tp + fp

    precision = float(precision_score(y_true, y_pred, zero_division=0))
    recall = float(recall_score(y_true, y_pred, zero_division=0))
    f1 = float(f1_score(y_true, y_pred, zero_division=0))
    accuracy = float(accuracy_score(y_true, y_pred))
    specificity = (tn / actual_neg) if actual_neg > 0 else 0.0

    return {
        "model_name": model_name,
        "threshold": round(thr, 2),
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "tp": tp,
        "total": total,
        "actual_neg": actual_neg,
        "actual_pos": actual_pos,
        "pred_pos": pred_pos,
        "pct_total": {
            "tn": round(tn * 100.0 / total, 2),
            "fp": round(fp * 100.0 / total, 2),
            "fn": round(fn * 100.0 / total, 2),
            "tp": round(tp * 100.0 / total, 2),
        },
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "specificity": round(specificity, 4),
        "f1_score": round(f1, 4),
        "accuracy": round(accuracy, 4),
    }


def _evaluate_model_row(
    name: str,
    balancing: str,
    y_test: np.ndarray,
    y_proba: np.ndarray,
    train_seconds: float,
    threshold: float = 0.50,
) -> dict[str, Any]:
    """Tính đầy đủ bộ chỉ số đánh giá đa chiều cho một mô hình trên tập Test sạch."""
    thr = max(0.05, min(0.95, float(threshold)))
    y_pred = (y_proba >= thr).astype(int)
    has_both = len(np.unique(y_test)) >= 2

    k10 = max(1, int(len(y_test) * 0.10))
    baseline_rate = float(np.mean(y_test)) if len(y_test) > 0 else 0.0
    top10_idx = np.argsort(y_proba)[::-1][:k10]
    lift10 = float(np.mean(y_test[top10_idx]) / baseline_rate) if baseline_rate > 0 else 0.0
    total_pos = int(np.sum(y_test))
    recall10 = float(np.sum(y_test[top10_idx]) / total_pos) if total_pos > 0 else 0.0

    roc_val = float(roc_auc_score(y_test, y_proba)) if has_both else 0.5
    pr_val = float(average_precision_score(y_test, y_proba)) if has_both else 0.0

    return {
        "model_name": name,
        "balancing": balancing,
        "roc_auc": round(roc_val, 4),
        "pr_auc": round(pr_val, 4),
        "recall": round(float(recall_score(y_test, y_pred, zero_division=0)), 4),
        "precision": round(float(precision_score(y_test, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_test, y_pred, zero_division=0)), 4),
        "accuracy": round(float(accuracy_score(y_test, y_pred)), 4),
        "lift10": round(lift10, 2),
        "recall10": round(recall10, 4),
        "train_seconds": round(float(train_seconds), 2),
        "tp_count": int(np.sum((y_test == 1) & (y_pred == 1))),
        "total_pos": total_pos,
    }


def _ensure_olist_baseline() -> dict[str, Any]:
    """Nạp hoặc tái lập chính xác 1 lần đường cơ sở 4 mô hình Olist từ Notebook 02 và lưu cache."""
    global _OLIST_BASELINE_MEM

    with _TRAINER_LOCK:
        if _OLIST_BASELINE_MEM is not None:
            return _OLIST_BASELINE_MEM

        if OLIST_EVAL_CACHE_PATH.exists():
            cached = joblib.load(OLIST_EVAL_CACHE_PATH)
            if "pr_curves" in cached and "baseline_pos_rate" in cached:
                _OLIST_BASELINE_MEM = cached
                return cached

        df_ml = pd.read_csv(DATA_ML_PATH)
        artifacts = joblib.load(MODELS_DIR / "preprocess_artifacts.joblib")
        scaler = joblib.load(MODELS_DIR / "scaler.joblib")
        all_models_path = MODELS_DIR / "all_trained_models.joblib"
        saved_models = joblib.load(all_models_path) if all_models_path.exists() else {}
        xgb_model = saved_models.get("XGBoost", joblib.load(MODELS_DIR / "best_model_xgboost.joblib"))
        df_cmp = pd.read_csv(MODELS_DIR / "model_comparison.csv")

        num_cols: list[str] = list(artifacts["num_cols"])
        cat_cols: list[str] = list(artifacts["cat_cols"])
        log_cols: list[str] = list(artifacts["log_cols"])
        feature_cols: list[str] = list(artifacts["feature_cols"])
        smote_ratio: float = float(artifacts.get("smote_ratio", 0.30))

        X_all = df_ml[num_cols + cat_cols].copy()
        y_all = pd.to_numeric(df_ml["label"], errors="coerce").fillna(0).astype(int)

        X_train, X_test, y_train, y_test = train_test_split(
            X_all, y_all, test_size=0.2, random_state=42, stratify=y_all
        )
        X_train = X_train.copy()
        X_test = X_test.copy()

        medians = artifacts.get("impute_medians", {})
        for col in num_cols:
            med = float(medians.get(col, X_train[col].median()))
            X_train[col] = X_train[col].fillna(med)
            X_test[col] = X_test[col].fillna(med)
        for col in log_cols:
            X_train[col] = np.log1p(X_train[col].clip(lower=0))
            X_test[col] = np.log1p(X_test[col].clip(lower=0))
        for col in cat_cols:
            X_train[col] = X_train[col].fillna("missing").astype(str)
            X_test[col] = X_test[col].fillna("missing").astype(str)

        te_saved = artifacts.get("target_encoder")
        if te_saved is not None:
            test_enc = te_saved.transform(X_test[cat_cols])
            for j, col in enumerate(cat_cols):
                X_test[col] = test_enc[:, j]
        else:
            te_skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
            te_tr = TargetEncoder(target_type="binary", smooth=30.0, cv=te_skf)
            te_tr.fit(X_train[cat_cols], y_train)
            test_enc = te_tr.transform(X_test[cat_cols])
            for j, col in enumerate(cat_cols):
                X_test[col] = test_enc[:, j]

        X_test_scaled = scaler.transform(X_test[feature_cols])

        n_pos_tr = int((y_train == 1).sum())
        n_neg_tr = int((y_train == 0).sum())
        sm_pos = int(round(n_neg_tr * smote_ratio))
        sm_tot = n_neg_tr + sm_pos

        lr_model = saved_models["Logistic Regression"]
        rf_model = saved_models["Random Forest"]
        mlp_model = saved_models["Neural Network (MLP)"]

        y_test_arr = y_test.to_numpy(dtype=int)
        probas = {
            "Logistic Regression": lr_model.predict_proba(X_test_scaled)[:, 1].astype(np.float32),
            "XGBoost": xgb_model.predict_proba(X_test_scaled)[:, 1].astype(np.float32),
            "Random Forest": rf_model.predict_proba(X_test_scaled)[:, 1].astype(np.float32),
            "Neural Network (MLP)": mlp_model.predict_proba(X_test_scaled)[:, 1].astype(np.float32),
        }

        time_map: dict[str, float] = {"Logistic Regression": 0.04, "XGBoost": 0.21, "Random Forest": 0.87, "Neural Network (MLP)": 2.07}
        bal_map: dict[str, str] = {
            "Logistic Regression": "Class Weight Balanced",
            "XGBoost": "scale_pos_weight=86.8",
            "Random Forest": "Class Weight Balanced",
            "Neural Network (MLP)": f"SMOTE ratio={smote_ratio}",
        }
        for _, row in df_cmp.iterrows():
            nm = str(row["Mô hình"])
            time_map[nm] = float(row["Thời gian (s)"])
            bal_map[nm] = str(row["Cân bằng"])

        art_cv_mean = artifacts.get("cv_scores", {})
        art_cv_std = artifacts.get("cv_stds", {})
        cv_scores = {
            nm: {"mean": float(art_cv_mean[nm]), "std": float(art_cv_std.get(nm, 0.0))}
            for nm in MODEL_ORDER
            if nm in art_cv_mean
        }

        roc_curves = {
            nm: {
                "model_name": nm,
                "auc": round(float(roc_auc_score(y_test_arr, probas[nm])), 4),
                "color": MODEL_COLORS[nm],
                "points": _downsample_roc(y_test_arr, probas[nm]),
            }
            for nm in MODEL_ORDER
        }
        pr_curves = {
            nm: {
                "model_name": nm,
                "pr_auc": round(float(average_precision_score(y_test_arr, probas[nm])), 4),
                "color": MODEL_COLORS[nm],
                "points": _downsample_pr(y_test_arr, probas[nm]),
            }
            for nm in MODEL_ORDER
        }
        baseline_pos_rate = round(float(y_test_arr.mean()), 4) if len(y_test_arr) > 0 else 0.0

        smote_stats = {
            "smote_applied": True,
            "k_neighbors": 5,
            "before": {
                "neg": n_neg_tr,
                "pos": n_pos_tr,
                "total": n_neg_tr + n_pos_tr,
                "neg_pct": round(n_neg_tr * 100.0 / (n_neg_tr + n_pos_tr), 2),
                "pos_pct": round(n_pos_tr * 100.0 / (n_neg_tr + n_pos_tr), 2),
                "imbalance_ratio": round(n_neg_tr / max(1, n_pos_tr), 1),
            },
            "after": {
                "neg": n_neg_tr,
                "pos": sm_pos,
                "synthetic_pos": max(0, sm_pos - n_pos_tr),
                "total": sm_tot,
                "neg_pct": round(n_neg_tr * 100.0 / sm_tot, 1),
                "pos_pct": round(sm_pos * 100.0 / sm_tot, 1),
            },
            "test_total": int(len(y_test_arr)),
            "test_pos": int(y_test_arr.sum()),
            "test_pos_pct": round(float(y_test_arr.mean() * 100.0), 2),
        }

        payload = {
            "source_mode": "olist",
            "source_name": "Dữ liệu gốc Olist",
            "currency": "BRL",
            "snapshot_date": str(artifacts.get("snapshot_date", "2018-02-28")),
            "snapshot_date_vi": pd.Timestamp(artifacts.get("snapshot_date", "2018-02-28")).strftime("%d/%m/%Y"),
            "window_days": int(artifacts.get("window_days", 180)),
            "total_customers": int(len(df_ml)),
            "total_positives": int(y_all.sum()),
            "train_total": int(len(y_train)),
            "test_total": int(len(y_test_arr)),
            "feature_cols": feature_cols,
            "y_test": y_test_arr,
            "probas": probas,
            "training_times": time_map,
            "balancing": bal_map,
            "cv_scores": cv_scores,
            "cv_folds": 5,
            "roc_curves": roc_curves,
            "pr_curves": pr_curves,
            "baseline_pos_rate": baseline_pos_rate,
            "smote_stats": smote_stats,
            "is_retrained": False,
            "applied_to_predict": True,
        }

        joblib.dump(payload, OLIST_EVAL_CACHE_PATH, compress=3)
        _OLIST_BASELINE_MEM = payload
        return payload


def _extract_custom_ml_snapshot(orders_df: pd.DataFrame, db_meta: dict[str, Any]) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Dựng bảng đặc trưng khách hàng chống rò rỉ thời gian từ CSV cửa hàng đang kích hoạt."""
    win_days = int(db_meta.get("window_override") or db_meta.get("ml_compatibility", {}).get("cohort_window_days") or 90)
    cohort_repeats = int(db_meta.get("ml_compatibility", {}).get("cohort_repeat_count", 0))
    signals = db_meta.get("available_signals", {})

    if len(orders_df) == 0:
        return pd.DataFrame(), {
            "cohort_repeat_count": 0,
            "window_days": win_days,
            "snapshot_date": "",
            "snapshot_date_vi": "--",
            "snapshot_customers": 0,
            "snapshot_positives": 0,
            "snapshot_pos_rate_pct": 0.0,
            "can_train": False,
            "reason": "Tệp dữ liệu hiện đang rỗng.",
        }

    last_valid_ts = orders_df["order_purchase_timestamp"].max()
    cutoff_ts = resolve_analysis_cutoff_ts(orders_df, db_meta)
    label_end_ts = cutoff_ts
    snap_ts = label_end_ts - pd.Timedelta(days=win_days)

    # Nếu khoảng [last_valid_ts .. cutoff_ts] không có đơn giao hoàn tất (do độ trễ vận chuyển bị lọc ở Trang 2)
    # khiến cửa sổ nhãn (snap_ts, cutoff_ts] hụt ca dương tối thiểu (< 10), tự động neo cửa sổ nhãn huấn luyện
    # về đúng 60 ngày hoàn tất gần nhất (last_valid_ts - win_days -> last_valid_ts) trong khi mốc chấm điểm
    # vận hành & Recency RFM vẫn giữ nghiêm ngặt tại cutoff_date.
    if pd.notna(last_valid_ts) and cutoff_ts > last_valid_ts:
        _pre_ids = set(orders_df.loc[orders_df["order_purchase_timestamp"] <= snap_ts, "customer_unique_id"].unique())
        _win_ids = set(
            orders_df.loc[
                (orders_df["order_purchase_timestamp"] > snap_ts)
                & (orders_df["order_purchase_timestamp"] <= cutoff_ts),
                "customer_unique_id",
            ].unique()
        )
        if len(_pre_ids & _win_ids) < 10:
            label_end_ts = last_valid_ts
            snap_ts = label_end_ts - pd.Timedelta(days=win_days)

    # Lọc chặt đơn lịch sử trước ngày chốt theo từng dòng (giống hệt Notebook 01 Olist):
    # Nếu CSV có ngày giao hàng thì chỉ nhận đơn có ngày giao hợp lệ và <= snap_ts (không để lọt đơn thiếu ngày giao).
    before_mask = orders_df["order_purchase_timestamp"] <= snap_ts
    has_deliv_ts = "order_delivered_timestamp" in orders_df.columns and orders_df["order_delivered_timestamp"].notna().any()
    if has_deliv_ts:
        before_mask = (
            before_mask
            & orders_df["order_delivered_timestamp"].notna()
            & (orders_df["order_delivered_timestamp"] <= snap_ts)
        )
    df_before = orders_df.loc[before_mask].sort_values("order_purchase_timestamp").copy()

    # Chống rò rỉ điểm đánh giá theo TỪNG DÒNG (giống hệt Notebook 01 Olist):
    # Khi bật strict_review_leakage=True, mọi dòng thiếu ngày đánh giá (NaT) hoặc có ngày > snap_ts đều bị che NaN,
    # kể cả khi các dòng khác trong cùng cột có ngày hợp lệ.
    strict_rev = bool(db_meta.get("strict_review_leakage", True))
    if "review_score" in df_before.columns:
        if "review_creation_timestamp" in df_before.columns:
            rev_ts = pd.to_datetime(df_before["review_creation_timestamp"], errors="coerce")
            fut_rev_mask = (rev_ts.isna() | (rev_ts > snap_ts)) if strict_rev else (rev_ts.notna() & (rev_ts > snap_ts))
            df_before.loc[fut_rev_mask, "review_score"] = np.nan
        elif strict_rev:
            df_before["review_score"] = np.nan

    if has_deliv_ts:
        df_before["delivery_days"] = (
            (df_before["order_delivered_timestamp"] - df_before["order_purchase_timestamp"]).dt.total_seconds() / 86400.0
        ).clip(lower=0.0)

    df_window = orders_df[
        (orders_df["order_purchase_timestamp"] > snap_ts)
        & (orders_df["order_purchase_timestamp"] <= label_end_ts)
    ]

    if len(df_before) == 0:
        return pd.DataFrame(), {
            "cohort_repeat_count": cohort_repeats,
            "window_days": win_days,
            "snapshot_date": snap_ts.strftime("%Y-%m-%d"),
            "snapshot_date_vi": snap_ts.strftime("%d/%m/%Y"),
            "snapshot_customers": 0,
            "snapshot_positives": 0,
            "snapshot_pos_rate_pct": 0.0,
            "can_train": False,
            "reason": (
                f"Không có đơn hàng nào trước mốc chốt {snap_ts.strftime('%d/%m/%Y')} cho cửa sổ {win_days} ngày. "
                "Vui lòng giảm cửa sổ ngày ở mục Nguồn dữ liệu hoặc khôi phục dữ liệu chuẩn Olist."
            ),
        }

    agg_spec: dict[str, tuple[str, str]] = {
        "last_purchase": ("order_purchase_timestamp", "max"),
        "frequency": ("order_id", "count"),
        "monetary": ("order_value", "sum"),
        "price_sum": ("price", "sum"),
        "freight_sum": ("freight_value", "sum"),
        "avg_review": ("review_score", "mean"),
        "installments_max": ("max_installments", "max"),
        "n_items_sum": ("n_items", "sum"),
        "state": ("customer_state", "last"),
    }
    if has_deliv_ts:
        agg_spec["avg_delivery_days"] = ("delivery_days", "mean")

    agg = df_before.groupby("customer_unique_id").agg(**agg_spec).reset_index()

    agg["recency"] = ((snap_ts - agg["last_purchase"]).dt.total_seconds() / 86400.0).clip(lower=0.0)
    agg["freight_ratio"] = 0.0
    total_order_cost = agg["price_sum"] + agg["freight_sum"]
    pos_cost = total_order_cost > 0
    agg.loc[pos_cost, "freight_ratio"] = agg.loc[pos_cost, "freight_sum"] / total_order_cost[pos_cost]

    buyers_in_win = set(df_window["customer_unique_id"].astype(str).unique())
    agg["label"] = agg["customer_unique_id"].astype(str).isin(buyers_in_win).astype(int)

    # Giữ đúng các cột đặc trưng thực sự có tín hiệu và phương sai > 0 trong CSV cửa hàng
    drop_cols = ["last_purchase", "price_sum", "freight_sum"]
    if not signals.get("review", False) or agg["avg_review"].notna().sum() == 0:
        drop_cols.append("avg_review")
    if not signals.get("freight", False):
        drop_cols.append("freight_ratio")
    if not signals.get("installments", False):
        drop_cols.append("installments_max")
    if not signals.get("state", False):
        drop_cols.append("state")
    # Nếu ở chế độ mỗi dòng 1 đơn (dedup) không có số lượng sản phẩm riêng, n_items_sum trùng hệt frequency -> loại để SHAP không gây hiểu nhầm
    if (
        "n_items_sum" in agg.columns
        and (agg["n_items_sum"].astype(float) == agg["frequency"].astype(float)).all()
    ):
        drop_cols.append("n_items_sum")
    if "n_items_sum" in agg.columns and agg["n_items_sum"].nunique(dropna=True) <= 1:
        drop_cols.append("n_items_sum")
    agg = agg.drop(columns=[c for c in drop_cols if c in agg.columns])

    snap_cust = int(len(agg))
    snap_pos = int(agg["label"].sum())
    snap_neg = snap_cust - snap_pos
    can_train = bool(cohort_repeats >= 30 and snap_cust >= 40 and snap_pos >= 10 and snap_neg >= 10)

    if can_train:
        reason = (
            f"Cohort {win_days} ngày có {cohort_repeats:,} khách mua lặp (>= 30) và {snap_cust:,} khách trước mốc "
            f"{snap_ts.strftime('%d/%m/%Y')} ({snap_pos} ca mua lại = {snap_pos * 100.0 / snap_cust:.1f}%), đủ điều kiện huấn luyện 4 mô hình."
        )
    else:
        reason = (
            f"Tệp CSV đang nạp hiện có {cohort_repeats:,} khách mua lại trong Cohort (< 30) hoặc chỉ có {snap_pos} ca dương trước mốc "
            f"{snap_ts.strftime('%d/%m/%Y')}, chưa đủ mẫu tối thiểu để huấn luyện lại 4 mô hình đáng tin cậy. "
            "Hãy mở rộng cửa sổ ngày ở mục Nguồn dữ liệu hoặc khôi phục bộ trọng số chuẩn Olist."
        )

    return agg, {
        "cohort_repeat_count": cohort_repeats,
        "window_days": win_days,
        "snapshot_date": snap_ts.strftime("%Y-%m-%d"),
        "snapshot_date_vi": snap_ts.strftime("%d/%m/%Y"),
        "snapshot_customers": snap_cust,
        "snapshot_positives": snap_pos,
        "snapshot_pos_rate_pct": round(snap_pos * 100.0 / max(1, snap_cust), 2),
        "can_train": can_train,
        "reason": reason,
    }


def _select_feature_columns(df_ml: pd.DataFrame) -> tuple[list[str], list[str], list[str]]:
    """Chọn cột đặc trưng sạch từ bảng ML tương thích với cấu trúc Notebook 02."""
    preferred_num = [
        "recency",
        "frequency",
        "monetary",
        "avg_review",
        "freight_ratio",
        "installments_max",
        "n_items_sum",
        "n_categories",
        "avg_delivery_days",
    ]
    preferred_cat = ["state", "category"]
    log_candidates = ["frequency", "monetary", "installments_max", "n_items_sum", "avg_delivery_days"]

    num_cols = [c for c in preferred_num if c in df_ml.columns]
    cat_cols = [c for c in preferred_cat if c in df_ml.columns]
    log_cols = [c for c in log_candidates if c in num_cols]
    return num_cols, cat_cols, log_cols


def _preprocess_split_no_leakage(
    X_train_raw: pd.DataFrame,
    X_test_raw: pd.DataFrame,
    y_train: pd.Series,
    num_cols: list[str],
    cat_cols: list[str],
    log_cols: list[str],
) -> tuple[np.ndarray, np.ndarray, StandardScaler, dict[str, Any]]:
    """Thực thi chuẩn tiền xử lý chống rò rỉ dữ liệu: Median(Train) -> log1p -> TargetEncoder(Train) -> StandardScaler(Train)."""
    xtr = X_train_raw.copy()
    xte = X_test_raw.copy()

    impute_medians: dict[str, float] = {}
    for col in num_cols:
        xtr[col] = pd.to_numeric(xtr[col], errors="coerce")
        xte[col] = pd.to_numeric(xte[col], errors="coerce")
        med = float(xtr[col].median()) if xtr[col].notna().any() else 0.0
        impute_medians[col] = med
        xtr[col] = xtr[col].fillna(med)
        xte[col] = xte[col].fillna(med)

    for col in log_cols:
        xtr[col] = np.log1p(xtr[col].clip(lower=0.0))
        xte[col] = np.log1p(xte[col].clip(lower=0.0))

    target_encoder = None
    if len(cat_cols) > 0:
        for col in cat_cols:
            xtr[col] = xtr[col].fillna("missing").astype(str)
            xte[col] = xte[col].fillna("missing").astype(str)

        n_pos_tr = int((y_train == 1).sum())
        n_neg_tr = int((y_train == 0).sum())
        te_cv = min(5, n_pos_tr, n_neg_tr)
        if te_cv >= 2:
            te_skf = StratifiedKFold(n_splits=te_cv, shuffle=True, random_state=42)
            target_encoder = TargetEncoder(target_type="binary", smooth=30.0, cv=te_skf)
            tr_enc = target_encoder.fit_transform(xtr[cat_cols], y_train)
            te_enc = target_encoder.transform(xte[cat_cols])
            for j, col in enumerate(cat_cols):
                xtr[col] = tr_enc[:, j]
                xte[col] = te_enc[:, j]
        else:
            prior = float(y_train.mean())
            for col in cat_cols:
                fmap = xtr[col].value_counts(normalize=True).to_dict()
                xtr[col] = xtr[col].map(fmap).fillna(prior)
                xte[col] = xte[col].map(fmap).fillna(prior)

    feature_cols = num_cols + cat_cols
    scaler = StandardScaler()
    xtr_scaled = scaler.fit_transform(xtr[feature_cols])
    xte_scaled = scaler.transform(xte[feature_cols])

    artifacts = {
        "num_cols": num_cols,
        "cat_cols": cat_cols,
        "log_cols": log_cols,
        "feature_cols": feature_cols,
        "impute_medians": impute_medians,
        "target_encoder": target_encoder,
    }
    return xtr_scaled, xte_scaled, scaler, artifacts


def run_training_pipeline(
    use_smote: bool = True,
    threshold: float = 0.50,
    run_cv: bool = True,
) -> dict[str, Any]:
    """Chạy huấn luyện và kiểm định đủ 4 mô hình ML trên nguồn dữ liệu đang kích hoạt (không rò rỉ dữ liệu)."""
    orders_df, db_meta = load_orders_data(force_refresh=False)
    sig = _active_source_signature(db_meta)
    source_mode = db_meta.get("source_mode", "olist")

    if source_mode == "olist":
        df_ml = pd.read_csv(DATA_ML_PATH)
        snapshot_date = "2018-02-28"
        snapshot_date_vi = "28/02/2018"
        window_days = 180
        currency = "BRL"
        readiness = {
            "cohort_repeat_count": int(df_ml["label"].sum()),
            "window_days": window_days,
            "snapshot_date": snapshot_date,
            "snapshot_date_vi": snapshot_date_vi,
            "snapshot_customers": int(len(df_ml)),
            "snapshot_positives": int(df_ml["label"].sum()),
            "snapshot_pos_rate_pct": round(float(df_ml["label"].mean() * 100.0), 2),
            "can_train": True,
            "reason": "Tập chuẩn Olist (52.013 khách) đáp ứng đầy đủ điều kiện huấn luyện và kiểm định.",
        }
    else:
        df_ml, readiness = _extract_custom_ml_snapshot(orders_df, db_meta)
        snapshot_date = readiness["snapshot_date"]
        snapshot_date_vi = readiness["snapshot_date_vi"]
        window_days = int(readiness["window_days"])
        currency = str(db_meta.get("currency", "VND"))
        if not readiness["can_train"]:
            raise ValueError(readiness["reason"])

    num_cols, cat_cols, log_cols = _select_feature_columns(df_ml)
    X_all = df_ml[num_cols + cat_cols].copy()
    y_all = pd.to_numeric(df_ml["label"], errors="coerce").fillna(0).astype(int)

    strat_arg = y_all if (y_all.value_counts().min() >= 2 and int(len(y_all) * 0.2) >= 2) else None
    X_train, X_test, y_train, y_test = train_test_split(
        X_all, y_all, test_size=0.2, random_state=42, stratify=strat_arg
    )

    X_train_scaled, X_test_scaled, scaler, artifacts = _preprocess_split_no_leakage(
        X_train, X_test, y_train, num_cols, cat_cols, log_cols
    )
    artifacts["snapshot_date"] = snapshot_date
    artifacts["window_days"] = window_days

    n_pos_tr = int((y_train == 1).sum())
    n_neg_tr = int((y_train == 0).sum())
    smote_k = min(5, max(1, n_pos_tr - 1))
    smote_ratio = 0.30
    cur_pos_ratio = float(n_pos_tr / max(1, n_neg_tr))

    if use_smote and 2 <= n_pos_tr < n_neg_tr and cur_pos_ratio < smote_ratio:
        smote = SMOTE(sampling_strategy=smote_ratio, k_neighbors=smote_k, random_state=42)
        X_train_smote, y_train_smote = smote.fit_resample(X_train_scaled, y_train)
        smote_applied = True
        mlp_bal_label = f"SMOTE ratio={smote_ratio}"
    elif use_smote and 2 <= n_pos_tr < n_neg_tr and cur_pos_ratio < 0.85:
        smote = SMOTE(sampling_strategy=1.0, k_neighbors=smote_k, random_state=42)
        X_train_smote, y_train_smote = smote.fit_resample(X_train_scaled, y_train)
        smote_applied = True
        mlp_bal_label = "SMOTE 50:50"
    else:
        X_train_smote, y_train_smote = X_train_scaled, y_train
        smote_applied = False
        mlp_bal_label = "Không SMOTE (Gốc)"

    is_olist = source_mode == "olist"
    scale_pos_w = float(n_neg_tr / max(1, n_pos_tr))
    rf_leaf = 100 if is_olist else min(30, max(2, len(X_train) // 50))
    xgb_mcw = 80 if is_olist else min(30, max(2, len(X_train) // 50))

    configs = [
        (
            "Logistic Regression",
            LogisticRegression(max_iter=1000, C=0.005, class_weight="balanced", random_state=42),
            X_train_scaled,
            y_train,
            "Class Weight Balanced",
        ),
        (
            "Random Forest",
            RandomForestClassifier(
                n_estimators=200,
                max_depth=3,
                min_samples_leaf=rf_leaf,
                class_weight="balanced",
                random_state=42,
                n_jobs=-1,
            ),
            X_train_scaled,
            y_train,
            "Class Weight Balanced",
        ),
        (
            "XGBoost",
            XGBClassifier(
                n_estimators=150,
                max_depth=2,
                learning_rate=0.02,
                min_child_weight=xgb_mcw,
                subsample=0.8,
                colsample_bytree=0.8,
                reg_lambda=10.0,
                scale_pos_weight=scale_pos_w,
                random_state=42,
                eval_metric="logloss",
                verbosity=0,
            ),
            X_train_scaled,
            y_train,
            f"scale_pos_weight={scale_pos_w:.1f}",
        ),
        (
            "Neural Network (MLP)",
            MLPClassifier(
                hidden_layer_sizes=(16,),
                max_iter=300,
                alpha=5.0,
                random_state=42,
                early_stopping=False,
            ),
            X_train_smote,
            y_train_smote,
            mlp_bal_label,
        ),
    ]

    trained_models: dict[str, Any] = {}
    training_times: dict[str, float] = {}
    bal_map: dict[str, str] = {}
    probas: dict[str, np.ndarray] = {}

    for nm, clf, x_fit, y_fit, bal_txt in configs:
        t0 = time.perf_counter()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            clf.fit(x_fit, y_fit)
        elapsed = time.perf_counter() - t0
        trained_models[nm] = clf
        training_times[nm] = round(elapsed, 2)
        bal_map[nm] = bal_txt
        probas[nm] = clf.predict_proba(X_test_scaled)[:, 1].astype(np.float32)

    # Hiệu chuẩn xác suất Platt Scaling 5-Fold OOF tách sạch 100% (tiền xử lý + XGBoost khớp riêng trong từng Fold)
    xgb_cal_model = None
    cal_splits = min(5, n_pos_tr, n_neg_tr)
    if cal_splits >= 2:
        try:
            cal_cv = StratifiedKFold(n_splits=cal_splits, shuffle=True, random_state=42)
            oof_xgb_logits = np.zeros(len(X_train), dtype=float)
            for tr_c, va_c in cal_cv.split(X_train, y_train):
                xtr_c_s, xva_c_s, _, _ = _preprocess_split_no_leakage(
                    X_train.iloc[tr_c], X_train.iloc[va_c], y_train.iloc[tr_c], num_cols, cat_cols, log_cols
                )
                ytr_c = y_train.iloc[tr_c]
                sp_c = float(int((ytr_c == 0).sum()) / max(1, int((ytr_c == 1).sum())))
                xgb_cal_fold = XGBClassifier(
                    n_estimators=150,
                    max_depth=2,
                    learning_rate=0.02,
                    min_child_weight=xgb_mcw,
                    subsample=0.8,
                    colsample_bytree=0.8,
                    reg_lambda=10.0,
                    scale_pos_weight=sp_c,
                    random_state=42,
                    eval_metric="logloss",
                    verbosity=0,
                )
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    xgb_cal_fold.fit(xtr_c_s, ytr_c)
                p_va_c = np.clip(xgb_cal_fold.predict_proba(xva_c_s)[:, 1], 1e-6, 1.0 - 1e-6)
                oof_xgb_logits[va_c] = np.log(p_va_c / (1.0 - p_va_c))
            platt_lr = LogisticRegression(C=1e6, solver="lbfgs", max_iter=1000)
            platt_lr.fit(oof_xgb_logits.reshape(-1, 1), y_train)
            xgb_cal_model = {
                "type": "oof_platt_logit",
                "platt_lr": platt_lr,
                "coef": float(platt_lr.coef_[0, 0]),
                "intercept": float(platt_lr.intercept_[0]),
                "cv_folds": cal_splits,
            }
        except Exception:
            xgb_cal_model = None

    y_test_arr = y_test.to_numpy(dtype=int)

    # Kiểm chứng chéo 5-Fold Stratified CV CHỈ trên tập Train (X_train, y_train) — đồng bộ 100% Notebook 02 (khóa Test)
    cv_scores: dict[str, dict[str, float]] = {}
    n_cv_splits = min(5, n_pos_tr, n_neg_tr) if run_cv else 0
    if run_cv and n_cv_splits >= 2:
        fold_auc: dict[str, list[float]] = {nm: [] for nm in MODEL_ORDER}
        skf = StratifiedKFold(n_splits=n_cv_splits, shuffle=True, random_state=42)
        for tr_i, te_i in skf.split(X_train, y_train):
            xtr_s, xte_s, _, _ = _preprocess_split_no_leakage(
                X_train.iloc[tr_i], X_train.iloc[te_i], y_train.iloc[tr_i], num_cols, cat_cols, log_cols
            )
            ytr_f, yte_f = y_train.iloc[tr_i], y_train.iloc[te_i]
            n_pos_f = int((ytr_f == 1).sum())
            n_neg_f = int((ytr_f == 0).sum())
            sp_f = float(n_neg_f / max(1, n_pos_f))
            rf_leaf_f = 100 if is_olist else min(30, max(2, len(tr_i) // 50))
            xgb_mcw_f = 80 if is_olist else min(30, max(2, len(tr_i) // 50))

            if use_smote and 2 <= n_pos_f < n_neg_f and (n_pos_f / max(1, n_neg_f)) < smote_ratio:
                sm_f = SMOTE(sampling_strategy=smote_ratio, k_neighbors=min(5, max(1, n_pos_f - 1)), random_state=42)
                xtr_mlp, ytr_mlp = sm_f.fit_resample(xtr_s, ytr_f)
            elif use_smote and 2 <= n_pos_f < n_neg_f and (n_pos_f / max(1, n_neg_f)) < 0.85:
                sm_f = SMOTE(sampling_strategy=1.0, k_neighbors=min(5, max(1, n_pos_f - 1)), random_state=42)
                xtr_mlp, ytr_mlp = sm_f.fit_resample(xtr_s, ytr_f)
            else:
                xtr_mlp, ytr_mlp = xtr_s, ytr_f

            fold_clfs = [
                ("Logistic Regression", LogisticRegression(max_iter=1000, C=0.005, class_weight="balanced", random_state=42), xtr_s, ytr_f),
                (
                    "XGBoost",
                    XGBClassifier(
                        n_estimators=150,
                        max_depth=2,
                        learning_rate=0.02,
                        min_child_weight=xgb_mcw_f,
                        subsample=0.8,
                        colsample_bytree=0.8,
                        reg_lambda=10.0,
                        scale_pos_weight=sp_f,
                        random_state=42,
                        eval_metric="logloss",
                        verbosity=0,
                    ),
                    xtr_s,
                    ytr_f,
                ),
                (
                    "Random Forest",
                    RandomForestClassifier(
                        n_estimators=200,
                        max_depth=3,
                        min_samples_leaf=rf_leaf_f,
                        class_weight="balanced",
                        random_state=42,
                        n_jobs=-1,
                    ),
                    xtr_s,
                    ytr_f,
                ),
                (
                    "Neural Network (MLP)",
                    MLPClassifier(
                        hidden_layer_sizes=(16,),
                        max_iter=300,
                        alpha=5.0,
                        random_state=42,
                        early_stopping=False,
                    ),
                    xtr_mlp,
                    ytr_mlp,
                ),
            ]
            for cname, cclf, cx, cy in fold_clfs:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    cclf.fit(cx, cy)
                if yte_f.nunique() >= 2:
                    fold_auc[cname].append(float(roc_auc_score(yte_f, cclf.predict_proba(xte_s)[:, 1])))
        for cname, vals in fold_auc.items():
            if vals:
                cv_scores[cname] = {"mean": round(float(np.mean(vals)), 4), "std": round(float(np.std(vals)), 4)}

    roc_curves = {
        nm: {
            "model_name": nm,
            "auc": round(float(roc_auc_score(y_test_arr, probas[nm])), 4) if len(np.unique(y_test_arr)) >= 2 else 0.5,
            "color": MODEL_COLORS[nm],
            "points": _downsample_roc(y_test_arr, probas[nm]),
        }
        for nm in MODEL_ORDER
    }
    pr_curves = {
        nm: {
            "model_name": nm,
            "pr_auc": round(float(average_precision_score(y_test_arr, probas[nm])), 4) if len(np.unique(y_test_arr)) >= 2 else 0.0,
            "color": MODEL_COLORS[nm],
            "points": _downsample_pr(y_test_arr, probas[nm]),
        }
        for nm in MODEL_ORDER
    }
    baseline_pos_rate = round(float(y_test_arr.mean()), 4) if len(y_test_arr) > 0 else 0.0

    smote_stats = {
        "smote_applied": smote_applied,
        "k_neighbors": smote_k if smote_applied else None,
        "before": {
            "neg": n_neg_tr,
            "pos": n_pos_tr,
            "total": n_neg_tr + n_pos_tr,
            "neg_pct": round(n_neg_tr * 100.0 / max(1, n_neg_tr + n_pos_tr), 2),
            "pos_pct": round(n_pos_tr * 100.0 / max(1, n_neg_tr + n_pos_tr), 2),
            "imbalance_ratio": round(n_neg_tr / max(1, n_pos_tr), 1),
        },
        "after": {
            "neg": int((y_train_smote == 0).sum()),
            "pos": int((y_train_smote == 1).sum()),
            "synthetic_pos": int((y_train_smote == 1).sum()) - n_pos_tr,
            "total": int(len(y_train_smote)),
            "neg_pct": round(float((y_train_smote == 0).mean() * 100.0), 1),
            "pos_pct": round(float((y_train_smote == 1).mean() * 100.0), 1),
        },
        "test_total": int(len(y_test_arr)),
        "test_pos": int(y_test_arr.sum()),
        "test_pos_pct": round(float(y_test_arr.mean() * 100.0), 2),
    }

    artifacts["cv_scores"] = {k: v["mean"] for k, v in cv_scores.items()}

    with _TRAINER_LOCK:
        if sig not in _CUSTOM_RUNS and len(_CUSTOM_RUNS) >= _MAX_CUSTOM_RUNS:
            _CUSTOM_RUNS.pop(next(iter(_CUSTOM_RUNS)), None)
        _CUSTOM_RUNS[sig] = {
            "source_sig": sig,
            "dataset_id": str(db_meta.get("dataset_id", "olist_baseline")),
            "source_mode": source_mode,
            "source_name": db_meta.get("source_name", "Dữ liệu hiện hành"),
            "currency": currency,
            "snapshot_date": snapshot_date,
            "snapshot_date_vi": snapshot_date_vi,
            "window_days": window_days,
            "total_customers": int(len(df_ml)),
            "total_positives": int(y_all.sum()),
            "train_total": int(len(y_train)),
            "test_total": int(len(y_test_arr)),
            "feature_cols": artifacts["feature_cols"],
            "y_test": y_test_arr,
            "probas": probas,
            "training_times": training_times,
            "balancing": bal_map,
            "cv_scores": cv_scores,
            "cv_folds": n_cv_splits if n_cv_splits >= 2 else 0,
            "roc_curves": roc_curves,
            "pr_curves": pr_curves,
            "baseline_pos_rate": baseline_pos_rate,
            "smote_stats": smote_stats,
            "xgb_model": trained_models["XGBoost"],
            "xgb_cal_model": xgb_cal_model,
            "xgb_balancing": bal_map["XGBoost"],
            "scaler": scaler,
            "artifacts": artifacts,
            "df_ml": df_ml,
            "is_retrained": True,
            "applied_to_predict": False,
        }

    return get_models_overview(threshold=threshold, selected_model="XGBoost")


def _select_active_eval_state() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """Chọn trạng thái đánh giá đang hiệu lực (bản vừa huấn luyện nếu khớp nguồn hoặc Olist chuẩn)."""
    orders_df, db_meta = load_orders_data(force_refresh=False)
    sig = _active_source_signature(db_meta)

    if db_meta.get("source_mode", "olist") == "olist":
        readiness = {
            "cohort_repeat_count": 593,
            "window_days": 180,
            "snapshot_date": "2018-02-28",
            "snapshot_date_vi": "28/02/2018",
            "snapshot_customers": 52013,
            "snapshot_positives": 593,
            "snapshot_pos_rate_pct": 1.14,
            "can_train": True,
            "reason": "Tập chuẩn Olist (52.013 khách) đã kiểm chứng đầy đủ 4 mô hình.",
        }
    else:
        _, readiness = _extract_custom_ml_snapshot(orders_df, db_meta)

    with _TRAINER_LOCK:
        custom_run = _CUSTOM_RUNS.get(sig)

    if custom_run is not None:
        return custom_run, db_meta, readiness

    baseline = _ensure_olist_baseline()
    return baseline, db_meta, readiness


def _build_full_payload(
    eval_state: dict[str, Any],
    db_meta: dict[str, Any],
    readiness: dict[str, Any],
    threshold: float = 0.50,
    selected_model: str = "XGBoost",
) -> dict[str, Any]:
    """Đóng gói toàn bộ dữ liệu trả về cho Trang 5 (KPI, bảng 4 mô hình, ROC, Confusion Matrix, SMOTE)."""
    thr = max(0.05, min(0.95, float(threshold)))
    sel_model = selected_model if selected_model in MODEL_ORDER else "XGBoost"

    y_test = eval_state["y_test"]
    probas = eval_state["probas"]
    rows: list[dict[str, Any]] = []
    for nm in MODEL_ORDER:
        rows.append(
            _evaluate_model_row(
                name=nm,
                balancing=eval_state["balancing"][nm],
                y_test=y_test,
                y_proba=probas[nm],
                train_seconds=eval_state["training_times"][nm],
                threshold=thr,
            )
        )

    best_roc_row = max(rows, key=lambda r: r["roc_auc"])
    best_pr_row = max(rows, key=lambda r: r["pr_auc"])
    best_rec_row = max(rows, key=lambda r: r["recall"])
    cv_scores = eval_state.get("cv_scores") or {}
    selected_cv_name = (
        max(cv_scores.keys(), key=lambda k: float(cv_scores[k].get("mean", 0.0)))
        if cv_scores
        else "XGBoost"
    )

    for r in rows:
        nm = r["model_name"]
        r["cv_mean"] = float(cv_scores[nm]["mean"]) if nm in cv_scores else None
        r["cv_std"] = float(cv_scores[nm]["std"]) if nm in cv_scores else None
        r["is_selected_cv"] = nm == selected_cv_name
        tags = []
        if nm == selected_cv_name and cv_scores:
            tags.append("#1 5-Fold CV")
        if nm == "XGBoost":
            if nm == best_pr_row["model_name"]:
                tags.append("PR-AUC cao nhất · Đang dùng SHAP")
            else:
                tags.append("Đang dùng SHAP")
        elif nm == best_roc_row["model_name"]:
            tags.append("Dẫn đầu ROC-AUC Test")
        elif nm == best_pr_row["model_name"]:
            tags.append("Dẫn đầu PR-AUC")
        elif nm == "Random Forest":
            tags.append("Đối chứng cụm cây")
        elif nm == "Neural Network (MLP)":
            tags.append("Mạng nơ-ron đa tầng")
        r["role_label"] = " · ".join(tags) if tags else "Đối chứng"
        r["is_best_roc"] = nm == best_roc_row["model_name"]
        r["is_shap_model"] = nm == "XGBoost"

    # Sắp xếp giảm dần theo 5-Fold CV trên tập Train (chọn mô hình theo CV, Test chỉ báo cáo cuối)
    rows.sort(
        key=lambda r: (float(r["cv_mean"]) if r["cv_mean"] is not None else -1.0, float(r["roc_auc"])),
        reverse=True,
    )

    xgb_row = next(r for r in rows if r["model_name"] == "XGBoost")
    rf_row = next(r for r in rows if r["model_name"] == "Random Forest")
    pr_vs_rf_pct = (
        round((xgb_row["pr_auc"] - rf_row["pr_auc"]) * 100.0 / rf_row["pr_auc"], 2)
        if rf_row["pr_auc"] > 0
        else 0.0
    )

    sm = eval_state["smote_stats"]
    sm_before = sm["before"]
    sm_after = sm["after"]

    kpis = {
        "best_roc": {
            "model_name": best_roc_row["model_name"],
            "roc_auc": best_roc_row["roc_auc"],
            "cv_mean": eval_state["cv_scores"].get(best_roc_row["model_name"], {}).get("mean"),
            "lift10": best_roc_row["lift10"],
        },
        "shap_model": {
            "model_name": "XGBoost",
            "pr_auc": xgb_row["pr_auc"],
            "roc_auc": xgb_row["roc_auc"],
            "cv_mean": eval_state["cv_scores"].get("XGBoost", {}).get("mean"),
            "pr_vs_rf_pct": pr_vs_rf_pct,
            "is_applied_to_predict": bool(eval_state.get("applied_to_predict", False)),
        },
        "best_recall": {
            "model_name": best_rec_row["model_name"],
            "recall_pct": round(best_rec_row["recall"] * 100.0, 2),
            "tp_count": best_rec_row["tp_count"],
            "total_pos": best_rec_row["total_pos"],
            "threshold": round(thr, 2),
            "balancing_method": best_rec_row["balancing"],
            "smote_applied": "smote" in str(best_rec_row["balancing"]).lower(),
        },
        "validation_scope": {
            "train_total": eval_state["train_total"],
            "test_total": eval_state["test_total"],
            "test_pos": sm["test_pos"],
            "test_pos_pct": sm["test_pos_pct"],
            "train_pos_pct": sm_before["pos_pct"],
            "train_neg_pct": sm_before["neg_pct"],
            "snapshot_date_vi": eval_state["snapshot_date_vi"],
            "split_label": f"Chia 80/20 phân tầng (Snapshot {eval_state['snapshot_date_vi']}) · Không SMOTE",
        },
    }

    cm_detail = _compute_confusion_detail(y_test, probas[sel_model], sel_model, threshold=thr)

    base_rate = float(np.mean(y_test)) if len(y_test) > 0 else 0.0
    dummy_brier = round(float(np.mean((y_test - base_rate) ** 2)), 6) if len(y_test) > 0 else 0.0
    brier_cal_xgb = None
    try:
        art_meta = joblib.load(MODELS_DIR / "preprocess_artifacts.joblib") if eval_state.get("source_mode") == "olist" else {}
        if art_meta.get("brier_cal_xgb") is not None:
            brier_cal_xgb = float(art_meta["brier_cal_xgb"])
    except Exception:
        brier_cal_xgb = None

    return {
        "db_meta": db_meta,
        "selected_model_cv": selected_cv_name,
        "dummy_baseline": {
            "model_name": "Dummy (Prior Baseline)",
            "base_rate_pct": round(base_rate * 100.0, 2),
            "roc_auc": 0.5000,
            "pr_auc": round(base_rate, 4),
            "lift10": 1.00,
            "brier_dummy": dummy_brier,
            "brier_cal_xgb": brier_cal_xgb,
        },
        "dataset_match_eval": bool(
            db_meta.get("source_mode", "olist") == "olist"
            or eval_state.get("source_mode") == "custom_csv"
        ),
        "model_context": {
            "source_name": eval_state["source_name"],
            "source_mode": eval_state["source_mode"],
            "currency": eval_state["currency"],
            "snapshot_date_vi": eval_state["snapshot_date_vi"],
            "window_days": eval_state["window_days"],
            "total_customers": eval_state["total_customers"],
            "total_positives": eval_state["total_positives"],
            "train_total": eval_state["train_total"],
            "test_total": eval_state["test_total"],
            "n_features": len(eval_state["feature_cols"]),
            "feature_cols": eval_state["feature_cols"],
            "threshold": round(thr, 2),
            "is_retrained": bool(eval_state.get("is_retrained", False)),
            "applied_to_predict": bool(eval_state.get("applied_to_predict", False)),
        },
        "readiness": readiness,
        "kpis": kpis,
        "comparison_table": rows,
        "cv_folds": int(eval_state.get("cv_folds", 5)),
        "cv_scores": eval_state["cv_scores"],
        "roc_curves": [eval_state["roc_curves"][nm] for nm in MODEL_ORDER],
        "pr_curves": [eval_state["pr_curves"][nm] for nm in MODEL_ORDER] if "pr_curves" in eval_state else [],
        "baseline_pos_rate": float(eval_state.get("baseline_pos_rate", sm["test_pos_pct"] / 100.0)),
        "confusion_matrix": cm_detail,
        "smote_summary": sm,
    }


def get_models_overview(threshold: float = 0.50, selected_model: str = "XGBoost") -> dict[str, Any]:
    """Lấy toàn bộ dữ liệu đánh giá 4 mô hình và cấu hình huấn luyện cho Trang 5."""
    eval_state, db_meta, readiness = _select_active_eval_state()
    return _build_full_payload(
        eval_state=eval_state,
        db_meta=db_meta,
        readiness=readiness,
        threshold=threshold,
        selected_model=selected_model,
    )


def get_confusion_matrix_detail(model_name: str = "XGBoost", threshold: float = 0.50) -> dict[str, Any]:
    """Tính lại Ma trận Nhầm lẫn 2x2 và bảng chỉ số theo ngưỡng trượt cho mô hình được chọn."""
    eval_state, db_meta, readiness = _select_active_eval_state()
    nm = model_name if model_name in MODEL_ORDER else "XGBoost"
    payload = _build_full_payload(eval_state, db_meta, readiness, threshold=threshold, selected_model=nm)
    return {
        "confusion_matrix": payload["confusion_matrix"],
        "comparison_table": payload["comparison_table"],
        "kpis": payload["kpis"],
    }


def apply_trained_to_predict() -> dict[str, Any]:
    """Đẩy mô hình XGBoost vừa huấn luyện sang Trang 4 (Dự báo & Giải thích AI - SHAP)."""
    orders_df, db_meta = load_orders_data(force_refresh=False)
    sig = _active_source_signature(db_meta)

    with _TRAINER_LOCK:
        run = _CUSTOM_RUNS.get(sig)
        if run is None:
            reset_active_predict_bundle()
            return {
                "status": "baseline_synced",
                "message": "Mục Dự báo & giải thích AI (SHAP) đang sử dụng bộ trọng số chuẩn Olist.",
                "is_retrained_applied": False,
            }
        run["applied_to_predict"] = True

    set_active_predict_bundle(
        xgb_model=run["xgb_model"],
        scaler=run["scaler"],
        artifacts=run["artifacts"],
        df_ml=run["df_ml"],
        currency=run["currency"],
        source_mode=run["source_mode"],
        source_name=run["source_name"],
        snapshot_date=run["snapshot_date"],
        window_days=run["window_days"],
        orders_df=orders_df,
        cal_model=run.get("xgb_cal_model"),
        balancing_method=run.get("xgb_balancing", ""),
        dataset_id=str(db_meta.get("dataset_id", "olist_baseline")),
    )
    return {
        "status": "applied",
        "message": f"Đã áp dụng mô hình XGBoost mới ({run['source_name']}) sang Dự báo & Giải thích AI (SHAP).",
        "is_retrained_applied": True,
    }


def reset_models_to_olist_baseline() -> dict[str, Any]:
    """Khôi phục riêng phiên hiện tại (Trang 5 và Trang 4) về bộ trọng số chuẩn Olist đã kiểm định."""
    _, db_meta = load_orders_data(force_refresh=False)
    sig = _active_source_signature(db_meta)
    with _TRAINER_LOCK:
        _CUSTOM_RUNS.pop(sig, None)
    reset_active_predict_bundle()
    return {
        "status": "reset_olist",
        "message": "Đã khôi phục bộ trọng số chuẩn Olist cho cả Đánh giá & huấn luyện và Dự báo & SHAP.",
        "overview": get_models_overview(threshold=0.50, selected_model="XGBoost"),
    }


def export_models_comparison_csv(threshold: float = 0.50) -> bytes:
    """Xuất bảng so sánh 4 mô hình, 5-Fold CV và thống kê SMOTE sang CSV UTF-8-SIG."""
    payload = get_models_overview(threshold=threshold, selected_model="XGBoost")
    ctx = payload["model_context"]
    sm = payload["smote_summary"]

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["BAO CAO DANH GIA & HUAN LUYEN 4 MO HINH MACHINE LEARNING"])
    writer.writerow(safe_csv_row(["Nguon mo hinh", ctx["source_name"]]))
    writer.writerow(["Moc chot (Snapshot)", ctx["snapshot_date_vi"]])
    writer.writerow(["Cua so du bao", f"{ctx['window_days']} ngay"])
    writer.writerow(["Tap Train / Test", f"{ctx['train_total']:,} / {ctx['test_total']:,}"])
    writer.writerow(["Nguong phan loai", f"{ctx['threshold']:.2f}"])
    writer.writerow([])
    writer.writerow(
        [
            "mo_hinh",
            "can_bang_lop",
            "roc_auc",
            "pr_auc",
            "recall",
            "precision",
            "f1_score",
            "lift_top10_pct",
            "recall_top10_pct",
            "accuracy_tham_khao",
            "thoi_gian_giay",
            "vai_tro",
        ]
    )
    for r in payload["comparison_table"]:
        writer.writerow(
            [
                r["model_name"],
                r["balancing"],
                r["roc_auc"],
                r["pr_auc"],
                r["recall"],
                r["precision"],
                r["f1_score"],
                r["lift10"],
                r["recall10"],
                r["accuracy"],
                r["train_seconds"],
                r["role_label"],
            ]
        )

    writer.writerow([])
    writer.writerow(["KIEM CHUNG CHEO STRATIFIED K-FOLD CV", f"{payload['cv_folds']} Folds"])
    for nm, vals in payload["cv_scores"].items():
        writer.writerow([nm, f"{vals['mean']:.4f} +/- {vals['std']:.4f}"])

    writer.writerow([])
    writer.writerow(["DOI CHIEU SMOTE TREN TAP TRAIN"])
    writer.writerow(["Truoc SMOTE", f"Nhan 0: {sm['before']['neg']:,} ({sm['before']['neg_pct']}%)", f"Nhan 1: {sm['before']['pos']:,} ({sm['before']['pos_pct']}%)"])
    writer.writerow(["Sau SMOTE", f"Nhan 0: {sm['after']['neg']:,} ({sm['after']['neg_pct']}%)", f"Nhan 1: {sm['after']['pos']:,} ({sm['after']['pos_pct']}%)"])
    return buf.getvalue().encode("utf-8-sig")
