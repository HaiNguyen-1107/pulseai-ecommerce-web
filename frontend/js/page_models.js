/**
 * Giao diện và xử lý tương tác cho Trang 5: Đánh giá 4 Mô hình ML & Huấn luyện lại Pipeline.
 */
window.PageModels = (() => {
  const state = {
    overview: null,
    selectedModel: "XGBoost",
    curveMode: "roc", // "roc" | "pr"
    threshold: 0.5,
    useSmote: true,
    runCv: true,
    loadingOverview: false,
    loadingCm: false,
    training: false,
    confirmTrainPending: false,
    actionStatus: null, // { type: "success" | "error" | "info", message: string, showJumpPredict?: boolean }
    cmOverride: null,
    tableOverride: null,
    kpisOverride: null,
  };

  function fmtInt(val) {
    return Number(val || 0).toLocaleString("vi-VN");
  }

  function fmtDec(val, digits = 4) {
    return Number(val || 0).toLocaleString("vi-VN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function fmtPct(val, digits = 2) {
    return `${fmtDec(Number(val || 0) * 100.0, digits)}%`;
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

  function modelDotColor(name) {
    if (name === "XGBoost") return "#EA580C";
    if (name === "Logistic Regression") return "#4F46E5";
    if (name === "Random Forest") return "#0D9488";
    return "#7C3AED";
  }

  function buildMetricRingSvg(pctVal, strokeColor, trackColor, labelText) {
    const r = 13.5;
    const c = 2 * Math.PI * r;
    const pct = Math.max(0, Math.min(100, Number(pctVal || 0)));
    const dash = ((pct / 100) * c).toFixed(1);
    return `
      <svg class="ov-ring-svg" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="${r}" fill="none" stroke="${trackColor}" stroke-width="3.5" />
        <circle cx="18" cy="18" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="3.5" stroke-linecap="round"
          stroke-dasharray="${dash} ${c.toFixed(1)}" transform="rotate(-90 18 18)" />
        <text x="18" y="20.5" text-anchor="middle" font-size="8.2" font-weight="700" fill="#334155">${escHtml(labelText)}</text>
      </svg>
    `;
  }

  function buildPrVsDummyBarsSvg(modelPr, dummyPr) {
    const m = Math.max(0, Number(modelPr || 0));
    const d = Math.max(0, Number(dummyPr || 0));
    const top = Math.max(m, d, 0.01);
    const maxH = 26;
    const mH = Math.max(5, Math.round((m / top) * maxH));
    const dH = Math.max(4, Math.round((d / top) * maxH));
    return `
      <svg class="ov-mini-bars-svg" viewBox="0 0 48 34" role="img" aria-label="PR-AUC mô hình so với Dummy">
        <title>SHAP PR-AUC: ${fmtDec(m, 4)} · Dummy baseline: ${fmtDec(d, 4)}</title>
        <rect x="10" y="3" width="10" height="${maxH}" rx="5" fill="#EEF2FF" />
        <rect x="10" y="${3 + (maxH - mH)}" width="10" height="${mH}" rx="5" fill="#4F46E5" />
        <rect x="28" y="3" width="10" height="${maxH}" rx="5" fill="#F1F5F9" />
        <rect x="28" y="${3 + (maxH - dH)}" width="10" height="${dH}" rx="5" fill="#94A3B8" />
      </svg>
    `;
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
      <div class="ov-kpi-grid">
        ${Array.from({ length: 4 })
          .map(
            () => `
          <div class="ov-kpi-card">
            <div class="h-5 w-32 skeleton-box"></div>
            <div class="h-9 w-28 skeleton-box"></div>
            <div class="h-4 w-40 skeleton-box"></div>
          </div>`
          )
          .join("")}
      </div>
      <div class="dash-card p-6 h-64 skeleton-box"></div>
    `;
  }

  function buildDrawerMap(ov) {
    const ctx = ov.model_context || {};
    const sm = ov.smote_summary || {};
    const bef = sm.before || {};
    const aft = sm.after || {};
    const cvScores = ov.cv_scores || {};
    const dum = ov.dummy_baseline || null;
    const cvRows = Object.entries(cvScores)
      .map(
        ([k, v]) =>
          `<div class="flex items-center justify-between py-1.5 border-b border-slate-200/60 last:border-none text-[13px] tabular-nums">
             <span class="font-medium text-slate-800">${escHtml(k)}</span>
             <strong class="text-slate-900">${fmtDec(v.mean, 4)} &plusmn; ${fmtDec(v.std, 4)}</strong>
           </div>`
      )
      .join("");

    return {
      eval_protocol: {
        eyebrow: "CRISP-DM Phase 5 · Kiểm định Chống rò rỉ",
        title: "Nguyên tắc đánh giá lệch lớp & 5-Fold CV",
        html: `
          <div class="ov-drawer-block">
            <h4>Tại sao không dùng Accuracy đơn lẻ?</h4>
            <p>Vì <strong>${fmtDec(bef.neg_pct, 2)}%</strong> khách hàng không mua lại trong cửa sổ ${fmtInt(ctx.window_days)} ngày, một mô hình luôn đoán "Không mua" vẫn đạt Accuracy ~98,9% nhưng hoàn toàn vô dụng. Hệ thống đánh giá đa chiều qua <strong>ROC-AUC</strong>, <strong>PR-AUC</strong>, <strong>Recall</strong> và <strong>Lift@10%</strong>.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Chọn mô hình bằng ${fmtInt(ov.cv_folds || 5)}-Fold Stratified CV trên Train</h4>
            <p class="mb-2">Tập Test sạch 20% (<strong>${fmtInt(ctx.test_total)}</strong> khách) được khóa hoàn toàn để báo cáo cuối cùng; lựa chọn mô hình triển khai sang SHAP dựa trên kiểm định chéo tập Train:</p>
            <div>${cvRows || "<p>Đã tắt K-Fold CV trong lần chạy hiện tại.</p>"}</div>
          </div>
          ${
            dum
              ? `<div class="ov-drawer-block">
                   <h4>Đối chứng DummyClassifier (Tỷ lệ nền ${fmtDec(dum.base_rate_pct, 2)}%)</h4>
                   <p>Mô hình đối chứng gán xác suất nền đạt ROC-AUC = <strong>0,5000</strong>, PR-AUC = <strong>${fmtDec(dum.pr_auc, 4)}</strong>, Lift@10% = <strong>1,00x</strong>, Brier Score = <strong>${Number(dum.brier_dummy || 0).toFixed(6).replace(".", ",")}</strong>${dum.brier_cal_xgb ? ` (OOF Platt XGBoost: <strong>${Number(dum.brier_cal_xgb).toFixed(6).replace(".", ",")}</strong>)` : ""}.</p>
                 </div>`
              : ""
          }
        `,
      },
      smote_guard: {
        eyebrow: "Kỹ thuật Cân bằng Lớp (Data Leakage Guard)",
        title: "Chống rò rỉ dữ liệu khi áp dụng SMOTE",
        html: `
          <div class="ov-drawer-block">
            <h4>Chỉ sinh mẫu tổng hợp trên tập Train</h4>
            <p>Tập huấn luyện ban đầu có <strong>${fmtInt(bef.neg)}</strong> nhãn 0 và <strong>${fmtInt(bef.pos)}</strong> nhãn 1 (lệch <strong>${fmtDec(bef.imbalance_ratio, 1)}x</strong>). SMOTE (<code>k = ${fmtInt(sm.k_neighbors || 5)}</code>) chỉ chạy riêng trên tập Train cho Neural Network (MLP)${sm.smote_applied ? `, sinh thêm <strong>+${fmtInt(aft.synthetic_pos)}</strong> mẫu lớp dương (đạt ${fmtInt(aft.pos)} mẫu)` : ""}.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Giữ nguyên phân phối thực tế trên tập Test</h4>
            <p>Tập Test gồm <strong>${fmtInt(sm.test_total)}</strong> khách hàng luôn giữ nguyên tỷ lệ lệch lớp tự nhiên <strong>${fmtDec(sm.test_pos_pct, 2)}%</strong> (${fmtInt(sm.test_pos)} ca mua lại), bảo đảm các chỉ số phản ánh trung thực hiệu năng vận hành ngoài thực tế.</p>
          </div>
        `,
      },
    };
  }

  function renderKpis(container) {
    const wrap = container.querySelector("#modelsKpiRow");
    if (!wrap || !state.overview) return;
    const kpis = state.kpisOverride || state.overview.kpis;
    const br = kpis.best_roc || {};
    const sh = kpis.shap_model || {};
    const rc = kpis.best_recall || {};
    const vs = kpis.validation_scope || {};
    const dum = state.overview.dummy_baseline || null;

    const rocRing = buildMetricRingSvg(Number(br.roc_auc || 0) * 100, "#4F46E5", "#EEF2FF", `${Math.round(Number(br.roc_auc || 0) * 100)}%`);
    const prBars = buildPrVsDummyBarsSvg(sh.pr_auc, dum ? dum.pr_auc : 0.011);
    const recRing = buildMetricRingSvg(Number(rc.recall_pct || 0), "#059669", "#ECFDF5", `${Math.round(Number(rc.recall_pct || 0))}%`);
    const testPct = vs.train_total ? Math.round((Number(vs.test_total || 0) * 100) / (Number(vs.train_total || 0) + Number(vs.test_total || 0))) : 20;
    const splitRing = buildMetricRingSvg(testPct, "#7C3AED", "#F5F3FF", `${testPct}%`);

    wrap.innerHTML = `
      <div class="ov-kpi-card searchable-card" data-keywords="roc auc dan dau mo hinh cv lift">
        <div class="ov-kpi-head">
          <div class="ov-kpi-head-left">
            <span class="ov-kpi-icon ov-kpi-icon--indigo" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
            </span>
            <span class="ov-kpi-label truncate">Dẫn đầu ROC-AUC</span>
          </div>
          <span class="ov-pill-chip-muted tabular-nums">Test</span>
        </div>
        <div class="ov-kpi-main">
          <span class="ov-kpi-value tabular-nums">${fmtDec(br.roc_auc, 4)}</span>
          ${rocRing}
        </div>
        <div class="ov-kpi-foot tabular-nums">
          <span class="ov-kpi-foot-text">${escHtml(br.model_name)} · Lift@10% ${fmtDec(br.lift10, 2)}x</span>
        </div>
      </div>

      <div class="ov-kpi-card searchable-card" data-keywords="pr auc xgboost shap du bao giai thich ai">
        <div class="ov-kpi-head">
          <div class="ov-kpi-head-left">
            <span class="ov-kpi-icon ov-kpi-icon--amber" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
            </span>
            <span class="ov-kpi-label truncate">PR-AUC (SHAP)</span>
          </div>
          <span class="ov-delta-chip ${sh.is_applied_to_predict ? "ov-delta-chip--green" : "ov-delta-chip--amber"}">
            ${sh.is_applied_to_predict ? "Đang dùng" : "Chưa dùng"}
          </span>
        </div>
        <div class="ov-kpi-main">
          <span class="ov-kpi-value text-indigo-600 tabular-nums">${fmtDec(sh.pr_auc, 4)}</span>
          ${prBars}
        </div>
        <div class="ov-kpi-foot tabular-nums">
          <span class="ov-kpi-foot-text">${escHtml(sh.model_name)}${sh.cv_mean ? ` · CV ${fmtDec(sh.cv_mean, 4)}` : ""}</span>
        </div>
      </div>

      <div class="ov-kpi-card searchable-card" data-keywords="recall cao nhat bat dung can bang lop">
        <div class="ov-kpi-head">
          <div class="ov-kpi-head-left">
            <span class="ov-kpi-icon ov-kpi-icon--emerald" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            </span>
            <span class="ov-kpi-label truncate">Recall cao nhất</span>
          </div>
          <span class="ov-pill-chip-muted tabular-nums">p &ge; ${fmtDec(rc.threshold, 2)}</span>
        </div>
        <div class="ov-kpi-main">
          <span class="ov-kpi-value tabular-nums">${fmtDec(rc.recall_pct, 2)}%</span>
          ${recRing}
        </div>
        <div class="ov-kpi-foot tabular-nums">
          <span class="ov-kpi-foot-text">${escHtml(rc.model_name)} · ${fmtInt(rc.tp_count)}/${fmtInt(rc.total_pos)} ca</span>
        </div>
      </div>

      <div class="ov-kpi-card searchable-card" data-keywords="quy mo kiem dinh train test stratify khong smote">
        <div class="ov-kpi-head">
          <div class="ov-kpi-head-left">
            <span class="ov-kpi-icon ov-kpi-icon--violet" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
            </span>
            <span class="ov-kpi-label truncate">Tập kiểm định sạch</span>
          </div>
          <button type="button" class="ov-info-trigger js-ml-drawer" data-drawer="eval_protocol" title="Xem chi tiết phân chia 80/20 và chống rò rỉ" aria-label="Chi tiết tập kiểm định">
            ${infoIconSvg()}
          </button>
        </div>
        <div class="ov-kpi-main">
          <span class="ov-kpi-value tabular-nums">${fmtInt(vs.test_total)}<span class="ov-kpi-unit">khách</span></span>
          ${splitRing}
        </div>
        <div class="ov-kpi-foot tabular-nums">
          <span class="ov-kpi-foot-text">Train ${fmtInt(vs.train_total)} · Dương ${fmtDec(vs.test_pos_pct, 2)}%</span>
        </div>
      </div>
    `;

    const drawerMap = buildDrawerMap(state.overview);
    wrap.querySelectorAll(".js-ml-drawer").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cfg = drawerMap[btn.getAttribute("data-drawer")];
        if (cfg && window.AppDrawer) window.AppDrawer.open(cfg);
      });
    });
  }

  function renderComparisonTable(container) {
    const tbody = container.querySelector("#modelsComparisonBody");
    const cvFoot = container.querySelector("#modelsCvFootnote");
    if (!tbody || !state.overview) return;

    const rows = state.tableOverride || state.overview.comparison_table || [];
    const maxAuc = Math.max(...rows.map((r) => Number(r.roc_auc || 0)), 0);
    const maxPr = Math.max(...rows.map((r) => Number(r.pr_auc || 0)), 0);
    const maxRec = Math.max(...rows.map((r) => Number(r.recall || 0)), 0);

    tbody.innerHTML = rows
      .map((r) => {
        const isSel = r.model_name === state.selectedModel;
        const isAucMax = Number(r.roc_auc) === maxAuc;
        const isPrMax = Number(r.pr_auc) === maxPr;
        const isRecMax = Number(r.recall) === maxRec;
        const pillCls = r.is_shap_model
          ? "ml-role-pill--primary"
          : r.is_best_roc
            ? "ml-role-pill--best"
            : "ml-role-pill--neutral";

        return `
        <tr data-model-row="${escHtml(r.model_name)}" tabindex="0" class="${isSel ? "is-selected" : ""}">
          <td class="whitespace-nowrap">
            <span class="inline-flex items-center gap-2 font-semibold text-slate-900">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${modelDotColor(r.model_name)}"></span>
              <span>${escHtml(r.model_name)}</span>
            </span>
          </td>
          <td class="text-[12.5px] text-slate-500 whitespace-nowrap">${escHtml(r.balancing)}</td>
          <td class="text-right tabular-nums whitespace-nowrap">
            <div class="ui-tbl-bar-wrap justify-end">
              <span class="ui-tbl-bar-track" aria-hidden="true">
                <span class="ui-tbl-bar-fill" style="width:${Math.min(100, Math.round(Number(r.roc_auc || 0) * 100))}%; background:${isAucMax ? "#4F46E5" : "#94A3B8"}"></span>
              </span>
              <span class="${isAucMax ? "font-bold text-indigo-600" : "font-medium text-slate-800"}">${fmtDec(r.roc_auc, 4)}</span>
            </div>
          </td>
          <td class="text-right tabular-nums ${isPrMax ? "font-bold text-indigo-600" : "font-medium text-slate-800"}">${fmtDec(r.pr_auc, 4)}</td>
          <td class="text-right tabular-nums ${isRecMax ? "font-bold text-indigo-600" : "font-medium text-slate-800"}">${fmtPct(r.recall, 2)}</td>
          <td class="text-right tabular-nums text-slate-600">${fmtPct(r.precision, 2)}</td>
          <td class="text-right tabular-nums text-slate-600">${fmtDec(r.f1_score, 4)}</td>
          <td class="text-right tabular-nums font-semibold text-slate-900">${fmtDec(r.lift10, 2)}x</td>
          <td class="text-right tabular-nums text-slate-500">${fmtPct(r.accuracy, 2)}</td>
          <td class="text-right tabular-nums text-slate-500 whitespace-nowrap">${fmtDec(r.train_seconds, 2)}s</td>
          <td class="text-right whitespace-nowrap">
            <span class="ml-role-pill ${pillCls}">${escHtml(r.role_label)}</span>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr[data-model-row]").forEach((tr) => {
      const activateModel = () => {
        const nm = tr.getAttribute("data-model-row");
        if (nm && nm !== state.selectedModel) {
          state.selectedModel = nm;
          const sel = container.querySelector("#selectCmModel");
          if (sel) sel.value = nm;
          renderComparisonTable(container);
          refreshConfusionMatrix(container);
        }
      };
      tr.addEventListener("click", activateModel);
      tr.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activateModel();
        }
      });
    });

    if (cvFoot) {
      const cvScores = state.overview.cv_scores || {};
      const entries = Object.entries(cvScores);
      let topCvName = "";
      let topCvVal = null;
      entries.forEach(([k, v]) => {
        if (!topCvVal || Number(v.mean) > Number(topCvVal.mean)) {
          topCvName = k;
          topCvVal = v;
        }
      });
      const dum = state.overview.dummy_baseline || null;
      cvFoot.innerHTML = `
        <span class="text-[12.5px] text-slate-600 tabular-nums">
          ${topCvVal ? `Dẫn đầu ${fmtInt(state.overview.cv_folds || 5)}-Fold CV Train: <strong class="text-slate-900">${escHtml(topCvName)} (${fmtDec(topCvVal.mean, 4)} &plusmn; ${fmtDec(topCvVal.std, 4)})</strong>` : "Kiểm chứng chéo CV đang tắt"}
          ${dum ? ` · Đối chứng Dummy PR <strong class="text-slate-800">${fmtDec(dum.pr_auc, 4)}</strong>` : ""}
          · Ngưỡng <strong class="text-slate-800">p &ge; ${fmtDec(state.threshold, 2)}</strong>
        </span>
        <button type="button" class="text-indigo-600 font-semibold text-[12.5px] hover:underline js-ml-drawer" data-drawer="eval_protocol">
          Xem bảng CV &amp; Brier đầy đủ →
        </button>
      `;
      const drawerMap = buildDrawerMap(state.overview);
      cvFoot.querySelectorAll(".js-ml-drawer").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cfg = drawerMap[btn.getAttribute("data-drawer")];
          if (cfg && window.AppDrawer) window.AppDrawer.open(cfg);
        });
      });
    }
  }

  function renderConfusionMatrix(container) {
    const wrap = container.querySelector("#modelsCmContainer");
    if (!wrap || !state.overview) return;

    const cm = state.cmOverride || state.overview.confusion_matrix;
    if (!cm) return;

    if (state.loadingCm) {
      wrap.innerHTML = `<div class="h-64 flex items-center justify-center text-[13px] text-slate-500">Đang tính lại Ma trận nhầm lẫn...</div>`;
      return;
    }

    const pTot = cm.pct_total || {};
    wrap.innerHTML = `
      <div class="space-y-4">
        <div class="ml-cm-grid tabular-nums">
          <div></div>
          <div class="ml-cm-col-head">Dự đoán: 0 (Không mua)</div>
          <div class="ml-cm-col-head">Dự đoán: 1 (Mua lại)</div>

          <div class="ml-cm-row-head">
            <span class="text-[12px] font-semibold text-slate-800">Thực tế: 0</span>
            <span class="text-[11.5px] text-slate-400">${fmtInt(cm.actual_neg)} ca</span>
          </div>

          <div class="ml-cm-cell ml-cm-cell--tn">
            <div class="flex items-center justify-between gap-1 text-[11.5px] font-semibold text-slate-500">
              <span>True Negative (TN)</span>
              <span>${fmtDec(pTot.tn, 1)}%</span>
            </div>
            <div class="ml-cm-val">${fmtInt(cm.tn)}</div>
            <div class="text-[12px] text-slate-500">Đúng khách không mua lại</div>
          </div>

          <div class="ml-cm-cell ml-cm-cell--fp">
            <div class="flex items-center justify-between gap-1 text-[11.5px] font-semibold text-slate-500">
              <span>False Positive (FP)</span>
              <span>${fmtDec(pTot.fp, 1)}%</span>
            </div>
            <div class="ml-cm-val">${fmtInt(cm.fp)}</div>
            <div class="text-[12px] text-slate-500">Báo nhầm khách không mua</div>
          </div>

          <div class="ml-cm-row-head">
            <span class="text-[12px] font-semibold text-slate-800">Thực tế: 1</span>
            <span class="text-[11.5px] text-slate-400">${fmtInt(cm.actual_pos)} ca</span>
          </div>

          <div class="ml-cm-cell ml-cm-cell--fn">
            <div class="flex items-center justify-between gap-1 text-[11.5px] font-semibold text-rose-600">
              <span>False Negative (FN)</span>
              <span>${fmtDec(pTot.fn, 2)}%</span>
            </div>
            <div class="ml-cm-val text-rose-600">${fmtInt(cm.fn)}</div>
            <div class="text-[12px] text-rose-700/80">Bỏ sót khách có mua lại</div>
          </div>

          <div class="ml-cm-cell ml-cm-cell--tp">
            <div class="flex items-center justify-between gap-1 text-[11.5px] font-semibold text-indigo-700">
              <span>True Positive (TP)</span>
              <span>${fmtDec(pTot.tp, 2)}%</span>
            </div>
            <div class="ml-cm-val text-indigo-600">${fmtInt(cm.tp)}</div>
            <div class="text-[12px] text-indigo-700">Bắt trúng khách mua lại</div>
          </div>
        </div>

        <!-- Dải tổng kết phẳng 4 chỉ số (Zero nested box) -->
        <div class="ml-cm-summary tabular-nums">
          <div class="ml-cm-sum-item">
            <div class="text-[11.5px] text-slate-500 font-medium">Recall (Bắt đúng)</div>
            <div class="font-display text-[16px] font-bold text-indigo-600 mt-0.5">${fmtPct(cm.recall, 2)}</div>
            <div class="text-[11.5px] text-slate-400">${fmtInt(cm.tp)}/${fmtInt(cm.actual_pos)} ca</div>
          </div>
          <div class="ml-cm-sum-item">
            <div class="text-[11.5px] text-slate-500 font-medium">Specificity</div>
            <div class="font-display text-[16px] font-bold text-slate-900 mt-0.5">${fmtPct(cm.specificity, 2)}</div>
            <div class="text-[11.5px] text-slate-400">Lọc đúng âm</div>
          </div>
          <div class="ml-cm-sum-item">
            <div class="text-[11.5px] text-slate-500 font-medium">Precision</div>
            <div class="font-display text-[16px] font-bold text-slate-900 mt-0.5">${fmtPct(cm.precision, 2)}</div>
            <div class="text-[11.5px] text-slate-400">${fmtInt(cm.tp)}/${fmtInt(cm.pred_pos)} dự báo</div>
          </div>
          <div class="ml-cm-sum-item">
            <div class="text-[11.5px] text-slate-500 font-medium">F1-Score</div>
            <div class="font-display text-[16px] font-bold text-slate-900 mt-0.5">${fmtDec(cm.f1_score, 4)}</div>
            <div class="text-[11.5px] text-slate-400">Trung bình điều hòa</div>
          </div>
        </div>
      </div>
    `;
  }

  function renderMain(container) {
    const ov = state.overview;
    const dbMeta = ov.db_meta || {};
    const ctx = ov.model_context || {};
    const sm = ov.smote_summary || {};
    const rd = ov.readiness || {};
    syncChromeFromMeta(dbMeta);

    const needsCustomTrain = Boolean(dbMeta.is_custom && !ctx.is_retrained && rd.can_train && !state.training);
    const needsApplyToPredict = Boolean(ctx.is_retrained && !ctx.applied_to_predict && !state.training);

    const actionBanner = state.actionStatus
      ? `
      <div class="ai-notice-banner ${
        state.actionStatus.type === "error"
          ? "ai-notice-banner--warn"
          : state.actionStatus.type === "success"
            ? "ai-notice-banner--ok"
            : "ai-notice-banner--warn"
      }" style="${
        state.actionStatus.type === "error"
          ? "background:#fff1f2; border-color:#fecdd3; color:#9f1239;"
          : state.actionStatus.type === "info"
            ? "background:#eef2ff; border-color:#c7d2fe; color:#3730a3;"
            : ""
      }">
        <span class="font-medium">${escHtml(state.actionStatus.message)}</span>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          ${
            needsApplyToPredict
              ? `<button id="btnQuickApplyTop" type="button" class="btn-cta-dark" style="height:32px; font-size:12.5px;">Áp dụng sang Dự báo &amp; SHAP →</button>`
              : ""
          }
          ${
            state.actionStatus.showJumpPredict
              ? `<button id="btnJumpToPredictAfterApply" type="button" class="btn-cta-dark" style="height:32px; font-size:12.5px;">Mở Dự báo &amp; SHAP →</button>`
              : ""
          }
        </div>
      </div>`
      : needsCustomTrain
        ? `
      <div class="ai-notice-banner ai-notice-banner--warn">
        <div class="space-y-0.5 max-w-3xl">
          <div class="font-semibold">Đang dùng dữ liệu mới (${escHtml(dbMeta.source_name)}) — Chưa huấn luyện bộ mô hình riêng</div>
          <p class="text-[12.5px] opacity-90 m-0">Hệ thống đã sẵn sàng huấn luyện 4 mô hình trên ${fmtInt(rd.cohort_size || 0)} khách hàng (${fmtInt(rd.positive_count || 0)} ca mua lại). Có thể chạy ngay hoặc điều chỉnh tùy chọn bên dưới.</p>
        </div>
        <button id="btnQuickTrainTop" type="button" class="btn-cta-dark shrink-0" style="height:34px; font-size:12.5px;">Chạy huấn luyện 4 mô hình ngay</button>
      </div>`
        : needsApplyToPredict
          ? `
      <div class="ai-notice-banner ai-notice-banner--ok">
        <span class="font-medium">Đã huấn luyện xong 4 mô hình cho <strong>${escHtml(ctx.source_name)}</strong> nhưng chưa đồng bộ sang Dự báo &amp; SHAP.</span>
        <button id="btnQuickApplyTop" type="button" class="btn-cta-dark shrink-0" style="height:32px; font-size:12.5px;">Áp dụng sang Dự báo &amp; SHAP →</button>
      </div>`
          : "";

    const smallSampleBanner =
      Number(sm.test_pos || 0) > 0 && Number(sm.test_pos || 0) < 5
        ? `<div class="ai-notice-banner ai-notice-banner--warn">
             <span><strong>Cảnh báo cỡ mẫu kiểm định nhỏ:</strong> Tập Test chỉ có <strong>${fmtInt(sm.test_pos)} ca mua lại</strong> trên ${fmtInt(ctx.test_total)} khách nên ROC-AUC / Recall / F1 chỉ mang tính tham khảo kỹ thuật; ưu tiên kết hợp Tổng quan &amp; Phân khúc.</span>
           </div>`
        : "";

    const readinessWarningBanner = !rd.can_train
      ? `
      <div class="ai-notice-banner ai-notice-banner--warn">
        <div class="space-y-0.5 max-w-3xl">
          <div class="font-semibold">Chưa đủ điều kiện huấn luyện riêng trên ${escHtml(dbMeta.source_name)}</div>
          <p class="text-[12.5px] opacity-90 m-0">${escHtml(rd.reason)}</p>
        </div>
        <button id="btnModelsToDataPage" type="button" class="btn-ghost-clean">Điều chỉnh ở Nguồn dữ liệu</button>
      </div>`
      : "";

    const bef = sm.before || {};
    const aft = sm.after || {};

    container.innerHTML = `
      <!-- 1. Tiêu đề trực tiếp trên nền & Nút mở Ngăn kéo Nguyên tắc Đánh giá -->
      <header class="ov-header">
        <div class="ov-header-top">
          <div>
            <h1 class="ov-title">Đánh giá &amp; Huấn luyện mô hình</h1>
            <div class="ov-subtitle-row tabular-nums">
              <span class="ov-dataset-pill">
                <span class="ov-dataset-dot"></span>
                ${ctx.is_retrained ? `Đã huấn luyện mới (${escHtml(ctx.source_name)})` : "Bộ trọng số chuẩn Olist"}
              </span>
              <span class="text-slate-300">·</span>
              <span>Cohort ${fmtInt(ctx.total_customers)} khách (${fmtInt(ctx.n_features)} đặc trưng)</span>
              <span class="text-slate-300">·</span>
              <span>Train ${fmtInt(ctx.train_total)} / Test sạch ${fmtInt(ctx.test_total)} (${fmtDec(sm.test_pos_pct, 2)}% dương)</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="ov-info-pill-btn js-ml-drawer" data-drawer="eval_protocol">
              ${infoIconSvg()}
              <span>Nguyên tắc đánh giá &amp; CV</span>
            </button>
            ${
              ctx.applied_to_predict
                ? `<button id="btnModelsJumpPredict" type="button" class="btn-ghost-clean">
                     <span>Dự báo &amp; SHAP</span>
                     <span aria-hidden="true">→</span>
                   </button>`
                : ""
            }
          </div>
        </div>
      </header>

      ${actionBanner}
      ${smallSampleBanner}

      <!-- 2. Lưới 4 Thẻ Chỉ số Đánh giá Độc lập (Đồng bộ Trang 1 v40) -->
      <section id="modelsKpiRow" class="ov-kpi-grid" aria-label="Tóm tắt hiệu năng 4 mô hình"></section>

      <!-- 3. Bảng Đối chiếu Hiệu năng 4 Mô hình -->
      <section class="dash-card searchable-card" data-keywords="bang so sanh 4 mo hinh logistic xgboost random forest mlp roc pr recall precision f1 lift">
        <div class="ui-table-head">
          <div>
            <h2 class="ov-card-title">Đối chiếu hiệu năng 4 mô hình trên tập kiểm định sạch</h2>
            <p class="ov-card-sub">Nhấn vào từng dòng mô hình để xem Ma trận nhầm lẫn tương ứng bên dưới.</p>
          </div>
          <button id="btnModelsExportCsv" type="button" class="btn-ghost-clean">
            <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            <span>Tải bảng chỉ số (.CSV)</span>
          </button>
        </div>

        <div class="overflow-x-auto">
          <table class="seg-table">
            <thead>
              <tr>
                <th>Mô hình</th>
                <th>Cân bằng lớp</th>
                <th class="text-right">ROC-AUC</th>
                <th class="text-right">PR-AUC</th>
                <th class="text-right">Recall</th>
                <th class="text-right">Precision</th>
                <th class="text-right">F1</th>
                <th class="text-right">Lift@10%</th>
                <th class="text-right">Accuracy</th>
                <th class="text-right">Thời gian</th>
                <th class="text-right">Vai trò</th>
              </tr>
            </thead>
            <tbody id="modelsComparisonBody"></tbody>
          </table>
        </div>

        <div id="modelsCvFootnote" class="ui-table-foot"></div>
      </section>

      <!-- 4. Cặp Biểu đồ Chẩn đoán: Đường cong ROC/PR & Ma trận Nhầm lẫn 2x2 -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-6 min-w-0 dash-card ov-card flex flex-col justify-between gap-2 searchable-card" data-keywords="duong cong roc pr precision recall curves auc 4 mo hinh">
          <div class="ov-card-head">
            <div>
              <h2 id="modelsCurveTitle" class="ov-card-title">
                ${state.curveMode === "pr" ? "Đường cong Precision–Recall (PR)" : "Đường cong ROC đối chiếu 4 mô hình"}
              </h2>
              <p id="modelsCurveSub" class="ov-card-sub tabular-nums">
                ${
                  state.curveMode === "pr"
                    ? `XGBoost dẫn đầu PR-AUC ${fmtDec(ov.kpis?.shap_model?.pr_auc, 4)} (nền ${fmtDec((ov.baseline_pos_rate || 0.0114) * 100, 2)}%)`
                    : `Lift@10% đạt ${fmtDec(ov.kpis?.best_roc?.lift10, 2)}x mức trung bình toàn tập Test (${fmtInt(ctx.test_total)} khách)`
                }
              </p>
            </div>
            <div class="ov-seg-wrap shrink-0">
              <button type="button" data-curve-mode="roc" class="seg-btn ${state.curveMode === "roc" ? "active" : ""}">ROC</button>
              <button type="button" data-curve-mode="pr" class="seg-btn ${state.curveMode === "pr" ? "active" : ""}">PR (Lệch lớp)</button>
            </div>
          </div>
          <div id="chartModelsRoc" class="chart-frame-model"></div>
        </div>

        <div class="lg:col-span-6 min-w-0 dash-card ov-card flex flex-col justify-between gap-4 searchable-card" data-keywords="ma tran nham lan confusion matrix tn fp fn tp">
          <div class="ov-card-head">
            <div>
              <h2 class="ov-card-title">Ma trận nhầm lẫn (2&times;2)</h2>
              <p class="ov-card-sub tabular-nums">Đối chiếu dự đoán và thực tế trên ${fmtInt(ctx.test_total)} khách kiểm định</p>
            </div>
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <select id="selectCmModel" class="seg-input" style="width:auto; height:32px; font-size:12.5px;">
                ${["XGBoost", "Logistic Regression", "Random Forest", "Neural Network (MLP)"]
                  .map((nm) => `<option value="${escHtml(nm)}" ${state.selectedModel === nm ? "selected" : ""}>${escHtml(nm)}</option>`)
                  .join("")}
              </select>
              <select id="selectCmThreshold" class="seg-input tabular-nums" style="width:auto; height:32px; font-size:12.5px;">
                ${[0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]
                  .map((v) => `<option value="${v.toFixed(2)}" ${Math.abs(state.threshold - v) < 0.01 ? "selected" : ""}>p &ge; ${fmtDec(v, 2)}</option>`)
                  .join("")}
              </select>
            </div>
          </div>

          <div id="modelsCmContainer" class="my-auto"></div>
        </div>
      </section>

      <!-- 5. Cân bằng lớp SMOTE & Phòng thí nghiệm Huấn luyện lại Pipeline -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 min-w-0 dash-card ov-card flex flex-col justify-between gap-3 searchable-card" data-keywords="can bang lop smote truoc sau train">
          <div class="ov-card-head">
            <div>
              <div class="ov-card-title-row">
                <h2 class="ov-card-title">Cân bằng lớp SMOTE (Train)</h2>
                <button type="button" class="ov-info-trigger js-ml-drawer" data-drawer="smote_guard" title="Xem nguyên tắc chống rò rỉ SMOTE" aria-label="Chi tiết chống rò rỉ SMOTE">
                  ${infoIconSvg()}
                </button>
              </div>
              <p class="ov-card-sub tabular-nums">
                Trước ${fmtInt(bef.neg)} : ${fmtInt(bef.pos)} (${fmtDec(bef.imbalance_ratio, 1)}x) → Sau ${fmtInt(aft.neg)} : ${fmtInt(aft.pos)}
              </p>
            </div>
            ${sm.smote_applied ? `<span class="text-[12px] font-medium text-slate-400 shrink-0">k = ${fmtInt(sm.k_neighbors)}</span>` : ""}
          </div>

          <div id="chartModelsSmote" class="chart-frame-smote"></div>

          <div class="ov-takeaway-line tabular-nums">
            <span>Tập Test giữ nguyên tỷ lệ lệch lớp thực tế <strong class="text-slate-900">${fmtDec(sm.test_pos_pct, 2)}%</strong></span>
            <button type="button" class="text-indigo-600 font-semibold text-[12.5px] hover:underline js-ml-drawer" data-drawer="smote_guard">Chi tiết →</button>
          </div>
        </div>

        <div class="lg:col-span-7 min-w-0 dash-card ov-card flex flex-col justify-between gap-5 searchable-card" data-keywords="huan luyen lai pipeline random_state 42 ap dung shap khoi phuc olist">
          <div class="ov-card-head">
            <div>
              <h2 class="ov-card-title">Huấn luyện lại &amp; Kiểm định Pipeline</h2>
              <p class="ov-card-sub">Chạy đồng bộ 4 mô hình với quy trình chống rò rỉ khi đổi cấu hình hoặc nạp CSV cửa hàng mới.</p>
            </div>
            <span class="text-[12px] font-medium text-slate-400 shrink-0">random_state = 42</span>
          </div>

          <!-- Dải 4 bước Pipeline phẳng ngăn vạch hairline -->
          <div class="ml-pipe-steps">
            <div class="ml-pipe-step">
              <div class="text-[11.5px] font-semibold text-indigo-600">Bước 1</div>
              <div class="text-[13px] font-semibold text-slate-900 mt-0.5">Chia 80:20</div>
              <div class="text-[11.5px] text-slate-500 mt-0.5">Stratify phân tầng</div>
            </div>
            <div class="ml-pipe-step">
              <div class="text-[11.5px] font-semibold text-indigo-600">Bước 2</div>
              <div class="text-[13px] font-semibold text-slate-900 mt-0.5">Fit trên Train</div>
              <div class="text-[11.5px] text-slate-500 mt-0.5">Median, Enc, Scaler</div>
            </div>
            <div class="ml-pipe-step">
              <div class="text-[11.5px] font-semibold text-indigo-600">Bước 3</div>
              <div class="text-[13px] font-semibold text-slate-900 mt-0.5">Cân bằng lớp</div>
              <div class="text-[11.5px] text-slate-500 mt-0.5">SMOTE Train &amp; Weight</div>
            </div>
            <div class="ml-pipe-step">
              <div class="text-[11.5px] font-semibold text-indigo-600">Bước 4</div>
              <div class="text-[13px] font-semibold text-slate-900 mt-0.5">Kiểm định Test</div>
              <div class="text-[11.5px] text-slate-500 mt-0.5">ROC, PR-AUC, CM</div>
            </div>
          </div>

          <!-- Cấu hình chạy Pipeline gọn gàng -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <span class="seg-field-label">Nguồn dữ liệu huấn luyện</span>
              <div class="seg-input flex items-center bg-[#fafbfd] text-slate-800 font-semibold truncate">
                ${escHtml(dbMeta.source_name || "Dữ liệu gốc Olist")} · ${fmtInt(rd.snapshot_customers)} khách
              </div>
            </div>

            <div>
              <label for="selectTrainThreshold" class="seg-field-label">Ngưỡng phân loại đánh giá</label>
              <select id="selectTrainThreshold" class="seg-input tabular-nums">
                ${[0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]
                  .map((v) => `<option value="${v.toFixed(2)}" ${Math.abs(state.threshold - v) < 0.01 ? "selected" : ""}>p &ge; ${fmtDec(v, 2)}</option>`)
                  .join("")}
              </select>
            </div>

            <label class="flex items-center gap-2.5 text-[13px] text-slate-700 cursor-pointer select-none">
              <input id="chkUseSmote" type="checkbox" ${state.useSmote ? "checked" : ""} class="rounded border-slate-300" />
              <span>Bật SMOTE (tỷ lệ 0,3) cho MLP trên Train</span>
            </label>

            <label class="flex items-center gap-2.5 text-[13px] text-slate-700 cursor-pointer select-none">
              <input id="chkRunCv" type="checkbox" ${state.runCv ? "checked" : ""} class="rounded border-slate-300" />
              <span>Chạy kiểm chứng chéo 5-Fold Stratified CV</span>
            </label>
          </div>

          <!-- Thanh hành động huấn luyện -->
          <div class="space-y-3 pt-2 border-t border-slate-100">
            <div class="flex flex-wrap items-center gap-2.5">
              <button id="btnRunTrainPipeline" type="button" ${!rd.can_train || state.training ? "disabled" : ""} class="seg-btn-shap" style="width:auto; height:38px; padding:0 16px; font-size:13px;">
                ${state.training ? "Đang huấn luyện 4 mô hình..." : "Chạy huấn luyện lại 4 mô hình"}
              </button>

              <button id="btnApplyModelToPredict" type="button" ${state.training ? "disabled" : ""} class="btn-ghost-clean" style="height:38px; border-color:rgba(79,70,229,0.28); color:#4338ca;">
                Áp dụng sang Dự báo &amp; SHAP
              </button>

              <button id="btnResetOlistModels" type="button" ${state.training ? "disabled" : ""} class="btn-ghost-clean" style="height:38px;">
                Khôi phục chuẩn Olist
              </button>
            </div>

            ${
              state.confirmTrainPending && !state.training
                ? `<div class="ai-notice-banner" style="background:#eef2ff; border:1px solid #c7d2fe; color:#312e81;">
                     <span class="font-medium">Xác nhận huấn luyện lại toàn bộ 4 mô hình${state.runCv ? " kèm 5-Fold CV" : ""} (~10–25 giây)?</span>
                     <div class="flex items-center gap-2">
                       <button id="btnConfirmTrainNow" type="button" class="btn-cta-dark" style="height:32px; font-size:12.5px;">Bắt đầu huấn luyện</button>
                       <button id="btnCancelTrainNow" type="button" class="btn-ghost-clean" style="height:32px; font-size:12.5px;">Hủy</button>
                     </div>
                   </div>`
                : ""
            }
          </div>
        </div>
      </section>

      ${readinessWarningBanner}
    `;

    renderKpis(container);
    renderComparisonTable(container);
    renderConfusionMatrix(container);
    bindEvents(container);

    renderCurveChart();
    window.AppCharts.renderSmoteComparisonChart("chartModelsSmote", ov.smote_summary);
  }

  function renderCurveChart() {
    const ov = state.overview;
    if (!ov) return;
    if (state.curveMode === "pr" && ov.pr_curves && ov.pr_curves.length) {
      window.AppCharts.renderPrCurvesChart("chartModelsRoc", ov.pr_curves, ov.baseline_pos_rate);
    } else {
      window.AppCharts.renderRocCurvesChart("chartModelsRoc", ov.roc_curves);
    }
  }

  function bindEvents(container) {
    const drawerMap = buildDrawerMap(state.overview || {});
    container.querySelectorAll(".js-ml-drawer").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cfg = drawerMap[btn.getAttribute("data-drawer")];
        if (cfg && window.AppDrawer) window.AppDrawer.open(cfg);
      });
    });

    const expBtn = container.querySelector("#btnModelsExportCsv");
    const cmModelSel = container.querySelector("#selectCmModel");
    const cmThrSel = container.querySelector("#selectCmThreshold");
    const trainThrSel = container.querySelector("#selectTrainThreshold");
    const chkSmote = container.querySelector("#chkUseSmote");
    const chkCv = container.querySelector("#chkRunCv");
    const runBtn = container.querySelector("#btnRunTrainPipeline");
    const applyBtn = container.querySelector("#btnApplyModelToPredict");
    const quickTrainTopBtn = container.querySelector("#btnQuickTrainTop");
    const quickApplyTopBtn = container.querySelector("#btnQuickApplyTop");
    const resetBtn = container.querySelector("#btnResetOlistModels");
    const jumpPredBtn = container.querySelector("#btnJumpToPredictAfterApply");
    const headJumpPred = container.querySelector("#btnModelsJumpPredict");
    const toDataBtn = container.querySelector("#btnModelsToDataPage");

    if (expBtn) {
      expBtn.addEventListener("click", () => {
        window.location.href = window.AppAPI.getModelsExportUrl(state.threshold);
      });
    }

    container.querySelectorAll("[data-curve-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-curve-mode");
        if (mode && mode !== state.curveMode) {
          state.curveMode = mode;
          const ov = state.overview || {};
          const ctx = ov.model_context || {};
          container.querySelectorAll("[data-curve-mode]").forEach((b) => {
            b.classList.toggle("active", b.getAttribute("data-curve-mode") === state.curveMode);
          });
          const titleEl = container.querySelector("#modelsCurveTitle");
          const subEl = container.querySelector("#modelsCurveSub");
          if (titleEl) {
            titleEl.textContent =
              state.curveMode === "pr"
                ? "Đường cong Precision–Recall (PR)"
                : "Đường cong ROC đối chiếu 4 mô hình";
          }
          if (subEl) {
            subEl.textContent =
              state.curveMode === "pr"
                ? `XGBoost dẫn đầu PR-AUC ${fmtDec(ov.kpis?.shap_model?.pr_auc, 4)} (nền ${fmtDec((ov.baseline_pos_rate || 0.0114) * 100, 2)}%)`
                : `Lift@10% đạt ${fmtDec(ov.kpis?.best_roc?.lift10, 2)}x mức trung bình toàn tập Test (${fmtInt(ctx.test_total)} khách)`;
          }
          renderCurveChart();
        }
      });
    });

    if (cmModelSel) {
      cmModelSel.addEventListener("change", (e) => {
        state.selectedModel = e.target.value;
        renderComparisonTable(container);
        refreshConfusionMatrix(container);
      });
    }

    const syncThreshold = (val) => {
      state.threshold = Number(val);
      if (cmThrSel) cmThrSel.value = state.threshold.toFixed(2);
      if (trainThrSel) trainThrSel.value = state.threshold.toFixed(2);
      refreshConfusionMatrix(container);
    };

    if (cmThrSel) cmThrSel.addEventListener("change", (e) => syncThreshold(e.target.value));
    if (trainThrSel) trainThrSel.addEventListener("change", (e) => syncThreshold(e.target.value));

    if (chkSmote) {
      chkSmote.addEventListener("change", (e) => {
        state.useSmote = Boolean(e.target.checked);
      });
    }
    if (chkCv) {
      chkCv.addEventListener("change", (e) => {
        state.runCv = Boolean(e.target.checked);
      });
    }

    if (runBtn) {
      runBtn.addEventListener("click", () => {
        state.confirmTrainPending = true;
        renderMain(container);
      });
    }
    const confirmRunBtn = container.querySelector("#btnConfirmTrainNow");
    const cancelRunBtn = container.querySelector("#btnCancelTrainNow");
    if (confirmRunBtn) {
      confirmRunBtn.addEventListener("click", () => {
        state.confirmTrainPending = false;
        executeTraining(container);
      });
    }
    if (cancelRunBtn) {
      cancelRunBtn.addEventListener("click", () => {
        state.confirmTrainPending = false;
        renderMain(container);
      });
    }
    if (applyBtn) {
      applyBtn.addEventListener("click", () => applyToPredictPage(container));
    }
    if (quickTrainTopBtn) {
      quickTrainTopBtn.addEventListener("click", () => executeTraining(container));
    }
    if (quickApplyTopBtn) {
      quickApplyTopBtn.addEventListener("click", () => applyToPredictPage(container));
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", () => resetOlistModels(container));
    }
    [jumpPredBtn, headJumpPred].forEach((b) => {
      if (b && window.AppRouter) b.addEventListener("click", () => window.AppRouter.navigate("predict"));
    });
    if (toDataBtn && window.AppRouter) {
      toDataBtn.addEventListener("click", () => window.AppRouter.navigate("data"));
    }
  }

  async function refreshConfusionMatrix(container) {
    state.loadingCm = true;
    renderConfusionMatrix(container);
    try {
      const res = await window.AppAPI.getModelsConfusionMatrix(state.selectedModel, state.threshold);
      state.cmOverride = res.confusion_matrix;
      state.tableOverride = res.comparison_table;
      state.kpisOverride = res.kpis;
    } catch (_err) {
      // Giữ trạng thái hiện tại
    } finally {
      state.loadingCm = false;
      renderKpis(container);
      renderComparisonTable(container);
      renderConfusionMatrix(container);
    }
  }

  async function executeTraining(container) {
    if (state.training) return;
    state.training = true;
    state.actionStatus = {
      type: "info",
      message: "Đang thực thi Pipeline chống rò rỉ dữ liệu: Chia 80/20 → Tiền xử lý Train → SMOTE → Huấn luyện 4 mô hình...",
    };
    renderMain(container);

    try {
      const ov = await window.AppAPI.trainModelsPipeline({
        use_smote: state.useSmote,
        threshold: state.threshold,
        run_cv: state.runCv,
      });
      state.overview = ov;
      state.cmOverride = null;
      state.tableOverride = null;
      state.kpisOverride = null;
      state.actionStatus = {
        type: "success",
        message: `Hoàn tất huấn luyện 4 mô hình trên ${ov.model_context?.source_name || "nguồn hiện tại"}. Nhấn "Áp dụng sang Dự báo & SHAP" để đồng bộ chấm điểm.`,
      };
    } catch (err) {
      state.actionStatus = {
        type: "error",
        message: err.message || "Không thể hoàn tất quá trình huấn luyện lại.",
      };
    } finally {
      state.training = false;
      renderMain(container);
    }
  }

  async function applyToPredictPage(container) {
    try {
      const res = await window.AppAPI.applyModelToPredict();
      state.actionStatus = {
        type: "success",
        message: res.message,
        showJumpPredict: true,
      };
      if (window.AppRouter && window.AppRouter.markPredictDirty) {
        window.AppRouter.markPredictDirty();
      }
      const ov = await window.AppAPI.getModelsOverview(state.threshold, state.selectedModel);
      state.overview = ov;
      state.cmOverride = null;
      state.tableOverride = null;
      state.kpisOverride = null;
      renderMain(container);
    } catch (err) {
      state.actionStatus = {
        type: "error",
        message: err.message || "Không thể áp dụng mô hình sang Dự báo & SHAP.",
      };
      renderMain(container);
    }
  }

  async function resetOlistModels(container) {
    try {
      const res = await window.AppAPI.resetModelsToOlist();
      state.overview = res.overview;
      state.selectedModel = "XGBoost";
      state.threshold = 0.5;
      state.useSmote = true;
      state.runCv = true;
      state.cmOverride = null;
      state.tableOverride = null;
      state.kpisOverride = null;
      state.actionStatus = {
        type: "success",
        message: res.message,
      };
      if (window.AppRouter && window.AppRouter.markPredictDirty) {
        window.AppRouter.markPredictDirty();
      }
      renderMain(container);
    } catch (err) {
      state.actionStatus = {
        type: "error",
        message: err.message || "Lỗi khi khôi phục bộ trọng số chuẩn Olist.",
      };
      renderMain(container);
    }
  }

  async function init(container) {
    if (state.overview) {
      syncChromeFromMeta(state.overview.db_meta);
      return;
    }
    if (state.loadingOverview) return;
    state.loadingOverview = true;
    renderSkeleton(container);
    try {
      const ov = await window.AppAPI.getModelsOverview(state.threshold, state.selectedModel);
      state.overview = ov;
      state.cmOverride = null;
      state.tableOverride = null;
      state.kpisOverride = null;
      renderMain(container);
    } catch (err) {
      container.innerHTML = `
        <div class="dash-card p-8 text-center space-y-3">
          <div class="text-base font-bold text-rose-700">Lỗi tải Trang Đánh giá &amp; Huấn luyện Mô hình</div>
          <p class="text-sm text-slate-600">${escHtml(err.message)}</p>
        </div>
      `;
    } finally {
      state.loadingOverview = false;
    }
  }

  return {
    init,
    resetAndReload(container) {
      state.overview = null;
      state.cmOverride = null;
      state.tableOverride = null;
      state.kpisOverride = null;
      state.actionStatus = null;
      if (container) return init(container);
      return Promise.resolve();
    },
    getThreshold() {
      return state.threshold;
    },
  };
})();
