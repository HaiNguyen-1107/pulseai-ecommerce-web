/**
 * Bộ điều phối SPA, định tuyến URL #hash, đồng bộ khung dùng chung (Chrome) và Tìm kiếm Toàn cục.
 */
(() => {
  const PAGE_META = {
    overview: {
      title: "Tổng quan & Phân tích",
      exportLabel: "Xuất báo cáo Tổng quan",
      exportTitle: "Tải báo cáo tổng quan hành vi khách hàng (.CSV)",
    },
    data: {
      title: "Nạp & Chuẩn hóa Dữ liệu",
      exportLabel: "Tải tệp CSV mẫu",
      exportTitle: "Tải tệp CSV mẫu cửa hàng TMĐT Việt Nam để kiểm thử",
    },
    segments: {
      title: "Phân khúc Khách hàng",
      exportLabel: "Xuất phân khúc lọc",
      exportTitle: "Xuất danh sách khách hàng phân khúc RFM theo bộ lọc hiện tại (.CSV)",
    },
    predict: {
      title: "Dự báo & Giải thích AI",
      exportLabel: "Xuất ưu tiên AI",
      exportTitle: "Xuất danh sách khách hàng ưu tiên theo điểm XGBoost & Platt (.CSV)",
    },
    models: {
      title: "Đánh giá & Huấn luyện Mô hình",
      exportLabel: "Xuất đối chiếu ML",
      exportTitle: "Xuất bảng so sánh 4 mô hình, 5-Fold CV và SMOTE (.CSV)",
    },
  };

  const GLOBAL_SEARCH_INDEX = [
    { page: "overview", label: "Tổng quan hành vi, Xu hướng & Phân bố AOV", keywords: "tong quan xu huong aov don hang cohort phi ship tra gop danh gia sao 24h tach don" },
    { page: "data", label: "Nạp & Chuẩn hóa dữ liệu CSV cửa hàng", keywords: "du lieu csv upload nap file anh xa cot olist postgresql kiem toan cutoff" },
    { page: "segments", label: "Phân khúc khách hàng RFM & K-Means (Calinski–Harabasz)", keywords: "rfm k-means kmeans phan khuc elbow silhouette calinski harabasz champions potential loyalists hibernating doanh thu" },
    { page: "predict", label: "Dự báo mua lại, Xác suất Platt & Giải thích SHAP", keywords: "shap waterfall beeswarm platt xac suat du bao what-if mo phong giai thich uu tien" },
    { page: "models", label: "Đánh giá 4 mô hình ML, ROC/PR Curves & SMOTE", keywords: "roc pr-auc precision recall confusion matrix ma tran nham lan smote huan luyen train logistic xgboost random forest mlp" },
  ];

  let currentPage = "overview";
  let overviewDirty = false;
  let segmentsDirty = false;
  let predictDirty = false;
  let modelsDirty = false;
  let pendingPredictCustomerId = null;
  let pendingSegmentsCustomerId = null;
  let searchMatches = [];
  let searchCursor = 0;

  const viewOverview = document.getElementById("view-overview");
  const viewData = document.getElementById("view-data");
  const viewSegments = document.getElementById("view-segments");
  const viewPredict = document.getElementById("view-predict");
  const viewModels = document.getElementById("view-models");
  const viewPlaceholder = document.getElementById("view-placeholder");
  const sidebar = document.getElementById("appSidebar");
  const backdrop = document.getElementById("mobileBackdrop");
  const openBtn = document.getElementById("openSidebarBtn");
  const closeBtn = document.getElementById("closeSidebarBtn");
  const searchInput = document.getElementById("quickSearchInput");
  const searchClearBtn = document.getElementById("quickSearchClearBtn");
  const searchDropdown = document.getElementById("quickSearchDropdown");
  const searchCountEl = document.getElementById("quickSearchCount");
  const headerExportBtn = document.getElementById("headerExportBtn");
  const headerExportLabel = document.getElementById("headerExportLabel");
  const headerSwitchBtn = document.getElementById("headerSwitchDataBtn");

  function escHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function stripVn(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replaceAll("đ", "d")
      .replaceAll("Đ", "d")
      .toLowerCase();
  }

  function closeMobileMenu() {
    if (sidebar) sidebar.classList.remove("open");
    if (backdrop) backdrop.classList.add("hidden");
    if (openBtn) openBtn.setAttribute("aria-expanded", "false");
  }

  function openMobileMenu() {
    if (sidebar) sidebar.classList.add("open");
    if (backdrop) backdrop.classList.remove("hidden");
    if (openBtn) openBtn.setAttribute("aria-expanded", "true");
  }

  function syncChrome(dbMeta, dateRangeText = null) {
    if (!dbMeta) return;
    const srcName = document.getElementById("sidebarSourceName");
    const srcSub = document.getElementById("sidebarSourceSub");
    const liveBadge = document.getElementById("sidebarLiveBadge");
    const brandSub = document.getElementById("sidebarBrandSub");
    const latTitle = document.getElementById("sidebarLatencyTitle");
    const latSub = document.getElementById("sidebarLatencySub");
    const statusDot = document.getElementById("sidebarStatusDot");
    const topTitle = document.getElementById("headerPlatformTitle");
    const topSubtitle = document.getElementById("headerPlatformSub");
    const datePill = document.getElementById("headerDatePill");

    const isCustom = dbMeta.source_mode === "custom_csv" || dbMeta.source_status === "Custom CSV";
    const isLive = !isCustom && dbMeta.source_status === "Live DB";

    if (srcName) srcName.textContent = dbMeta.source_name || "Dữ liệu gốc Olist";
    if (srcSub) {
      const totalStr = Number(dbMeta.total_rows || 0).toLocaleString("vi-VN");
      const engineShort = isCustom ? "CSV cửa hàng" : isLive ? "PostgreSQL 17" : "CSV dự phòng";
      srcSub.textContent = `${totalStr} đơn · ${engineShort}`;
      const latNum = Number(dbMeta.latency_ms);
      const latFmt = Number.isFinite(latNum)
        ? latNum >= 1000
          ? `${(latNum / 1000).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}s`
          : `${Math.round(latNum)} ms`
        : "--";
      srcSub.title = `${dbMeta.source_engine || engineShort} | Chốt đến ${dbMeta.cutoff_date_vi || "--"} | Khởi tạo: ${latFmt}`;
    }
    if (brandSub) {
      brandSub.textContent = isCustom ? "Store Analytics" : "Olist Analytics";
    }
    if (liveBadge) {
      if (isCustom) {
        liveBadge.className = "inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-50 text-indigo-700 shrink-0";
        liveBadge.textContent = "CSV Mới";
      } else if (isLive) {
        liveBadge.className = "inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 shrink-0";
        liveBadge.textContent = "Live DB";
      } else {
        liveBadge.className = "inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 shrink-0";
        liveBadge.textContent = dbMeta.source_status || "CSV Fallback";
      }
    }

    if (latTitle) latTitle.textContent = dbMeta.source_engine || "PostgreSQL 17";
    if (latSub) {
      const latNum = Number(dbMeta.latency_ms);
      const latFmt = Number.isFinite(latNum)
        ? latNum >= 1000
          ? `${(latNum / 1000).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}s`
          : `${Math.round(latNum)} ms`
        : "--";
      const syncFull = String(dbMeta.synced_at || "");
      const syncHm = syncFull ? syncFull.split(" ")[0].slice(0, 5) : "--";
      latSub.textContent = isCustom
        ? `Nạp CSV: ${latFmt} · ${syncHm}`
        : `Nạp đầu: ${latFmt} · Cache RAM`;
      latSub.title = `Khởi tạo bộ nhớ đệm: ${dbMeta.latency_ms ?? "--"} ms | Đồng bộ lúc: ${syncFull}`;
    }
    if (statusDot) {
      statusDot.className = isCustom
        ? "w-2 h-2 rounded-full bg-indigo-500 shrink-0 ring-4 ring-indigo-100"
        : isLive
          ? "w-2 h-2 rounded-full bg-emerald-500 shrink-0 ring-4 ring-emerald-100"
          : "w-2 h-2 rounded-full bg-amber-500 shrink-0 ring-4 ring-amber-100";
      statusDot.title = isCustom
        ? "Đang phân tích dữ liệu CSV cửa hàng"
        : isLive
          ? "Kết nối trực tiếp PostgreSQL 17 hoạt động ổn định"
          : "Cảnh báo: Đang chạy nhánh dự phòng CSV Olist (kiểm tra dịch vụ PostgreSQL 17)";
    }

    if (topTitle) topTitle.textContent = isCustom ? "Store Analytics" : "Olist Platform";
    if (topSubtitle) topSubtitle.textContent = isCustom ? "CSV Cửa hàng" : isLive ? "PostgreSQL 17" : "CSV Dự phòng";

    if (datePill) {
      const sp = datePill.querySelector("span");
      if (sp) {
        if (dateRangeText) {
          sp.textContent = dateRangeText;
        } else if (!isCustom && dbMeta.olist_summary?.min_date_vi && dbMeta.olist_summary?.max_date_vi) {
          sp.textContent = `${dbMeta.olist_summary.min_date_vi} - ${dbMeta.olist_summary.max_date_vi}`;
        } else if (dbMeta.cutoff_date_vi) {
          sp.textContent = `Chốt đến ${dbMeta.cutoff_date_vi}`;
        }
      }
    }
  }

  function updateExportButtonForPage(pageKey) {
    const meta = PAGE_META[pageKey] || PAGE_META.overview;
    if (headerExportLabel) headerExportLabel.textContent = meta.exportLabel;
    if (headerExportBtn) headerExportBtn.title = meta.exportTitle;
  }

  function hideSearchDropdown() {
    if (searchDropdown) {
      searchDropdown.classList.add("hidden");
      searchDropdown.innerHTML = "";
    }
  }

  function clearSearchHighlights() {
    document.querySelectorAll(".dash-card-highlight").forEach((card) => {
      card.classList.remove("dash-card-highlight");
    });
    searchMatches = [];
    searchCursor = 0;
    if (searchCountEl) {
      searchCountEl.classList.add("hidden");
      searchCountEl.textContent = "";
    }
    if (searchClearBtn) searchClearBtn.classList.add("hidden");
    hideSearchDropdown();
  }

  function looksLikeCustomerId(raw) {
    const s = String(raw || "").trim();
    return /^[a-f0-9]{8,32}$/i.test(s) || /^kh\d{2,4}[-_]/i.test(s);
  }

  function renderGlobalSuggestions(rawQuery, normQuery) {
    if (!searchDropdown) return;
    const items = [];

    if (looksLikeCustomerId(rawQuery)) {
      items.push({
        type: "cust_predict",
        cid: rawQuery,
        title: `Giải thích SHAP cho mã khách "${rawQuery}"`,
        badge: "Trang 4 · AI",
      });
      items.push({
        type: "cust_segment",
        cid: rawQuery,
        title: `Xem hồ sơ RFM cho mã khách "${rawQuery}"`,
        badge: "Trang 3 · RFM",
      });
    }

    GLOBAL_SEARCH_INDEX.forEach((entry) => {
      if (entry.page === currentPage) return;
      const hay = stripVn(`${entry.label} ${entry.keywords}`);
      if (hay.includes(normQuery)) {
        items.push({
          type: "nav",
          page: entry.page,
          title: entry.label,
          badge: PAGE_META[entry.page]?.title || entry.page,
        });
      }
    });

    if (!items.length) {
      hideSearchDropdown();
      return;
    }

    searchDropdown.innerHTML = `
      <div class="px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Điều hướng nhanh toàn hệ thống</div>
      ${items
        .slice(0, 5)
        .map(
          (it, idx) => `
        <button type="button" data-gs-idx="${idx}" class="w-full px-3 py-2 text-left hover:bg-blue-50 flex items-center justify-between gap-2 text-[12.5px] transition-colors">
          <span class="font-medium text-slate-800 truncate">${escHtml(it.title)}</span>
          <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold shrink-0">${escHtml(it.badge)}</span>
        </button>`
        )
        .join("")}
    `;
    searchDropdown.classList.remove("hidden");

    searchDropdown.querySelectorAll("[data-gs-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = items[Number(btn.getAttribute("data-gs-idx"))];
        if (!it) return;
        hideSearchDropdown();
        if (it.type === "nav") {
          navigate(it.page);
        } else if (it.type === "cust_predict") {
          window.AppRouter.openPredictForCustomer(it.cid);
        } else if (it.type === "cust_segment") {
          window.AppRouter.openSegmentsForCustomer(it.cid);
        }
      });
    });
  }

  function runQuickSearch(scrollToFirst) {
    if (!searchInput) return;
    const raw = searchInput.value.trim();
    const qNorm = stripVn(raw);

    document.querySelectorAll(".dash-card-highlight").forEach((card) => {
      card.classList.remove("dash-card-highlight");
    });
    searchMatches = [];
    searchCursor = 0;

    if (!qNorm) {
      clearSearchHighlights();
      return;
    }
    if (searchClearBtn) searchClearBtn.classList.remove("hidden");

    const activeSection =
      currentPage === "overview"
        ? viewOverview
        : currentPage === "data"
          ? viewData
          : currentPage === "segments"
            ? viewSegments
            : currentPage === "predict"
              ? viewPredict
              : currentPage === "models"
                ? viewModels
                : null;
    const scope = activeSection || document;
    const seen = new Set();
    scope.querySelectorAll(".searchable-card, .dash-card").forEach((card) => {
      if (seen.has(card)) return;
      seen.add(card);
      const kw = stripVn(`${card.getAttribute("data-keywords") || ""} ${card.textContent || ""}`);
      if (kw.includes(qNorm)) {
        card.classList.add("dash-card-highlight");
        searchMatches.push(card);
      }
    });

    if (searchCountEl) {
      searchCountEl.classList.remove("hidden");
      searchCountEl.textContent =
        searchMatches.length > 0 ? `1/${searchMatches.length} mục` : "0 kết quả";
    }

    renderGlobalSuggestions(raw, qNorm);

    if (scrollToFirst && searchMatches.length > 0) {
      searchMatches[0].scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function getPageFromHash() {
    const raw = String(window.location.hash || "").replace(/^#\/?/, "").trim().toLowerCase();
    return PAGE_META[raw] ? raw : "overview";
  }

  function navigate(pageKey, syncHash = true) {
    currentPage = PAGE_META[pageKey] ? pageKey : "overview";
    if (syncHash) {
      const targetHash = `#${currentPage}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, "", targetHash);
      }
    }

    document.querySelectorAll(".nav-item[data-page]").forEach((btn) => {
      const isAct = btn.getAttribute("data-page") === currentPage;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-current", isAct ? "page" : "false");
    });

    updateExportButtonForPage(currentPage);
    clearSearchHighlights();
    if (searchInput) searchInput.value = "";

    viewOverview.classList.add("hidden");
    viewData.classList.add("hidden");
    viewSegments.classList.add("hidden");
    viewPredict.classList.add("hidden");
    if (viewModels) viewModels.classList.add("hidden");
    viewPlaceholder.classList.add("hidden");

    if (currentPage === "overview") {
      viewOverview.classList.remove("hidden");
      if (overviewDirty && window.PageOverview) {
        overviewDirty = false;
        window.PageOverview.resetAndReload(viewOverview);
      } else if (window.PageOverview && !viewOverview.innerHTML.trim()) {
        window.PageOverview.init(viewOverview);
      }
    } else if (currentPage === "data") {
      viewData.classList.remove("hidden");
      if (window.PageData) {
        window.PageData.init(viewData);
      }
    } else if (currentPage === "segments") {
      viewSegments.classList.remove("hidden");
      if (window.PageSegments) {
        const preCid = pendingSegmentsCustomerId;
        pendingSegmentsCustomerId = null;
        if (segmentsDirty) {
          segmentsDirty = false;
          window.PageSegments.resetAndReload(viewSegments, preCid);
        } else {
          window.PageSegments.init(viewSegments, false, preCid);
        }
      }
    } else if (currentPage === "predict") {
      viewPredict.classList.remove("hidden");
      if (window.PagePredict) {
        const preCid = pendingPredictCustomerId;
        pendingPredictCustomerId = null;
        if (predictDirty) {
          predictDirty = false;
          window.PagePredict.resetAndReload(viewPredict, preCid);
        } else {
          window.PagePredict.init(viewPredict, preCid);
        }
      }
    } else if (currentPage === "models" && viewModels && window.PageModels) {
      viewModels.classList.remove("hidden");
      if (modelsDirty) {
        modelsDirty = false;
        window.PageModels.resetAndReload(viewModels);
      } else {
        window.PageModels.init(viewModels);
      }
    }
    closeMobileMenu();
  }

  window.AppRouter = {
    navigate,
    syncChrome,
    markOverviewDirty() {
      overviewDirty = true;
      segmentsDirty = true;
      predictDirty = true;
      modelsDirty = true;
      if (window.AppAPI && window.AppAPI.clearCache) window.AppAPI.clearCache();
    },
    markSegmentsDirty() {
      segmentsDirty = true;
      if (window.AppAPI && window.AppAPI.clearCache) window.AppAPI.clearCache("/api/segments/");
    },
    markPredictDirty() {
      predictDirty = true;
      if (window.AppAPI && window.AppAPI.clearCache) window.AppAPI.clearCache("/api/predict/");
    },
    markModelsDirty() {
      modelsDirty = true;
      if (window.AppAPI && window.AppAPI.clearCache) window.AppAPI.clearCache("/api/models/");
    },
    openPredictForCustomer(customerId) {
      pendingPredictCustomerId = customerId;
      navigate("predict");
    },
    openSegmentsForCustomer(customerId) {
      pendingSegmentsCustomerId = customerId;
      navigate("segments");
    },
    getPendingPredictCustomer() {
      return pendingPredictCustomerId;
    },
  };

  document.querySelectorAll(".nav-item[data-page]").forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.getAttribute("data-page")));
  });

  if (openBtn) openBtn.addEventListener("click", openMobileMenu);
  if (closeBtn) closeBtn.addEventListener("click", closeMobileMenu);
  if (backdrop) backdrop.addEventListener("click", closeMobileMenu);

  const drawerBackdrop = document.getElementById("ovMethodBackdrop");
  const drawerEl = document.getElementById("ovMethodDrawer");
  const drawerEyebrow = document.getElementById("ovDrawerEyebrow");
  const drawerTitle = document.getElementById("ovDrawerTitle");
  const drawerBody = document.getElementById("ovDrawerBody");
  const drawerCloseBtn = document.getElementById("ovDrawerCloseBtn");

  function closeDrawer() {
    if (drawerBackdrop) {
      drawerBackdrop.classList.remove("open");
      drawerBackdrop.setAttribute("aria-hidden", "true");
    }
    if (drawerEl) {
      drawerEl.classList.remove("open");
      drawerEl.setAttribute("aria-hidden", "true");
    }
  }

  function openDrawer({ eyebrow = "Chú giải phương pháp", title = "Chi tiết chỉ số", html = "" }) {
    if (drawerEyebrow) drawerEyebrow.textContent = eyebrow;
    if (drawerTitle) drawerTitle.textContent = title;
    if (drawerBody) drawerBody.innerHTML = html;
    if (drawerBackdrop) {
      drawerBackdrop.classList.add("open");
      drawerBackdrop.setAttribute("aria-hidden", "false");
    }
    if (drawerEl) {
      drawerEl.classList.add("open");
      drawerEl.setAttribute("aria-hidden", "false");
    }
  }

  window.AppDrawer = { open: openDrawer, close: closeDrawer };

  if (drawerBackdrop) drawerBackdrop.addEventListener("click", closeDrawer);
  if (drawerCloseBtn) drawerCloseBtn.addEventListener("click", closeDrawer);

  const sidebarWorkspaceBtn = document.getElementById("sidebarWorkspaceBtn");
  if (sidebarWorkspaceBtn) {
    sidebarWorkspaceBtn.addEventListener("click", () => navigate("data"));
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMobileMenu();
      hideSearchDropdown();
      closeDrawer();
    }
  });

  document.addEventListener("click", (e) => {
    if (searchDropdown && !searchDropdown.classList.contains("hidden")) {
      if (!searchDropdown.contains(e.target) && e.target !== searchInput) {
        hideSearchDropdown();
      }
    }
  });

  if (headerSwitchBtn) {
    headerSwitchBtn.addEventListener("click", () => navigate("data"));
  }

  if (headerExportBtn) {
    headerExportBtn.addEventListener("click", () => {
      if (currentPage === "segments" && window.PageSegments) {
        window.location.href = window.AppAPI.getSegmentsExportUrl(window.PageSegments.getFilters());
        return;
      }
      if (currentPage === "predict" && window.PagePredict) {
        window.location.href = window.AppAPI.getPredictExportUrl(window.PagePredict.getQueueFilters());
        return;
      }
      if (currentPage === "models" && window.PageModels) {
        window.location.href = window.AppAPI.getModelsExportUrl(window.PageModels.getThreshold());
        return;
      }
      if (currentPage === "data") {
        window.location.href = window.AppAPI.getSampleCsvUrl();
        return;
      }
      const flt = window.PageOverview ? window.PageOverview.getFilters() : {};
      window.location.href = window.AppAPI.getExportUrl(flt);
    });
  }

  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      clearSearchHighlights();
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => runQuickSearch(false));
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        if (searchMatches.length > 0) {
          e.preventDefault();
          searchCursor = (searchCursor + 1) % searchMatches.length;
          searchMatches[searchCursor].scrollIntoView({ behavior: "smooth", block: "center" });
          if (searchCountEl) {
            searchCountEl.textContent = `${searchCursor + 1}/${searchMatches.length} mục`;
          }
          hideSearchDropdown();
        } else if (looksLikeCustomerId(searchInput.value.trim())) {
          e.preventDefault();
          window.AppRouter.openPredictForCustomer(searchInput.value.trim());
        }
      }
    });
  }

  window.addEventListener("hashchange", () => {
    const next = getPageFromHash();
    if (next !== currentPage) {
      navigate(next, false);
    }
  });

  // Khởi chạy đúng phân hệ theo #hash trên URL (giữ trang khi nhấn F5)
  const initialPage = getPageFromHash();
  if (!window.location.hash) {
    window.history.replaceState(null, "", `#${initialPage}`);
  }
  navigate(initialPage, false);
  // Tải trước ngầm các phân hệ còn lại để chuyển tab gần như tức thì
  setTimeout(() => {
    if (window.AppAPI && window.AppAPI.prefetchTabs) {
      window.AppAPI.prefetchTabs(initialPage);
    }
  }, 600);
})();
