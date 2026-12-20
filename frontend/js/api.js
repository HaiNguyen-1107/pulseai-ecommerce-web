/**
 * Lớp giao tiếp API giữa Frontend và FastAPI Backend (Trang 1, Trang 2, Trang 3 & Trang 4).
 */
window.AppAPI = (() => {
  async function requestJson(url, options = {}) {
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `Lỗi HTTP ${res.status}`;
      try {
        const body = await res.json();
        if (body && body.detail) detail = body.detail;
      } catch (_err) {
        // Bỏ qua lỗi parse JSON
      }
      throw new Error(detail);
    }
    return res.json();
  }

  function buildOverviewQuery(params) {
    const q = new URLSearchParams();
    q.set("date_preset", params.date_preset || "all");
    q.set("state", params.state || "ALL");
    q.set("granularity", params.granularity || "month");
    if (params.start_date) q.set("start_date", params.start_date);
    if (params.end_date) q.set("end_date", params.end_date);
    return q.toString();
  }

  function buildSegmentsQuery(params) {
    const q = new URLSearchParams();
    if (params.segment && params.segment !== "ALL") q.set("segment", params.segment);
    if (params.min_recency !== "" && params.min_recency !== null && params.min_recency !== undefined) {
      q.set("min_recency", String(params.min_recency));
    }
    if (params.max_recency !== "" && params.max_recency !== null && params.max_recency !== undefined) {
      q.set("max_recency", String(params.max_recency));
    }
    if (params.min_monetary !== "" && params.min_monetary !== null && params.min_monetary !== undefined) {
      q.set("min_monetary", String(params.min_monetary));
    }
    if (params.state && params.state !== "ALL") q.set("state", params.state);
    if (params.search) q.set("search", params.search);
    if (params.sort_by) q.set("sort_by", params.sort_by);
    if (params.page) q.set("page", String(params.page));
    if (params.page_size) q.set("page_size", String(params.page_size));
    return q.toString();
  }

  function buildPredictQueueQuery(params) {
    const q = new URLSearchParams();
    if (params.min_prob_pct !== undefined && params.min_prob_pct !== null) {
      q.set("min_prob_pct", String(params.min_prob_pct));
    }
    if (params.scope) q.set("scope", String(params.scope));
    if (params.search) q.set("search", params.search);
    if (params.page) q.set("page", String(params.page));
    if (params.page_size) q.set("page_size", String(params.page_size));
    return q.toString();
  }

  return {
    // Trang 1: Tổng quan
    getOverviewMeta() {
      return requestJson("/api/overview/meta");
    },
    getOverviewData(params) {
      return requestJson(`/api/overview?${buildOverviewQuery(params)}`);
    },
    getOverviewTrend(params) {
      return requestJson(`/api/overview/trend?${buildOverviewQuery(params)}`);
    },
    refreshDatabase() {
      return requestJson("/api/refresh", { method: "POST" });
    },
    getExportUrl(params) {
      return `/api/overview/export?${buildOverviewQuery(params)}`;
    },

    // Trang 2: Dữ liệu
    getDataState() {
      return requestJson("/api/data/state");
    },
    getSampleCsvUrl() {
      return "/api/data/sample-csv";
    },
    uploadStoreCsv(file) {
      const form = new FormData();
      form.append("file", file);
      return requestJson("/api/data/upload", {
        method: "POST",
        body: form,
      });
    },
    auditStagedCsv(payload) {
      return requestJson("/api/data/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    activateStagedCsv(payload) {
      return requestJson("/api/data/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    resetToOlist() {
      return requestJson("/api/data/reset-olist", { method: "POST" });
    },

    // Trang 3: Phân khúc Khách hàng RFM & K-Means
    getSegmentsOverview() {
      return requestJson("/api/segments/overview");
    },
    getSegmentsCustomers(params) {
      return requestJson(`/api/segments/customers?${buildSegmentsQuery(params)}`);
    },
    getSegmentCustomerDetail(customerId) {
      return requestJson(`/api/segments/customer/${encodeURIComponent(customerId)}`);
    },
    getSegmentsExportUrl(params) {
      return `/api/segments/export?${buildSegmentsQuery(params)}`;
    },

    // Trang 4: Dự báo & Giải thích AI (SHAP)
    getPredictOverview(customerId = null) {
      const q = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : "";
      return requestJson(`/api/predict/overview${q}`);
    },
    getPredictQueue(params) {
      return requestJson(`/api/predict/queue?${buildPredictQueueQuery(params)}`);
    },
    getPredictCustomer(customerId, scope = "test") {
      const q = scope ? `?scope=${encodeURIComponent(String(scope))}` : "";
      return requestJson(`/api/predict/customer/${encodeURIComponent(customerId)}${q}`);
    },
    simulateWhatIf(features) {
      return requestJson("/api/predict/what-if", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ features }),
      });
    },
    getPredictExportUrl(params) {
      return `/api/predict/export?${buildPredictQueueQuery(params)}`;
    },

    // Trang 5: Đánh giá & Huấn luyện Mô hình
    getModelsOverview(threshold = 0.5, selectedModel = "XGBoost") {
      const q = new URLSearchParams({
        threshold: String(threshold),
        selected_model: selectedModel,
      });
      return requestJson(`/api/models/overview?${q.toString()}`);
    },
    getModelsConfusionMatrix(modelName, threshold) {
      const q = new URLSearchParams({
        model_name: modelName,
        threshold: String(threshold),
      });
      return requestJson(`/api/models/confusion-matrix?${q.toString()}`);
    },
    trainModelsPipeline(payload) {
      return requestJson("/api/models/train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    applyModelToPredict() {
      return requestJson("/api/models/apply-predict", { method: "POST" });
    },
    resetModelsToOlist() {
      return requestJson("/api/models/reset-olist", { method: "POST" });
    },
    getModelsExportUrl(threshold = 0.5) {
      return `/api/models/export?threshold=${encodeURIComponent(String(threshold))}`;
    },
  };
})();
