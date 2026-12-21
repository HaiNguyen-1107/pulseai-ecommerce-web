/**
 * Giao diện và xử lý tương tác cho Trang 2: Nguồn dữ liệu & Chuẩn hóa CSV.
 */
window.PageData = (() => {
  const state = {
    pipelineState: null,
    staged: null, // Trạng thái B sau khi upload/tải CSV cửa hàng
    form: {
      mapping: {},
      cutoff_date: "",
      valid_statuses: [],
      window_mode: "auto",
      window_days: 60,
      currency: "VND",
      duplicate_order_mode: "dedup",
      strict_review_leakage: true,
    },
    dirtyAudit: false,
    uploading: false,
    auditing: false,
    activating: false,
    banner: null, // { type: 'success' | 'error', text: string, showJumpOverview?: boolean }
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

  function syncChromeFromMeta(activeMeta) {
    if (!activeMeta) return;
    if (window.AppRouter && window.AppRouter.syncChrome) {
      window.AppRouter.syncChrome(activeMeta);
    }
  }

  function openDataGuideDrawer() {
    if (!window.AppDrawer) return;
    window.AppDrawer.open({
      eyebrow: "Kiến trúc Pipeline & Chống rò rỉ dữ liệu",
      title: "Quy chuẩn nạp & làm sạch dữ liệu TMĐT",
      html: `
        <div class="ov-drawer-block">
          <h4>1. Nguồn chuẩn Olist (PostgreSQL 17 · datn_olist)</h4>
          <p>Dữ liệu chuẩn hóa từ 8 bảng quan hệ gốc, chốt sổ ngày <strong>29/08/2018</strong> với <strong>96.478</strong> đơn hàng giao thành công (<code>delivered</code>) và <strong>93.358</strong> khách hàng duy nhất định danh theo <code>customer_unique_id</code>.</p>
        </div>
        <div class="ov-drawer-block">
          <h4>2. Chống rò rỉ tương lai cho tệp CSV cửa hàng</h4>
          <p>Hệ thống chỉ tính các đơn đặt đến hết <strong>Ngày chốt sổ (Cutoff)</strong>. Nếu tệp CSV có cột <code>delivered_date</code> hoặc <code>review_date</code>, mọi thông tin giao hàng và đánh giá phát sinh sau mốc chốt tự động được che mờ khi xây tập huấn luyện AI.</p>
        </div>
        <div class="ov-drawer-block">
          <h4>3. Xử lý nhiều dòng cùng mã đơn hàng</h4>
          <p>Chế độ <strong>Khử dòng trùng (dedup)</strong> giữ 1 dòng duy nhất cho mỗi <code>order_id</code>; chế độ <strong>Gộp dòng sản phẩm (aggregate)</strong> cộng tổng tiền và đếm chính xác số lượng món hàng khi tệp xuất chi tiết từng SKU.</p>
        </div>
        <div class="ov-drawer-block">
          <h4>4. Cô lập phiên đa cửa hàng</h4>
          <p>Mỗi trình duyệt sở hữu một phiên làm việc độc lập (cookie <code>HttpOnly</code>), đảm bảo dữ liệu CSV và mô hình huấn luyện của cửa hàng này không bao giờ lẫn sang người dùng khác.</p>
        </div>
      `,
    });
  }

  function hydrateFormFromStaged(stagedPayload) {
    const rules = stagedPayload.rules || {};
    state.form = {
      mapping: { ...(stagedPayload.mapping || {}) },
      cutoff_date: rules.cutoff_date || "",
      valid_statuses: [...(rules.valid_statuses || [])],
      window_mode: rules.window_mode || "auto",
      window_days: Number(rules.window_days || 60),
      currency: rules.currency || "VND",
      duplicate_order_mode: rules.duplicate_order_mode || "dedup",
      strict_review_leakage: Boolean(rules.strict_review_leakage),
    };
    state.dirtyAudit = false;
  }

  function renderStepper(isStageB) {
    const filename = state.staged?.filename || "";
    const auditOk = Boolean(state.staged?.ok);
    const step1Cls = isStageB ? "is-done" : "is-active";
    const step2Cls = isStageB ? (auditOk ? "is-done" : "is-active") : "";
    const step3Cls = isStageB && auditOk ? "is-active" : "";

    return `
      <nav class="dt-stepper" aria-label="Tiến trình chuẩn hóa dữ liệu">
        <div class="dt-step ${step1Cls}">
          <span class="dt-step-num">${isStageB ? "✓" : "1"}</span>
          <div class="min-w-0">
            <div class="text-[11.5px] font-medium text-slate-500">${isStageB ? "Đã chọn tệp" : "Bước 1"}</div>
            <div class="text-[13px] font-semibold text-slate-900 truncate">${isStageB ? escHtml(filename) : "Chọn nguồn & tải CSV"}</div>
          </div>
        </div>

        <div class="dt-step ${step2Cls}">
          <span class="dt-step-num">${isStageB && auditOk ? "✓" : "2"}</span>
          <div class="min-w-0">
            <div class="text-[11.5px] font-medium text-slate-500">${isStageB ? (auditOk ? "Đã cấu hình" : "Cần kiểm tra") : "Bước 2"}</div>
            <div class="text-[13px] font-semibold text-slate-900 truncate">Ánh xạ cột &amp; quy tắc lọc</div>
          </div>
        </div>

        <div class="dt-step ${step3Cls}">
          <span class="dt-step-num">3</span>
          <div class="min-w-0">
            <div class="text-[11.5px] font-medium text-slate-500">${isStageB && auditOk ? "Sẵn sàng kích hoạt" : "Bước 3"}</div>
            <div class="text-[13px] font-semibold text-slate-900 truncate">Kiểm toán &amp; kích hoạt</div>
          </div>
        </div>
      </nav>
    `;
  }

  function renderBanner() {
    if (!state.banner) return "";
    const isErr = state.banner.type === "error";
    return `
      <div class="ai-notice-banner ${isErr ? "ai-notice-banner--warn" : "ai-notice-banner--ok"}" style="${isErr ? "background:#fff1f2; border-color:#fecdd3; color:#9f1239;" : ""}">
        <div class="flex items-center gap-2.5 font-medium">
          <span class="w-2 h-2 rounded-full shrink-0" style="background:${isErr ? "#e11d48" : "#059669"}"></span>
          <span>${escHtml(state.banner.text)}</span>
        </div>
        <div class="flex items-center gap-2">
          ${
            state.banner.showJumpOverview
              ? `<button id="btnBannerToOverview" type="button" class="btn-cta-dark" style="height:32px; font-size:12.5px;">Mở Trang Tổng quan →</button>`
              : ""
          }
          <button id="btnCloseDataBanner" type="button" class="btn-ghost-clean" style="height:32px; padding:0 10px; font-size:12px;">Đóng</button>
        </div>
      </div>
    `;
  }

  function renderStageA(container) {
    const pState = state.pipelineState || {};
    const activeMeta = pState.active_meta || {};
    const olistMeta = pState.olist_meta || {};
    const olistSum = olistMeta.olist_summary || {};
    const isOlistActive = pState.active_mode !== "custom_csv";
    const hasCustomActive = Boolean(!isOlistActive && pState.last_custom_audit);

    container.innerHTML = `
      <!-- 1. Tiêu đề trực tiếp trên nền + Stepper tối giản -->
      <header class="ov-header">
        <div class="ov-header-top">
          <div>
            <h1 class="ov-title">Nguồn dữ liệu &amp; Chuẩn hóa</h1>
            <div class="ov-subtitle-row">
              <span>Chuyển đổi giữa CSDL chuẩn Olist (PostgreSQL 17) hoặc nạp tệp CSV cửa hàng để phân tích đồng bộ toàn hệ thống.</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="btnOpenDataGuide" class="ov-info-pill-btn">
              ${infoIconSvg()}
              <span>Quy chuẩn chống rò rỉ</span>
            </button>
            ${
              hasCustomActive
                ? `<button id="btnReopenCurrentCsv" type="button" class="ov-info-pill-btn text-indigo-700 border-indigo-200 bg-indigo-50">
                     Xem kiểm toán CSV hiện tại
                   </button>`
                : ""
            }
            <button id="btnGoOverviewFromData" type="button" class="btn-ghost-clean">
              <span>Quay lại Tổng quan</span>
            </button>
          </div>
        </div>

        ${renderStepper(false)}
      </header>

      ${renderBanner()}

      <!-- 2. Hai thẻ chọn nguồn dữ liệu 50/50 sạch sẽ -->
      <section class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <!-- Thẻ Trái: Dữ liệu gốc Olist -->
        <article class="dt-source-card ${isOlistActive ? "is-selected" : ""} searchable-card" data-keywords="olist postgresql datn_olist co so du lieu goc">
          <div class="space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-3">
                <span class="dt-source-icon">
                  <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <ellipse cx="12" cy="5" rx="9" ry="3" />
                    <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                    <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" />
                  </svg>
                </span>
                <div>
                  <h2 class="ov-card-title">Dữ liệu gốc Olist (PostgreSQL 17)</h2>
                  <p class="ov-card-sub">CSDL chuẩn tham chiếu <code class="font-semibold text-slate-700">datn_olist</code> · 8 bảng quan hệ</p>
                </div>
              </div>
              <span class="ov-delta-chip ${isOlistActive ? "ov-delta-chip--green" : ""}">
                ${isOlistActive ? "Đang kích hoạt" : "Sẵn sàng"}
              </span>
            </div>

            <p class="text-[13px] text-slate-600 leading-relaxed m-0">
              Bộ dữ liệu TMĐT Brazil đã qua kiểm toán sạch, dùng làm chuẩn tham chiếu cho phân cụm RFM K-Means, 4 mô hình ML và Explainable AI SHAP.
            </p>

            <!-- Dải 4 chỉ số phẳng ngăn vạch hairline (Zero nested boxes) -->
            <div class="dt-mini-metrics tabular-nums">
              <div class="dt-mini-cell">
                <div class="text-[11.5px] font-medium text-slate-500">Đơn hoàn thành</div>
                <div class="font-display text-[18px] font-bold text-slate-900 mt-1">${fmtInt(olistSum.total_orders)}</div>
              </div>
              <div class="dt-mini-cell">
                <div class="text-[11.5px] font-medium text-slate-500">Khách duy nhất</div>
                <div class="font-display text-[18px] font-bold text-slate-900 mt-1">${fmtInt(olistSum.unique_customers)}</div>
              </div>
              <div class="dt-mini-cell">
                <div class="text-[11.5px] font-medium text-slate-500">Khách mua lặp</div>
                <div class="font-display text-[18px] font-bold text-indigo-600 mt-1">${fmtInt(olistSum.repeat_customers)}</div>
                <div class="text-[11.5px] text-slate-400">${fmtDec(olistSum.repeat_rate_pct, 2)}%</div>
              </div>
              <div class="dt-mini-cell">
                <div class="text-[11.5px] font-medium text-slate-500">Ngày chốt sổ</div>
                <div class="font-display text-[16px] font-bold text-slate-900 mt-1">${escHtml(olistSum.cutoff_date_vi || "29/08/2018")}</div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span class="text-[12.5px] text-slate-500">${escHtml(olistMeta.source_engine || "PostgreSQL 17")}</span>
            ${
              isOlistActive
                ? `<button id="btnOlistToOverview" type="button" class="btn-cta-dark">
                     <span>Mở Trang Tổng quan</span>
                     <span aria-hidden="true">→</span>
                   </button>`
                : `<button id="btnResetToOlistA" type="button" class="btn-cta-dark">
                     Khôi phục nguồn Olist
                   </button>`
            }
          </div>
        </article>

        <!-- Thẻ Phải: Tải lên CSV Cửa hàng mới -->
        <article class="dt-source-card ${!isOlistActive ? "is-selected" : ""} searchable-card" data-keywords="tai len upload csv cua hang sapo haravan shopee">
          <div class="space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h2 class="ov-card-title">Tải lên dữ liệu cửa hàng (.CSV)</h2>
                <p class="ov-card-sub">Hỗ trợ tệp xuất từ Sapo, Haravan, Shopee hoặc dữ liệu TMĐT tùy chỉnh</p>
              </div>
              <span class="text-[12px] font-medium text-slate-400 shrink-0">UTF-8 · ≤ 100 MB</span>
            </div>

            <div id="csvDropzone" class="dt-dropzone" role="button" tabindex="0">
              <input id="csvFileInput" type="file" accept=".csv" class="hidden" />
              <span class="dt-dropzone-icon">
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
              </span>
              ${
                state.uploading
                  ? `<div class="text-[14px] font-semibold text-indigo-600">Đang đọc tệp CSV và nhận diện cấu trúc cột...</div>`
                  : `<div class="text-[14px] font-semibold text-slate-900">Kéo thả tệp .CSV vào đây, hoặc <span class="text-indigo-600">chọn từ máy tính</span></div>
                     <p class="text-[12.5px] text-slate-500 m-0">Tự nhận diện định dạng ngày DD/MM/YYYY, YYYY-MM-DD và tiền tệ VND/USD/GBP/EUR/BRL</p>`
              }
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span class="text-[12.5px] text-slate-500">Chưa có tệp sẵn? Thử ngay bộ mẫu TMĐT Việt Nam:</span>
            <button id="btnDownloadSampleCsv" type="button" class="btn-ghost-clean">
              <svg class="w-3.5 h-3.5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Tải tệp CSV mẫu chuẩn</span>
            </button>
          </div>
        </article>
      </section>

      <!-- 3. Dải Thông số Chuẩn hóa Đang Áp dụng (Unified Ribbon — Zero Nested Boxes) -->
      <section class="space-y-3 pt-1 searchable-card" data-keywords="thong so chuan hoa cutoff trang thai chu ky tien te">
        <div class="ov-section-head">
          <h2 class="ov-section-title">Thông số chuẩn hóa đang áp dụng</h2>
          <span class="ov-cohort-tag">Nguồn: ${escHtml(activeMeta.source_name || "Dữ liệu gốc Olist")}</span>
        </div>

        <div class="ov-kpi-grid">
          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--indigo" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Ngày chốt sổ (Cutoff)</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="font-display text-[24px] font-bold text-slate-900 tabular-nums">${escHtml(activeMeta.cutoff_date_vi || "--")}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">Chống rò rỉ đơn phát sinh sau mốc</span>
            </div>
          </div>

          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--emerald" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Trạng thái hợp lệ</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="font-display text-[22px] font-bold text-emerald-600 truncate">${escHtml((activeMeta.valid_statuses || ["delivered"]).join(", "))}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">Tự động loại bỏ đơn hủy &amp; chưa giao</span>
            </div>
          </div>

          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--violet" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Chu kỳ mục tiêu</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="font-display text-[26px] font-bold text-indigo-600 tabular-nums">${activeMeta.window_override ? fmtInt(activeMeta.window_override) : "180"}<span class="ov-kpi-unit">ngày</span></div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">${activeMeta.window_override ? "Thiết lập thủ công" : "Tự động bao phủ ≥ 80%"}</span>
            </div>
          </div>

          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--sky" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Đơn vị tiền tệ</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="font-display text-[26px] font-bold text-slate-900">${escHtml(activeMeta.currency || "BRL")}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">Đồng bộ AOV, RFM &amp; phí vận chuyển</span>
            </div>
          </div>
        </div>
      </section>
    `;

    bindStageAEvents(container);
  }

  function renderMappingRow(field, isRequired, columns, currentVal, sampleText) {
    return `
      <tr>
        <td>
          <div class="flex items-center gap-2">
            <span class="font-semibold text-[13.5px] text-slate-900">${escHtml(field.label)}</span>
            <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold" style="${isRequired ? "background:#ffe4e6; color:#be123c;" : "background:#f1f5f9; color:#64748b;"}">
              ${isRequired ? "Bắt buộc" : "Tùy chọn"}
            </span>
          </div>
          <div class="text-[12px] text-slate-500 mt-0.5"><code class="text-slate-700 font-semibold">${escHtml(field.tech)}</code> · ${escHtml(field.desc)}</div>
        </td>
        <td>
          <select data-map-key="${escHtml(field.key)}" class="js-map-select seg-input">
            <option value="">— Không có trong tệp —</option>
            ${columns
              .map(
                (col) =>
                  `<option value="${escHtml(col)}" ${col === currentVal ? "selected" : ""}>${escHtml(col)}</option>`
              )
              .join("")}
          </select>
        </td>
        <td class="font-mono text-[12px] text-slate-600 max-w-[210px] truncate">
          <span class="px-2 py-1 rounded-md bg-slate-50 border border-slate-200/70">${escHtml(sampleText || "(Chưa chọn)")}</span>
        </td>
      </tr>
    `;
  }

  function renderStageB(container) {
    const stg = state.staged;
    if (!stg) return renderStageA(container);

    const columns = stg.columns || [];
    const reqFields = stg.required_fields || [];
    const optFields = stg.optional_fields || [];
    const samples = stg.first_samples || {};
    const rules = stg.rules || {};
    const audit = stg.audit || {};
    const dropped = audit.dropped_breakdown || {};
    const preview = stg.preview_rows || [];
    const warnings = stg.warnings || [];
    const ml = stg.ml_compatibility || {};
    const statusOpts = rules.status_options || [];

    container.innerHTML = `
      <!-- 1. Tiêu đề & Stepper 3 Bước -->
      <header class="ov-header">
        <div class="ov-header-top">
          <div>
            <h1 class="ov-title">Chuẩn hóa &amp; Kiểm toán tệp CSV</h1>
            <div class="ov-subtitle-row">
              <span>Kiểm tra ánh xạ cột, quy tắc chống rò rỉ thời gian và đối soát dữ liệu sạch trước khi kích hoạt.</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="btnOpenDataGuide" class="ov-info-pill-btn">
              ${infoIconSvg()}
              <span>Quy chuẩn chống rò rỉ</span>
            </button>
            <button id="btnStageBackToA" type="button" class="btn-ghost-clean">
              ← Chọn nguồn khác
            </button>
          </div>
        </div>

        ${renderStepper(true)}

        <!-- Thanh thông tin tệp CSV đã đọc -->
        <div class="dt-file-bar">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] tabular-nums">
            <span class="font-semibold text-slate-900">${escHtml(stg.filename)}</span>
            <span class="ov-delta-chip ov-delta-chip--green">Đã đọc tệp</span>
            <span class="text-slate-500">${fmtDec(stg.file_size_kb, 1)} KB</span>
            <span class="text-slate-300">·</span>
            <span class="text-slate-500"><strong class="text-slate-800">${fmtInt(audit.raw_rows)}</strong> dòng thô</span>
            <span class="text-slate-300">·</span>
            <span class="text-slate-500">${escHtml(stg.encoding)} (tách <code>${stg.delimiter === "\t" ? "TAB" : escHtml(stg.delimiter)}</code>)</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input id="csvReuploadInput" type="file" accept=".csv" class="hidden" />
            <button id="btnPickAnotherCsv" type="button" class="btn-ghost-clean" style="height:32px; font-size:12.5px;">Chọn tệp khác</button>
            <button id="btnAutoRemap" type="button" class="ov-info-pill-btn text-indigo-700 border-indigo-200 bg-indigo-50">Tự động khớp cột</button>
          </div>
        </div>
      </header>

      ${renderBanner()}

      <!-- 2. Bảng Ánh xạ Cột Linh hoạt -->
      <section class="dash-card">
        <div class="ui-table-head">
          <div>
            <h2 class="ov-card-title">1. Ánh xạ cột dữ liệu (Column Mapping)</h2>
            <p class="ov-card-sub">Ghép các cột trong tệp CSV về 4 trường cốt lõi và các trường hành vi tùy chọn.</p>
          </div>
          <span class="ov-pill-chip-muted tabular-nums">
            Tùy chọn đã ghép: ${fmtInt(stg.mapped_optional_count)} / ${fmtInt(stg.total_optional_count)}
          </span>
        </div>

        <div class="overflow-x-auto">
          <table class="seg-table">
            <thead>
              <tr>
                <th style="width:40%;">Trường chuẩn của hệ thống</th>
                <th style="width:32%;">Cột trong tệp CSV</th>
                <th style="width:28%;">Giá trị mẫu dòng đầu</th>
              </tr>
            </thead>
            <tbody>
              <tr style="background:#f5f7ff; cursor:default;">
                <td colspan="3" class="py-2 px-4 text-[12px] font-semibold text-indigo-700">
                  Nhóm A · 4 trường bắt buộc (Core Schema)
                </td>
              </tr>
              ${reqFields
                .map((f) => renderMappingRow(f, true, columns, state.form.mapping[f.key], samples[f.key]))
                .join("")}
              <tr style="background:#fafbfd; cursor:default;">
                <td colspan="3" class="py-2 px-4 text-[12px] font-semibold text-slate-600">
                  Nhóm B · Trường hành vi tùy chọn (tự thích ứng nếu thiếu)
                </td>
              </tr>
              ${optFields
                .map((f) => renderMappingRow(f, false, columns, state.form.mapping[f.key], samples[f.key]))
                .join("")}
            </tbody>
          </table>
        </div>
      </section>

      <!-- 3. Quy tắc Chuẩn hóa & Chống Rò rỉ (Unified 4-Col Hairline Grid) -->
      <section class="dash-card">
        <div class="ui-table-head">
          <div>
            <h2 class="ov-card-title">2. Quy tắc chuẩn hóa &amp; Chống rò rỉ</h2>
            <p class="ov-card-sub">Bảo đảm toàn vẹn thời gian trước khi đưa vào phân tích hành vi và mô hình AI.</p>
          </div>
          ${
            state.dirtyAudit
              ? `<span class="ov-cohort-tag ov-cohort-tag--warn">Đã đổi cấu hình · Nhấn "Kiểm tra &amp; Xem trước"</span>`
              : ""
          }
        </div>

        <div class="dt-rules-grid">
          <!-- Cột 1: Cutoff Date -->
          <div class="dt-rule-col">
            <div>
              <label for="inputCutoffDate" class="seg-field-label">Ngày chốt sổ (Cutoff)</label>
              <input id="inputCutoffDate" type="date" value="${escHtml(state.form.cutoff_date)}" min="${escHtml(rules.avail_min_date || "")}" max="${escHtml(rules.avail_max_date || "")}" class="seg-input tabular-nums" />
            </div>
            <p class="text-[12px] text-slate-500 leading-relaxed m-0">Chỉ tính đơn phát sinh đến hết ngày này để chống rò rỉ tương lai.</p>
          </div>

          <!-- Cột 2: Trạng thái đơn hợp lệ -->
          <div class="dt-rule-col">
            <div>
              <div class="seg-field-label">Trạng thái đơn hợp lệ</div>
              <div class="space-y-1.5 max-h-28 overflow-y-auto pr-1 mt-1">
                ${
                  rules.has_status_col && statusOpts.length > 0
                    ? statusOpts
                        .map((opt) => {
                          const checked = state.form.valid_statuses.includes(opt.value);
                          return `
                          <label class="flex items-center justify-between gap-2 text-[12.5px] cursor-pointer">
                            <span class="flex items-center gap-2 min-w-0">
                              <input type="checkbox" class="js-status-check rounded border-slate-300" value="${escHtml(opt.value)}" ${checked ? "checked" : ""} />
                              <span class="truncate font-medium ${opt.is_negative ? "text-rose-600" : "text-slate-800"}">${escHtml(opt.value)}</span>
                            </span>
                            <span class="text-[11.5px] text-slate-400 tabular-nums shrink-0">${fmtInt(opt.count)}</span>
                          </label>`;
                        })
                        .join("")
                    : `<div class="text-[12.5px] text-slate-500">Không có cột trạng thái — tính toàn bộ dòng hợp lệ.</div>`
                }
              </div>
            </div>
            <p class="text-[12px] text-slate-500 leading-relaxed m-0">Bỏ chọn đơn Hủy / Hoàn trả để giữ số liệu sạch.</p>
          </div>

          <!-- Cột 3: Chu kỳ mục tiêu -->
          <div class="dt-rule-col">
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <label for="inputWindowDays" class="seg-field-label m-0">Chu kỳ mục tiêu (ngày)</label>
                <button id="btnAutoWindow" type="button" class="text-[11.5px] font-semibold text-indigo-600 hover:underline">Tự động ≥ 80%</button>
              </div>
              <div class="flex items-center gap-2">
                <input id="inputWindowDays" type="number" min="7" max="365" value="${escHtml(state.form.window_days)}" class="seg-input tabular-nums" style="width:76px;" />
                <div class="flex flex-wrap gap-1">
                  ${[30, 60, 90, 180]
                    .map(
                      (d) =>
                        `<button type="button" data-win-preset="${d}" class="js-win-preset dt-preset-btn ${Number(state.form.window_days) === d && state.form.window_mode === "manual" ? "is-active" : ""}">${d}d</button>`
                    )
                    .join("")}
                </div>
              </div>
            </div>
            <p class="text-[12px] text-slate-500 leading-relaxed tabular-nums m-0">
              ${state.form.window_mode === "auto" ? "Tự động ≥ 80%" : "Thủ công"} · Bao phủ <strong class="text-slate-800">${fmtDec(rules.window_coverage_pct, 1)}%</strong> lượt quay lại.
            </p>
          </div>

          <!-- Cột 4: Tiền tệ, Đơn nhiều dòng & Kiểm toán -->
          <div class="dt-rule-col">
            <div class="space-y-2.5">
              <div>
                <label for="selectCurrency" class="seg-field-label">Đơn vị tiền tệ</label>
                <select id="selectCurrency" class="seg-input">
                  <option value="VND" ${state.form.currency === "VND" ? "selected" : ""}>VND (₫) — Việt Nam Đồng</option>
                  <option value="USD" ${state.form.currency === "USD" ? "selected" : ""}>USD ($) — Đô la Mỹ</option>
                  <option value="GBP" ${state.form.currency === "GBP" ? "selected" : ""}>GBP (£) — Bảng Anh</option>
                  <option value="EUR" ${state.form.currency === "EUR" ? "selected" : ""}>EUR (€) — Euro</option>
                  <option value="BRL" ${state.form.currency === "BRL" ? "selected" : ""}>BRL (R$) — Real Brazil</option>
                </select>
              </div>
              <div>
                <label for="selectDupMode" class="seg-field-label">Xử lý nhiều dòng cùng mã đơn</label>
                <select id="selectDupMode" class="seg-input">
                  <option value="dedup" ${state.form.duplicate_order_mode === "dedup" ? "selected" : ""}>Khử dòng trùng (1 dòng = 1 đơn)</option>
                  <option value="aggregate" ${state.form.duplicate_order_mode === "aggregate" ? "selected" : ""}>Gộp dòng sản phẩm (cộng tiền, đếm món)</option>
                </select>
              </div>
              <label class="flex items-start gap-2 text-[12px] text-slate-600 cursor-pointer">
                <input id="chkStrictReview" type="checkbox" ${state.form.strict_review_leakage ? "checked" : ""} class="mt-0.5 rounded border-slate-300" />
                <span>Ẩn đánh giá khi thiếu ngày viết (chống rò rỉ mặc định)</span>
              </label>
            </div>
            <button id="btnRunAudit" type="button" ${state.auditing ? "disabled" : ""} class="btn-ghost-clean w-full justify-center" style="border-color:rgba(79,70,229,0.35); color:#4f46e5;">
              ${state.auditing ? "Đang kiểm toán..." : "Kiểm tra & Xem trước"}
            </button>
          </div>
        </div>
      </section>

      <!-- 4. Kết quả Kiểm toán Chất lượng & Kích hoạt -->
      <section class="space-y-4">
        <div class="ov-section-head">
          <h2 class="ov-section-title">3. Kết quả kiểm toán &amp; Xem trước dữ liệu sạch</h2>
          <span class="text-[12.5px] text-slate-400 tabular-nums">Xử lý trong ${audit.latency_ms ?? "--"} ms</span>
        </div>

        ${
          stg.error
            ? `<div class="ai-notice-banner ai-notice-banner--warn" style="background:#fff1f2; border-color:#fecdd3; color:#9f1239;">${escHtml(stg.error)}</div>`
            : ""
        }

        <!-- Lưới 4 Thẻ Chỉ số Kiểm toán Độc lập -->
        <div class="ov-kpi-grid tabular-nums">
          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--indigo" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Tổng dòng thô</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="ov-kpi-value">${fmtInt(audit.raw_rows)}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">${escHtml(stg.filename)}</span>
            </div>
          </div>

          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--emerald" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Đơn hợp lệ sạch</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="ov-kpi-value text-emerald-600">${fmtInt(audit.valid_orders)}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">Tỷ lệ sạch ${fmtDec(audit.valid_rate_pct, 1)}%</span>
            </div>
          </div>

          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--sky" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Khách hàng duy nhất</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="ov-kpi-value text-indigo-600">${fmtInt(audit.unique_customers)}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">${fmtInt(audit.repeat_customers)} mua lặp (${fmtDec(audit.repeat_rate_pct, 2)}%)</span>
            </div>
          </div>

          <div class="ov-kpi-card">
            <div class="ov-kpi-head">
              <div class="ov-kpi-head-left">
                <span class="ov-kpi-icon ov-kpi-icon--rose" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                </span>
                <span class="ov-kpi-label truncate">Dòng lỗi / bị loại</span>
              </div>
            </div>
            <div class="ov-kpi-main">
              <div class="ov-kpi-value text-rose-600">${fmtInt(audit.dropped_total)}</div>
            </div>
            <div class="ov-kpi-foot">
              <span class="ov-kpi-foot-text">Hủy ${fmtInt(dropped.status)} · Sau chốt ${fmtInt(dropped.cutoff_future)}</span>
            </div>
          </div>
        </div>

        <!-- Bảng Xem trước 5 Dòng sạch + Cảnh báo + Thanh kích hoạt -->
        <div class="dash-card">
          <div class="ui-table-head">
            <div>
              <h3 class="ov-card-title">Xem trước 5 dòng dữ liệu sạch đầu tiên</h3>
              <p class="ov-card-sub">Đã chuẩn hóa ngày đặt, giá trị đơn hàng và đơn vị tiền tệ.</p>
            </div>
            <span class="ov-pill-chip-muted">5 mẫu đầu</span>
          </div>
          <div class="overflow-x-auto">
            <table class="seg-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Mã đơn</th>
                  <th>Mã khách</th>
                  <th>Ngày đặt</th>
                  <th>Giá trị đơn</th>
                  <th>Phí ship</th>
                  <th>Đánh giá</th>
                  <th>Khu vực</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                ${
                  preview.length === 0
                    ? `<tr><td colspan="9" class="py-8 text-center text-slate-500">Không có dòng dữ liệu hợp lệ để xem trước.</td></tr>`
                    : preview
                        .map(
                          (r) => `
                      <tr style="cursor:default;" class="tabular-nums">
                        <td class="text-slate-400 font-medium">${r.stt}</td>
                        <td class="font-mono text-[12.5px] font-semibold text-slate-900">${escHtml(r.order_id)}</td>
                        <td class="font-mono text-[12.5px] text-slate-600">${escHtml(r.customer_unique_id)}</td>
                        <td class="text-slate-600">${escHtml(r.date_vi)}</td>
                        <td class="font-bold text-slate-900">${escHtml(r.order_value_fmt)}</td>
                        <td class="text-slate-600">${escHtml(r.freight_fmt)}</td>
                        <td class="text-slate-700">${escHtml(r.review_fmt)}</td>
                        <td class="text-slate-700">${escHtml(r.state)}</td>
                        <td><span class="ov-delta-chip ov-delta-chip--green">${escHtml(r.status)}</span></td>
                      </tr>`
                        )
                        .join("")
                }
              </tbody>
            </table>
          </div>

          ${
            warnings.length > 0
              ? `<div class="p-5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3.5">
                   ${warnings
                     .map((w) => {
                       const isMl = w.type === "ml_compatibility";
                       const isWarn = w.type === "optional_missing" || w.type === "generic_customer_id" || (isMl && !ml.ml_ready);
                       return `
                       <div class="ai-notice-banner ${isWarn ? "ai-notice-banner--warn" : "ai-notice-banner--ok"}" style="align-items:flex-start; flex-direction:column; gap:4px;">
                         <div class="font-semibold text-[13px]">${escHtml(w.title)}</div>
                         <p class="text-[12.5px] opacity-90 leading-relaxed m-0">${escHtml(w.message)}</p>
                       </div>`;
                     })
                     .join("")}
                 </div>`
              : ""
          }

          <!-- Thanh hành động kích hoạt cuối trang -->
          <div class="px-6 py-4 border-t border-slate-100 bg-[#fafbfd] flex flex-wrap items-center justify-between gap-3">
            <div class="text-[13px] text-slate-600 tabular-nums">
              ${
                stg.ok
                  ? `Sẵn sàng kích hoạt: <strong class="text-slate-900">${fmtInt(audit.valid_orders)} đơn hợp lệ</strong> · <strong class="text-slate-900">${fmtInt(audit.unique_customers)} khách hàng</strong>`
                  : `<span class="text-rose-600 font-semibold">Vui lòng kiểm tra lại ánh xạ cột trước khi kích hoạt.</span>`
              }
            </div>
            <div class="flex flex-wrap items-center gap-2.5">
              <button id="btnResetOlistB" type="button" class="btn-ghost-clean">Quay về Olist mẫu</button>
              <button id="btnActivateCsv" type="button" ${!stg.ok || state.activating ? "disabled" : ""} class="seg-btn-shap" style="width:auto; height:38px; padding:0 18px; font-size:13px;">
                ${state.activating ? "Đang kích hoạt..." : "Kích hoạt dữ liệu cho toàn hệ thống →"}
              </button>
            </div>
          </div>
        </div>
      </section>
    `;

    bindStageBEvents(container);
  }

  function render(container) {
    if (state.staged) {
      renderStageB(container);
    } else {
      renderStageA(container);
    }
  }

  async function handleFileSelected(file, container) {
    if (!file) return;
    state.uploading = true;
    state.banner = null;
    render(container);
    try {
      const res = await window.AppAPI.uploadStoreCsv(file);
      state.staged = res;
      hydrateFormFromStaged(res);
      render(container);
    } catch (err) {
      state.banner = { type: "error", text: err.message };
      render(container);
    } finally {
      state.uploading = false;
    }
  }

  async function runAudit(container, autoRemap = false) {
    if (!state.staged) return;
    state.auditing = true;
    state.banner = null;
    render(container);
    try {
      const res = await window.AppAPI.auditStagedCsv({
        session_id: state.staged.session_id,
        mapping: state.form.mapping,
        cutoff_date: state.form.cutoff_date || null,
        valid_statuses: state.form.valid_statuses,
        window_mode: state.form.window_mode,
        window_days: Number(state.form.window_days || 60),
        currency: state.form.currency,
        auto_remap: autoRemap,
        duplicate_order_mode: state.form.duplicate_order_mode || "dedup",
        strict_review_leakage: Boolean(state.form.strict_review_leakage),
      });
      state.staged = res;
      if (autoRemap) {
        hydrateFormFromStaged(res);
      } else {
        state.form.window_days = Number(res.rules?.window_days || state.form.window_days);
        state.form.valid_statuses = [...(res.rules?.valid_statuses || state.form.valid_statuses)];
        state.dirtyAudit = false;
      }
      render(container);
    } catch (err) {
      state.banner = { type: "error", text: err.message };
      render(container);
    } finally {
      state.auditing = false;
    }
  }

  function bindCommonEvents(container) {
    const guideBtn = container.querySelector("#btnOpenDataGuide");
    if (guideBtn) guideBtn.addEventListener("click", openDataGuideDrawer);

    const closeBanner = container.querySelector("#btnCloseDataBanner");
    if (closeBanner) {
      closeBanner.addEventListener("click", () => {
        state.banner = null;
        render(container);
      });
    }
    const jumpOverview = container.querySelector("#btnBannerToOverview");
    if (jumpOverview && window.AppRouter) {
      jumpOverview.addEventListener("click", () => window.AppRouter.navigate("overview"));
    }
  }

  function bindStageAEvents(container) {
    bindCommonEvents(container);

    const dropzone = container.querySelector("#csvDropzone");
    const fileInput = container.querySelector("#csvFileInput");
    const sampleBtn = container.querySelector("#btnDownloadSampleCsv");
    const goOverview = container.querySelector("#btnGoOverviewFromData");
    const olistOverview = container.querySelector("#btnOlistToOverview");
    const resetOlistBtn = container.querySelector("#btnResetToOlistA");
    const reopenCsvBtn = container.querySelector("#btnReopenCurrentCsv");

    if (dropzone && fileInput) {
      dropzone.addEventListener("click", () => fileInput.click());
      dropzone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          fileInput.click();
        }
      });
      dropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropzone.classList.add("is-dragover");
      });
      dropzone.addEventListener("dragleave", () => {
        dropzone.classList.remove("is-dragover");
      });
      dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropzone.classList.remove("is-dragover");
        const f = e.dataTransfer?.files?.[0];
        if (f) handleFileSelected(f, container);
      });
      fileInput.addEventListener("change", (e) => {
        const f = e.target.files?.[0];
        if (f) handleFileSelected(f, container);
      });
    }

    if (sampleBtn) {
      sampleBtn.addEventListener("click", () => {
        window.location.href = window.AppAPI.getSampleCsvUrl();
      });
    }

    [goOverview, olistOverview].forEach((btn) => {
      if (btn && window.AppRouter) {
        btn.addEventListener("click", () => window.AppRouter.navigate("overview"));
      }
    });

    if (reopenCsvBtn && state.pipelineState?.last_custom_audit) {
      reopenCsvBtn.addEventListener("click", () => {
        state.staged = state.pipelineState.last_custom_audit;
        hydrateFormFromStaged(state.staged);
        render(container);
      });
    }

    if (resetOlistBtn) {
      resetOlistBtn.addEventListener("click", async () => {
        try {
          await window.AppAPI.resetToOlist();
          state.staged = null;
          state.pipelineState = await window.AppAPI.getDataState();
          syncChromeFromMeta(state.pipelineState.active_meta);
          if (window.AppRouter) window.AppRouter.markOverviewDirty();
          state.banner = {
            type: "success",
            text: "Đã khôi phục nguồn dữ liệu về chuẩn Olist (PostgreSQL 17 · 96.478 đơn hàng).",
            showJumpOverview: true,
          };
          render(container);
        } catch (err) {
          state.banner = { type: "error", text: err.message };
          render(container);
        }
      });
    }
  }

  function bindStageBEvents(container) {
    bindCommonEvents(container);

    const backA = container.querySelector("#btnStageBackToA");
    const pickAnother = container.querySelector("#btnPickAnotherCsv");
    const reuploadInput = container.querySelector("#csvReuploadInput");
    const autoRemapBtn = container.querySelector("#btnAutoRemap");
    const cutoffInput = container.querySelector("#inputCutoffDate");
    const winInput = container.querySelector("#inputWindowDays");
    const autoWinBtn = container.querySelector("#btnAutoWindow");
    const currSel = container.querySelector("#selectCurrency");
    const runAuditBtn = container.querySelector("#btnRunAudit");
    const dupModeSel = container.querySelector("#selectDupMode");
    const strictRevChk = container.querySelector("#chkStrictReview");
    const resetOlistBtn = container.querySelector("#btnResetOlistB");
    const activateBtn = container.querySelector("#btnActivateCsv");

    if (dupModeSel) {
      dupModeSel.addEventListener("change", (e) => {
        state.form.duplicate_order_mode = e.target.value;
        runAudit(container, false);
      });
    }
    if (strictRevChk) {
      strictRevChk.addEventListener("change", (e) => {
        state.form.strict_review_leakage = Boolean(e.target.checked);
        runAudit(container, false);
      });
    }

    if (backA) {
      backA.addEventListener("click", () => {
        state.staged = null;
        render(container);
      });
    }

    if (pickAnother && reuploadInput) {
      pickAnother.addEventListener("click", () => reuploadInput.click());
      reuploadInput.addEventListener("change", (e) => {
        const f = e.target.files?.[0];
        if (f) handleFileSelected(f, container);
      });
    }

    if (autoRemapBtn) {
      autoRemapBtn.addEventListener("click", () => runAudit(container, true));
    }

    container.querySelectorAll(".js-map-select").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const key = sel.getAttribute("data-map-key");
        if (key) {
          state.form.mapping[key] = e.target.value;
          runAudit(container, false);
        }
      });
    });

    if (cutoffInput) {
      cutoffInput.addEventListener("change", (e) => {
        state.form.cutoff_date = e.target.value;
        state.dirtyAudit = true;
      });
    }

    container.querySelectorAll(".js-status-check").forEach((chk) => {
      chk.addEventListener("change", () => {
        const checkedVals = [];
        container.querySelectorAll(".js-status-check:checked").forEach((el) => {
          checkedVals.push(el.value);
        });
        state.form.valid_statuses = checkedVals;
        state.dirtyAudit = true;
      });
    });

    if (winInput) {
      winInput.addEventListener("change", (e) => {
        state.form.window_mode = "manual";
        state.form.window_days = Number(e.target.value || 60);
        state.dirtyAudit = true;
      });
    }

    container.querySelectorAll(".js-win-preset").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = Number(btn.getAttribute("data-win-preset") || 60);
        state.form.window_mode = "manual";
        state.form.window_days = d;
        runAudit(container, false);
      });
    });

    if (autoWinBtn) {
      autoWinBtn.addEventListener("click", () => {
        state.form.window_mode = "auto";
        runAudit(container, false);
      });
    }

    if (currSel) {
      currSel.addEventListener("change", (e) => {
        state.form.currency = e.target.value;
        runAudit(container, false);
      });
    }

    if (runAuditBtn) {
      runAuditBtn.addEventListener("click", () => runAudit(container, false));
    }

    if (resetOlistBtn) {
      resetOlistBtn.addEventListener("click", async () => {
        try {
          await window.AppAPI.resetToOlist();
          state.staged = null;
          state.pipelineState = await window.AppAPI.getDataState();
          syncChromeFromMeta(state.pipelineState.active_meta);
          if (window.AppRouter) window.AppRouter.markOverviewDirty();
          state.banner = {
            type: "success",
            text: "Đã khôi phục nguồn dữ liệu về chuẩn Olist (PostgreSQL 17 · 96.478 đơn hàng).",
            showJumpOverview: true,
          };
          render(container);
        } catch (err) {
          state.banner = { type: "error", text: err.message };
          render(container);
        }
      });
    }

    if (activateBtn) {
      activateBtn.addEventListener("click", async () => {
        state.activating = true;
        state.banner = null;
        render(container);
        try {
          const res = await window.AppAPI.activateStagedCsv({
            session_id: state.staged.session_id,
            mapping: state.form.mapping,
            cutoff_date: state.form.cutoff_date || null,
            valid_statuses: state.form.valid_statuses,
            window_mode: state.form.window_mode,
            window_days: Number(state.form.window_days || 60),
            currency: state.form.currency,
            duplicate_order_mode: state.form.duplicate_order_mode || "dedup",
            strict_review_leakage: Boolean(state.form.strict_review_leakage),
          });
          state.staged = res.audit;
          state.pipelineState = await window.AppAPI.getDataState();
          syncChromeFromMeta(res.meta);
          if (window.AppRouter) window.AppRouter.markOverviewDirty();
          state.banner = {
            type: "success",
            text: `Đã kích hoạt "${res.meta.source_name}" (${fmtInt(res.meta.total_rows)} đơn hợp lệ, đơn vị ${res.meta.currency}) cho toàn hệ thống!`,
            showJumpOverview: true,
          };
          render(container);
        } catch (err) {
          state.banner = { type: "error", text: err.message };
          render(container);
        } finally {
          state.activating = false;
        }
      });
    }
  }

  async function init(container) {
    state.banner = null;
    try {
      state.pipelineState = await window.AppAPI.getDataState();
      syncChromeFromMeta(state.pipelineState.active_meta);
      render(container);
    } catch (err) {
      container.innerHTML = `
        <div class="dash-card p-8 text-center space-y-3">
          <div class="text-base font-bold text-rose-700">Không thể tải trạng thái phân hệ Nguồn dữ liệu</div>
          <p class="text-sm text-slate-600">${escHtml(err.message)}</p>
        </div>
      `;
    }
  }

  return {
    init,
  };
})();
