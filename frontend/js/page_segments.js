/**
 * Giao diện và tương tác cho Trang 3: Phân khúc Khách hàng RFM & K-Means.
 * Thiết kế lại hoàn toàn theo chuẩn Modern SaaS Analytics Craft (Unified Cluster Ribbon,
 * Asymmetric Chart Pair, Full-Width Table + Fooji-style Slide-Over Customer Profile Drawer).
 */
window.PageSegments = (() => {
  const state = {
    overview: null,
    listData: null,
    selectedCustomerId: null,
    customerDetail: null,
    elbowTab: "elbow", // "elbow" | "ch"
    chartTab: "scatter", // "scatter" | "compare"
    filters: {
      segment: "ALL",
      min_recency: "",
      max_recency: "",
      min_monetary: "",
      state: "ALL",
      search: "",
      sort_by: "monetary_desc",
      page: 1,
      page_size: 8,
    },
    loadingOverview: false,
    loadingList: false,
    loadingDetail: false,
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

  function fmtMoney(val, currency = "BRL", digits = 1) {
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

  function clusterColor(tone, shortName = "") {
    if (tone === "amber" || shortName === "Champions") return "#D97706";
    if (tone === "blue" || shortName === "Potential Loyalists") return "#4F46E5";
    if (tone === "sky" || shortName === "Recent Low-Spenders") return "#0D9488";
    return "#E11D48";
  }

  function clusterSoftBg(tone, shortName = "") {
    if (tone === "amber" || shortName === "Champions") return "#FEF3C7";
    if (tone === "blue" || shortName === "Potential Loyalists") return "#EEF2FF";
    if (tone === "sky" || shortName === "Recent Low-Spenders") return "#CCFBF1";
    return "#FFE4E6";
  }

  function clusterIconSvg(tone, shortName = "") {
    if (tone === "amber" || shortName === "Champions") {
      return `<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" /></svg>`;
    }
    if (tone === "blue" || shortName === "Potential Loyalists") {
      return `<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>`;
    }
    if (tone === "sky" || shortName === "Recent Low-Spenders") {
      return `<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" /></svg>`;
    }
    return `<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>`;
  }

  function buildShareRingSvg(pctVal, color) {
    const r = 13.5;
    const c = 2 * Math.PI * r;
    const pct = Math.max(0, Math.min(100, Number(pctVal || 0)));
    const vis = pct > 0 ? Math.max(pct, 5) : 0;
    const dash = ((vis / 100) * c).toFixed(1);
    return `
      <svg class="ov-ring-svg" viewBox="0 0 36 36" role="img" aria-label="Tỷ trọng doanh thu ${fmtDec(pct, 1)}%">
        <title>Đóng góp ${fmtDec(pct, 1)}% tổng doanh thu</title>
        <circle cx="18" cy="18" r="${r}" fill="none" stroke="#F1F5F9" stroke-width="3.5" />
        <circle cx="18" cy="18" r="${r}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linecap="round"
          stroke-dasharray="${dash} ${c.toFixed(1)}" transform="rotate(-90 18 18)" />
        <text x="18" y="20.5" text-anchor="middle" font-size="8.2" font-weight="700" fill="#334155">${Math.round(pct)}%</text>
      </svg>
    `;
  }

  function starMiniSvg() {
    return `<svg class="ov-star-icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.957a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.368 2.447a1 1 0 00-.364 1.118l1.287 3.957c.3.921-.755 1.688-1.54 1.118l-3.368-2.447a1 1 0 00-1.176 0l-3.368 2.447c-.784.57-1.838-.197-1.539-1.118l1.286-3.957a1 1 0 00-.364-1.118L2.063 9.384c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.957z"/></svg>`;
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
        <div class="h-8 w-72 skeleton-box"></div>
        <div class="h-4 w-96 skeleton-box"></div>
      </div>
      <div class="seg-ribbon-card">
        <div class="seg-ribbon-grid">
          ${Array.from({ length: 4 })
            .map(
              () => `
            <div class="p-6 space-y-3">
              <div class="h-4 w-32 skeleton-box"></div>
              <div class="h-8 w-24 skeleton-box"></div>
              <div class="h-2 w-full skeleton-box"></div>
              <div class="h-3.5 w-40 skeleton-box"></div>
            </div>`
            )
            .join("")}
        </div>
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 dash-card p-6 h-80 skeleton-box"></div>
        <div class="lg:col-span-7 dash-card p-6 h-80 skeleton-box"></div>
      </div>
    `;
  }

  function buildDrawerMap(ov) {
    const segs = ov.segments || [];
    const currency = ov.currency || "BRL";
    const maxK = (ov.elbow_curve || []).slice(-1)[0]?.k || 7;
    const kCount = fmtInt(ov.optimal_k || segs.length || 4);
    const segSummaryHtml = segs
      .map(
        (s) =>
          `<p><strong>${escHtml(s.short_name)}</strong> (${fmtDec(s.share_pct, 1)}% khách, ${fmtDec(s.revenue_share_pct, 1)}% doanh thu): R TB ${fmtDec(s.recency_mean, 0)} ngày · F TB ${fmtDec(s.frequency_mean, 2)} đơn · M TB ${fmtMoney(s.monetary_mean, currency, 0)}.</p>`
      )
      .join("");
    return {
      kmeans_method: {
        eyebrow: "Phương pháp luận Phân cụm K-Means",
        title: `Kiểm định số cụm tối ưu (k = ${kCount})`,
        html: `
          <div class="ov-drawer-block">
            <h4>Tiền xử lý đặc trưng RFM</h4>
            <p>Áp dụng biến đổi logarit <code>Log1p(Frequency, Monetary)</code> để nén đuôi lệch phải tự nhiên của dữ liệu TMĐT, sau đó chuẩn hóa đồng nhất bằng <code>StandardScaler(R, F, M)</code> và cố định <code>random_state = 42</code> bảo đảm tái lập 100%.</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Cơ sở chọn k = ${kCount} trên vùng k = 2..${fmtInt(maxK)}</h4>
            <p>Loại nghiệm nhị phân <strong>k = 2</strong> (dù Silhouette và DBI cực trị nhưng chỉ tách thuần <code>F = 1</code> vs <code>F &ge; 2</code>, chưa đủ chiều sâu hành động). Trong vùng đa cụm <strong>k &ge; 3</strong>, mô hình chọn theo <strong>Calinski–Harabasz cực đại (${fmtDec(ov.optimal_ch, 1)})</strong>, khớp điểm gãy <strong>WCSS = ${fmtDec(ov.optimal_wcss, 1)}</strong>, đạt <strong>Silhouette = ${fmtDec(ov.optimal_silhouette, 4)}</strong> và <strong>DBI = ${fmtDec(ov.optimal_dbi, 4)}</strong>.</p>
          </div>
          ${
            ov.stability_ari
              ? `<div class="ov-drawer-block">
                   <h4>Kiểm chứng độ ổn định 10 hạt giống</h4>
                   <p>Chạy lặp K-Means với 10 hạt giống ngẫu nhiên độc lập đạt chỉ số tương đồng phân cụm <strong>ARI = ${fmtDec(ov.stability_ari, 4)}</strong>, chứng tỏ cấu trúc ${kCount} cụm rất bền vững.</p>
                 </div>`
              : ""
          }
        `,
      },
      rfm_boundaries: {
        eyebrow: "Diễn giải Không gian Đặc trưng RFM",
        title: `Nhận diện ranh giới ${kCount} nhóm khách hàng`,
        html: `
          <div class="ov-drawer-block">
            <h4>Cách đọc bản đồ Phân tán R–M (Log)</h4>
            <p>Trục ngang là <strong>Recency</strong> (số ngày từ lần mua cuối — càng nhỏ càng gần đây); trục dọc là <strong>Monetary</strong> trên thang Log (tổng chi tiêu — càng cao càng giá trị). Các điểm hình thoi màu hổ phách là nhóm <strong>Champions</strong> nổi bật nhờ tần suất lặp (<code>F &ge; 2</code>).</p>
          </div>
          <div class="ov-drawer-block">
            <h4>Đặc trưng tách biệt từng cụm (${kCount} nhóm hiện hành)</h4>
            ${segSummaryHtml || "<p>Các cụm được phân tách tự động theo không gian chuẩn hóa R–F–M.</p>"}
          </div>
        `,
      },
      strategies_all: {
        eyebrow: "Kịch bản Hành động CRM & Marketing",
        title: `Chiến lược chăm sóc ${kCount} phân khúc RFM`,
        html: segs
          .map((s) => {
            const col = clusterColor(s.tone, s.short_name);
            return `
            <div class="ov-drawer-block">
              <div class="flex items-center justify-between gap-2 mb-1.5">
                <span class="inline-flex items-center gap-2 font-display text-[14px] font-bold text-slate-900">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${col}"></span>
                  ${escHtml(s.short_name)}
                </span>
                <span class="text-[12px] font-semibold text-slate-500 tabular-nums">${fmtDec(s.share_pct, 1)}% khách · ${fmtDec(s.revenue_share_pct, 1)}% DT</span>
              </div>
              <div class="text-[13px] font-semibold text-indigo-600 mb-1">${escHtml(s.strategy_title)}</div>
              <p>${escHtml(s.strategy_text)}</p>
              <div class="mt-2 pt-2 border-t border-slate-200/70 text-[12px] text-slate-500 tabular-nums">
                R TB ${fmtDec(s.recency_mean, 0)} ngày · F TB ${fmtDec(s.frequency_mean, 2)} đơn · M TB ${fmtMoney(s.monetary_mean, currency, 1)}
              </div>
            </div>`;
          })
          .join(""),
      },
    };
  }

  function openCustomerProfileDrawer(d) {
    if (!window.AppDrawer) return;
    if (!d) {
      window.AppDrawer.open({
        eyebrow: "Hồ sơ khách hàng RFM",
        title: "Đang tải hồ sơ...",
        html: `
          <div class="space-y-3">
            <div class="h-16 skeleton-box"></div>
            <div class="h-24 skeleton-box"></div>
            <div class="h-32 skeleton-box"></div>
          </div>
        `,
      });
      return;
    }

    const currency = d.currency || "BRL";
    const sig = d.available_signals || { state: true, review: true };
    const m = d.metrics || {};
    const bm = d.cluster_benchmark || {};
    const col = clusterColor(d.tone, d.short_name);
    const softBg = clusterSoftBg(d.tone, d.short_name);
    const mDiff = Number(bm.m_diff_pct || 0);
    const rDiff = Number(bm.r_diff_pct || 0);
    const orders = d.recent_orders || [];

    const html = `
      <!-- Đầu hồ sơ & phân khúc -->
      <div class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold" style="background:${softBg}; color:#0f172a;">
            <span class="w-2 h-2 rounded-full" style="background:${col}"></span>
            ${escHtml(d.short_name)}
          </span>
          <span class="text-[12.5px] text-slate-500 tabular-nums">
            ${sig.state ? `Khu vực <strong class="text-slate-800">${escHtml(d.state)}</strong> · ` : ""}<strong class="text-slate-800">${fmtInt(m.frequency)}</strong> đơn hợp lệ
          </span>
        </div>
        <div class="text-[12px] font-mono text-slate-500 break-all bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
          ${escHtml(d.customer_unique_id)}
        </div>
      </div>

      <!-- 3 chỉ số RFM so với trung bình cụm -->
      <div>
        <div class="text-[12px] font-semibold text-slate-500 mb-2">Đối chiếu với trung bình cụm</div>
        <div class="seg-drawer-metric-grid tabular-nums">
          <div class="seg-drawer-metric-box">
            <div class="text-[11.5px] text-slate-500 font-medium">Recency</div>
            <div class="font-display text-[17px] font-bold text-slate-900 mt-1">${fmtDec(m.recency, 0)}d</div>
            <div class="text-[11px] text-slate-500 mt-0.5">TB ${fmtDec(bm.recency_mean, 0)}d${rDiff !== 0 ? ` (${rDiff > 0 ? "+" : ""}${rDiff}%)` : ""}</div>
          </div>
          <div class="seg-drawer-metric-box">
            <div class="text-[11.5px] text-slate-500 font-medium">Frequency</div>
            <div class="font-display text-[17px] font-bold text-slate-900 mt-1">${fmtInt(m.frequency)} đơn</div>
            <div class="text-[11px] text-slate-500 mt-0.5">TB cụm ${fmtDec(bm.frequency_mean, 2)}</div>
          </div>
          <div class="seg-drawer-metric-box">
            <div class="text-[11.5px] text-slate-500 font-medium">Monetary</div>
            <div class="font-display text-[16px] font-bold text-indigo-600 mt-1 truncate" title="${escHtml(fmtMoney(m.monetary, currency, 2))}">${fmtMoney(m.monetary, currency, 0)}</div>
            <div class="text-[11px] ${mDiff >= 0 ? "text-emerald-600" : "text-slate-500"} font-medium mt-0.5">${mDiff >= 0 ? "+" : ""}${mDiff}% vs TB</div>
          </div>
        </div>
        ${
          sig.review && m.avg_review !== null
            ? `<div class="mt-2.5 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/60 flex items-center justify-between text-[12.5px] tabular-nums">
                 <span class="text-slate-600">Điểm đánh giá trung bình</span>
                 <span class="font-bold text-slate-900">${fmtDec(m.avg_review, 1)} / 5,0 ★</span>
               </div>`
            : ""
        }
      </div>

      <!-- Lịch sử đơn hàng gần nhất -->
      <div>
        <div class="text-[12px] font-semibold text-slate-500 mb-1.5">Đơn hàng gần nhất (${orders.length})</div>
        <div class="px-3.5 py-1 rounded-xl border border-slate-200/70 bg-white">
          ${
            orders.length
              ? orders
                  .map(
                    (ord) => `
                  <div class="seg-drawer-order-row tabular-nums">
                    <div class="min-w-0">
                      <div class="text-[13px] font-semibold text-slate-900">${escHtml(ord.date_vi)}</div>
                      <div class="text-[11.5px] text-slate-400 font-mono truncate">${escHtml(ord.order_id)}</div>
                    </div>
                    <div class="text-right shrink-0">
                      <div class="text-[13px] font-bold text-slate-900">${fmtMoney(ord.order_value, currency, 2)}</div>
                      ${ord.review_score !== null ? `<div class="text-[11.5px] text-slate-500">${ord.review_score} ★</div>` : ""}
                    </div>
                  </div>`
                  )
                  .join("")
              : `<div class="py-3 text-[12.5px] text-slate-500">Không có lịch sử đơn chi tiết.</div>`
          }
        </div>
      </div>

      <!-- Gợi ý chiến lược chăm sóc -->
      <div class="ov-drawer-block">
        <h4>${escHtml(d.strategy_title)}</h4>
        <p>${escHtml(d.strategy_text)}</p>
      </div>

      <!-- Hành động chuyển sang AI SHAP -->
      <div class="pt-1">
        <button id="btnDrawerToPredict" type="button" class="seg-btn-shap">
          <span>Dự báo &amp; Giải thích SHAP cho khách này</span>
          <span aria-hidden="true">→</span>
        </button>
      </div>
    `;

    window.AppDrawer.open({
      eyebrow: "Hồ sơ khách hàng RFM",
      title: `Khách hàng · ${d.short_name}`,
      html,
    });

    const predBtn = document.getElementById("btnDrawerToPredict");
    if (predBtn && window.AppRouter) {
      predBtn.addEventListener("click", () => {
        window.AppDrawer.close();
        if (window.AppRouter.openPredictForCustomer) {
          window.AppRouter.openPredictForCustomer(d.customer_unique_id);
        } else {
          window.AppRouter.navigate("predict");
        }
      });
    }
  }

  function renderTableOnly(container) {
    const ov = state.overview || {};
    const ld = state.listData || {};
    const currency = ov.currency || "BRL";
    const sig = ov.available_signals || { state: true, review: true };
    const items = ld.items || [];
    const segsByName = {};
    (ov.segments || []).forEach((s) => {
      segsByName[s.short_name] = s;
    });

    const countEl = container.querySelector("#segMatchedCountBadge");
    if (countEl) {
      countEl.textContent = `${fmtInt(ld.matched_count)} / ${fmtInt(ld.total_customers)} khách (${fmtDec(ld.matched_pct, 1)}%)`;
    }

    const tbody = container.querySelector("#segCustomerTableBody");
    const pagEl = container.querySelector("#segPaginationBar");

    if (tbody) {
      const colSpan = 6 + (sig.review ? 1 : 0) + (sig.state ? 1 : 0);
      if (state.loadingList) {
        tbody.innerHTML = `<tr><td colspan="${colSpan}" class="py-12 text-center text-[13px] text-slate-500">Đang tải danh sách khách hàng...</td></tr>`;
      } else if (!items.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="${colSpan}" class="py-12 text-center space-y-3">
              <div class="text-[14px] font-semibold text-slate-800">Không có khách hàng nào khớp điều kiện lọc</div>
              <button id="btnEmptyResetSegFilters" type="button" class="btn-cta-dark">
                Đặt lại bộ lọc
              </button>
            </td>
          </tr>
        `;
        const resetEmpty = tbody.querySelector("#btnEmptyResetSegFilters");
        if (resetEmpty) resetEmpty.addEventListener("click", () => resetFilters(container));
      } else {
        const maxMonPage = Math.max(...items.map((x) => Number(x.monetary || 0)), 1);
        tbody.innerHTML = items
          .map((item) => {
            const isSel = item.customer_unique_id === state.selectedCustomerId;
            const segMeta = segsByName[item.short_name] || {};
            const col = clusterColor(segMeta.tone, item.short_name);
            const softBg = clusterSoftBg(segMeta.tone, item.short_name);
            const monPct = Math.min(100, Math.max(6, Math.round((Number(item.monetary || 0) * 100) / maxMonPage)));
            return `
            <tr data-cust-row="${escHtml(item.customer_unique_id)}" tabindex="0" class="${isSel ? "is-selected" : ""}">
              <td class="font-mono text-[12.5px] font-semibold text-slate-800 max-w-[210px] truncate" title="${escHtml(item.customer_unique_id)}">
                ${escHtml(item.customer_unique_id)}
              </td>
              <td class="whitespace-nowrap">
                <span class="ui-cluster-pill" style="background:${softBg}; color:#0f172a;">
                  <span class="w-2 h-2 rounded-full shrink-0" style="background:${col}"></span>
                  <span>${escHtml(item.short_name)}</span>
                </span>
              </td>
              <td class="tabular-nums whitespace-nowrap text-slate-700">${fmtDec(item.recency, 0)} ngày</td>
              <td class="tabular-nums whitespace-nowrap text-slate-700">${fmtInt(item.frequency)} đơn</td>
              <td class="tabular-nums whitespace-nowrap">
                <div class="ui-tbl-bar-wrap">
                  <span class="font-bold text-slate-900 min-w-[92px]">${fmtMoney(item.monetary, currency, 2)}</span>
                  <span class="ui-tbl-bar-track" aria-hidden="true">
                    <span class="ui-tbl-bar-fill" style="width:${monPct}%; background:${col}"></span>
                  </span>
                </div>
              </td>
              ${
                sig.review
                  ? `<td class="tabular-nums whitespace-nowrap text-slate-700">${
                      item.avg_review !== null
                        ? `<span class="inline-flex items-center gap-1 font-medium">${fmtDec(item.avg_review, 1)} ${starMiniSvg()}</span>`
                        : "—"
                    }</td>`
                  : ""
              }
              ${
                sig.state
                  ? `<td class="whitespace-nowrap"><span class="ov-pill-chip-muted">${escHtml(item.state)}</span></td>`
                  : ""
              }
              <td class="text-right whitespace-nowrap">
                <button type="button" data-pick-cust="${escHtml(item.customer_unique_id)}" class="seg-row-action">
                  Hồ sơ →
                </button>
              </td>
            </tr>`;
          })
          .join("");

        tbody.querySelectorAll("tr[data-cust-row]").forEach((tr) => {
          const activateRow = () => {
            const cid = tr.getAttribute("data-cust-row");
            if (cid) openCustomerById(container, cid);
          };
          tr.addEventListener("click", activateRow);
          tr.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              activateRow();
            }
          });
        });
      }
    }

    if (pagEl) {
      pagEl.innerHTML = `
        <span class="text-[12.5px] text-slate-500 tabular-nums">
          Hiển thị ${items.length > 0 ? fmtInt((ld.page - 1) * ld.page_size + 1) : 0}–${fmtInt((ld.page - 1) * ld.page_size + items.length)} trên <strong class="text-slate-800">${fmtInt(ld.matched_count)}</strong> khách
        </span>
        <div class="flex items-center gap-2">
          <button id="btnSegPrevPage" type="button" ${ld.page <= 1 ? "disabled" : ""} class="btn-ghost-clean" style="height:32px; padding:0 11px; font-size:12.5px;">
            Trước
          </button>
          <span class="text-[12.5px] font-semibold text-slate-700 tabular-nums px-1">Trang ${fmtInt(ld.page)} / ${fmtInt(ld.total_pages)}</span>
          <button id="btnSegNextPage" type="button" ${ld.page >= ld.total_pages ? "disabled" : ""} class="btn-ghost-clean" style="height:32px; padding:0 11px; font-size:12.5px;">
            Sau
          </button>
        </div>
      `;

      const prevBtn = pagEl.querySelector("#btnSegPrevPage");
      const nextBtn = pagEl.querySelector("#btnSegNextPage");
      if (prevBtn) {
        prevBtn.addEventListener("click", () => {
          if (state.filters.page > 1) {
            state.filters.page -= 1;
            refreshCustomerList(container);
          }
        });
      }
      if (nextBtn) {
        nextBtn.addEventListener("click", () => {
          if (state.filters.page < (state.listData?.total_pages || 1)) {
            state.filters.page += 1;
            refreshCustomerList(container);
          }
        });
      }
    }
  }

  function renderMain(container) {
    const ov = state.overview;
    const dbMeta = ov.db_meta || {};
    syncChromeFromMeta(dbMeta);

    if (!ov.eligible) {
      container.innerHTML = `
        <div class="dash-card p-10 max-w-2xl mx-auto mt-6 text-center space-y-4">
          <span class="ov-cohort-tag ov-cohort-tag--warn">Chưa đủ dữ liệu phân cụm K-Means</span>
          <h1 class="ov-title text-[22px]">Phân khúc khách hàng</h1>
          <p class="text-[14px] text-slate-600 leading-relaxed">${escHtml(ov.reason)}</p>
          <div class="pt-2">
            <button id="btnSegIneligibleToData" type="button" class="btn-cta-dark">
              Mở Nguồn dữ liệu để chọn tệp khác
            </button>
          </div>
        </div>
      `;
      const btn = container.querySelector("#btnSegIneligibleToData");
      if (btn && window.AppRouter) btn.addEventListener("click", () => window.AppRouter.navigate("data"));
      return;
    }

    const currency = ov.currency || "BRL";
    const sig = ov.available_signals || { state: true, review: true };
    const segs = ov.segments || [];
    const statesList = ov.states || [];
    const activeSeg = segs.find((s) => s.segment_name === state.filters.segment) || null;
    const topRevSeg = segs.reduce((best, cur) => (!best || Number(cur.revenue_share_pct) > Number(best.revenue_share_pct) ? cur : best), null);
    const maxRevShare = Math.max(...segs.map((s) => Number(s.revenue_share_pct || 0)), 1);

    const activeRibbonFooter = activeSeg
      ? `
        <div class="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
          <span class="w-2.5 h-2.5 rounded-full shrink-0 mt-1 sm:mt-0" style="background:${clusterColor(activeSeg.tone, activeSeg.short_name)}"></span>
          <div class="min-w-0">
            <strong class="text-slate-900 font-semibold">${escHtml(activeSeg.short_name)} · ${escHtml(activeSeg.strategy_title)}:</strong>
            <span class="text-slate-600"> ${escHtml(activeSeg.strategy_text)}</span>
          </div>
        </div>
        <button type="button" id="btnClearActiveCluster" class="ov-info-pill-btn text-indigo-700 border-indigo-200 bg-indigo-50 shrink-0">
          Bỏ lọc cụm ×
        </button>`
      : `
        <div class="min-w-0 flex-1">
          ${
            topRevSeg
              ? `<strong class="text-slate-900 font-semibold">${escHtml(topRevSeg.short_name)}</strong> đóng góp <strong class="text-indigo-600 font-semibold">${fmtDec(topRevSeg.revenue_share_pct, 1)}% doanh thu</strong> (${fmtDec(topRevSeg.share_pct, 1)}% khách hàng). Nhấn vào từng cụm phía trên để lọc danh sách và xem chiến lược chăm sóc.`
              : `Nhấn vào bất kỳ cụm nào phía trên để lọc danh sách khách hàng tương ứng.`
          }
        </div>
        <button type="button" class="text-indigo-600 font-semibold text-[12.5px] hover:underline shrink-0 js-seg-drawer" data-drawer="strategies_all">
          Xem kịch bản ${fmtInt(ov.optimal_k || segs.length)} cụm →
        </button>`;

    container.innerHTML = `
      <!-- 1. Tiêu đề trực tiếp trên nền & Nút mở chú giải phương pháp -->
      <header class="ov-header">
        <div class="ov-header-top">
          <div>
            <h1 class="ov-title">Phân khúc khách hàng</h1>
            <div class="ov-subtitle-row tabular-nums">
              <span class="ov-dataset-pill">
                <span class="ov-dataset-dot"></span>
                ${escHtml(dbMeta.source_name || "Dữ liệu gốc Olist")}
              </span>
              <span class="text-slate-300">·</span>
              <span>${fmtInt(ov.total_customers)} khách hàng</span>
              <span class="text-slate-300">·</span>
              <span>K-Means k = ${fmtInt(ov.optimal_k)} (Silhouette ${fmtDec(ov.optimal_silhouette, 3)})</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="ov-info-pill-btn js-seg-drawer" data-drawer="kmeans_method">
              ${infoIconSvg()}
              <span>Phương pháp K-Means</span>
            </button>
            <button type="button" class="ov-info-pill-btn js-seg-drawer" data-drawer="strategies_all">
              <span>Chiến lược ${fmtInt(ov.optimal_k || segs.length)} cụm</span>
            </button>
          </div>
        </div>
      </header>

      <!-- 2. Lưới Thẻ Cụm RFM Độc lập Tương tác (Horizon + Volt Pro Elevated Craft) -->
      <section class="space-y-3.5 searchable-card" data-keywords="champions potential loyalists recent low spenders hibernating lost rfm phan khuc doanh thu" aria-label="${fmtInt(ov.optimal_k || segs.length)} phân khúc khách hàng RFM">
        <div class="seg-cluster-grid">
          ${segs
            .map((s) => {
              const col = clusterColor(s.tone, s.short_name);
              const softBg = clusterSoftBg(s.tone, s.short_name);
              const isActive = state.filters.segment === s.segment_name;
              const revRelW = Math.min(100, Math.max(4, Math.round((Number(s.revenue_share_pct || 0) * 100) / maxRevShare)));
              return `
              <button type="button" data-seg-card="${escHtml(s.segment_name)}" aria-pressed="${isActive ? "true" : "false"}" class="seg-cluster-card ${isActive ? "is-active" : ""}" style="--cluster-color:${col}">
                <div class="flex items-start justify-between gap-2 min-w-0">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="seg-cluster-icon" style="background:${softBg}; color:${col}">
                      ${clusterIconSvg(s.tone, s.short_name)}
                    </span>
                    <div class="min-w-0">
                      <div class="seg-cluster-name truncate">${escHtml(s.short_name)}</div>
                      <div class="text-[11.5px] text-slate-500 truncate mt-0.5">${escHtml(s.subtitle)}</div>
                    </div>
                  </div>
                  <span class="ov-pill-chip-muted tabular-nums" style="${isActive ? `background:${softBg}; color:${col};` : ""}">${fmtDec(s.share_pct, 1)}%</span>
                </div>

                <div class="flex items-center justify-between gap-2 tabular-nums">
                  <div class="flex items-baseline gap-1.5 min-w-0">
                    <span class="seg-cluster-count">${fmtInt(s.count)}</span>
                    <span class="text-[12.5px] text-slate-400 font-medium">khách</span>
                  </div>
                  ${buildShareRingSvg(s.revenue_share_pct, col)}
                </div>

                <div class="space-y-1">
                  <div class="flex items-center justify-between text-[11.5px] tabular-nums">
                    <span class="text-slate-500">Tỷ trọng doanh thu</span>
                    <span class="font-bold text-slate-800">${fmtDec(s.revenue_share_pct, 1)}%</span>
                  </div>
                  <div class="seg-rev-track">
                    <div class="seg-rev-fill" style="width:${revRelW}%; background:${col}"></div>
                  </div>
                </div>

                <div class="text-[12px] text-slate-500 tabular-nums pt-2 border-t border-slate-100 truncate">
                  R <strong class="text-slate-700">${fmtDec(s.recency_mean, 0)}d</strong> · F <strong class="text-slate-700">${fmtDec(s.frequency_mean, 2)}</strong> · M <strong class="text-slate-800">${fmtMoney(s.monetary_mean, currency, 0)}</strong>
                </div>
              </button>`;
            })
            .join("")}
        </div>

        <div class="seg-strategy-bar">
          ${activeRibbonFooter}
        </div>
      </section>

      <!-- 3. Tầng Biểu đồ Khoa học (Tỷ lệ 5:7 cân nhịp, không nhồi hộp chữ dưới đáy) -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 min-w-0 dash-card ov-card flex flex-col justify-between gap-3 searchable-card" data-keywords="elbow wcss silhouette calinski harabasz k=4 toi uu">
          <div class="ov-card-head">
            <div>
              <div class="ov-card-title-row">
                <h2 class="ov-card-title">Kiểm định số cụm (k = ${fmtInt(ov.optimal_k)})</h2>
                <button type="button" class="ov-info-trigger js-seg-drawer" data-drawer="kmeans_method" title="Xem đầy đủ chỉ số WCSS, Silhouette, Calinski–Harabasz, DBI và ARI" aria-label="Chi tiết kiểm định số cụm">
                  ${infoIconSvg()}
                </button>
              </div>
              <p class="ov-card-sub tabular-nums">
                CH cực đại ${fmtDec(ov.optimal_ch, 0)}${ov.stability_ari ? ` · ARI ${fmtDec(ov.stability_ari, 4)}` : ""}
              </p>
            </div>
            <div class="ov-seg-wrap shrink-0">
              <button type="button" class="seg-btn ${state.elbowTab === "elbow" ? "active" : ""}" data-seg-elbow="elbow">Elbow &amp; Sil</button>
              <button type="button" class="seg-btn ${state.elbowTab === "ch" ? "active" : ""}" data-seg-elbow="ch">Calinski</button>
            </div>
          </div>
          <div id="chartSegElbow" class="chart-frame-seg"></div>
        </div>

        <div class="lg:col-span-7 min-w-0 dash-card ov-card flex flex-col justify-between gap-3 searchable-card" data-keywords="scatter rfm phan bo cum recency frequency monetary">
          <div class="ov-card-head">
            <div>
              <div class="ov-card-title-row">
                <h2 class="ov-card-title">Bản đồ phân bố cụm trên không gian RFM</h2>
                <button type="button" class="ov-info-trigger js-seg-drawer" data-drawer="rfm_boundaries" title="Xem hướng dẫn đọc ranh giới ${fmtInt(ov.optimal_k || segs.length)} cụm RFM" aria-label="Chi tiết không gian RFM">
                  ${infoIconSvg()}
                </button>
              </div>
              <p class="ov-card-sub">
                Tách nhóm theo Recency – Monetary (Log) và đối chiếu 3 chiều tích cực R–F–M
              </p>
            </div>
            <div class="ov-seg-wrap shrink-0">
              <button type="button" class="seg-btn ${state.chartTab === "scatter" ? "active" : ""}" data-seg-chart="scatter">Phân tán R–M</button>
              <button type="button" class="seg-btn ${state.chartTab === "compare" ? "active" : ""}" data-seg-chart="compare">So sánh R–F–M</button>
            </div>
          </div>
          <div id="chartSegRfmMap" class="chart-frame-seg"></div>
        </div>
      </section>

      <!-- 4. Bảng Tra cứu Khách hàng Toàn chiều rộng (Chuẩn Volt Pro + Horizon, chống dính lề) -->
      <section class="dash-card searchable-card" data-keywords="tra cuu danh sach ho so khach hang loc recency monetary xuat csv">
        <div class="ui-table-head">
          <div>
            <h2 class="ov-card-title">Danh sách khách hàng</h2>
            <p class="ov-card-sub">Bấm vào bất kỳ khách hàng nào để mở ngăn kéo hồ sơ RFM chi tiết và chuyển nhanh sang dự báo SHAP.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2.5">
            <span id="segMatchedCountBadge" class="ov-pill-chip-muted tabular-nums">Đang tải...</span>
            <button id="btnSegExportFilteredCsv" type="button" class="btn-ghost-clean">
              <svg class="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Xuất CSV nhóm lọc</span>
            </button>
          </div>
        </div>

        <!-- Thanh bộ lọc gọn gàng 1 tầng -->
        <div class="seg-filter-bar">
          <div>
            <label for="segFilterGroup" class="seg-field-label">Phân khúc</label>
            <select id="segFilterGroup" class="seg-input">
              <option value="ALL">Tất cả (${fmtInt(ov.total_customers)})</option>
              ${segs
                .map(
                  (s) =>
                    `<option value="${escHtml(s.segment_name)}" ${state.filters.segment === s.segment_name ? "selected" : ""}>${escHtml(s.short_name)} (${fmtInt(s.count)})</option>`
                )
                .join("")}
            </select>
          </div>

          <div>
            <label for="segFilterRecency" class="seg-field-label">Recency từ (ngày)</label>
            <input id="segFilterRecency" type="number" min="0" placeholder="0" value="${escHtml(state.filters.min_recency)}" class="seg-input tabular-nums" />
          </div>

          <div>
            <label for="segFilterMaxRecency" class="seg-field-label">Recency đến</label>
            <input id="segFilterMaxRecency" type="number" min="0" placeholder="180" value="${escHtml(state.filters.max_recency)}" class="seg-input tabular-nums" />
          </div>

          <div>
            <label for="segFilterMonetary" class="seg-field-label">Chi tiêu từ (${escHtml(currency)})</label>
            <input id="segFilterMonetary" type="number" min="0" placeholder="100" value="${escHtml(state.filters.min_monetary)}" class="seg-input tabular-nums" />
          </div>

          <div>
            <label for="segFilterState" class="seg-field-label">Khu vực</label>
            <select id="segFilterState" ${!sig.state ? "disabled" : ""} class="seg-input">
              ${statesList
                .map(
                  (st) =>
                    `<option value="${escHtml(st.value)}" ${state.filters.state === st.value ? "selected" : ""}>${escHtml(st.label)} (${fmtInt(st.count)})</option>`
                )
                .join("")}
            </select>
          </div>

          <div>
            <label for="segFilterSearch" class="seg-field-label">Tìm mã khách hàng</label>
            <input id="segFilterSearch" type="text" placeholder="Nhập hoặc dán mã..." value="${escHtml(state.filters.search)}" class="seg-input" />
          </div>

          <div class="flex items-center gap-2">
            <button id="btnSegApplyFilters" type="button" class="btn-cta-dark">Lọc</button>
            <button id="btnSegResetFilters" type="button" class="btn-ghost-clean">Đặt lại</button>
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="seg-table">
            <thead>
              <tr>
                <th>Mã khách hàng</th>
                <th>Phân khúc</th>
                <th>
                  <button type="button" data-seg-sort="recency" class="seg-sort-btn ${state.filters.sort_by.startsWith("recency") ? "is-sorted" : ""}">
                    Recency <span>${state.filters.sort_by === "recency_asc" ? "▲" : state.filters.sort_by === "recency_desc" ? "▼" : "↕"}</span>
                  </button>
                </th>
                <th>
                  <button type="button" data-seg-sort="frequency" class="seg-sort-btn ${state.filters.sort_by.startsWith("frequency") ? "is-sorted" : ""}">
                    Frequency <span>${state.filters.sort_by === "frequency_asc" ? "▲" : state.filters.sort_by === "frequency_desc" ? "▼" : "↕"}</span>
                  </button>
                </th>
                <th>
                  <button type="button" data-seg-sort="monetary" class="seg-sort-btn ${state.filters.sort_by.startsWith("monetary") ? "is-sorted" : ""}">
                    Chi tiêu <span>${state.filters.sort_by === "monetary_asc" ? "▲" : state.filters.sort_by === "monetary_desc" ? "▼" : "↕"}</span>
                  </button>
                </th>
                ${sig.review ? `<th>Đánh giá</th>` : ""}
                ${sig.state ? `<th>Khu vực</th>` : ""}
                <th class="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody id="segCustomerTableBody"></tbody>
          </table>
        </div>

        <div id="segPaginationBar" class="ui-table-foot"></div>
      </section>
    `;

    bindEvents(container);
    renderElbowAndMapCharts();
    renderTableOnly(container);
  }

  function renderElbowAndMapCharts() {
    const ov = state.overview;
    if (!ov || !ov.eligible) return;
    if (state.elbowTab === "ch") {
      window.AppCharts.renderCalinskiHarabaszChart("chartSegElbow", ov.elbow_curve, ov.optimal_k);
    } else {
      window.AppCharts.renderElbowSilhouetteChart("chartSegElbow", ov.elbow_curve, ov.optimal_k);
    }
    if (state.chartTab === "compare") {
      window.AppCharts.renderRfmProfileCompareChart("chartSegRfmMap", ov.segments, ov.currency);
    } else {
      window.AppCharts.renderRfmScatterChart("chartSegRfmMap", ov.scatter_sample, ov.currency);
    }
  }

  async function openCustomerById(container, customerId) {
    state.selectedCustomerId = customerId;
    state.loadingDetail = true;
    renderTableOnly(container);
    openCustomerProfileDrawer(null);
    try {
      const detail = await window.AppAPI.getSegmentCustomerDetail(customerId);
      state.customerDetail = detail;
      openCustomerProfileDrawer(detail);
    } catch (_err) {
      state.customerDetail = null;
      if (window.AppDrawer) {
        window.AppDrawer.open({
          eyebrow: "Hồ sơ khách hàng RFM",
          title: "Không tìm thấy hồ sơ",
          html: `<div class="ov-drawer-block"><p>Không thể tải chi tiết cho mã khách hàng <code>${escHtml(customerId)}</code>.</p></div>`,
        });
      }
    } finally {
      state.loadingDetail = false;
      renderTableOnly(container);
    }
  }

  async function refreshCustomerList(container) {
    state.loadingList = true;
    renderTableOnly(container);
    try {
      const ld = await window.AppAPI.getSegmentsCustomers(state.filters);
      state.listData = ld;
    } catch (_err) {
      // Giữ trạng thái an toàn
    } finally {
      state.loadingList = false;
      renderTableOnly(container);
    }
  }

  function resetFilters(container) {
    state.filters = {
      segment: "ALL",
      min_recency: "",
      max_recency: "",
      min_monetary: "",
      state: "ALL",
      search: "",
      sort_by: "monetary_desc",
      page: 1,
      page_size: 8,
    };
    renderMain(container);
    refreshCustomerList(container);
  }

  function toggleSegmentFilter(container, segName) {
    state.filters.segment = state.filters.segment === segName ? "ALL" : segName;
    state.filters.page = 1;
    renderMain(container);
    refreshCustomerList(container);
  }

  function bindEvents(container) {
    const drawerMap = buildDrawerMap(state.overview || {});
    container.querySelectorAll(".js-seg-drawer").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-drawer");
        const cfg = drawerMap[key];
        if (cfg && window.AppDrawer) window.AppDrawer.open(cfg);
      });
    });

    const clearClusterBtn = container.querySelector("#btnClearActiveCluster");
    if (clearClusterBtn) {
      clearClusterBtn.addEventListener("click", () => {
        state.filters.segment = "ALL";
        state.filters.page = 1;
        renderMain(container);
        refreshCustomerList(container);
      });
    }

    container.querySelectorAll("[data-seg-card]").forEach((card) => {
      card.addEventListener("click", () => {
        const segName = card.getAttribute("data-seg-card");
        if (segName) toggleSegmentFilter(container, segName);
      });
    });

    container.querySelectorAll("[data-seg-elbow]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.getAttribute("data-seg-elbow");
        if (tab && tab !== state.elbowTab) {
          state.elbowTab = tab;
          container.querySelectorAll("[data-seg-elbow]").forEach((b) => {
            b.classList.toggle("active", b.getAttribute("data-seg-elbow") === tab);
          });
          renderElbowAndMapCharts();
        }
      });
    });

    container.querySelectorAll("[data-seg-chart]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.getAttribute("data-seg-chart");
        if (tab && tab !== state.chartTab) {
          state.chartTab = tab;
          container.querySelectorAll("[data-seg-chart]").forEach((b) => {
            b.classList.toggle("active", b.getAttribute("data-seg-chart") === tab);
          });
          renderElbowAndMapCharts();
        }
      });
    });

    container.querySelectorAll("[data-seg-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const col = btn.getAttribute("data-seg-sort");
        if (!col) return;
        const descKey = `${col}_desc`;
        const ascKey = `${col}_asc`;
        state.filters.sort_by = state.filters.sort_by === descKey ? ascKey : descKey;
        state.filters.page = 1;
        renderMain(container);
        refreshCustomerList(container);
      });
    });

    const grpSel = container.querySelector("#segFilterGroup");
    const recInp = container.querySelector("#segFilterRecency");
    const maxRecInp = container.querySelector("#segFilterMaxRecency");
    const monInp = container.querySelector("#segFilterMonetary");
    const stSel = container.querySelector("#segFilterState");
    const searchInp = container.querySelector("#segFilterSearch");
    const applyBtn = container.querySelector("#btnSegApplyFilters");
    const resetBtn = container.querySelector("#btnSegResetFilters");
    const exportBtn = container.querySelector("#btnSegExportFilteredCsv");

    const collectAndFilter = () => {
      const prevSeg = state.filters.segment;
      state.filters.segment = grpSel ? grpSel.value : "ALL";
      state.filters.min_recency = recInp ? recInp.value.trim() : "";
      state.filters.max_recency = maxRecInp ? maxRecInp.value.trim() : "";
      state.filters.min_monetary = monInp ? monInp.value.trim() : "";
      state.filters.state = stSel ? stSel.value : "ALL";
      state.filters.search = searchInp ? searchInp.value.trim() : "";
      state.filters.page = 1;
      if (prevSeg !== state.filters.segment) {
        renderMain(container);
      }
      refreshCustomerList(container);
    };

    if (grpSel) grpSel.addEventListener("change", collectAndFilter);
    if (stSel) stSel.addEventListener("change", collectAndFilter);
    if (applyBtn) applyBtn.addEventListener("click", collectAndFilter);
    [recInp, maxRecInp, monInp, searchInp].forEach((inp) => {
      if (inp) {
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") collectAndFilter();
        });
      }
    });
    if (resetBtn) resetBtn.addEventListener("click", () => resetFilters(container));
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        window.location.href = window.AppAPI.getSegmentsExportUrl(state.filters);
      });
    }
  }

  async function init(container, forceReload = false, preselectCustomerId = null) {
    if (state.overview && !forceReload) {
      syncChromeFromMeta(state.overview.db_meta);
      if (preselectCustomerId && state.overview.eligible) {
        await openCustomerById(container, preselectCustomerId);
      }
      return;
    }
    if (state.loadingOverview) return;
    state.loadingOverview = true;
    renderSkeleton(container);
    try {
      const ov = await window.AppAPI.getSegmentsOverview();
      state.overview = ov;
      if (ov.eligible) {
        const ld = await window.AppAPI.getSegmentsCustomers(state.filters);
        state.listData = ld;
        renderMain(container);
        if (preselectCustomerId) {
          await openCustomerById(container, preselectCustomerId);
        }
      } else {
        renderMain(container);
      }
    } catch (err) {
      container.innerHTML = `
        <div class="dash-card p-8 text-center space-y-3">
          <div class="text-base font-bold text-rose-700">Lỗi tải Phân khúc Khách hàng</div>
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
      state.listData = null;
      state.customerDetail = null;
      state.selectedCustomerId = null;
      state.filters.segment = "ALL";
      state.filters.min_recency = "";
      state.filters.max_recency = "";
      state.filters.min_monetary = "";
      state.filters.state = "ALL";
      state.filters.search = "";
      state.filters.page = 1;
      if (container) return init(container, true, preselectCustomerId);
      return Promise.resolve();
    },
    getFilters() {
      return { ...state.filters };
    },
  };
})();
