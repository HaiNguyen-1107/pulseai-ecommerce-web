/**
 * Giao diện và tương tác cho Trang 4: Dự báo Mua lại 180 ngày & Giải thích AI (SHAP).
 * Thiết kế lại hoàn toàn theo chuẩn Explainable AI UX (Google PAIR) & Fooji Editorial Craft:
 * - Tiêu đề trực tiếp trên nền + Ngăn kéo chú giải Platt / SHAP Log-odds
 * - Studio Chấm điểm & SHAP Waterfall hợp nhất (Zero Card-in-Card, Fooji Underline Tabs)
 * - Global SHAP Bar (Focal Highlighting) & Beeswarm
 * - Bảng Danh sách Ưu tiên AI toàn chiều rộng (20% Kiểm định / 100% Toàn bộ mới nhất)
 */
window.PagePredict = (() => {
  const state = {
    overview: null,
    queueData: null,
    explanation: null,
    lastCustomerExplanation: null,
    inputMode: "customer", // "customer" | "whatif"
    whatIfValues: null,
    queueFilters: {
      min_prob_pct: 50,
      scope: "test", // "test" (Kiểm định 20%) | "latest" (Toàn bộ khách mới nhất 100%)
      search: "",
      page: 1,
      page_size: 6,
    },
    loadingOverview: false,
    loadingLocal: false,
    loadingQueue: false,
    localError: null,
  };

  function fmtInt(val) {
    return Number(val || 0).toLocaleString("vi-VN");
  }

  function fmtDec(val, digits = 2) {
    return Number(val || 0).toLocaleString("vi-VN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function fmtMoneyBrl(val) {
    const cur = state.overview?.currency || "BRL";
    if (cur === "VND") {
      return `${Math.round(Number(val || 0)).toLocaleString("vi-VN")} ₫`;
    }
    return `${fmtDec(val, 2)} ${cur}`;
  }

  function escHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function infoIconSvg(sizeClass = "w-3.5 h-3.5") {
    return `<svg class="${sizeClass}" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path stroke-linecap="round" stroke-linejoin="round" d="M12 11v5m0-8h.01" /></svg>`;
  }

  function tierPillHtml(tier) {
    const t = tier || { label: "Ưu tiên trung bình", tone: "medium" };
    if (t.tone === "high") {
      return `<span class="ai-tier-pill ai-tier-pill--high"><span class="w-1.5 h-1.5 rounded-full bg-indigo-600"></span>${escHtml(t.label)}</span>`;
    }
    if (t.tone === "medium") {
      return `<span class="ai-tier-pill ai-tier-pill--medium"><span class="w-1.5 h-1.5 rounded-full" style="background:#0284c7"></span>${escHtml(t.label)}</span>`;
    }
    return `<span class="ai-tier-pill ai-tier-pill--low"><span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span>${escHtml(t.label)}</span>`;
  }

  function syncChromeFromMeta(dbMeta) {
    if (!dbMeta) return;
    if (window.AppRouter && window.AppRouter.syncChrome) {
      window.AppRouter.syncChrome(dbMeta);
    }
  }

  function renderSkeleton(container) {
    container.innerHTML = `
      <div class="space-y-3">
        <div class="h-8 w-80 skeleton-box"></div>
        <div class="h-4 w-96 skeleton-box"></div>
      </div>
      <div class="ai-studio-card p-6 h-[420px] skeleton-box"></div>
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 dash-card p-6 h-80 skeleton-box"></div>
        <div class="lg:col-span-7 dash-card p-6 h-80 skeleton-box"></div>
      </div>
    `;
  }

  function buildDrawerMap(ov) {
    const mi = ov.model_info || {};
    const bal = mi.balancing_method || "scale_pos_weight=86.8";
    const hasCv = mi.xgb_cv_roc_auc != null && Number.isFinite(Number(mi.xgb_cv_roc_auc));
    let cvLeadSentence = "";
    if (!hasCv) {
      cvLeadSentence = `Mô hình <strong>${escHtml(mi.model_name || "XGBoost")}</strong> đang được dùng cho phân hệ dự báo và giải thích <strong>TreeSHAP</strong> (<strong>chưa thực hiện kiểm định chéo 5-Fold CV</strong> trong lần huấn luyện này).`;
    } else if (!mi.best_cv_model_name || mi.best_cv_model_name === "XGBoost") {
      cvLeadSentence = `Mô hình <strong>${escHtml(mi.model_name || "XGBoost")}</strong> được chọn qua kiểm định chéo <strong>5-Fold CV</strong> trên tập huấn luyện (<strong>ROC-AUC = ${fmtDec(mi.xgb_cv_roc_auc, 4)}</strong>).`;
    } else {
      cvLeadSentence = `Mô hình <strong>${escHtml(mi.model_name || "XGBoost")}</strong> đang được dùng cho phân hệ dự báo và giải thích <strong>TreeSHAP</strong> (<strong>5-Fold CV ROC-AUC = ${fmtDec(mi.xgb_cv_roc_auc, 4)}</strong>; mô hình có điểm CV cao nhất trên tập này là <strong>${escHtml(mi.best_cv_model_name)}</strong>).`;
    }
    return {
      xai_method: {
        eyebrow: "Explainable AI · XGBoost & Platt Scaling",
        title: "Phương pháp Dự báo & Giải thích SHAP",
        html: `
          <div class="ov-drawer-block">
            <h4>Cấu hình mô hình &amp; Chống rò rỉ dữ liệu</h4>
            <p>${cvLeadSentence} Mốc chốt thời gian (Snapshot) là <strong>${escHtml(mi.snapshot_date_vi)}</strong>, dự báo hành vi quay lại trong <strong>${fmtInt(mi.window_days)} ngày</strong> tiếp theo trên tập kiểm định sạch <strong>${fmtInt(mi.test_total)}</strong> khách (${fmtInt(mi.test_positives)} ca dương, tỷ lệ nền <strong>${fmtDec(mi.base_rate_pct, 2)}%</strong>).</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Phân biệt Điểm thô Log-odds (SHAP) và Xác suất Platt</h4>
            <p>Biểu đồ SHAP Waterfall giải thích trực tiếp <strong>điểm thô (log-odds)</strong> của XGBoost (được cân bằng lớp bằng <code>${escHtml(bal)}</code> nên điểm Sigmoid thô kéo lên để xếp hạng ưu tiên). <strong>Xác suất sau hiệu chuẩn Platt Scaling (5-Fold OOF)</strong> là giá trị ước lượng hậu nghiệm quy đổi về sát tỷ lệ mua lại thực tế của sàn (${fmtDec(mi.base_rate_pct, 2)}%).</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Phương trình cộng tính SHAP</h4>
            <p>Với mỗi khách hàng, đầu ra mô hình luôn thỏa mãn chính xác: <code>f(x) = E[f(x)] + Σ SHAP_i</code> trên toàn bộ <strong>${fmtInt(mi.n_features)}</strong> đặc trưng đầu vào. Giá trị dương màu đỏ đẩy tăng khả năng mua lại; giá trị âm màu chàm kéo giảm khả năng mua lại.</p>
          </div>
        `,
      },
      global_shap: {
        eyebrow: "Giải thích Toàn cục (Global Explainability)",
        title: "Cách đọc Global SHAP Bar & Beeswarm",
        html: `
          <div class="ov-drawer-block">
            <h4>Tầm quan trọng toàn cục (Global SHAP Bar)</h4>
            <p>Xếp hạng đầy đủ <strong>${fmtInt(mi.n_features)}/${fmtInt(mi.n_features)}</strong> đặc trưng theo trung bình giá trị tuyệt đối <code>Mean(|SHAP|)</code> trên <strong>${fmtInt(mi.sample_size_shap)}</strong> mẫu kiểm định. Ba đặc trưng đứng đầu được tô màu nhấn Indigo vì quyết định phần lớn năng lực phân tách của mô hình.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Phân bố chiều tác động (Beeswarm)</h4>
            <p>Mỗi chấm tròn là một khách hàng thực tế. Vị trí ngang bên phải mốc <code>0</code> là đẩy tăng xác suất mua lại, bên trái là kéo giảm. Màu sắc thể hiện giá trị gốc của đặc trưng (Indigo = giá trị thấp, Đỏ = giá trị cao).</p>
          </div>
        `,
      },
    };
  }

  function renderLocalScoreAndWaterfall(container) {
    const wrap = container.querySelector("#predictLocalResultsWrap");
    if (!wrap) return;

    if (state.loadingLocal) {
      wrap.innerHTML = `
        <div class="ai-verdict-pane">
          <div class="space-y-3">
            <div class="h-4 w-40 skeleton-box"></div>
            <div class="h-11 w-48 skeleton-box"></div>
            <div class="h-14 w-full skeleton-box"></div>
            <div class="h-28 w-full skeleton-box"></div>
          </div>
        </div>
        <div class="ai-waterfall-pane">
          <div class="h-5 w-60 skeleton-box"></div>
          <div class="h-72 w-full skeleton-box mt-2"></div>
        </div>
      `;
      return;
    }

    if (state.localError) {
      wrap.innerHTML = `
        <div class="p-6 text-[13.5px] text-rose-700 font-medium" style="grid-column: 1 / -1;">
          ${escHtml(state.localError)}
        </div>
      `;
      return;
    }

    const ex = state.explanation;
    if (!ex) return;

    const cid = ex.customer_unique_id;
    const sumSign = ex.sum_shap_log_odds >= 0 ? "+" : "";
    const nFeatures = ex.n_features || state.overview?.model_info?.n_features || 11;
    const hasCal = Boolean(ex.has_calibration && ex.calibrated_prob_pct !== null && ex.calibrated_prob_pct !== undefined);
    const rankMeterPct = Math.min(100, Math.max(2, Number(ex.prob_pct || 0)));

    const imputedNote =
      Array.isArray(ex.imputed_fields) && ex.imputed_fields.length > 0
        ? `<div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-[12px] text-amber-900">
             <strong>Điền khuyết mặc định:</strong> ${escHtml(ex.imputed_fields.join(", "))}
           </div>`
        : "";

    const liftChip =
      hasCal && ex.lift_vs_baseline !== null && ex.lift_vs_baseline !== undefined
        ? `<span class="ov-delta-chip ${ex.lift_vs_baseline >= 2.0 ? "ov-delta-chip--green" : ex.lift_vs_baseline >= 1.0 ? "" : "ov-delta-chip--amber"} tabular-nums">
             <svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${ex.lift_vs_baseline >= 1.0 ? "M8 12.5V3.5m0 0L4.5 7M8 3.5L11.5 7" : "M8 3.5v9m0 0l3.5-3.5M8 12.5L4.5 9"}"/></svg>
             Gấp ${fmtDec(ex.lift_vs_baseline, 2)}x nền (${fmtDec(ex.base_rate_pct, 2)}%)
           </span>`
        : "";

    wrap.innerHTML = `
      <!-- Cột Trái: Phán đoán Hiệu chuẩn (Google PAIR Calibrated Trust) & 3 Yếu tố tác động -->
      <div class="ai-verdict-pane">
        <div class="space-y-5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-1.5">
                <span class="text-[13px] font-medium text-slate-500">
                  ${hasCal ? "Xác suất mua lại (Platt)" : "Điểm xếp hạng ưu tiên"}
                </span>
                <button type="button" class="ov-info-trigger js-ai-drawer" data-drawer="xai_method" title="Xem giải thích Platt Scaling vs SHAP Log-odds" aria-label="Giải thích xác suất Platt">
                  ${infoIconSvg()}
                </button>
              </div>
              <div class="text-[12px] text-slate-400 mt-0.5">${escHtml(ex.data_partition)}</div>
            </div>
            ${
              cid
                ? `<span class="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 font-mono text-[11.5px] font-semibold text-slate-700 max-w-[148px] truncate" title="${escHtml(cid)}">${escHtml(cid)}</span>`
                : `<span class="ov-cohort-tag">Kịch bản What-If</span>`
            }
          </div>

          <!-- Chỉ số chính + Thanh mức ưu tiên -->
          <div class="space-y-3">
            <div class="flex flex-wrap items-baseline gap-2.5">
              <span class="ai-hero-prob tabular-nums">${hasCal ? `${fmtDec(ex.calibrated_prob_pct, 2)}%` : `${fmtDec(ex.prob_pct, 1)}%`}</span>
              ${liftChip}
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2 text-[12.5px] tabular-nums">
                <span class="text-slate-500">
                  Điểm xếp hạng: <strong class="text-slate-900">${fmtDec(ex.prob_pct, 1)}%</strong>${ex.rank_top_pct ? ` · <strong class="text-indigo-600">Top ${fmtDec(ex.rank_top_pct, 1)}%</strong>` : ""}
                </span>
                ${tierPillHtml(ex.priority_tier)}
              </div>
              <div class="ai-priority-meter">
                <div class="ai-priority-meter-fill" style="width:${rankMeterPct.toFixed(1)}%"></div>
              </div>
            </div>
          </div>

          ${imputedNote}

          <!-- Dải kiểm toán phương trình SHAP phẳng (Zero nested box) -->
          <div class="ai-eq-strip tabular-nums">
            <div class="ai-eq-cell">
              <div class="text-[11.5px] text-slate-500 font-medium">Nền E[f(x)]</div>
              <div class="font-display text-[14.5px] font-bold text-slate-900 mt-0.5">${ex.base_value_log_odds >= 0 ? "+" : ""}${fmtDec(ex.base_value_log_odds, 3)}</div>
              <div class="text-[11.5px] text-slate-400">(${fmtDec(ex.base_prob_pct, 1)}%)</div>
            </div>
            <div class="ai-eq-cell">
              <div class="text-[11.5px] text-slate-500 font-medium">Tổng SHAP</div>
              <div class="font-display text-[14.5px] font-bold ${ex.sum_shap_log_odds >= 0 ? "text-rose-600" : "text-indigo-600"} mt-0.5">${sumSign}${fmtDec(ex.sum_shap_log_odds, 3)}</div>
              <div class="text-[11.5px] text-slate-400">${fmtInt(nFeatures)} đặc trưng</div>
            </div>
            <div class="ai-eq-cell">
              <div class="text-[11.5px] text-slate-500 font-medium">Đầu ra f(x)</div>
              <div class="font-display text-[14.5px] font-bold text-slate-900 mt-0.5">${ex.output_log_odds >= 0 ? "+" : ""}${fmtDec(ex.output_log_odds, 3)}</div>
              <div class="text-[11.5px] font-semibold ${ex.sum_shap_log_odds >= 0 ? "text-rose-600" : "text-indigo-600"}">Điểm ${fmtDec(ex.prob_pct, 1)}%</div>
            </div>
          </div>

          <!-- 3 Yếu tố tác động mạnh nhất (Tinted Direction Icons + Hairline List) -->
          <div>
            <div class="text-[12px] font-semibold text-slate-500 mb-1.5">3 yếu tố tác động mạnh nhất</div>
            <div>
              ${(ex.reasons || [])
                .map((r) => {
                  const isPos = r.direction === "positive";
                  return `
                  <div class="ai-driver-row">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <span class="ai-driver-icon ${isPos ? "ai-driver-icon--pos" : "ai-driver-icon--neg"}" aria-hidden="true">
                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.2">
                          <path stroke-linecap="round" stroke-linejoin="round" d="${isPos ? "M8 12.5V3.5m0 0L4.5 7M8 3.5L11.5 7" : "M8 3.5v9m0 0l3.5-3.5M8 12.5L4.5 9"}" />
                        </svg>
                      </span>
                      <div class="min-w-0">
                        <div class="text-[13px] font-semibold text-slate-900 truncate" title="${escHtml(r.label_vi || r.feature)}">${escHtml(r.short_vi || r.label_vi || r.feature)}</div>
                        <div class="text-[11.5px] text-slate-500 truncate">${escHtml(r.display_value)}</div>
                      </div>
                    </div>
                    <span class="font-bold tabular-nums shrink-0" style="color:${isPos ? "#E11D48" : "#4F46E5"}">${r.shap_val >= 0 ? "+" : ""}${fmtDec(r.shap_val, 3)}</span>
                  </div>`;
                })
                .join("")}
            </div>
          </div>
        </div>

        ${
          cid
            ? `<button id="btnPredictToSegments" type="button" class="btn-ghost-clean w-full justify-center">
                 <span>Xem hồ sơ Phân khúc RFM của khách này</span>
                 <span aria-hidden="true">→</span>
               </button>`
            : ""
        }
      </div>

      <!-- Cột Phải: Biểu đồ SHAP Waterfall Plot thật -->
      <div class="ai-waterfall-pane">
        <div class="ov-card-head">
          <div>
            <div class="ov-card-title-row">
              <h3 class="ov-card-title">Biểu đồ SHAP Waterfall (Log-odds)</h3>
              <button type="button" class="ov-info-trigger js-ai-drawer" data-drawer="xai_method" title="Giải thích đóng góp từng đặc trưng từ E[f(x)] tới f(x)" aria-label="Chi tiết SHAP Waterfall">
                ${infoIconSvg()}
              </button>
            </div>
            <p class="ov-card-sub tabular-nums">
              Từ nền E[f(x)] = ${fmtDec(ex.base_value_log_odds, 3)} → f(x) = ${ex.output_log_odds >= 0 ? "+" : ""}${fmtDec(ex.output_log_odds, 3)} (Điểm ${fmtDec(ex.prob_pct, 1)}%)
            </p>
          </div>
          <div class="flex items-center gap-3 text-[12px] font-medium text-slate-600 shrink-0">
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm" style="background:#E11D48"></span>Đẩy tăng (+)</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm" style="background:#4F46E5"></span>Đẩy giảm (-)</span>
          </div>
        </div>

        <div id="chartShapWaterfall" class="chart-frame-waterfall"></div>
      </div>
    `;

    const drawerMap = buildDrawerMap(state.overview || {});
    wrap.querySelectorAll(".js-ai-drawer").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cfg = drawerMap[btn.getAttribute("data-drawer")];
        if (cfg && window.AppDrawer) window.AppDrawer.open(cfg);
      });
    });

    const backSegBtn = wrap.querySelector("#btnPredictToSegments");
    if (backSegBtn && window.AppRouter) {
      backSegBtn.addEventListener("click", () => {
        if (cid && window.AppRouter.openSegmentsForCustomer) {
          window.AppRouter.openSegmentsForCustomer(cid);
        } else {
          window.AppRouter.navigate("segments");
        }
      });
    }

    window.AppCharts.renderShapWaterfallChart(
      "chartShapWaterfall",
      ex.waterfall_steps,
      ex.base_value_log_odds,
      ex.output_log_odds,
      ex.prob_pct
    );
  }

  function renderQueueTable(container) {
    const qData = state.queueData || {};
    const items = qData.items || [];

    const badgeEl = container.querySelector("#predictQueueCountBadge");
    const subEl = container.querySelector("#predictQueueSubtitle");
    const isLatest = (qData.scope || state.queueFilters.scope) === "latest";
    if (badgeEl) {
      const poolLbl = isLatest ? "khách mới nhất (100%)" : "khách kiểm định (20%)";
      badgeEl.textContent = `${fmtInt(qData.matched_count)} / ${fmtInt(qData.pool_total || qData.test_total)} ${poolLbl}`;
    }
    if (subEl && qData.snapshot_date_vi) {
      subEl.textContent = isLatest
        ? `Chấm điểm vận hành tại ${qData.snapshot_date_vi} · Toàn bộ ${fmtInt(qData.pool_total || qData.test_total)} khách đủ điều kiện (${fmtInt(qData.window_days)} ngày)`
        : `Mốc kiểm định lịch sử ${qData.snapshot_date_vi} · Tập Test sạch ${fmtInt(qData.pool_total || qData.test_total)} khách (20% không rò rỉ)`;
    }
    container.querySelectorAll("[data-queue-scope]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-queue-scope") === state.queueFilters.scope);
    });

    const tbody = container.querySelector("#predictQueueTableBody");
    const pagEl = container.querySelector("#predictQueuePagination");
    const curSelectedId = state.explanation?.customer_unique_id;

    if (tbody) {
      if (state.loadingQueue) {
        tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-[13px] text-slate-500">Đang lọc danh sách ưu tiên AI...</td></tr>`;
      } else if (qData.domain_blocked) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="py-10 px-6 text-center space-y-3">
              <div class="text-[13.5px] font-semibold text-amber-900">Đã chặn chấm điểm lệch miền (Olist BRL &ne; CSV cửa hàng)</div>
              <p class="text-[12.5px] text-slate-600 max-w-2xl mx-auto leading-relaxed">${escHtml(qData.domain_block_reason || "Cần huấn luyện mô hình riêng cho dữ liệu cửa hàng tại Trang Đánh giá & Huấn luyện.")}</p>
              <div>
                <button id="btnQueueBlockedToModels" type="button" class="btn-cta-dark">Huấn luyện mô hình riêng ở Trang 5 →</button>
              </div>
            </td>
          </tr>
        `;
        const blkBtn = tbody.querySelector("#btnQueueBlockedToModels");
        if (blkBtn && window.AppRouter) {
          blkBtn.addEventListener("click", () => window.AppRouter.navigate("models"));
        }
      } else if (!items.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-[13px] text-slate-500">Không có khách hàng nào đạt ngưỡng điểm tối thiểu &ge; ${state.queueFilters.min_prob_pct}%.</td></tr>`;
      } else {
        tbody.innerHTML = items
          .map((item) => {
            const isSel = item.customer_unique_id === curSelectedId;
            const hasRowCal = item.calibrated_prob_pct !== null && item.calibrated_prob_pct !== undefined;
            const barW = Math.min(100, Math.max(6, Math.round(Number(item.prob_pct || 0))));
            const isPosReason = Boolean(item.top_reason_positive);
            return `
            <tr data-pq-cust="${escHtml(item.customer_unique_id)}" tabindex="0" class="${isSel ? "is-selected" : ""}">
              <td class="font-mono text-[12.5px] font-semibold text-slate-800 max-w-[165px] truncate" title="${escHtml(item.customer_unique_id)}">
                ${escHtml(item.customer_unique_id)}
              </td>
              <td class="whitespace-nowrap tabular-nums">
                <div class="ui-tbl-bar-wrap">
                  <div>
                    <div class="font-display text-[14px] font-bold text-slate-900">${hasRowCal ? `${fmtDec(item.calibrated_prob_pct, 2)}%` : `${fmtDec(item.prob_pct, 1)}%`}</div>
                    ${hasRowCal ? `<div class="text-[11.5px] text-slate-400">Điểm ${fmtDec(item.prob_pct, 1)}%</div>` : ""}
                  </div>
                  <span class="ui-tbl-bar-track" aria-hidden="true">
                    <span class="ui-tbl-bar-fill" style="width:${barW}%; background:${item.priority_tier?.tone === "high" ? "#4F46E5" : "#0284C7"}"></span>
                  </span>
                </div>
              </td>
              <td class="whitespace-nowrap">${tierPillHtml(item.priority_tier)}</td>
              <td class="tabular-nums whitespace-nowrap text-slate-700">${fmtDec(item.recency, 0)} ngày</td>
              <td class="tabular-nums whitespace-nowrap font-semibold text-slate-900">${fmtMoneyBrl(item.monetary)}</td>
              <td class="text-[12.5px] font-medium">
                <span class="inline-flex items-center gap-1.5" style="color:${isPosReason ? "#BE123C" : "#4338CA"}">
                  <svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="${isPosReason ? "M8 12.5V3.5m0 0L4.5 7M8 3.5L11.5 7" : "M8 3.5v9m0 0l3.5-3.5M8 12.5L4.5 9"}" />
                  </svg>
                  <span>${escHtml(item.top_reason)}</span>
                </span>
              </td>
              <td class="text-right whitespace-nowrap">
                <button type="button" class="seg-row-action" ${isSel ? 'style="background:#4F46E5; color:#fff; border-color:#4F46E5;"' : ""}>
                  ${isSel ? "Đang xem" : "Xem SHAP →"}
                </button>
              </td>
            </tr>`;
          })
          .join("");

        tbody.querySelectorAll("tr[data-pq-cust]").forEach((tr) => {
          const activatePq = () => {
            const cid = tr.getAttribute("data-pq-cust");
            if (cid) {
              state.inputMode = "customer";
              renderInputControls(container);
              loadCustomerExplanation(container, cid, true, state.queueFilters.scope);
            }
          };
          tr.addEventListener("click", activatePq);
          tr.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              activatePq();
            }
          });
        });
      }
    }

    if (pagEl) {
      pagEl.innerHTML = `
        <span class="text-[12.5px] text-slate-500 tabular-nums">
          Hiển thị ${items.length > 0 ? fmtInt((qData.page - 1) * qData.page_size + 1) : 0}–${fmtInt((qData.page - 1) * qData.page_size + items.length)} trên <strong class="text-slate-800">${fmtInt(qData.matched_count)}</strong> khách (ngưỡng &ge; ${fmtDec(qData.min_prob_pct, 0)}%)
        </span>
        <div class="flex items-center gap-2">
          <button id="btnQueuePrev" type="button" ${qData.page <= 1 ? "disabled" : ""} class="btn-ghost-clean" style="height:32px; padding:0 11px; font-size:12.5px;">Trước</button>
          <span class="text-[12.5px] font-semibold text-slate-700 tabular-nums px-1">Trang ${fmtInt(qData.page)} / ${fmtInt(qData.total_pages)}</span>
          <button id="btnQueueNext" type="button" ${qData.page >= qData.total_pages ? "disabled" : ""} class="btn-ghost-clean" style="height:32px; padding:0 11px; font-size:12.5px;">Sau</button>
        </div>
      `;
      const prev = pagEl.querySelector("#btnQueuePrev");
      const next = pagEl.querySelector("#btnQueueNext");
      if (prev) {
        prev.addEventListener("click", () => {
          if (state.queueFilters.page > 1) {
            state.queueFilters.page -= 1;
            refreshPriorityQueue(container);
          }
        });
      }
      if (next) {
        next.addEventListener("click", () => {
          if (state.queueFilters.page < (state.queueData?.total_pages || 1)) {
            state.queueFilters.page += 1;
            refreshPriorityQueue(container);
          }
        });
      }
    }
  }

  function renderInputControls(container) {
    const modeWrap = container.querySelector("#predictModeControlsBody");
    const tabCust = container.querySelector('[data-predict-mode="customer"]');
    const tabWhatIf = container.querySelector('[data-predict-mode="whatif"]');
    if (tabCust) tabCust.classList.toggle("active", state.inputMode === "customer");
    if (tabWhatIf) tabWhatIf.classList.toggle("active", state.inputMode === "whatif");
    if (!modeWrap || !state.overview) return;

    const mi = state.overview.model_info || {};
    const quickList = state.overview.quick_customers || [];
    const curCid = state.explanation?.customer_unique_id || mi.high_sample_id;

    if (state.inputMode === "customer") {
      modeWrap.innerHTML = `
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2.5 flex-1">
            <select id="selectQuickPredictCust" class="seg-input" style="max-width:255px;">
              ${quickList
                .map(
                  (c) =>
                    `<option value="${escHtml(c.customer_unique_id)}" ${c.customer_unique_id === curCid ? "selected" : ""}>${escHtml(c.customer_unique_id.slice(0, 14))}… (${fmtDec(c.prob_pct, 1)}%)</option>`
                )
                .join("")}
            </select>

            <div class="flex items-center gap-2 flex-1 min-w-[220px] max-w-[400px]">
              <input id="inputLookupCustId" type="text" placeholder="Hoặc dán mã customer_unique_id bất kỳ..." value="${escHtml(curCid || "")}" class="seg-input font-mono text-[12.5px]" />
              <button id="btnLookupCustPredict" type="button" class="btn-cta-dark">Chấm điểm</button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button id="btnPickHighProb" type="button" class="ai-preset-chip">
              <span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
              Mẫu điểm dự báo cao
            </button>
            <button id="btnPickLowProb" type="button" class="ai-preset-chip">
              <span class="w-1.5 h-1.5 rounded-full bg-indigo-500"></span>
              Mẫu điểm dự báo thấp
            </button>
          </div>
        </div>
      `;

      const sel = modeWrap.querySelector("#selectQuickPredictCust");
      const inp = modeWrap.querySelector("#inputLookupCustId");
      const lookupBtn = modeWrap.querySelector("#btnLookupCustPredict");
      const highBtn = modeWrap.querySelector("#btnPickHighProb");
      const lowBtn = modeWrap.querySelector("#btnPickLowProb");

      if (sel) {
        sel.addEventListener("change", (e) => {
          if (e.target.value) loadCustomerExplanation(container, e.target.value, false);
        });
      }
      if (lookupBtn && inp) {
        lookupBtn.addEventListener("click", () => loadCustomerExplanation(container, inp.value, false));
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") loadCustomerExplanation(container, inp.value, false);
        });
      }
      if (highBtn && mi.high_sample_id) {
        highBtn.addEventListener("click", () => loadCustomerExplanation(container, mi.high_sample_id, false));
      }
      if (lowBtn && mi.low_sample_id) {
        lowBtn.addEventListener("click", () => loadCustomerExplanation(container, mi.low_sample_id, false));
      }
    } else {
      const opts = state.overview.what_if_options || {};
      const wf = state.whatIfValues || { ...(opts.defaults || {}) };
      const statesList = opts.states || ["SP", "RJ", "MG"];
      const catOptions =
        Array.isArray(opts.category_options) && opts.category_options.length
          ? opts.category_options
          : (opts.categories || ["cama_mesa_banho", "beleza_saude"]).map((c) => ({ value: c, label: c }));
      const activeCols = new Set(
        opts.feature_cols || [
          "recency",
          "frequency",
          "monetary",
          "avg_review",
          "freight_ratio",
          "installments_max",
          "n_items_sum",
          "n_sellers_sum",
          "n_categories",
          "avg_delivery_days",
          "state",
          "category",
        ]
      );
      const curUnit = state.overview?.currency || "BRL";
      const hasCol = (k) => activeCols.has(k);

      modeWrap.innerHTML = `
        <div class="space-y-3.5">
          <div class="ai-whatif-grid">
            ${hasCol("recency") ? `<div><label class="seg-field-label">Recency (ngày)</label><input id="wf_recency" type="number" step="0.5" min="0" value="${escHtml(wf.recency)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("frequency") ? `<div><label class="seg-field-label">Frequency (đơn)</label><input id="wf_frequency" type="number" step="1" min="1" value="${escHtml(wf.frequency)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("monetary") ? `<div><label class="seg-field-label">Monetary (${escHtml(curUnit)})</label><input id="wf_monetary" type="number" step="5" min="0" value="${escHtml(wf.monetary)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("avg_review") ? `<div><label class="seg-field-label">Đánh giá sao (1–5)</label><input id="wf_avg_review" type="number" step="0.5" min="1" max="5" value="${escHtml(wf.avg_review)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("freight_ratio") ? `<div><label class="seg-field-label">Tỷ lệ phí ship (0–1)</label><input id="wf_freight_ratio" type="number" step="0.02" min="0" max="1" value="${escHtml(wf.freight_ratio)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("installments_max") ? `<div><label class="seg-field-label">Kỳ trả góp tối đa</label><input id="wf_installments_max" type="number" step="1" min="1" max="24" value="${escHtml(wf.installments_max)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("n_items_sum") ? `<div><label class="seg-field-label">Số sản phẩm</label><input id="wf_n_items_sum" type="number" step="1" min="1" value="${escHtml(wf.n_items_sum)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("n_sellers_sum") ? `<div><label class="seg-field-label">Số nhà bán</label><input id="wf_n_sellers_sum" type="number" step="1" min="1" value="${escHtml(wf.n_sellers_sum)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("n_categories") ? `<div><label class="seg-field-label">Số ngành hàng</label><input id="wf_n_categories" type="number" step="1" min="1" value="${escHtml(wf.n_categories)}" class="seg-input tabular-nums" /></div>` : ""}
            ${hasCol("avg_delivery_days") ? `<div><label class="seg-field-label">Giao hàng TB (ngày)</label><input id="wf_avg_delivery_days" type="number" step="0.5" min="1" value="${escHtml(wf.avg_delivery_days)}" class="seg-input tabular-nums" /></div>` : ""}
            ${
              hasCol("state")
                ? `<div><label class="seg-field-label">Bang / Khu vực</label><select id="wf_state" class="seg-input">${statesList.map((s) => `<option value="${escHtml(s)}" ${s === wf.state ? "selected" : ""}>${escHtml(s)}</option>`).join("")}</select></div>`
                : ""
            }
            ${
              hasCol("category")
                ? `<div><label class="seg-field-label">Ngành hàng chính</label><select id="wf_category" class="seg-input">${catOptions.map((c) => `<option value="${escHtml(c.value)}" ${c.value === wf.category ? "selected" : ""}>${escHtml(c.label)}</option>`).join("")}</select></div>`
                : ""
            }
          </div>

          <div class="flex flex-wrap items-center justify-end gap-2">
            <button id="btnResetWhatIf" type="button" class="btn-ghost-clean">Đặt lại trung vị</button>
            <button id="btnRunWhatIf" type="button" class="seg-btn-shap" style="width:auto; height:36px; padding:0 16px; font-size:13px;">
              Chấm điểm &amp; Giải thích SHAP
            </button>
          </div>
        </div>
      `;

      const runBtn = modeWrap.querySelector("#btnRunWhatIf");
      const resetBtn = modeWrap.querySelector("#btnResetWhatIf");
      if (runBtn) {
        runBtn.addEventListener("click", () => {
          const payload = {};
          for (const k of ["recency", "frequency", "monetary", "avg_review", "freight_ratio", "installments_max", "n_items_sum", "n_sellers_sum", "n_categories", "avg_delivery_days"]) {
            const inp = modeWrap.querySelector(`#wf_${k}`);
            if (inp) payload[k] = Number(inp.value);
          }
          const stEl = modeWrap.querySelector("#wf_state");
          const catEl = modeWrap.querySelector("#wf_category");
          if (stEl) payload.state = stEl.value;
          if (catEl) payload.category = catEl.value;
          state.whatIfValues = payload;
          runWhatIfSimulation(container, payload);
        });
      }
      if (resetBtn) {
        resetBtn.addEventListener("click", () => {
          state.whatIfValues = { ...(opts.defaults || {}) };
          renderInputControls(container);
        });
      }
    }
  }

  function renderMain(container) {
    const ov = state.overview;
    const dbMeta = ov.db_meta || {};
    const mi = ov.model_info || {};
    syncChromeFromMeta(dbMeta);

    const isMatched = ov.is_model_matched_domain !== undefined ? ov.is_model_matched_domain : ov.is_olist_domain;
    if (!isMatched && state.queueFilters.scope === "latest") {
      state.queueFilters.scope = "test";
    }
    const outOfDomainBanner = !isMatched
      ? `
      <div class="ai-notice-banner ai-notice-banner--warn">
        <div class="space-y-0.5 max-w-3xl">
          <div class="font-semibold">Đang hiển thị mô hình tham chiếu Olist (BRL) — Chưa huấn luyện riêng cho ${escHtml(dbMeta.source_name)}</div>
          <p class="text-[12.5px] opacity-90 m-0">Hệ thống đã chặn chấm 100% khách cửa hàng bằng mô hình Olist để tránh sai lệch đơn vị tiền tệ. Hãy huấn luyện và áp dụng mô hình riêng ở Trang 5.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <button id="btnPredictBannerTrainModels" type="button" class="btn-cta-dark">Huấn luyện mô hình riêng →</button>
          <button id="btnPredictReturnData" type="button" class="btn-ghost-clean">Quay về Olist</button>
        </div>
      </div>`
      : ov.is_retrained_active
        ? `
        <div class="ai-notice-banner ai-notice-banner--ok">
          <span>Đang chạy <strong>XGBoost huấn luyện riêng</strong> cho <strong>${escHtml(ov.bound_source_name || dbMeta.source_name)}</strong> (${fmtInt(mi.n_features)} đặc trưng · mốc ${escHtml(mi.snapshot_date_vi)}).</span>
          <span class="ov-delta-chip ov-delta-chip--green">Đồng bộ Trang 5</span>
        </div>`
        : "";

    const missingCustBanner = ov.requested_customer_missing
      ? `
      <div class="ai-notice-banner ai-notice-banner--warn">
        <span><strong>Không tìm thấy mã "${escHtml(ov.requested_customer_missing)}"</strong> trong miền mô hình hiện tại (${escHtml(ov.requested_customer_missing_reason || "khác tập nguồn")}). Đang hiển thị hồ sơ mẫu tiêu biểu.</span>
      </div>`
      : "";

    container.innerHTML = `
      <!-- 1. Tiêu đề trực tiếp trên nền & Ngữ cảnh gọn 1 dòng -->
      <header class="ov-header">
        <div class="ov-header-top">
          <div>
            <h1 class="ov-title">Dự báo mua lại &amp; Giải thích AI</h1>
            <div class="ov-subtitle-row tabular-nums">
              <span class="ov-dataset-pill">
                <span class="ov-dataset-dot"></span>
                ${escHtml(mi.model_name || "XGBoost")}
              </span>
              <span class="text-slate-300">·</span>
              <span>Cửa sổ ${fmtInt(mi.window_days)} ngày (Nền ${fmtDec(mi.base_rate_pct, 2)}%)</span>
              <span class="text-slate-300">·</span>
              <span>Mốc ${escHtml(mi.snapshot_date_vi)} · ${mi.xgb_cv_roc_auc != null && Number.isFinite(Number(mi.xgb_cv_roc_auc)) ? `CV ROC-AUC ${fmtDec(mi.xgb_cv_roc_auc, 4)}` : "Chưa thực hiện kiểm định chéo"}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="ov-info-pill-btn js-ai-drawer" data-drawer="xai_method">
              ${infoIconSvg()}
              <span>Phương pháp SHAP &amp; Platt</span>
            </button>
            <button id="btnPredictToModels" type="button" class="btn-ghost-clean">
              <span>Đối chiếu 4 mô hình</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </header>

      ${outOfDomainBanner}
      ${missingCustBanner}

      <!-- 2. Studio Chấm điểm Cá nhân & Giải thích Local SHAP Waterfall (Fooji Underline Tabs) -->
      <section class="ai-studio-card searchable-card" data-keywords="du bao shap waterfall platt what-if log-odds xac suat">
        <div class="ai-tab-bar">
          <div class="ai-tabs" role="tablist">
            <button type="button" role="tab" data-predict-mode="customer" class="ai-tab-btn ${state.inputMode === "customer" ? "active" : ""}">
              Chấm điểm khách hàng
            </button>
            <button type="button" role="tab" data-predict-mode="whatif" class="ai-tab-btn ${state.inputMode === "whatif" ? "active" : ""}">
              Mô phỏng What-If (${fmtInt(mi.n_features)} đặc trưng)
            </button>
          </div>
          <span class="text-[12.5px] text-slate-400 hidden sm:inline">Thay đổi hồ sơ để xem đường thác SHAP cập nhật tức thì</span>
        </div>

        <div id="predictModeControlsBody" class="ai-controls-strip"></div>

        <div id="predictLocalResultsWrap" class="ai-studio-grid"></div>
      </section>

      <!-- 3. Giải thích Toàn cục Mô hình (Tỷ lệ 5:7, Focal Highlighting) -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 min-w-0 dash-card ov-card flex flex-col justify-between gap-2 searchable-card" data-keywords="global shap bar tam quan trong dac trung recency category">
          <div class="ov-card-head">
            <div>
              <div class="ov-card-title-row">
                <h2 class="ov-card-title">Tầm quan trọng toàn cục (SHAP)</h2>
                <button type="button" class="ov-info-trigger js-ai-drawer" data-drawer="global_shap" title="Cách đọc độ đóng góp Mean(|SHAP|)" aria-label="Chi tiết tầm quan trọng toàn cục">
                  ${infoIconSvg()}
                </button>
              </div>
              <p class="ov-card-sub tabular-nums">Top 3 đặc trưng nổi bật trong ${fmtInt(mi.n_features)} biến (${fmtInt(mi.sample_size_shap)} mẫu)</p>
            </div>
          </div>
          <div id="chartShapGlobalBar" class="chart-frame-shap"></div>
        </div>

        <div class="lg:col-span-7 min-w-0 dash-card ov-card flex flex-col justify-between gap-2 searchable-card" data-keywords="beeswarm chieu tac dong thap cao shap summary">
          <div class="ov-card-head">
            <div>
              <div class="ov-card-title-row">
                <h2 class="ov-card-title">Phân bố chiều tác động (SHAP Beeswarm)</h2>
                <button type="button" class="ov-info-trigger js-ai-drawer" data-drawer="global_shap" title="Hướng dẫn đọc biểu đồ phân bố Beeswarm" aria-label="Chi tiết SHAP Beeswarm">
                  ${infoIconSvg()}
                </button>
              </div>
              <p class="ov-card-sub">Mỗi chấm là 1 khách kiểm định · Trái: kéo giảm, Phải: đẩy tăng · Màu: Thấp → Cao</p>
            </div>
          </div>
          <div id="chartShapBeeswarm" class="chart-frame-shap"></div>
        </div>
      </section>

      <!-- 4. Danh sách Khách hàng Ưu tiên Tiếp thị theo Điểm AI (Toàn chiều rộng — Chuẩn chống dính lề) -->
      <section class="dash-card searchable-card" data-keywords="danh sach uu tien top priority queue xuat csv">
        <div class="ui-table-head">
          <div>
            <h2 class="ov-card-title">Danh sách khách hàng ưu tiên tiếp thị</h2>
            <p id="predictQueueSubtitle" class="ov-card-sub tabular-nums">
              Mốc chấm ${escHtml(mi.snapshot_date_vi)} · Kỳ dự báo ${fmtInt(mi.window_days)} ngày
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2.5">
            <div class="ov-seg-wrap">
              <button type="button" data-queue-scope="test" class="seg-btn ${state.queueFilters.scope === "test" ? "active" : ""}">
                ${isMatched ? "Kiểm định (20%)" : "Tham chiếu Olist (20%)"}
              </button>
              <button
                type="button"
                data-queue-scope="latest"
                ${!isMatched ? 'disabled style="opacity:0.48; cursor:not-allowed;" title="Cần huấn luyện và áp dụng mô hình riêng tại Trang Đánh giá &amp; Huấn luyện để chấm 100% khách cửa hàng"' : ""}
                class="seg-btn ${state.queueFilters.scope === "latest" && isMatched ? "active" : ""}"
              >
                Toàn bộ mới nhất (100%)
              </button>
            </div>
            <button id="btnPredictExportCsv" type="button" class="btn-ghost-clean">
              <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Xuất CSV ưu tiên</span>
            </button>
          </div>
        </div>

        <div class="ui-table-toolbar">
          <div class="flex flex-wrap items-center gap-2.5 flex-1">
            <div class="ov-select-pill">
              <label for="selectMinProbFilter">Ngưỡng điểm</label>
              <select id="selectMinProbFilter">
                ${[70, 60, 50, 30, 0]
                  .map(
                    (v) =>
                      `<option value="${v}" ${Number(state.queueFilters.min_prob_pct) === v ? "selected" : ""}>&gt;= ${v}%</option>`
                  )
                  .join("")}
              </select>
            </div>

            <div class="flex items-center gap-2 flex-1 min-w-[200px] max-w-[360px]">
              <input id="inputQueueSearch" type="text" placeholder="Lọc theo mã customer_unique_id..." value="${escHtml(state.queueFilters.search)}" class="seg-input" />
              <button id="btnQueueFilter" type="button" class="btn-cta-dark">Lọc</button>
            </div>
          </div>

          <span id="predictQueueCountBadge" class="ov-pill-chip-muted tabular-nums">Đang tải...</span>
        </div>

        <div class="overflow-x-auto">
          <table class="seg-table">
            <thead>
              <tr>
                <th>Mã khách hàng</th>
                <th>Xác suất / Điểm</th>
                <th>Mức ưu tiên</th>
                <th>Recency</th>
                <th>Chi tiêu</th>
                <th>Yếu tố đẩy chính #1 (SHAP)</th>
                <th class="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody id="predictQueueTableBody"></tbody>
          </table>
        </div>
        <div id="predictQueuePagination" class="ui-table-foot"></div>
      </section>
    `;

    bindMainEvents(container);
    renderInputControls(container);
    renderLocalScoreAndWaterfall(container);
    renderQueueTable(container);

    window.AppCharts.renderShapGlobalBarChart("chartShapGlobalBar", ov.global_importance);
    window.AppCharts.renderShapBeeswarmChart("chartShapBeeswarm", ov.beeswarm_series);
  }

  function bindMainEvents(container) {
    const drawerMap = buildDrawerMap(state.overview || {});
    container.querySelectorAll(".js-ai-drawer").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cfg = drawerMap[btn.getAttribute("data-drawer")];
        if (cfg && window.AppDrawer) window.AppDrawer.open(cfg);
      });
    });

    const retDataBtn = container.querySelector("#btnPredictReturnData");
    const bannerTrainBtn = container.querySelector("#btnPredictBannerTrainModels");
    const toModelsBtn = container.querySelector("#btnPredictToModels");
    const minProbSel = container.querySelector("#selectMinProbFilter");
    const qSearch = container.querySelector("#inputQueueSearch");
    const qFilterBtn = container.querySelector("#btnQueueFilter");
    const exportBtn = container.querySelector("#btnPredictExportCsv");

    if (retDataBtn && window.AppRouter) {
      retDataBtn.addEventListener("click", () => window.AppRouter.navigate("data"));
    }
    if (bannerTrainBtn && window.AppRouter) {
      bannerTrainBtn.addEventListener("click", () => window.AppRouter.navigate("models"));
    }
    if (toModelsBtn && window.AppRouter) {
      toModelsBtn.addEventListener("click", () => window.AppRouter.navigate("models"));
    }

    container.querySelectorAll("[data-predict-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.getAttribute("data-predict-mode");
        if (nextMode && nextMode !== state.inputMode) {
          state.inputMode = nextMode;
          if (nextMode === "whatif" && state.explanation?.features) {
            state.whatIfValues = { ...state.explanation.features };
          } else if (nextMode === "customer" && state.lastCustomerExplanation) {
            state.explanation = state.lastCustomerExplanation;
            renderLocalScoreAndWaterfall(container);
            renderQueueTable(container);
          }
          renderInputControls(container);
        }
      });
    });

    const applyQueue = () => {
      state.queueFilters.min_prob_pct = minProbSel ? Number(minProbSel.value) : 50;
      state.queueFilters.search = qSearch ? qSearch.value.trim() : "";
      state.queueFilters.page = 1;
      refreshPriorityQueue(container);
    };

    container.querySelectorAll("[data-queue-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextScope = btn.getAttribute("data-queue-scope");
        if (nextScope && nextScope !== state.queueFilters.scope) {
          state.queueFilters.scope = nextScope;
          state.queueFilters.page = 1;
          refreshPriorityQueue(container);
        }
      });
    });

    if (minProbSel) minProbSel.addEventListener("change", applyQueue);
    if (qFilterBtn) qFilterBtn.addEventListener("click", applyQueue);
    if (qSearch) {
      qSearch.addEventListener("keydown", (e) => {
        if (e.key === "Enter") applyQueue();
      });
    }
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        window.location.href = window.AppAPI.getPredictExportUrl(state.queueFilters);
      });
    }
  }

  async function loadCustomerExplanation(container, customerId, scrollUp = false, scope = "test") {
    const cid = (customerId || "").trim();
    if (!cid) return;
    state.loadingLocal = true;
    state.localError = null;
    renderLocalScoreAndWaterfall(container);
    try {
      const ex = await window.AppAPI.getPredictCustomer(cid, scope);
      state.explanation = ex;
      state.lastCustomerExplanation = ex;
      state.whatIfValues = { ...(ex.features || {}) };
      renderInputControls(container);
      renderLocalScoreAndWaterfall(container);
      renderQueueTable(container);
      if (scrollUp) {
        const topEl = container.querySelector("#predictModeControlsBody");
        if (topEl) topEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } catch (err) {
      state.localError = err.message;
      renderLocalScoreAndWaterfall(container);
    } finally {
      state.loadingLocal = false;
      renderLocalScoreAndWaterfall(container);
    }
  }

  async function runWhatIfSimulation(container, features) {
    state.loadingLocal = true;
    state.localError = null;
    renderLocalScoreAndWaterfall(container);
    try {
      const ex = await window.AppAPI.simulateWhatIf(features);
      state.explanation = ex;
      renderLocalScoreAndWaterfall(container);
      renderQueueTable(container);
    } catch (err) {
      state.localError = err.message;
      renderLocalScoreAndWaterfall(container);
    } finally {
      state.loadingLocal = false;
      renderLocalScoreAndWaterfall(container);
    }
  }

  async function refreshPriorityQueue(container) {
    state.loadingQueue = true;
    renderQueueTable(container);
    try {
      state.queueData = await window.AppAPI.getPredictQueue(state.queueFilters);
    } catch (_err) {
      // Giữ trạng thái hiện tại
    } finally {
      state.loadingQueue = false;
      renderQueueTable(container);
    }
  }

  async function init(container, preselectCustomerId = null) {
    if (state.overview && !preselectCustomerId) {
      syncChromeFromMeta(state.overview.db_meta);
      return;
    }

    if (state.overview && preselectCustomerId && preselectCustomerId !== state.explanation?.customer_unique_id) {
      state.inputMode = "customer";
      await loadCustomerExplanation(container, preselectCustomerId, false);
      return;
    }

    if (state.loadingOverview) return;
    state.loadingOverview = true;
    renderSkeleton(container);
    try {
      const [ov, qData] = await Promise.all([
        window.AppAPI.getPredictOverview(preselectCustomerId),
        window.AppAPI.getPredictQueue(state.queueFilters),
      ]);
      state.overview = ov;
      state.queueData = qData;
      state.explanation = ov.default_explanation;
      state.lastCustomerExplanation = ov.default_explanation;
      state.whatIfValues = { ...(ov.default_explanation?.features || ov.what_if_options?.defaults || {}) };
      renderMain(container);
    } catch (err) {
      container.innerHTML = `
        <div class="dash-card p-8 text-center space-y-3">
          <div class="text-base font-bold text-rose-700">Lỗi tải Trang Dự báo &amp; Giải thích AI</div>
          <p class="text-sm text-slate-600">${escHtml(err.message)}</p>
        </div>
      `;
    } finally {
      state.loadingOverview = false;
    }
  }

  return {
    init,
    resetAndReload(container, preselectCustomerId = null) {
      state.overview = null;
      state.queueData = null;
      state.explanation = null;
      state.localError = null;
      if (container) return init(container, preselectCustomerId);
      return Promise.resolve();
    },
    getQueueFilters() {
      return { ...state.queueFilters };
    },
  };
})();
