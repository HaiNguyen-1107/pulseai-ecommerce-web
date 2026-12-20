/**
 * Giao diện và tương tác cho Trang 1: Tổng quan Khách hàng & Phân tích Hành vi.
 * Thiết kế theo chuẩn Modern Analytics Craft (Progressive Disclosure, Focal Highlighting, Zero Card-in-Card).
 */
window.PageOverview = (() => {
  const state = {
    meta: null,
    payload: null,
    filters: {
      date_preset: "all",
      state: "ALL",
      granularity: "month",
      start_date: "",
      end_date: "",
    },
    loading: false,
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

  function fmtMoney(val, currency = "BRL", digits = 2) {
    const num = Number(val || 0);
    if (currency === "VND") {
      return `${Math.round(num).toLocaleString("vi-VN")} ₫`;
    }
    return `${fmtDec(num, digits)} ${currency}`;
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

  function starMiniSvg() {
    return `<svg class="ov-star-icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.368 2.447a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.368-2.447a1 1 0 00-1.176 0l-3.368 2.447c-.784.57-1.838-.197-1.539-1.118l1.286-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z"/></svg>`;
  }

  function deltaArrowHtml(diffVal, digits = 2, suffix = " đ%") {
    const v = Number(diffVal || 0);
    const absText = `${v >= 0 ? "+" : "-"}${fmtDec(Math.abs(v), digits)}${suffix}`;
    if (Math.abs(v) < 0.005) {
      return `<span class="ov-delta-dir ov-delta-dir--flat">0,00${suffix}</span>`;
    }
    if (v > 0) {
      return `<span class="ov-delta-dir ov-delta-dir--up"><svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M8 12.5V3.5m0 0L4.5 7M8 3.5L11.5 7"/></svg>${absText}</span>`;
    }
    return `<span class="ov-delta-dir ov-delta-dir--down"><svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M8 3.5v9m0 0l3.5-3.5M8 12.5L4.5 9"/></svg>${absText}</span>`;
  }

  function buildSmoothSparklineSvg(counts) {
    const arr = (counts || []).map((v) => Number(v || 0));
    if (arr.length < 2) return "";
    const w = 84;
    const h = 36;
    const padX = 3;
    const padY = 4;
    const maxV = Math.max(...arr, 1);
    const minV = Math.min(...arr, 0);
    const span = Math.max(maxV - minV, 1);
    const pts = arr.map((v, i) => ({
      x: padX + (i / (arr.length - 1)) * (w - padX * 2),
      y: h - padY - ((v - minV) / span) * (h - padY * 2),
    }));

    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const mx = ((p0.x + p1.x) / 2).toFixed(1);
      const my = ((p0.y + p1.y) / 2).toFixed(1);
      lineD += ` Q ${p0.x.toFixed(1)} ${p0.y.toFixed(1)}, ${mx} ${my}`;
    }
    const last = pts[pts.length - 1];
    lineD += ` T ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    const areaD = `${lineD} L ${last.x.toFixed(1)} ${(h - 2).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(h - 2).toFixed(1)} Z`;

    return `
      <svg class="ov-sparkline-lg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
        <defs>
          <linearGradient id="ovSparkAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#4F46E5" stop-opacity="0.26" />
            <stop offset="100%" stop-color="#4F46E5" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#ovSparkAreaGrad)" />
        <path d="${lineD}" fill="none" stroke="#4F46E5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="4.5" fill="#4F46E5" fill-opacity="0.18" />
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.4" fill="#4F46E5" />
      </svg>
    `;
  }

  function buildCustomerMixRingSvg(oneTimePct, repeatPct) {
    const r = 14;
    const c = 2 * Math.PI * r;
    const rep = Math.max(0, Math.min(100, Number(repeatPct || 0)));
    const visRep = rep > 0 ? Math.max(rep, 6.5) : 0;
    const repDash = ((visRep / 100) * c).toFixed(1);
    const labelTxt = `${Math.round(Number(oneTimePct || 0))}%`;
    return `
      <svg class="ov-ring-svg" viewBox="0 0 38 38" role="img" aria-label="Tỷ lệ mua 1 lần ${fmtDec(oneTimePct, 1)}% và mua lại ${fmtDec(rep, 2)}%">
        <title>Mua 1 lần: ${fmtDec(oneTimePct, 1)}% · Mua lại: ${fmtDec(rep, 2)}%</title>
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="3.6" />
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="#0284C7" stroke-width="3.6" stroke-linecap="round"
          stroke-dasharray="${repDash} ${c.toFixed(1)}" transform="rotate(-90 19 19)" />
        <text x="19" y="21.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="#475569">${labelTxt}</text>
      </svg>
    `;
  }

  function buildRepeatSplitBarsSvg(trueRepeat, split24h, repeatRate) {
    const tr = Number(trueRepeat || 0);
    const sp = Number(split24h || 0);
    const total = tr + sp;
    if (total <= 0) {
      return buildCoverageRingSvg(Math.min(100, Number(repeatRate || 0)), "#059669", `${fmtDec(repeatRate, 1)}%`);
    }
    const maxH = 26;
    const trPct = (tr / total) * 100;
    const spPct = (sp / total) * 100;
    const trH = Math.max(5, Math.round((trPct / 100) * maxH));
    const spH = Math.max(4, Math.round((spPct / 100) * maxH));
    return `
      <svg class="ov-mini-bars-svg" viewBox="0 0 48 34" role="img" aria-label="Cơ cấu quay lại sau 24h và trong 24h">
        <title>Quay lại sau 24h: ${fmtInt(tr)} (${fmtDec(trPct, 1)}%) · Trong 24h: ${fmtInt(sp)} (${fmtDec(spPct, 1)}%)</title>
        <rect x="10" y="3" width="10" height="${maxH}" rx="5" fill="#F1F5F9" />
        <rect x="10" y="${3 + (maxH - trH)}" width="10" height="${trH}" rx="5" fill="#059669" />
        <rect x="28" y="3" width="10" height="${maxH}" rx="5" fill="#F1F5F9" />
        <rect x="28" y="${3 + (maxH - spH)}" width="10" height="${spH}" rx="5" fill="#94A3B8" />
      </svg>
    `;
  }

  function buildCoverageRingSvg(coveragePct, strokeColor = "#7C3AED", customLabel = null) {
    const r = 14;
    const c = 2 * Math.PI * r;
    const pct = Math.max(0, Math.min(100, Number(coveragePct || 0)));
    const dash = ((pct / 100) * c).toFixed(1);
    const txt = customLabel || `${Math.round(pct)}%`;
    return `
      <svg class="ov-ring-svg" viewBox="0 0 38 38" role="img" aria-label="Độ bao phủ ${fmtDec(pct, 1)}%">
        <title>Độ bao phủ trong cửa sổ mục tiêu: ${fmtDec(pct, 1)}%</title>
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="#EDE9FE" stroke-width="3.6" />
        <circle cx="19" cy="19" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="3.6" stroke-linecap="round"
          stroke-dasharray="${dash} ${c.toFixed(1)}" transform="rotate(-90 19 19)" />
        <text x="19" y="21.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="#4C1D95">${txt}</text>
      </svg>
    `;
  }

  function formatTrendHeroHtml(trend, granularity) {
    const peakLbl = escHtml(trend?.peak_label || "--");
    const peakCnt = fmtInt(trend?.peak_count || 0);
    const hasDelta = trend?.peak_delta_pct !== null && trend?.peak_delta_pct !== undefined;
    const deltaVal = hasDelta ? Number(trend.peak_delta_pct) : 0;
    const unitTxt = granularity === "week" ? "tuần trước" : "tháng trước";
    const pillCls = !hasDelta
      ? "ov-trend-pill--neutral"
      : deltaVal >= 0
        ? "ov-trend-pill--up"
        : "ov-trend-pill--down";
    const arrowSvg = !hasDelta
      ? ""
      : deltaVal >= 0
        ? `<svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.3" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M8 12.5V3.5m0 0L4.5 7M8 3.5L11.5 7"/></svg>`
        : `<svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.3" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M8 3.5v9m0 0l3.5-3.5M8 12.5L4.5 9"/></svg>`;
    const deltaPill = hasDelta
      ? `<span class="ov-trend-pill ${pillCls}">${arrowSvg}${deltaVal >= 0 ? "+" : "-"}${fmtDec(Math.abs(deltaVal), 1)}% so với ${unitTxt}</span>`
      : "";
    const weekNote = granularity === "week" ? `<span class="text-[12px] text-slate-400">· Tuần biên có thể chưa đủ 7 ngày</span>` : "";
    return `
      <span class="ov-trend-hero-val">${peakCnt} <span class="text-[13.5px] font-medium text-slate-500">đơn</span></span>
      ${deltaPill}
      <span class="text-[12.5px] text-slate-500">Đỉnh ${peakLbl}</span>
      ${weekNote}
    `;
  }

  function renderMissingSignalCard(cardId, title, subtitle, badgeText, reasonText) {
    return `
      <div id="${escHtml(cardId)}" class="dash-card ov-card flex flex-col justify-between gap-4">
        <div class="ov-card-head">
          <div>
            <h3 class="ov-card-title">${escHtml(title)}</h3>
            <p class="ov-card-sub">${escHtml(subtitle)}</p>
          </div>
          <span class="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[12px] font-semibold shrink-0">${escHtml(badgeText)}</span>
        </div>

        <div class="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center space-y-2.5 my-auto">
          <div class="text-[13.5px] font-semibold text-slate-800">Chế độ Tương thích Dữ liệu</div>
          <p class="text-[13px] text-slate-600 max-w-sm mx-auto leading-relaxed">${escHtml(reasonText)}</p>
          <div>
            <button class="js-jump-data-mapping btn-ghost-clean text-[12.5px]">
              Ánh xạ thêm cột tại Nguồn dữ liệu
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function renderEmptyCohortCard(cardId, title, subtitle) {
    return `
      <div id="${escHtml(cardId)}" class="dash-card ov-card flex flex-col justify-between gap-4">
        <div class="ov-card-head">
          <div>
            <h3 class="ov-card-title">${escHtml(title)}</h3>
            <p class="ov-card-sub">${escHtml(subtitle)}</p>
          </div>
          <span class="ov-cohort-tag ov-cohort-tag--warn shrink-0">Chưa có Cohort</span>
        </div>

        <div class="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center space-y-2 my-auto">
          <div class="text-[13.5px] font-semibold text-slate-800">Chưa có đơn hàng đầu tiên trong kỳ lọc</div>
          <p class="text-[13px] text-slate-600 max-w-sm mx-auto leading-relaxed">Hãy mở rộng khoảng thời gian hoặc đặt lại bộ lọc để quan sát đầy đủ Cohort theo dõi.</p>
        </div>
      </div>
    `;
  }

  function renderSkeleton(container) {
    container.innerHTML = `
      <div class="space-y-3">
        <div class="h-8 w-72 skeleton-box"></div>
        <div class="h-9 w-96 skeleton-box"></div>
      </div>
      <div class="ov-kpi-grid">
        ${Array.from({ length: 4 })
          .map(
            () => `
          <div class="ov-kpi-card">
            <div class="h-5 w-32 skeleton-box"></div>
            <div class="h-9 w-40 skeleton-box"></div>
            <div class="h-4 w-44 skeleton-box"></div>
          </div>`
          )
          .join("")}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-7 dash-card p-6 h-80 skeleton-box"></div>
        <div class="lg:col-span-5 dash-card p-6 h-80 skeleton-box"></div>
      </div>
    `;
  }

  function syncChrome(payload) {
    const dbMeta = payload.db_meta || {};
    const flt = payload.filters || {};
    const dateRange = flt.start_date_vi && flt.end_date_vi ? `${flt.start_date_vi} - ${flt.end_date_vi}` : null;
    if (window.AppRouter && window.AppRouter.syncChrome) {
      window.AppRouter.syncChrome(dbMeta, dateRange);
    }
  }

  function buildDrawerContentMap(payload) {
    const dbMeta = payload.db_meta || {};
    const currency = dbMeta.currency || "BRL";
    const flt = payload.filters || {};
    const kpis = payload.kpis || {};
    const bm = payload.behavior_matrix || {};
    const cohort = bm.cohort_info || {};
    const freight = bm.freight_groups || [];
    const revSum = bm.review_summary || {};
    const installments = bm.installment_groups || [];
    const hasSplit24h = Number(kpis.split_order_24h_customers || 0) > 0 && Number(kpis.true_repeat_customers || 0) > 0;
    const cohortAvgRate = Number(cohort.repeat_rate || 0);

    let freightCmp = "Chưa đủ nhóm đối chiếu trong kỳ lọc hiện tại.";
    if (freight.length >= 2) {
      const frLow = freight[0] || {};
      const frHigh = freight[freight.length - 1] || {};
      if ((frHigh.count || 0) > 0 && (frLow.count || 0) > 0) {
        freightCmp = `Nhóm <strong>${escHtml(frHigh.label)}</strong> có giá hàng TB <strong>${fmtMoney(frHigh.avg_price, currency, 1)}</strong> (Ship TB ${fmtMoney(frHigh.avg_freight, currency, 1)}), so với nhóm <strong>${escHtml(frLow.label)}</strong> có giá hàng TB <strong>${fmtMoney(frLow.avg_price, currency, 1)}</strong> (Ship TB ${fmtMoney(frLow.avg_freight, currency, 1)}). Sự chênh lệch phản ánh cơ cấu giỏ hàng bên cạnh yếu tố tỷ lệ cước phí.`;
      }
    }

    const maxInstRate = Math.max(...installments.map((r) => Number(r.repeat_rate || 0)), 0);
    const topInst = installments.find((r) => Number(r.repeat_rate || 0) === maxInstRate) || installments[installments.length - 1];

    return {
      filter_rules: {
        eyebrow: "Quy tắc truy vấn & Định danh",
        title: "Phạm vi dữ liệu và bộ lọc Tổng quan",
        html: `
          <div class="ov-drawer-block">
            <h4>Nguồn dữ liệu hiện hành</h4>
            <p><strong>${escHtml(dbMeta.source_name || "Dữ liệu gốc Olist")}</strong> · Kỳ lọc từ <strong>${escHtml(flt.start_date_vi || "--")}</strong> đến <strong>${escHtml(flt.end_date_vi || "--")}</strong> tại khu vực <strong>${escHtml(flt.state_label || "Toàn quốc")}</strong>.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Quy tắc lọc đơn hàng hợp lệ</h4>
            <p>Hệ thống lọc theo <strong>ngày đặt hàng (order_purchase_timestamp)</strong> và chỉ tính các đơn hàng đã giao thành công (<code>delivered</code>) để loại trừ nhiễu từ đơn hủy hoặc chưa hoàn tất thanh toán.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Định danh khách hàng duy nhất</h4>
            <p>Khách hàng được định danh theo khóa <code>customer_unique_id</code> xuyên suốt toàn bộ lịch sử gốc, bảo đảm không đếm trùng khách quay lại nhiều lần với các mã đơn khác nhau.</p>
          </div>
        `,
      },
      repeat_kpi: {
        eyebrow: "Chỉ số Tái mua & Tách đơn < 24h",
        title: "Cơ cấu khách hàng mua lại",
        html: `
          <div class="ov-drawer-block">
            <h4>Tổng khách hàng quay lại trên kỳ lọc</h4>
            <p>Ghi nhận <strong>${fmtInt(kpis.repeat_customers)} / ${fmtInt(kpis.new_customers)}</strong> khách hàng có từ 2 đơn hàng trở lên (tỷ lệ <strong>${fmtDec(kpis.repeat_rate_pct, 2)}%</strong>).</p>
          </div>
          ${
            hasSplit24h
              ? `<div class="ov-drawer-block">
                   <h4>Phân tách cặp đơn phát sinh gần nhau (&lt; 24 giờ)</h4>
                   <p>Trong tổng số ${fmtInt(kpis.repeat_customers)} khách &ge; 2 đơn, có <strong>${fmtInt(kpis.split_order_24h_customers)}</strong> trường hợp (${fmtDec(kpis.split_order_24h_pct, 2)}%) có Đơn 1 và Đơn 2 phát sinh cách nhau dưới 24 giờ. Khi xét các lần quay lại sau 24 giờ (bao gồm cả Đơn 2, Đơn 3 trở đi), có <strong>${fmtInt(kpis.true_repeat_customers)}</strong> khách hàng quay lại thực sự.</p>
                 </div>`
              : ""
          }
          <div class="ov-drawer-block">
            <h4>Chu kỳ mục tiêu ${fmtInt(kpis.window_days)} ngày</h4>
            <p>${
              hasSplit24h
                ? `Với nhóm quay lại sau 24 giờ, thời gian trung vị là <strong>${fmtDec(kpis.true_repeat_median_gap_days, 1)} ngày</strong> và <strong>${fmtDec(kpis.true_repeat_window_coverage_pct, 2)}%</strong> lượt quay lại diễn ra trong mốc ${fmtInt(kpis.window_days)} ngày. Toàn kỳ (gồm cả cặp &lt; 24h) đạt độ bao phủ <strong>${fmtDec(kpis.window_coverage_pct, 2)}%</strong>.`
                : `Độ bao phủ tại mốc ${fmtInt(kpis.window_days)} ngày đạt <strong>${fmtDec(kpis.window_coverage_pct, 2)}%</strong> với trung vị khoảng cách mua lại <strong>${fmtDec(kpis.median_gap_days, 1)} ngày</strong>.`
            }</p>
          </div>
        `,
      },
      cohort_overview: {
        eyebrow: "Phương pháp luận Cohort chống lệch phải",
        title: `Cohort theo dõi ${fmtInt(cohort.window_days || kpis.window_days)} ngày`,
        html: `
          <div class="ov-drawer-block">
            <h4>Tại sao cần Cohort chốt mốc thời gian?</h4>
            <p>Khách hàng mua đơn đầu tiên gần ngày cuối dữ liệu chưa có đủ ${fmtInt(cohort.window_days || 180)} ngày để quay lại (hiện tượng <em>right-censoring</em>). Do đó, mọi so sánh theo Phí giao hàng, Đánh giá sao và Trả góp đều tính trên nhóm khách đủ cửa sổ quan sát.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Phạm vi mẫu Cohort hiện tại</h4>
            <p>${
              cohort.mode === "fair_cohort" && cohort.cutoff_date_vi
                ? `Tính trên <strong>${fmtInt(cohort.size)}</strong> khách hàng có đơn đầu đặt trước <strong>${escHtml(cohort.cutoff_date_vi)}</strong> (đủ ít nhất ${fmtInt(cohort.window_days)} ngày theo dõi). Ghi nhận <strong>${fmtInt(cohort.repeat_count)}</strong> khách quay lại trong ${fmtInt(cohort.window_days)} ngày, tương ứng tỷ lệ trung bình Cohort <strong>${fmtDec(cohortAvgRate, 2)}%</strong>.`
                : escHtml(String(cohort.description || "Đang áp dụng Cohort theo kỳ lọc hiện tại."))
            }</p>
          </div>
        `,
      },
      timing_detail: {
        eyebrow: "Phân tích Chu kỳ Tái mua",
        title: "Thời gian đến lần mua thứ hai",
        html: `
          <div class="ov-drawer-block">
            <h4>Phạm vi mẫu toàn kỳ lọc</h4>
            <p>Đường cong tích lũy được vẽ trên toàn bộ <strong>${fmtInt(kpis.repeat_customers)}</strong> khách hàng có &ge; 2 đơn trong kỳ lọc, nhằm xác định điểm rơi bao phủ 80% lượt quay lại để thiết lập nhãn học máy <code>is_repurchase</code>.</p>
          </div>
          ${
            hasSplit24h
              ? `<div class="ov-drawer-block">
                   <h4>Đối chiếu nhóm &lt; 24 giờ và nhóm quay lại sau 24 giờ</h4>
                   <p>Có <strong>${fmtInt(kpis.split_order_24h_customers)}</strong> (${fmtDec(kpis.split_order_24h_pct, 2)}%) cặp Đơn 1–Đơn 2 phát sinh trong 24 giờ đầu (phản ánh hành vi tách đơn hoặc đặt mua nhiều nhà bán cùng lúc). Nhóm <strong>${fmtInt(kpis.true_repeat_customers)}</strong> khách quay lại sau 24 giờ (xét đủ Đơn 2, 3+) có trung vị <strong>${fmtDec(kpis.true_repeat_median_gap_days, 1)} ngày</strong> và đạt <strong>${fmtDec(kpis.true_repeat_window_coverage_pct, 2)}%</strong> trong 180 ngày.</p>
                 </div>`
              : ""
          }
        `,
      },
      freight_detail: {
        eyebrow: "Kiểm định Yếu tố Cước vận chuyển",
        title: "Tỷ lệ mua lại theo Phí giao hàng",
        html: `
          <div class="ov-drawer-block">
            <h4>Định nghĩa tỷ lệ phí vận chuyển</h4>
            <p>Khách hàng được phân nhóm theo tỷ lệ <code>Phí ship / Tổng giá trị thanh toán đơn đầu</code>, so sánh trực tiếp với vạch đối chiếu trung bình Cohort <strong>${fmtDec(cohortAvgRate, 2)}%</strong>.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Lưu ý về cơ cấu giỏ hàng (Confounding)</h4>
            <p>${freightCmp}</p>
          </div>
        `,
      },
      review_detail: {
        eyebrow: "Kiểm định Thống kê Chi-Square (χ²)",
        title: "Tỷ lệ mua lại theo Đánh giá sao (1–5 Sao)",
        html: `
          <div class="ov-drawer-block">
            <h4>Kết quả kiểm định đơn biến</h4>
            <p>${
              revSum.chi2_p_value !== null && revSum.chi2_p_value !== undefined
                ? `Kiểm định độc lập Chi-Square trên <strong>${fmtInt(revSum.total_reviewed)}</strong> đơn đầu có đánh giá cho giá trị <strong>p = ${fmtDec(revSum.chi2_p_value, 3)}</strong> (${revSum.is_significant ? "&lt; 0,05 — có ý nghĩa thống kê" : "&ge; 0,05 — chưa có ý nghĩa thống kê đơn biến, các mức 1–5 sao đều dao động sát mức TB Cohort " + fmtDec(cohortAvgRate, 2) + "%"}).`
                : `Tính trên ${fmtInt(revSum.total_reviewed)} đơn hàng đầu tiên có điểm đánh giá sao.`
            }</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Liên kết với Mô hình AI &amp; SHAP</h4>
            <p>Nhóm đánh giá thấp <strong>1–2 sao</strong> chiếm <strong>${fmtDec(revSum.low_star_share_pct, 2)}%</strong> (${fmtInt(revSum.low_star_count)} khách, tỷ lệ mua lại ${fmtDec(revSum.low_star_repeat_rate, 2)}%). Khi kết hợp đa biến cùng thời gian giao hàng và giá trị đơn ở <strong>Trang 4 (Dự báo &amp; SHAP)</strong>, đánh giá trải nghiệm vẫn đóng góp vào tín hiệu dự báo cá nhân hóa.</p>
          </div>
        `,
      },
      installment_detail: {
        eyebrow: "Hành vi Thanh toán & Giá trị Đơn",
        title: "Tỷ lệ mua lại theo Hình thức Trả góp",
        html: `
          <div class="ov-drawer-block">
            <h4>Phát hiện nổi bật trên dữ liệu quan sát</h4>
            <p>${
              topInst
                ? `Nhóm có tỷ lệ mua lại quan sát cao nhất trong kỳ là <strong>${escHtml(topInst.label)}</strong> (${fmtInt(topInst.count)} khách, chiếm ${fmtDec(topInst.share_pct, 1)}%), ghi nhận AOV <strong>${fmtMoney(topInst.avg_order_value, currency)}</strong> và tỷ lệ mua lại <strong>${fmtDec(topInst.repeat_rate, 2)}%</strong>.`
                : "Chưa ghi nhận lượt mua lại trong các nhóm trả góp ở kỳ lọc hiện tại."
            }</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Giới hạn diễn giải khoa học</h4>
            <p>Kết quả phản ánh <strong>mối liên hệ quan sát trên dữ liệu lịch sử</strong> (khách mua trả góp nhiều kỳ thường đi kèm giỏ hàng giá trị cao hơn và mức gắn kết nền tảng khác biệt), <strong>chưa đủ cơ sở kết luận quan hệ nhân quả trực tiếp</strong> nếu chưa chạy thử nghiệm A/B độc lập.</p>
          </div>
        `,
      },
    };
  }

  function renderView(container, payload) {
    const dbMeta = payload.db_meta || {};
    const currency = dbMeta.currency || "BRL";
    const flt = payload.filters || {};
    const kpis = payload.kpis || {};
    const trend = payload.trend || {};
    const valDist = payload.order_value_distribution || payload.aov_distribution || {};
    const bm = payload.behavior_matrix || {};
    const sig = bm.available_signals || { state: true, freight: true, review: true, installments: true };
    const cohort = bm.cohort_info || {};
    const stages = bm.dropoff_stages || [];
    const freight = bm.freight_groups || [];
    const reviews = bm.review_groups || [];
    const revSum = bm.review_summary || {};
    const installments = bm.installment_groups || [];

    const meta = state.meta || {};
    const presets = meta.presets || [{ value: "all", label: "Toàn bộ thời gian có dữ liệu" }];
    const statesList = meta.states || [
      { value: "ALL", label: "Toàn quốc (Tất cả khu vực)", count: kpis.total_orders },
    ];

    const valBuckets = valDist.buckets || [];
    const maxBucketPct = Math.max(...valBuckets.map((b) => Number(b.pct || 0)), 0.1);
    const hasCohortBase = Number(kpis.new_customers || 0) > 0 && Number(cohort.size || 0) > 0;

    const actualMaxFreightRate = Math.max(...freight.map((r) => Number(r.repeat_rate || 0)), 0);
    const totalFreightCount = freight.reduce((acc, r) => acc + Number(r.count || 0), 0) || Number(cohort.size || 0);

    const actualMaxReviewRate = Math.max(...reviews.map((r) => Number(r.repeat_rate || 0)), 0);

    const totalInstCount = installments.reduce((acc, r) => acc + Number(r.count || 0), 0);
    const maxInstRate = Math.max(...installments.map((r) => Number(r.repeat_rate || 0)), 0);
    const highestInstIdx =
      maxInstRate > 0 ? installments.findIndex((r) => Number(r.repeat_rate || 0) === maxInstRate) : -1;
    const topInst = highestInstIdx >= 0 ? installments[highestInstIdx] : installments[installments.length - 1];

    const cohortAvgRate = Number(cohort.repeat_rate || 0);
    const freightScaleMax = Math.max(actualMaxFreightRate * 1.18, cohortAvgRate * 1.35, 4.0);
    const reviewScaleMax = Math.max(actualMaxReviewRate * 1.22, cohortAvgRate * 1.35, 4.0);
    const hasSplit24h = Number(kpis.split_order_24h_customers || 0) > 0 && Number(kpis.true_repeat_customers || 0) > 0;

    const syncRaw = String(dbMeta.synced_at || "");
    const syncParts = syncRaw.split(" ");
    const syncHm = syncParts[0] ? syncParts[0].slice(0, 5) : "--";
    const syncDay = syncParts[1] || "";
    const syncTitle = syncDay ? `Đồng bộ lần cuối lúc ${syncHm} ngày ${syncDay}` : `Đồng bộ: ${syncRaw || "--"}`;

    const stageDots = ["#4F46E5", "#6366F1", "#94A3B8", "#CBD5E1"];
    const sparkSvg = buildSmoothSparklineSvg(trend.counts);
    const custRingSvg = buildCustomerMixRingSvg(kpis.one_time_pct, kpis.repeat_rate_pct);
    const repeatBarsSvg = buildRepeatSplitBarsSvg(
      kpis.true_repeat_customers,
      kpis.split_order_24h_customers,
      kpis.repeat_rate_pct
    );
    const activeCoveragePct = hasSplit24h
      ? Number(kpis.true_repeat_window_coverage_pct || 0)
      : Number(kpis.window_coverage_pct || 0);
    const coverageRingSvg = buildCoverageRingSvg(activeCoveragePct);

    const instShortCodes = ["1×", "2–3×", "4–6×", "≥7×"];

    const custContextLine =
      kpis.returning_prior_customers > 0
        ? `${fmtInt(kpis.new_customers)} khách mới · ${fmtInt(kpis.returning_prior_customers)} khách cũ`
        : `${fmtDec(kpis.one_time_pct, 1)}% mua 1 lần · ${fmtInt(kpis.repeat_customers)} mua lại`;

    const repeatContextLine = hasSplit24h
      ? `${fmtInt(kpis.repeat_customers)} mua lặp · ${fmtInt(kpis.true_repeat_customers)} sau 24h`
      : `${fmtInt(kpis.repeat_customers)} / ${fmtInt(kpis.new_customers)} khách ≥ 2 đơn`;

    const windowContextLine = hasSplit24h
      ? `Trung vị ${fmtDec(kpis.true_repeat_median_gap_days, 1)} ngày · Đạt ${fmtDec(kpis.true_repeat_window_coverage_pct, 1)}%`
      : `Trung vị ${fmtDec(kpis.median_gap_days, 1)} ngày · Đạt ${fmtDec(kpis.window_coverage_pct, 1)}%`;

    const reviewTakeawayShort =
      revSum.chi2_p_value !== null && revSum.chi2_p_value !== undefined && !revSum.is_significant
        ? `Chưa có khác biệt có ý nghĩa thống kê đơn biến (χ² p = ${fmtDec(revSum.chi2_p_value, 3)}) · ${fmtDec(revSum.low_star_share_pct, 1)}% đánh giá 1–2 sao`
        : `${fmtInt(revSum.total_reviewed)} đơn có đánh giá · Nhóm 1–2 sao chiếm ${fmtDec(revSum.low_star_share_pct, 1)}% (tỷ lệ lặp ${fmtDec(revSum.low_star_repeat_rate, 2)}%)`;

    const topFreight = freight.reduce((best, cur) => (!best || Number(cur.repeat_rate) > Number(best.repeat_rate) ? cur : best), null);
    const freightTakeawayShort = topFreight
      ? `Cao nhất ở nhóm ${topFreight.label} (${fmtDec(topFreight.repeat_rate, 2)}%) · Vạch đứt là TB Cohort ${fmtDec(cohortAvgRate, 2)}%`
      : `So sánh với trung bình Cohort ${fmtDec(cohortAvgRate, 2)}% (N = ${fmtInt(totalFreightCount)})`;

    const instTakeawayShort =
      highestInstIdx >= 0 && topInst
        ? `Cao nhất quan sát ở nhóm ${topInst.label} (${fmtDec(topInst.repeat_rate, 2)}%) · AOV ${fmtMoney(topInst.avg_order_value, currency)}`
        : "Đối chiếu số kỳ thanh toán, AOV và tỷ lệ mua lại trong Cohort";

    container.innerHTML = `
      <!-- 1. Tiêu đề trực tiếp trên nền & Dải điều khiển tinh gọn -->
      <header class="ov-header">
        <div class="ov-header-top">
          <div>
            <h1 class="ov-title">Tổng quan hành vi khách hàng</h1>
            <div class="ov-subtitle-row tabular-nums">
              <span class="ov-dataset-pill">
                <span class="ov-dataset-dot"></span>
                ${escHtml(dbMeta.source_name || "Dữ liệu gốc Olist")}
              </span>
              <span class="text-slate-300">·</span>
              <span>${escHtml(flt.start_date_vi || "--")} – ${escHtml(flt.end_date_vi || "--")}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button type="button" class="ov-info-pill-btn js-open-drawer" data-drawer="filter_rules">
              ${infoIconSvg("w-3.5 h-3.5")}
              <span>Quy tắc lọc</span>
            </button>
            <button id="btnRefreshOverview" type="button" title="${escHtml(syncTitle)}" class="btn-ghost-clean">
              <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>Đồng bộ CSDL</span>
            </button>
          </div>
        </div>

        <!-- Bộ lọc dữ liệu gọn nhẹ -->
        <div class="ov-filter-strip">
          <div class="ov-filter-group">
            <div class="ov-select-pill">
              <label for="filterDatePreset">Thời gian</label>
              <select id="filterDatePreset">
                ${presets
                  .map(
                    (p) =>
                      `<option value="${escHtml(p.value)}" ${p.value === state.filters.date_preset ? "selected" : ""}>${escHtml(p.label)}</option>`
                  )
                  .join("")}
              </select>
            </div>

            <div class="ov-select-pill">
              <label for="filterState">Khu vực</label>
              <select id="filterState" ${!sig.state ? "disabled" : ""}>
                ${statesList
                  .map(
                    (s) =>
                      `<option value="${escHtml(s.value)}" ${s.value === state.filters.state ? "selected" : ""}>${escHtml(s.label)} (${fmtInt(s.count)})</option>`
                  )
                  .join("")}
              </select>
            </div>

            ${
              state.filters.date_preset === "custom"
                ? `<div class="ov-custom-dates">
                     <label for="filterStartDate" class="text-[12px] font-medium text-slate-700">Từ</label>
                     <input id="filterStartDate" type="date" min="${escHtml(meta.min_date || "")}" max="${escHtml(meta.max_date || "")}" value="${escHtml(state.filters.start_date || meta.min_date || "")}" class="tabular-nums" />
                     <label for="filterEndDate" class="text-[12px] font-medium text-slate-700">Đến</label>
                     <input id="filterEndDate" type="date" min="${escHtml(meta.min_date || "")}" max="${escHtml(meta.max_date || "")}" value="${escHtml(state.filters.end_date || meta.max_date || "")}" class="tabular-nums" />
                     <button id="btnApplyCustomDates" type="button" class="px-3 h-7 rounded-lg bg-indigo-600 text-white text-[12px] font-semibold hover:bg-indigo-700 transition-colors">
                       Áp dụng
                     </button>
                   </div>`
                : ""
            }

            ${
              state.filters.date_preset !== "all" || state.filters.state !== "ALL"
                ? `<button id="btnResetOverviewFilters" type="button" class="ov-info-pill-btn text-indigo-700 border-indigo-200 bg-indigo-50">
                     Đặt lại bộ lọc
                   </button>`
                : ""
            }
          </div>

          <div class="text-[12px] text-slate-400 tabular-nums hidden xl:block">${escHtml(syncTitle)}</div>
        </div>
      </header>

      ${
        payload.empty
          ? `<div class="dash-card p-10 text-center space-y-3">
               <div class="text-base font-semibold text-slate-800">Không có đơn hàng phù hợp với điều kiện lọc</div>
               <p class="text-sm text-slate-500">Vui lòng chọn lại khoảng thời gian hoặc khu vực rộng hơn.</p>
               <button id="btnResetOverviewEmpty" type="button" class="btn-cta-dark">
                 Đặt lại toàn bộ bộ lọc
               </button>
             </div>`
          : `
      <!-- 2. Lưới 4 Thẻ KPI Độc lập Nhịp điệu (Horizon 2-Zone + Volt Pro Micro-Visuals) -->
      <section class="ov-kpi-grid" aria-label="Các chỉ số cốt lõi">
        <!-- KPI 1 -->
        <div class="ov-kpi-card searchable-card" data-keywords="tong don hoan thanh delivered order giao dich">
          <div class="ov-kpi-head">
            <div class="ov-kpi-head-left">
              <span class="ov-kpi-icon ov-kpi-icon--indigo" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                </svg>
              </span>
              <span class="ov-kpi-label truncate">Tổng đơn hoàn thành</span>
            </div>
          </div>
          <div class="ov-kpi-main">
            <div class="ov-kpi-value tabular-nums">${fmtInt(kpis.total_orders)}</div>
            ${sparkSvg}
          </div>
          <div class="ov-kpi-foot">
            <span class="ov-kpi-foot-text">Đơn giao thành công trên kỳ lọc</span>
          </div>
        </div>

        <!-- KPI 2 -->
        <div class="ov-kpi-card searchable-card" data-keywords="tong khach hang duy nhat customer unique don dau mua 1 lan">
          <div class="ov-kpi-head">
            <div class="ov-kpi-head-left">
              <span class="ov-kpi-icon ov-kpi-icon--sky" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </span>
              <span class="ov-kpi-label truncate">Tổng khách hàng</span>
            </div>
          </div>
          <div class="ov-kpi-main">
            <div class="ov-kpi-value tabular-nums">${fmtInt(kpis.unique_customers)}</div>
            ${custRingSvg}
          </div>
          <div class="ov-kpi-foot tabular-nums">
            <span class="ov-kpi-foot-text">${custContextLine}</span>
          </div>
        </div>

        <!-- KPI 3 -->
        <div class="ov-kpi-card searchable-card" data-keywords="ty le khach mua lai repeat rate quay lai">
          <div class="ov-kpi-head">
            <div class="ov-kpi-head-left">
              <span class="ov-kpi-icon ov-kpi-icon--emerald" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </span>
              <span class="ov-kpi-label truncate">Tỷ lệ khách mua lại</span>
            </div>
            <button type="button" class="ov-info-trigger js-open-drawer" data-drawer="repeat_kpi" title="Xem chi tiết phân tách đơn &lt; 24h và sau 24h" aria-label="Chi tiết tỷ lệ mua lại">
              ${infoIconSvg()}
            </button>
          </div>
          <div class="ov-kpi-main">
            <div class="ov-kpi-value tabular-nums">${fmtDec(kpis.repeat_rate_pct, 2)}%</div>
            ${repeatBarsSvg}
          </div>
          <div class="ov-kpi-foot tabular-nums">
            <span class="ov-kpi-foot-text">${repeatContextLine}</span>
          </div>
        </div>

        <!-- KPI 4 -->
        <div class="ov-kpi-card searchable-card" data-keywords="chu ky quay lai 180 ngay 80% mua lai 76.2">
          <div class="ov-kpi-head">
            <div class="ov-kpi-head-left">
              <span class="ov-kpi-icon ov-kpi-icon--violet" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </span>
              <span class="ov-kpi-label truncate" title="Chu kỳ quay lại mục tiêu">Chu kỳ mục tiêu</span>
            </div>
            <button type="button" class="ov-info-trigger js-open-drawer" data-drawer="repeat_kpi" title="Xem cơ sở xác lập mốc 180 ngày" aria-label="Chi tiết chu kỳ quay lại">
              ${infoIconSvg()}
            </button>
          </div>
          <div class="ov-kpi-main">
            <div class="ov-kpi-value tabular-nums">${fmtInt(kpis.window_days)}<span class="ov-kpi-unit">ngày</span></div>
            ${coverageRingSvg}
          </div>
          <div class="ov-kpi-foot tabular-nums">
            <span class="ov-kpi-foot-text">${windowContextLine}</span>
          </div>
        </div>
      </section>

      <!-- 3. Tầng Biểu đồ Cốt lõi (Tỷ lệ 7:5 thoáng rộng) -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <!-- Xu hướng theo thời gian -->
        <div class="lg:col-span-7 min-w-0 dash-card ov-card flex flex-col justify-between gap-2 searchable-card" data-keywords="xu huong don hang theo thang tuan black friday">
          <div class="ov-card-head">
            <div class="min-w-0">
              <h2 class="ov-card-title">Xu hướng lượng đơn hàng</h2>
              <div id="trendPeakSubtitle" class="ov-trend-hero tabular-nums">
                ${formatTrendHeroHtml(trend, state.filters.granularity)}
              </div>
            </div>
            <div class="ov-seg-wrap shrink-0">
              <button type="button" class="seg-btn ${state.filters.granularity === "month" ? "active" : ""}" data-gran="month">Theo tháng</button>
              <button type="button" class="seg-btn ${state.filters.granularity === "week" ? "active" : ""}" data-gran="week">Theo tuần</button>
            </div>
          </div>
          <div id="chartOrderTrend" class="chart-frame-trend"></div>
        </div>

        <!-- Phân bố giá trị đơn hàng (Focal Highlighting + Sculpted Row) -->
        <div class="lg:col-span-5 min-w-0 dash-card ov-card flex flex-col justify-between gap-4 searchable-card" data-keywords="phan bo gia tri don hang aov trung vi brl vnd">
          <div>
            <div class="ov-card-head">
              <div>
                <h2 class="ov-card-title">Phân bố giá trị đơn hàng</h2>
                <p class="ov-card-sub tabular-nums">
                  Trung vị <strong class="font-semibold text-slate-700">${fmtMoney(valDist.median_value, currency)}</strong> · AOV <strong class="font-semibold text-slate-700">${fmtMoney(valDist.mean_aov, currency)}</strong>
                </p>
              </div>
              <span class="ov-pill-chip-muted tabular-nums">${escHtml(currency)}</span>
            </div>

            <div class="ov-val-list">
              ${valBuckets
                .map((b) => {
                  const pctRel =
                    b.count > 0 ? Math.min(100, Math.round((Number(b.pct || 0) * 100) / maxBucketPct)) : 0;
                  const gmvText =
                    b.gmv_pct !== undefined && b.gmv_pct !== null
                      ? ` | ${fmtDec(b.gmv_pct, 1)}% doanh thu (GMV)`
                      : "";
                  const rowTooltip = `${b.label} (${b.note}): ${fmtInt(b.count)} đơn | ${fmtDec(b.pct, 1)}% số đơn${gmvText}`;
                  const isDom = Boolean(b.is_dominant);
                  return `
                <div class="ov-val-row ${isDom ? "ov-val-row--dom" : ""} space-y-1.5" title="${escHtml(rowTooltip)}">
                  <div class="flex items-center justify-between text-[13px] gap-2">
                    <div class="flex items-center gap-2 min-w-0">
                      <span class="w-2 h-2 rounded-full shrink-0" style="background:${isDom ? "#4F46E5" : "#CBD5E1"}"></span>
                      <span class="${isDom ? "font-semibold text-slate-900" : "font-medium text-slate-700"} truncate">${escHtml(b.label)}</span>
                      ${isDom ? `<span class="ov-dom-badge shrink-0">Chủ đạo</span>` : ""}
                    </div>
                    <span class="tabular-nums shrink-0 ${isDom ? "font-semibold text-indigo-600" : "font-medium text-slate-700"}">
                      ${fmtDec(b.pct, 1)}% <span class="font-normal text-slate-400 text-[12px]">(${fmtInt(b.count)})</span>
                    </span>
                  </div>
                  <div class="ov-bar-track">
                    <div class="ov-bar-fill ${isDom ? "ov-bar-fill--focal" : "ov-bar-fill--muted"}" style="width: ${pctRel}%; ${b.count > 0 ? "min-width: 4px;" : ""}"></div>
                  </div>
                </div>`;
                })
                .join("")}
            </div>
          </div>

          <div class="ov-takeaway-line tabular-nums">
            <span>Nhóm chủ đạo <strong class="text-slate-900">${escHtml(valDist.dominant_range_label || "--")}</strong></span>
            <span class="font-bold text-indigo-600">${fmtDec(valDist.dominant_share_pct, 1)}% tổng đơn</span>
          </div>
        </div>
      </section>

      <!-- 4. Phân tích chuyên sâu hành vi mua lại (4 chiều, Zero Card-in-Card, Progressive Disclosure) -->
      <section id="secBehaviorMatrix" class="space-y-4 pt-2">
        <div class="ov-section-head">
          <div>
            <h2 class="ov-section-title">Phân tích chuyên sâu hành vi mua lại</h2>
          </div>

          <div class="ov-cohort-summary tabular-nums">
            ${
              !hasCohortBase
                ? `<span class="ov-cohort-tag ov-cohort-tag--warn">Chưa đủ Cohort</span>`
                : cohort.is_small_sample || cohort.mode === "full_filtered"
                  ? `<span class="ov-cohort-tag ov-cohort-tag--warn">Mẫu nhỏ · N = ${fmtInt(cohort.size)}</span>`
                  : `<span class="ov-cohort-tag">Cohort ${fmtInt(cohort.window_days)} ngày</span>
                     <span class="text-slate-500">${fmtInt(cohort.size)} khách · TB ${fmtDec(cohortAvgRate, 2)}%</span>`
            }
            <button type="button" class="ov-info-pill-btn js-open-drawer" data-drawer="cohort_overview">
              ${infoIconSvg("w-3.5 h-3.5")}
              <span>Phương pháp Cohort</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <!-- Thẻ 1: Thời gian đến lần mua thứ hai -->
          <div id="cardRepeatTiming" class="dash-card ov-card flex flex-col justify-between gap-4 searchable-card" data-keywords="thoi gian den lan mua thu hai tich luy 80% moc ngay tach don 24h">
            <div class="ov-card-head">
              <div>
                <div class="ov-card-title-row">
                  <h3 class="ov-card-title">Thời gian đến lần mua thứ hai</h3>
                  <button type="button" class="ov-info-trigger js-open-drawer" data-drawer="timing_detail" title="Xem chi tiết tách cặp đơn &lt; 24h" aria-label="Chi tiết thời gian quay lại">
                    ${infoIconSvg()}
                  </button>
                </div>
                <p class="ov-card-sub tabular-nums">
                  ${
                    hasSplit24h
                      ? `${fmtInt(kpis.repeat_customers)} khách mua lại · Trung vị sau 24h: ${fmtDec(kpis.true_repeat_median_gap_days, 1)} ngày`
                      : `${fmtInt(kpis.repeat_customers)} khách mua lại · Trung vị: ${fmtDec(kpis.median_gap_days, 1)} ngày`
                  }
                </p>
              </div>
              <span class="text-[12px] font-medium text-slate-400 tabular-nums shrink-0">N = ${fmtInt(kpis.repeat_customers)}</span>
            </div>

            <div id="chartCumulativeCurve" class="chart-frame-curve"></div>

            <!-- Dải 4 giai đoạn phẳng kèm thanh tiến độ vi mô -->
            <div class="ov-stage-strip tabular-nums">
              ${stages
                .map(
                  (st, i) => `
                <div class="ov-stage-item">
                  <div class="flex items-center gap-1.5 text-[12px] font-medium text-slate-500">
                    <span class="w-2 h-2 rounded-full shrink-0" style="background:${stageDots[i] || "#94A3B8"}"></span>
                    <span class="truncate">${escHtml(st.label)}</span>
                  </div>
                  <div class="font-display text-[17px] font-bold text-slate-900 mt-1">${fmtDec(st.pct, 1)}%</div>
                  <div class="ov-stage-bar-track">
                    <div class="ov-stage-bar-fill" style="width:${Math.min(100, Math.max(4, Number(st.pct || 0))).toFixed(1)}%; background:${stageDots[i] || "#94A3B8"}"></div>
                  </div>
                  <div class="ov-stage-count">${fmtInt(st.count)} khách</div>
                </div>`
                )
                .join("")}
            </div>
          </div>

          <!-- Thẻ 2: Tỷ lệ mua lại theo Phí giao hàng -->
          ${
            !hasCohortBase
              ? renderEmptyCohortCard(
                  "cardFreight",
                  "Tỷ lệ mua lại theo Phí giao hàng",
                  "Phân nhóm theo tỷ lệ Phí ship / Tổng giá trị đơn đầu"
                )
              : sig.freight && freight.length > 0
                ? `
          <div id="cardFreight" class="dash-card ov-card flex flex-col justify-between gap-5 searchable-card" data-keywords="phi giao hang freight ratio van chuyen ship">
            <div class="ov-card-head">
              <div>
                <div class="ov-card-title-row">
                  <h3 class="ov-card-title">Tỷ lệ mua lại theo Phí giao hàng</h3>
                  <button type="button" class="ov-info-trigger js-open-drawer" data-drawer="freight_detail" title="Xem lưu ý đối chiếu cơ cấu giỏ hàng" aria-label="Chi tiết phí giao hàng">
                    ${infoIconSvg()}
                  </button>
                </div>
                <p class="ov-card-sub tabular-nums">${escHtml(freightTakeawayShort)}</p>
              </div>
              <span class="text-[12px] font-medium text-slate-400 tabular-nums shrink-0">N = ${fmtInt(totalFreightCount)}</span>
            </div>

            <div class="space-y-5 my-auto">
              ${freight
                .map((fr) => {
                  const isAboveAvg = Number(fr.repeat_rate) >= cohortAvgRate;
                  const barWidth =
                    fr.repeat_rate > 0 ? Math.min(100, Math.max(3, (fr.repeat_rate * 100) / freightScaleMax)) : 0;
                  const avgPos = cohortAvgRate > 0 ? Math.min(98, (cohortAvgRate * 100) / freightScaleMax) : 0;
                  const diffPt = Number(fr.repeat_rate) - cohortAvgRate;
                  return `
                  <div class="space-y-1.5" title="${escHtml(fr.label)} (${escHtml(fr.desc)})">
                    <div class="flex items-center justify-between gap-2 text-[13px]">
                      <span class="font-semibold text-slate-800 truncate">${escHtml(fr.label)}</span>
                      <div class="tabular-nums shrink-0 flex items-center gap-2">
                        <span class="font-bold ${isAboveAvg ? "text-indigo-600" : "text-slate-700"}">${fmtDec(fr.repeat_rate, 2)}%</span>
                        ${deltaArrowHtml(diffPt)}
                      </div>
                    </div>
                    <div class="ov-freight-track">
                      <div class="ov-freight-fill ${isAboveAvg ? "ov-bar-fill--focal" : "ov-bar-fill--muted"}" style="width: ${barWidth.toFixed(1)}%"></div>
                      ${avgPos > 0 ? `<div class="ov-freight-avg-line" style="left: ${avgPos.toFixed(1)}%;" title="Trung bình Cohort: ${fmtDec(cohortAvgRate, 2)}%"></div>` : ""}
                    </div>
                    <div class="flex justify-between text-[12px] text-slate-500 tabular-nums">
                      <span>${fmtInt(fr.count)} khách (${fmtDec(fr.share_pct, 1)}%)</span>
                      <span>Giá TB ${fmtMoney(fr.avg_price, currency, 0)} · Ship ${fmtMoney(fr.avg_freight, currency, 0)}</span>
                    </div>
                  </div>`;
                })
                .join("")}
            </div>

            <div class="ov-takeaway-line tabular-nums">
              <span>Vạch đứt dọc đánh dấu TB Cohort <strong class="text-slate-900">${fmtDec(cohortAvgRate, 2)}%</strong></span>
              <button type="button" class="text-indigo-600 font-semibold text-[12.5px] hover:underline js-open-drawer" data-drawer="freight_detail">Xem cơ cấu giá →</button>
            </div>
          </div>`
                : renderMissingSignalCard(
                    "cardFreight",
                    "Tỷ lệ mua lại theo Phí giao hàng",
                    "Phân nhóm theo Phí ship / Tổng giá trị đơn",
                    "Thiếu cột Phí ship",
                    "Dữ liệu hiện tại không có trường Phí vận chuyển hoặc toàn bộ giá trị bằng 0."
                  )
          }

          <!-- Thẻ 3: Tỷ lệ mua lại theo Đánh giá sao (Cột Viên Thuốc trong Rãnh Dọc — Volt Pro Craft) -->
          ${
            !hasCohortBase
              ? renderEmptyCohortCard(
                  "cardReview",
                  "Tỷ lệ mua lại theo Đánh giá sao",
                  "Theo dõi tỷ lệ lặp theo mức hài lòng đơn đầu"
                )
              : sig.review && reviews.length > 0
                ? `
          <div id="cardReview" class="dash-card ov-card flex flex-col justify-between gap-4 searchable-card" data-keywords="danh gia sao review score hai long khieu nai chi square">
            <div class="ov-card-head">
              <div>
                <div class="ov-card-title-row">
                  <h3 class="ov-card-title">Tỷ lệ mua lại theo Đánh giá sao</h3>
                  <button type="button" class="ov-info-trigger js-open-drawer" data-drawer="review_detail" title="Xem kiểm định thống kê Chi-Square và phân tích đa biến SHAP" aria-label="Chi tiết đánh giá sao">
                    ${infoIconSvg()}
                  </button>
                </div>
                <p class="ov-card-sub tabular-nums">${escHtml(reviewTakeawayShort)}</p>
              </div>
              <span class="ov-pill-chip-muted tabular-nums">
                ${revSum.chi2_p_value !== null && revSum.chi2_p_value !== undefined ? `p = ${fmtDec(revSum.chi2_p_value, 3)}` : ""}
              </span>
            </div>

            <div class="my-auto pt-1">
              <div class="grid grid-cols-5 gap-3 text-center">
                ${reviews
                  .map((rv) => {
                    const isFocal = Boolean(revSum.is_significant) && Number(rv.repeat_rate) === actualMaxReviewRate && actualMaxReviewRate > 0;
                    return `<span class="text-[13px] tabular-nums ${isFocal ? "font-bold text-indigo-600" : "font-semibold text-slate-800"}">${fmtDec(rv.repeat_rate, 2)}%</span>`;
                  })
                  .join("")}
              </div>

              <div class="ov-review-stage">
                ${
                  cohortAvgRate > 0 && reviewScaleMax > 0
                    ? `<div class="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-400/75 flex justify-end items-center z-20" style="bottom: ${Math.min(130, Math.round((cohortAvgRate / reviewScaleMax) * 134))}px;">
                         <span class="ov-review-avg-badge tabular-nums">TB ${fmtDec(cohortAvgRate, 2)}%</span>
                       </div>`
                    : ""
                }
                <div class="relative z-10 grid grid-cols-5 gap-3 h-full">
                  ${reviews
                    .map((rv) => {
                      const barPct = rv.repeat_rate > 0 ? Math.min(100, Math.max(8, (rv.repeat_rate / reviewScaleMax) * 100)) : 0;
                      const isSig = Boolean(revSum.is_significant);
                      const isPeak = Number(rv.repeat_rate) === actualMaxReviewRate && actualMaxReviewRate > 0;
                      const capCls = isSig
                        ? isPeak
                          ? "ov-review-capsule--focal"
                          : "ov-review-capsule--muted"
                        : "ov-review-capsule--uniform";
                      return `
                      <div class="h-full flex justify-center">
                        <div class="ov-review-track" title="${escHtml(rv.short_label)}: ${fmtDec(rv.repeat_rate, 2)}% (${fmtInt(rv.count)} khách)">
                          <div class="ov-review-capsule ${capCls}" style="height: ${barPct.toFixed(1)}%;"></div>
                        </div>
                      </div>`;
                    })
                    .join("")}
                </div>
              </div>

              <div class="grid grid-cols-5 gap-3 text-center pt-3 leading-tight">
                ${reviews
                  .map(
                    (rv) => `
                  <div>
                    <div class="ov-star-row text-[12.5px] font-semibold text-slate-900">
                      ${starMiniSvg()}
                      <span>${escHtml(rv.short_label)}</span>
                    </div>
                    <div class="text-[11.5px] text-slate-400 tabular-nums mt-0.5">${fmtDec(rv.share_pct, 1)}%</div>
                  </div>`
                  )
                  .join("")}
              </div>
            </div>

            <div class="ov-takeaway-line tabular-nums">
              <span>Mẫu đánh giá <strong class="text-slate-900">${fmtInt(revSum.total_reviewed)}</strong> đơn đầu</span>
              <button type="button" class="text-indigo-600 font-semibold text-[12.5px] hover:underline js-open-drawer" data-drawer="review_detail">Kiểm định χ² →</button>
            </div>
          </div>`
                : renderMissingSignalCard(
                    "cardReview",
                    "Tỷ lệ mua lại theo Đánh giá sao",
                    "Theo dõi tỷ lệ lặp theo mức hài lòng đơn đầu",
                    "Thiếu cột Đánh giá",
                    "Tệp CSV hiện tại chưa ánh xạ cột Điểm đánh giá (1–5 sao)."
                  )
          }

          <!-- Thẻ 4: Tỷ lệ mua lại theo Hình thức Trả góp (Tinted Tier Tiles + Cohort Delta) -->
          ${
            !hasCohortBase
              ? renderEmptyCohortCard(
                  "cardInstallments",
                  "Tỷ lệ mua lại theo Hình thức Trả góp",
                  "Đối chiếu số kỳ thanh toán, AOV và tỷ lệ lặp"
                )
              : sig.installments && installments.length > 0
                ? `
          <div id="cardInstallments" class="dash-card ov-card flex flex-col justify-between gap-4 searchable-card" data-keywords="hinh thuc tra gop installment thanh toan aov">
            <div class="ov-card-head">
              <div>
                <div class="ov-card-title-row">
                  <h3 class="ov-card-title">Tỷ lệ mua lại theo Hình thức Trả góp</h3>
                  <button type="button" class="ov-info-trigger js-open-drawer" data-drawer="installment_detail" title="Xem lưu ý diễn giải dữ liệu quan sát" aria-label="Chi tiết hình thức trả góp">
                    ${infoIconSvg()}
                  </button>
                </div>
                <p class="ov-card-sub tabular-nums">${escHtml(instTakeawayShort)}</p>
              </div>
              <span class="text-[12px] font-medium text-slate-400 tabular-nums shrink-0">N = ${fmtInt(totalInstCount)}</span>
            </div>

            <div class="ov-inst-list my-auto">
              ${installments
                .map((ins, idx) => {
                  const isHighest =
                    typeof ins.is_highest === "boolean" ? ins.is_highest : idx === highestInstIdx;
                  const relW = maxInstRate > 0 ? Math.min(100, Math.round((Number(ins.repeat_rate || 0) * 100) / maxInstRate)) : 0;
                  const diffCohort = Number(ins.repeat_rate || 0) - cohortAvgRate;
                  const tileCls = isHighest ? "ov-inst-tile--top" : `ov-inst-tile--${Math.min(idx, 2)}`;
                  const shortCode = instShortCodes[idx] || escHtml(ins.label);
                  return `
                <div class="ov-inst-row ${isHighest ? "ov-inst-row--top" : ""}">
                  <div class="flex items-center gap-3 min-w-0 flex-1">
                    <span class="ov-inst-tile ${tileCls} tabular-nums" title="${escHtml(ins.label)}">${shortCode}</span>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-2">
                        <span class="text-[13.5px] font-semibold text-slate-900 truncate">${escHtml(ins.desc)}</span>
                        <span class="ov-inst-period-inline tabular-nums">· ${escHtml(ins.label)}</span>
                      </div>
                      <div class="text-[12px] text-slate-500 tabular-nums mt-0.5">
                        AOV <strong class="text-slate-700 font-semibold">${fmtMoney(ins.avg_order_value, currency)}</strong> · ${fmtInt(ins.count)} khách (${fmtDec(ins.share_pct, 1)}%)
                      </div>
                    </div>
                  </div>
                  <div class="flex items-center gap-3 shrink-0">
                    <div class="ov-inst-bar-wrap">
                      <div class="h-full rounded-full ${isHighest ? "ov-bar-fill--focal" : "bg-slate-300"}" style="width:${relW}%"></div>
                    </div>
                    <div class="ov-inst-rate-col tabular-nums">
                      <div class="font-display text-[15px] font-bold leading-tight ${isHighest ? "text-indigo-600" : "text-slate-900"}">${fmtDec(ins.repeat_rate, 2)}%</div>
                      <div class="mt-0.5 flex justify-end">${deltaArrowHtml(diffCohort)}</div>
                    </div>
                  </div>
                </div>`;
                })
                .join("")}
            </div>

            <div class="ov-takeaway-line tabular-nums">
              <span>Liên hệ quan sát trên dữ liệu lịch sử (chưa xác lập nhân quả)</span>
              <button type="button" class="text-indigo-600 font-semibold text-[12.5px] hover:underline js-open-drawer" data-drawer="installment_detail">Chi tiết →</button>
            </div>
          </div>`
                : renderMissingSignalCard(
                    "cardInstallments",
                    "Tỷ lệ mua lại theo Hình thức Trả góp",
                    "Đối chiếu số kỳ thanh toán, AOV và tỷ lệ lặp",
                    "Thiếu cột Trả góp",
                    "Tệp CSV hiện tại chưa có cột Số kỳ trả góp."
                  )
          }
        </div>
      </section>
      `}
    `;

    bindEvents(container, payload);

    if (!payload.empty) {
      window.AppCharts.renderOrderTrendChart("chartOrderTrend", trend);
      const curveHost = container.querySelector("#chartCumulativeCurve");
      if (Number(kpis.repeat_customers || 0) === 0) {
        if (curveHost) {
          curveHost.innerHTML = `
            <div class="h-full flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 text-center">
              <div class="text-[13px] font-semibold text-slate-700">Chưa có khách hàng quay lại trong kỳ lọc</div>
              <p class="text-[12.5px] text-slate-500 mt-1 max-w-sm">Chưa phát sinh đơn hàng lần thứ hai nào để vẽ đường cong tích lũy.</p>
            </div>
          `;
        }
      } else {
        window.AppCharts.renderCumulativeCurveChart(
          "chartCumulativeCurve",
          payload.cumulative_curve,
          kpis.window_days,
          kpis.window_coverage_pct
        );
      }
    }
  }

  function bindEvents(container, payload) {
    const dateSel = container.querySelector("#filterDatePreset");
    const stateSel = container.querySelector("#filterState");
    const refreshBtn = container.querySelector("#btnRefreshOverview");
    const resetFilterBtn = container.querySelector("#btnResetOverviewFilters");
    const resetEmptyBtn = container.querySelector("#btnResetOverviewEmpty");

    const drawerMap = buildDrawerContentMap(payload);
    container.querySelectorAll(".js-open-drawer").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-drawer");
        const cfg = drawerMap[key];
        if (cfg && window.AppDrawer) {
          window.AppDrawer.open(cfg);
        }
      });
    });

    const doResetFilters = () => {
      state.filters.date_preset = "all";
      state.filters.state = "ALL";
      state.filters.start_date = "";
      state.filters.end_date = "";
      loadAndRender(container);
    };
    if (resetFilterBtn) resetFilterBtn.addEventListener("click", doResetFilters);
    if (resetEmptyBtn) resetEmptyBtn.addEventListener("click", doResetFilters);

    if (dateSel) {
      dateSel.addEventListener("change", (e) => {
        const nextPreset = e.target.value;
        state.filters.date_preset = nextPreset;
        if (nextPreset === "custom") {
          state.filters.start_date = state.filters.start_date || state.meta?.min_date || "";
          state.filters.end_date = state.filters.end_date || state.meta?.max_date || "";
        } else {
          state.filters.start_date = "";
          state.filters.end_date = "";
        }
        loadAndRender(container);
      });
    }

    const startDateInp = container.querySelector("#filterStartDate");
    const endDateInp = container.querySelector("#filterEndDate");
    const applyCustomBtn = container.querySelector("#btnApplyCustomDates");
    if (applyCustomBtn && startDateInp && endDateInp) {
      applyCustomBtn.addEventListener("click", () => {
        let sVal = startDateInp.value || state.meta?.min_date || "";
        let eVal = endDateInp.value || state.meta?.max_date || "";
        if (sVal && eVal && sVal > eVal) {
          const tmp = sVal;
          sVal = eVal;
          eVal = tmp;
        }
        state.filters.date_preset = "custom";
        state.filters.start_date = sVal;
        state.filters.end_date = eVal;
        loadAndRender(container);
      });
    }

    if (stateSel) {
      stateSel.addEventListener("change", (e) => {
        state.filters.state = e.target.value;
        loadAndRender(container);
      });
    }

    container.querySelectorAll("[data-gran]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextGran = btn.getAttribute("data-gran");
        if (!nextGran || nextGran === state.filters.granularity) return;
        state.filters.granularity = nextGran;

        container.querySelectorAll("[data-gran]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-gran") === nextGran);
        });

        try {
          const res = await window.AppAPI.getOverviewTrend(state.filters);
          const subEl = container.querySelector("#trendPeakSubtitle");
          if (subEl && res?.trend) {
            subEl.innerHTML = formatTrendHeroHtml(res.trend, nextGran);
          }
          if (res?.trend) {
            window.AppCharts.renderOrderTrendChart("chartOrderTrend", res.trend);
          }
        } catch (_err) {
          loadAndRender(container);
        }
      });
    });

    if (refreshBtn) {
      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.querySelector("span").textContent = "Đang đồng bộ...";
        try {
          await window.AppAPI.refreshDatabase();
          if (window.AppRouter && window.AppRouter.markOverviewDirty) {
            window.AppRouter.markOverviewDirty();
          }
          state.meta = await window.AppAPI.getOverviewMeta();
          await loadAndRender(container);
        } catch (err) {
          refreshBtn.disabled = false;
          refreshBtn.querySelector("span").textContent = "Đồng bộ CSDL";
          let errBox = container.querySelector("#overviewRefreshErrBox");
          if (!errBox) {
            errBox = document.createElement("div");
            errBox.id = "overviewRefreshErrBox";
            errBox.className = "rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-900";
            container.prepend(errBox);
          }
          errBox.textContent = `Không thể làm mới CSDL: ${err.message || "Lỗi kết nối máy chủ."}`;
        }
      });
    }

    container.querySelectorAll(".js-jump-data-mapping").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (window.AppRouter) window.AppRouter.navigate("data");
      });
    });

    syncChrome(payload);
  }

  async function loadAndRender(container) {
    if (state.loading) return;
    state.loading = true;
    renderSkeleton(container);
    try {
      if (!state.meta) {
        state.meta = await window.AppAPI.getOverviewMeta();
      }
      const payload = await window.AppAPI.getOverviewData(state.filters);
      state.payload = payload;
      renderView(container, payload);
    } catch (err) {
      container.innerHTML = `
        <div class="dash-card p-8 text-center space-y-3">
          <div class="text-base font-bold text-rose-700">Lỗi tải dữ liệu Trang 1</div>
          <p class="text-sm text-slate-600">${escHtml(err.message)}</p>
          <button id="retryOverviewBtn" type="button" class="btn-cta-dark">
            Thử lại
          </button>
        </div>
      `;
      const retry = container.querySelector("#retryOverviewBtn");
      if (retry) retry.addEventListener("click", () => loadAndRender(container));
    } finally {
      state.loading = false;
    }
  }

  return {
    init(container) {
      return loadAndRender(container);
    },
    resetAndReload(container) {
      state.meta = null;
      state.filters = { date_preset: "all", state: "ALL", granularity: "month", start_date: "", end_date: "" };
      if (container) return loadAndRender(container);
      return Promise.resolve();
    },
    getFilters() {
      return { ...state.filters };
    },
  };
})();
