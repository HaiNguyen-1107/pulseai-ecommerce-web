/**
 * Các hàm vẽ biểu đồ tương tác Plotly.js cho hệ thống PulseAI.
 * Tích hợp ResizeObserver để chống tràn khung SVG khi tải lại trang hoặc đổi kích thước màn hình.
 */
window.AppCharts = (() => {
  const FONT_FAMILY = "'Be Vietnam Pro', Inter, -apple-system, BlinkMacSystemFont, sans-serif";

  // HTML Tooltip dùng chung cho toàn bộ 12 biểu đồ Plotly (loại bỏ triệt để lỗi SVG text nhảy ra khỏi hộp trắng trên Chromium)
  function getTooltipEl() {
    let tip = document.getElementById("pulseChartTooltip");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "pulseChartTooltip";
      tip.className = "pulse-chart-tooltip";
      document.body.appendChild(tip);
    }
    return tip;
  }

  function formatTemplateValue(val, spec) {
    if (val === null || val === undefined) return "";
    if (!spec) return String(val);
    const num = Number(val);
    if (!Number.isFinite(num)) return String(val);
    const plus = spec.includes("+");
    const comma = spec.includes(",");
    const decMatch = spec.match(/\.(\d+)f/);
    const digits = decMatch ? Number(decMatch[1]) : null;
    let out = "";
    if (comma && digits !== null) {
      out = num.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
    } else if (digits !== null) {
      out = num.toFixed(digits);
    } else {
      out = String(num);
    }
    if (plus && num >= 0 && !out.startsWith("+")) out = "+" + out;
    return out;
  }

  function renderPointTooltipHtml(pt) {
    if (!pt) return "";
    const tpl = (pt.fullData && pt.fullData.hovertemplate) || (pt.data && pt.data.hovertemplate) || "";
    if (!tpl) {
      if (pt.text) return String(pt.text);
      const yStr = pt.y !== undefined ? Number(pt.y).toLocaleString("vi-VN") : "";
      return `<b>${pt.x ?? ""}</b>${yStr ? `<br>${yStr}` : ""}`;
    }
    const cleanTpl = String(tpl).replace(/<extra>[\s\S]*?<\/extra>/gi, "");
    return cleanTpl.replace(/%\{([^}]+)\}/g, (_, expr) => {
      const [pathPart, fmtSpec] = expr.split(":");
      let val = "";
      if (pathPart === "x") val = pt.x;
      else if (pathPart === "y") val = pt.y;
      else if (pathPart === "text") val = pt.text ?? "";
      else if (pathPart === "customdata") val = pt.customdata;
      else if (pathPart.startsWith("customdata[")) {
        const idxMatch = pathPart.match(/^customdata\[(\d+)\]$/);
        if (idxMatch && Array.isArray(pt.customdata)) {
          val = pt.customdata[Number(idxMatch[1])];
        }
      }
      return formatTemplateValue(val, fmtSpec);
    });
  }

  function hideChartTooltip() {
    const tip = document.getElementById("pulseChartTooltip");
    if (tip) tip.classList.remove("is-visible");
  }

  function installPlotlyHoverFix() {
    if (typeof Plotly === "undefined" || Plotly.__hoverLayerFixInstalled) return;
    Plotly.__hoverLayerFixInstalled = true;
    const origNewPlot = Plotly.newPlot;
    Plotly.newPlot = function (gd) {
      const target = typeof gd === "string" ? document.getElementById(gd) : gd;
      hideChartTooltip();
      const promise = origNewPlot.apply(this, arguments);
      const bindTooltip = () => {
        if (!target || typeof target.on !== "function") return;
        // Plotly.newPlot gọi purge() xóa hết listener plotly_hover cũ nên phải gắn lại mỗi lần vẽ mới
        target.on("plotly_hover", (ev) => {
          if (!ev || !ev.points || !ev.points.length) return;
          const valid = ev.points.filter((p) => (p.fullData && p.fullData.hoverinfo) !== "skip");
          if (!valid.length) return;
          const htmlParts = valid.map(renderPointTooltipHtml).filter(Boolean);
          if (!htmlParts.length) return;

          const tip = getTooltipEl();
          tip.innerHTML = htmlParts.join('<div style="margin:5px 0;border-top:1px solid #E2E8F0;"></div>');
          tip.classList.add("is-visible");

          const mouseEv = ev.event;
          let cx = 0;
          let cy = 0;
          if (mouseEv && Number.isFinite(mouseEv.clientX) && Number.isFinite(mouseEv.clientY)) {
            cx = mouseEv.clientX;
            cy = mouseEv.clientY;
          } else {
            const rect = target.getBoundingClientRect();
            const p0 = valid[0];
            cx = rect.left + (p0.xaxis ? p0.xaxis._offset + p0.xaxis.d2p(p0.x) : rect.width / 2);
            cy = rect.top + (p0.yaxis ? p0.yaxis._offset + p0.yaxis.d2p(p0.y) : rect.height / 2);
          }
          const tw = tip.offsetWidth || 160;
          const th = tip.offsetHeight || 48;
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          let left = cx + 14;
          if (left + tw > vw - 10) left = Math.max(8, cx - tw - 14);
          let top = cy - th / 2;
          if (top < 8) top = 8;
          if (top + th > vh - 8) top = vh - th - 8;
          tip.style.left = `${Math.round(left)}px`;
          tip.style.top = `${Math.round(top)}px`;
        });
        target.on("plotly_unhover", hideChartTooltip);
        if (!target.__mouseLeaveTooltipBound) {
          target.__mouseLeaveTooltipBound = true;
          target.addEventListener("mouseleave", hideChartTooltip);
        }
      };
      if (promise && typeof promise.then === "function") {
        promise.then(bindTooltip).catch(() => {});
      } else {
        bindTooltip();
      }
      return promise;
    };
  }
  installPlotlyHoverFix();

  function formatNumberVi(val) {
    return Number(val || 0).toLocaleString("vi-VN");
  }

  function isNarrowContainer(el) {
    const w = el && el.clientWidth ? el.clientWidth : window.innerWidth;
    return w < 480;
  }

  function truncateAxisLabel(text, maxLen) {
    const s = String(text || "");
    return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
  }

  function attachAutoResize(el) {
    if (!el) return;
    if (el._plotlyResizeObserver) {
      el._plotlyResizeObserver.disconnect();
    }

    let resizeTimer = null;
    const doResize = () => {
      if (!document.body.contains(el)) return;
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      if (w > 60 && h > 60 && el.data) {
        const nowNarrow = isNarrowContainer(el);
        if (el._lastRenderFn && el._lastNarrow !== undefined && el._lastNarrow !== nowNarrow) {
          el._lastNarrow = nowNarrow;
          el._lastPlotW = w;
          el._lastPlotH = h;
          el._lastRenderFn();
          return;
        }
        if (el._lastPlotW !== w || el._lastPlotH !== h) {
          el._lastPlotW = w;
          el._lastPlotH = h;
          Plotly.relayout(el, { width: w, height: h });
        }
      }
    };

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => requestAnimationFrame(doResize), 60);
      });
      ro.observe(el);
      if (el.parentElement) ro.observe(el.parentElement);
      el._plotlyResizeObserver = ro;
    }

    setTimeout(doResize, 120);
    setTimeout(doResize, 400);
  }

  function renderAfterLayout(el, renderFn) {
    el._lastRenderFn = renderFn;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!document.body.contains(el)) return;
        el._lastNarrow = isNarrowContainer(el);
        renderFn();
        attachAutoResize(el);
      });
    });
  }

  function renderOrderTrendChart(containerId, trend) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const labels = trend?.labels || [];
    const counts = trend?.counts || [];

    if (!labels.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Không có dữ liệu chuỗi thời gian cho bộ lọc hiện tại.</div>`;
      return;
    }

    renderAfterLayout(el, () => {
      const customCounts = counts.map((v) => formatNumberVi(v));
      const maxCount = Math.max(...counts, 1);
      const avgCount = counts.length ? counts.reduce((s, v) => s + Number(v || 0), 0) / counts.length : 0;
      const peakIdx = counts.indexOf(maxCount);
      const isDense = labels.length > 40;

      const unitLabel = trend.granularity === "week" ? "tuần trước" : "tháng trước";
      const peakDeltaSuffix =
        trend.peak_delta_pct !== null && trend.peak_delta_pct !== undefined
          ? `<br><span style="color:#059669">Đỉnh điểm · ${Number(trend.peak_delta_pct) >= 0 ? "+" : ""}${Number(trend.peak_delta_pct).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% so với ${unitLabel}</span>`
          : "<br>Đỉnh điểm trong khoảng đang xem";

      const extraTexts = counts.map((_, idx) => (idx === peakIdx ? peakDeltaSuffix : ""));

      const trace = {
        x: labels,
        y: counts,
        customdata: customCounts,
        text: extraTexts,
        type: "scatter",
        mode: isDense ? "lines" : "lines+markers",
        showlegend: false,
        line: {
          color: "#4F46E5",
          width: isDense ? 2.2 : 2.75,
          shape: "spline",
          smoothing: isDense ? 0.45 : 0.65,
        },
        marker: {
          color: "#4F46E5",
          size: 4.5,
          line: { color: "#FFFFFF", width: 1.5 },
        },
        fill: "tozeroy",
        fillcolor: "rgba(79, 70, 229, 0.095)",
        hovertemplate: "<b>Mốc %{x}</b><br>Số đơn: <b>%{customdata}</b> đơn%{text}<extra></extra>",
      };

      const traces = [trace];
      const shapes = [];
      const annotations = [];

      if (avgCount > 0 && labels.length >= 2) {
        shapes.push({
          type: "line",
          xref: "paper",
          x0: 0,
          x1: 1,
          y0: avgCount,
          y1: avgCount,
          line: { color: "rgba(148, 163, 184, 0.72)", width: 1.3, dash: "dot" },
        });
        annotations.push({
          xref: "paper",
          x: 0.99,
          y: avgCount,
          xanchor: "right",
          yanchor: "bottom",
          yshift: 3,
          showarrow: false,
          text: `TB ${formatNumberVi(Math.round(avgCount))}`,
          font: { color: "#64748B", size: 10.5, family: FONT_FAMILY },
          bgcolor: "rgba(255, 255, 255, 0.85)",
          borderpad: 2,
        });
      }

      if (peakIdx >= 0) {
        traces.push({
          x: [labels[peakIdx]],
          y: [counts[peakIdx]],
          type: "scatter",
          mode: "markers",
          showlegend: false,
          hoverinfo: "skip",
          marker: {
            color: "#F97316",
            size: 10,
            line: { color: "#FFFFFF", width: 2.5 },
          },
        });
        annotations.push({
          x: labels[peakIdx],
          y: counts[peakIdx],
          yshift: 17,
          showarrow: false,
          text: `<b>${formatNumberVi(counts[peakIdx])}</b>`,
          font: { color: "#C2410C", size: 11, family: FONT_FAMILY },
          bgcolor: "#FFF7ED",
          bordercolor: "rgba(249, 115, 22, 0.32)",
          borderpad: 3.5,
        });
      }

      const layout = {
        autosize: true,
        separators: ",.",
        margin: { t: 24, r: 16, b: 34, l: 48 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11.5 },
        xaxis: {
          showgrid: false,
          zeroline: false,
          tickangle: 0,
          nticks: 7,
          showspikes: true,
          spikemode: "across",
          spikesnap: "cursor",
          spikethickness: 1,
          spikedash: "dash",
          spikecolor: "#CBD5E1",
          automargin: true,
        },
        yaxis: {
          range: [0, maxCount * 1.2],
          gridcolor: "rgba(15, 23, 42, 0.05)",
          zeroline: false,
          tickformat: ",.0f",
          automargin: true,
        },
        shapes,
        annotations,
        hovermode: "x",
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, traces, layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderCumulativeCurveChart(containerId, curve, windowDays, windowCoverage) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const points = curve || [];
    if (!points.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Chưa đủ dữ liệu tái mua để vẽ đường cong tích lũy.</div>`;
      return;
    }

    renderAfterLayout(el, () => {
      const xDays = points.map((p) => p.days);
      const yPct = points.map((p) => p.pct);
      const customCounts = points.map((p) => [formatNumberVi(p.count), p.days]);

      const maxX = Math.max(...xDays);
      // Ẩn nhãn 14d trên trục X để không dính chữ với 7d và 30d (vẫn giữ điểm 14d trên đường cong và tooltip)
      const cleanTicks = xDays.filter((d) => d !== 14);

      const curveTrace = {
        x: xDays,
        y: yPct,
        customdata: customCounts,
        type: "scatter",
        mode: "lines+markers",
        name: "Tỷ lệ tích lũy (%)",
        line: { color: "#4F46E5", width: 2.6, shape: "spline", smoothing: 0.5 },
        marker: { color: "#4F46E5", size: 5.5, line: { color: "#FFFFFF", width: 1.6 } },
        fill: "tozeroy",
        fillcolor: "rgba(79, 70, 229, 0.095)",
        hovertemplate: "<b>Mốc ≤ %{customdata[1]} ngày</b><br>Tích lũy: <b>%{y:.2f}%</b> (%{customdata[0]} khách)<extra></extra>",
      };

      const markerTrace = {
        x: [windowDays],
        y: [windowCoverage],
        type: "scatter",
        mode: "markers",
        showlegend: false,
        marker: {
          color: "#0F172A",
          size: 9,
          line: { color: "#FFFFFF", width: 2.5 },
        },
        hovertemplate: `<b>Mốc ${windowDays} ngày</b><br>Bao phủ <b>${Number(windowCoverage).toFixed(2)}%</b><extra></extra>`,
      };

      const layout = {
        autosize: true,
        margin: { t: 22, r: 24, b: 40, l: 42 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        showlegend: false,
        xaxis: {
          title: { text: "Số ngày kể từ đơn đầu tiên", font: { size: 11.5, color: "#94A3B8" } },
          range: [-10, maxX + 18],
          tickvals: cleanTicks,
          ticktext: cleanTicks.map((d) => `${d}d`),
          showgrid: false,
          zeroline: false,
          showspikes: true,
          spikemode: "across",
          spikesnap: "cursor",
          spikethickness: 1,
          spikedash: "dash",
          spikecolor: "#CBD5E1",
          automargin: true,
        },
        yaxis: {
          range: [0, 112],
          ticksuffix: "%",
          gridcolor: "rgba(15, 23, 42, 0.05)",
          zeroline: false,
          automargin: true,
        },
        shapes: [
          {
            type: "line",
            x0: 0,
            x1: maxX + 12,
            y0: 80,
            y1: 80,
            line: { color: "rgba(225, 29, 72, 0.55)", width: 1.4, dash: "dash" },
          },
          {
            type: "line",
            x0: windowDays,
            x1: windowDays,
            y0: 0,
            y1: windowCoverage,
            line: { color: "rgba(79, 70, 229, 0.45)", width: 1.2, dash: "dot" },
          },
        ],
        annotations: [
          {
            x: Math.max(windowDays + 40, maxX - 18),
            y: 76,
            xanchor: "right",
            yanchor: "top",
            text: "Ngưỡng 80%",
            showarrow: false,
            font: { color: "#E11D48", size: 10.5, family: FONT_FAMILY },
          },
          {
            x: windowDays,
            y: windowCoverage,
            ax: 0,
            ay: -24,
            showarrow: true,
            arrowcolor: "#0F172A",
            arrowhead: 0,
            bgcolor: "#EEF2FF",
            bordercolor: "rgba(79, 70, 229, 0.3)",
            borderpad: 4,
            text: `<b>${windowDays}d · ${Number(windowCoverage).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</b>`,
            font: { color: "#4338CA", size: 11, family: FONT_FAMILY },
          },
        ],
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [curveTrace, markerTrace], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderElbowSilhouetteChart(containerId, curve, optimalK) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const pts = curve || [];
    if (!pts.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Chưa có dữ liệu khảo sát cụm K-Means.</div>`;
      return;
    }

    renderAfterLayout(el, () => {
      const narrow = isNarrowContainer(el);
      const ks = pts.map((p) => p.k);
      const wcss = pts.map((p) => p.wcss);
      const sils = pts.map((p) => p.silhouette);
      const optPoint = pts.find((p) => p.is_optimal) || pts[0];

      const traceWcss = {
        x: ks,
        y: wcss,
        name: narrow ? "WCSS" : "WCSS (Phân tán nội cụm)",
        type: "scatter",
        mode: "lines+markers",
        yaxis: "y",
        line: { color: "#0F172A", width: 2.2, shape: "spline", smoothing: 0.25 },
        marker: { color: "#0F172A", size: 6, line: { color: "#FFFFFF", width: 1.5 } },
        hovertemplate: "<b>k = %{x}</b><br>WCSS: %{y:,.1f}<extra></extra>",
      };

      const traceSil = {
        x: ks,
        y: sils,
        name: narrow ? "Silhouette" : "Silhouette (Độ tách biệt)",
        type: "scatter",
        mode: "lines+markers",
        yaxis: "y2",
        line: { color: "#4F46E5", width: 2.5, shape: "spline", smoothing: 0.25 },
        marker: { color: "#4F46E5", size: 6.5, symbol: "circle", line: { color: "#FFFFFF", width: 1.5 } },
        hovertemplate: "<b>k = %{x}</b><br>Silhouette: %{y:.4f}<extra></extra>",
      };

      const layout = {
        autosize: true,
        margin: narrow ? { t: 52, r: 46, b: 44, l: 52 } : { t: 52, r: 54, b: 46, l: 60 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: narrow ? 10.5 : 11 },
        legend: {
          orientation: "h",
          x: 0,
          y: 1.04,
          yanchor: "bottom",
          font: { size: narrow ? 10.5 : 11, color: "#475569" },
        },
        xaxis: {
          title: { text: "Số cụm (k)", font: { size: 11, color: "#94A3B8" }, standoff: 8 },
          tickvals: ks,
          ticktext: ks.map((k) => `k=${k}`),
          showgrid: false,
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          title: { text: "WCSS", font: { size: 11, color: "#0F172A" }, standoff: 8 },
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          tickformat: ",",
          automargin: false,
        },
        yaxis2: {
          title: { text: "Silhouette", font: { size: 11, color: "#4F46E5" }, standoff: 8 },
          overlaying: "y",
          side: "right",
          showgrid: false,
          zeroline: false,
          tickformat: ".2f",
          automargin: false,
        },
        shapes: [
          {
            type: "line",
            x0: optimalK,
            x1: optimalK,
            y0: 0,
            y1: 1,
            yref: "paper",
            line: { color: "rgba(225, 29, 72, 0.55)", width: 1.4, dash: "dash" },
          },
        ],
        annotations: [
          {
            x: optimalK,
            y: optPoint.silhouette,
            yref: "y2",
            ax: 0,
            ay: -28,
            showarrow: true,
            arrowcolor: "#4F46E5",
            arrowhead: 0,
            bgcolor: "#EEF2FF",
            bordercolor: "rgba(79, 70, 229, 0.3)",
            borderpad: 4,
            text: `<b>Chọn k=${optimalK} (${Number(optPoint.silhouette).toLocaleString("vi-VN", { minimumFractionDigits: 4, maximumFractionDigits: 4 })})</b>`,
            font: { color: "#4338CA", size: 10.5, family: FONT_FAMILY },
          },
        ],
        hovermode: "x unified",
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [traceWcss, traceSil], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderCalinskiHarabaszChart(containerId, elbowCurve, optimalK) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const pts = elbowCurve || [];
    if (!pts.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Chưa có dữ liệu Calinski–Harabasz.</div>`;
      return;
    }

    renderAfterLayout(el, () => {
      const ks = pts.map((p) => p.k);
      const chs = pts.map((p) => Number(p.calinski_harabasz || 0));
      const maxCh = Math.max(...chs, 1);
      const optPoint = pts.find((p) => p.k === optimalK) || pts[0];

      const traceCh = {
        x: ks,
        y: chs,
        name: "Calinski–Harabasz (Càng cao càng tốt)",
        type: "bar",
        marker: {
          color: ks.map((k) => (k === optimalK ? "#4F46E5" : "#CBD5E1")),
          line: { width: 0 },
        },
        text: chs.map((v) => formatNumberVi(Math.round(v))),
        textposition: "outside",
        cliponaxis: false,
        textfont: { size: 10.5, color: "#334155", family: FONT_FAMILY },
        customdata: pts.map((p) => [Number(p.silhouette || 0), Number(p.dbi || 0)]),
        hovertemplate:
          "<b>k = %{x} cụm</b><br>Calinski–Harabasz: %{y:,.1f}<br>Silhouette: %{customdata[0]:.4f}<br>Davies–Bouldin: %{customdata[1]:.4f}<extra></extra>",
      };

      const layout = {
        autosize: true,
        margin: { t: 44, r: 16, b: 40, l: 56 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        xaxis: {
          title: { text: "Số cụm (k)", font: { size: 11, color: "#94A3B8" } },
          tickvals: ks,
          ticktext: ks.map((k) => `k=${k}`),
          showgrid: false,
          zeroline: false,
          automargin: true,
        },
        yaxis: {
          title: { text: "Calinski–Harabasz", font: { size: 11, color: "#4F46E5" } },
          range: [0, maxCh * 1.28],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          tickformat: ",",
          automargin: true,
        },
        annotations: [
          {
            x: optimalK,
            y: Number(optPoint.calinski_harabasz || 0),
            ay: -28,
            ax: 0,
            showarrow: true,
            arrowcolor: "#4F46E5",
            arrowhead: 0,
            bgcolor: "#EEF2FF",
            bordercolor: "rgba(79, 70, 229, 0.3)",
            borderpad: 4,
            text: `<b>Cực đại vùng k≥3: k=${optimalK}</b>`,
            font: { color: "#4338CA", size: 10.5, family: FONT_FAMILY },
          },
        ],
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [traceCh], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderRfmScatterChart(containerId, scatterPoints, currency = "BRL") {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const pts = scatterPoints || [];
    if (!pts.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Chưa có mẫu phân bố RFM.</div>`;
      return;
    }

    renderAfterLayout(el, () => {
      const styleMap = {
        Champions: { color: "#D97706", size: 7.5, symbol: "diamond", lineW: 1, order: 4 },
        "Potential Loyalists": { color: "#4F46E5", size: 5.5, symbol: "circle", lineW: 0, order: 2 },
        "Recent Low-Spenders": { color: "#0D9488", size: 5.5, symbol: "circle", lineW: 0, order: 1 },
        "Hibernating / Lost": { color: "#E11D48", size: 5.5, symbol: "circle", lineW: 0, order: 3 },
      };

      const grouped = {};
      pts.forEach((p) => {
        const key = p.short_name || p.segment_name;
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(p);
      });

      const traces = Object.keys(grouped)
        .sort((a, b) => (styleMap[a]?.order || 0) - (styleMap[b]?.order || 0))
        .map((key) => {
          const list = grouped[key];
          const st = styleMap[key] || { color: "#6366F1", size: 6, symbol: "circle", lineW: 0 };
          return {
            name: key === "Champions" ? "Champions (F >= 2)" : key,
            x: list.map((d) => d.recency),
            y: list.map((d) => Math.max(d.monetary, 1)),
            customdata: list.map((d) => [d.customer_unique_id, d.frequency, d.monetary]),
            type: "scatter",
            mode: "markers",
            marker: {
              color: st.color,
              size: st.size,
              symbol: st.symbol,
              opacity: key === "Champions" ? 0.9 : 0.62,
              line: st.lineW ? { color: "#78350F", width: st.lineW } : undefined,
            },
            hovertemplate:
              `<b>%{customdata[0]}</b><br>Cụm: ${key}<br>Recency: %{x:.1f} ngày<br>` +
              `Frequency: %{customdata[1]} đơn<br>Monetary: %{customdata[2]:,.1f} ${currency}<extra></extra>`,
          };
        });

      const layout = {
        autosize: true,
        margin: { t: 52, r: 18, b: 46, l: 60 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        legend: {
          orientation: "h",
          x: 0,
          y: 1.04,
          yanchor: "bottom",
          font: { size: 10.5, color: "#475569" },
        },
        xaxis: {
          title: { text: "Recency (Số ngày từ lần mua cuối)", font: { size: 11, color: "#94A3B8" }, standoff: 8 },
          gridcolor: "rgba(15, 23, 42, 0.05)",
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          title: { text: `Monetary (${currency}, thang Log)`, font: { size: 11, color: "#94A3B8" }, standoff: 8 },
          type: "log",
          gridcolor: "rgba(15, 23, 42, 0.05)",
          automargin: false,
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, traces, layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderRfmProfileCompareChart(containerId, segments, currency = "BRL") {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const segs = segments || [];
    if (!segs.length) return;

    renderAfterLayout(el, () => {
      const maxR = Math.max(...segs.map((s) => s.recency_mean || 0), 1);
      const maxF = Math.max(...segs.map((s) => s.frequency_mean || 0), 1);
      const maxM = Math.max(...segs.map((s) => s.monetary_mean || 0), 1);

      const names = segs.map((s) => s.short_name);
      // Đảo chiều Recency thành "Độ tươi mới (Mua gần đây)" để cả 3 chiều cùng hướng: Càng cao càng tích cực
      const traceR = {
        x: names,
        y: segs.map((s) => Math.max(5, Math.round((1 - (s.recency_mean || 0) / (maxR * 1.05)) * 100))),
        customdata: segs.map((s) => `${s.recency_mean} ngày`),
        name: "Độ tươi mới (Mua gần đây)",
        type: "bar",
        marker: { color: "#0D9488" },
        hovertemplate: "<b>%{x}</b><br>Độ tươi mới: %{y}/100<br>(Recency TB gốc: %{customdata} — càng nhỏ càng tốt)<extra></extra>",
      };
      const traceF = {
        x: names,
        y: segs.map((s) => Math.round((s.frequency_mean * 100) / maxF)),
        customdata: segs.map((s) => `${s.frequency_mean} đơn`),
        name: "Tần suất (Frequency)",
        type: "bar",
        marker: { color: "#D97706" },
        hovertemplate: "<b>%{x}</b><br>Frequency TB: %{customdata} (%{y}% mức cao nhất)<extra></extra>",
      };
      const traceM = {
        x: names,
        y: segs.map((s) => Math.round((s.monetary_mean * 100) / maxM)),
        customdata: segs.map((s) => `${Number(s.monetary_mean).toLocaleString("vi-VN")} ${currency}`),
        name: "Chi tiêu (Monetary)",
        type: "bar",
        marker: { color: "#4F46E5" },
        hovertemplate: "<b>%{x}</b><br>Monetary TB: %{customdata} (%{y}% mức cao nhất)<extra></extra>",
      };

      const layout = {
        autosize: true,
        barmode: "group",
        margin: { t: 52, r: 18, b: 46, l: 54 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        legend: {
          orientation: "h",
          x: 0,
          y: 1.04,
          yanchor: "bottom",
          font: { size: 11, color: "#475569" },
        },
        xaxis: { showgrid: false, zeroline: false, automargin: false },
        yaxis: {
          title: { text: "Điểm tích cực (0 – 100)", font: { size: 10.5, color: "#94A3B8" }, standoff: 8 },
          range: [0, 112],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [traceR, traceF, traceM], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderShapWaterfallChart(containerId, steps, baseLogOdds, outLogOdds, probPct) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const rows = steps || [];
    if (!rows.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Chưa có dữ liệu Waterfall SHAP.</div>`;
      return;
    }

    renderAfterLayout(el, () => {
      const narrow = isNarrowContainer(el);
      const yLabels = rows.map((r) => (narrow ? truncateAxisLabel(r.label_axis, 20) : r.label_axis));
      const xVals = rows.map((r) => r.shap_val);
      const baseVals = rows.map((r) => r.start_log_odds);
      // Quy ước màu chuẩn thư viện SHAP (Lundberg & Lee, 2017): Đỏ = đẩy tăng (+), Indigo = đẩy giảm (-)
      const colors = rows.map((r) => (r.shap_val >= 0 ? "#E11D48" : "#4F46E5"));
      const txtLabels = rows.map((r) => `${r.shap_val >= 0 ? "+" : ""}${Number(r.shap_val).toLocaleString("vi-VN", { minimumFractionDigits: narrow ? 2 : 3, maximumFractionDigits: narrow ? 2 : 3 })}`);

      const allEnds = [baseLogOdds, outLogOdds, ...rows.map((r) => r.start_log_odds), ...rows.map((r) => r.end_log_odds)];
      const minX = Math.min(...allEnds);
      const maxX = Math.max(...allEnds);
      const pad = Math.max(0.24, (maxX - minX) * (narrow ? 0.34 : 0.26));

      const trace = {
        type: "bar",
        orientation: "h",
        y: yLabels,
        x: xVals,
        base: baseVals,
        marker: { color: colors, line: { width: 0 } },
        text: narrow ? rows.map(() => "") : txtLabels,
        textposition: narrow ? "none" : "outside",
        cliponaxis: false,
        textfont: { size: 10.5, color: "#334155", family: FONT_FAMILY },
        customdata: rows.map((r) => [r.label_vi, r.display_value, r.start_log_odds, r.end_log_odds]),
        hovertemplate:
          "<b>%{customdata[0]}</b> (%{customdata[1]})<br>SHAP: %{x:+.4f} log-odds<br>" +
          "Từ %{customdata[2]:.4f} → %{customdata[3]:.4f}<extra></extra>",
      };

      const layout = {
        autosize: true,
        margin: narrow ? { t: 38, r: 18, b: 42, l: 118 } : { t: 40, r: 44, b: 44, l: 185 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#475569", size: narrow ? 10 : 11 },
        xaxis: {
          title: { text: narrow ? "SHAP (Log-odds)" : "Đóng góp SHAP (Log-odds)", font: { size: 11, color: "#94A3B8" }, standoff: 8 },
          range: [minX - pad, maxX + pad],
          nticks: narrow ? 4 : 6,
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          showgrid: false,
          automargin: false,
        },
        shapes: [
          {
            type: "line",
            x0: baseLogOdds,
            x1: baseLogOdds,
            y0: -0.5,
            y1: rows.length - 0.5,
            line: { color: "#94A3B8", width: 1.4, dash: "dot" },
          },
          {
            type: "line",
            x0: outLogOdds,
            x1: outLogOdds,
            y0: -0.5,
            y1: rows.length - 0.5,
            line: { color: "#0F172A", width: 1.6, dash: "dash" },
          },
        ],
        annotations: [
          {
            x: baseLogOdds,
            y: -0.46,
            yanchor: "top",
            text: `E[f(x)]=${Number(baseLogOdds).toFixed(3)}`,
            showarrow: false,
            font: { size: 10, color: "#64748B", family: FONT_FAMILY },
          },
          {
            x: outLogOdds,
            y: rows.length - 0.36,
            xanchor: narrow ? "right" : "center",
            yanchor: "bottom",
            text: narrow
              ? `<b>f(x)=${Number(outLogOdds).toFixed(2)}</b>`
              : `<b>f(x)=${Number(outLogOdds).toFixed(3)} · Điểm ${Number(probPct).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</b>`,
            showarrow: false,
            bgcolor: outLogOdds >= baseLogOdds ? "#FFF1F2" : "#EEF2FF",
            bordercolor: outLogOdds >= baseLogOdds ? "rgba(225, 29, 72, 0.28)" : "rgba(79, 70, 229, 0.28)",
            borderpad: 4,
            font: { size: narrow ? 10 : 10.5, color: outLogOdds >= baseLogOdds ? "#BE123C" : "#4338CA", family: FONT_FAMILY },
          },
        ],
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [trace], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderShapGlobalBarChart(containerId, items) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const list = [...(items || [])].reverse();
    if (!list.length) return;

    renderAfterLayout(el, () => {
      const narrow = isNarrowContainer(el);
      const yLabels = list.map((r) => (narrow ? truncateAxisLabel(r.short_vi || r.label_vi, 16) : r.label_vi));
      const xPct = list.map((r) => r.share_pct);
      const maxX = Math.max(...xPct, 1);

      // Nhấn màu Indigo cho Top 3 đặc trưng dẫn đầu, các biến còn lại dùng màu xám trung tính
      const nTotal = list.length;
      const barColors = list.map((_, idx) => {
        if (idx >= nTotal - 3) return "#4F46E5";
        if (idx >= nTotal - 6) return "#94A3B8";
        return "#CBD5E1";
      });

      const trace = {
        type: "bar",
        orientation: "h",
        y: yLabels,
        x: xPct,
        marker: { color: barColors },
        text: xPct.map((v) => `${Number(v).toLocaleString("vi-VN", { minimumFractionDigits: narrow ? 1 : 2, maximumFractionDigits: narrow ? 1 : 2 })}%`),
        textposition: "outside",
        cliponaxis: false,
        textfont: { size: narrow ? 10 : 10.5, color: "#334155", family: FONT_FAMILY },
        customdata: list.map((r) => [r.label_vi, r.mean_abs_shap]),
        hovertemplate: "<b>%{customdata[0]}</b><br>Tỷ trọng SHAP: %{x:.2f}%<br>Mean |SHAP|: %{customdata[1]:.4f}<extra></extra>",
      };

      const layout = {
        autosize: true,
        margin: narrow ? { t: 12, r: 44, b: 40, l: 118 } : { t: 12, r: 52, b: 42, l: 170 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#475569", size: narrow ? 10 : 11 },
        xaxis: {
          title: { text: narrow ? "Tỷ trọng SHAP (%)" : "Tỷ trọng đóng góp (% tổng |SHAP|)", font: { size: 11, color: "#94A3B8" }, standoff: 8 },
          range: [0, maxX * (narrow ? 1.34 : 1.24)],
          ticksuffix: "%",
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          showgrid: false,
          automargin: false,
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [trace], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderShapBeeswarmChart(containerId, series) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const groups = series || [];
    if (!groups.length) return;

    renderAfterLayout(el, () => {
      const narrow = isNarrowContainer(el);
      const allX = [];
      const allY = [];
      const allC = [];
      const allText = [];

      groups.forEach((g) => {
        const displayName = g.label_vi || g.feature;
        for (let i = 0; i < g.shap_vals.length; i += 1) {
          allX.push(g.shap_vals[i]);
          allY.push(g.y_vals[i]);
          allC.push(g.color_norm[i]);
          allText.push(`<b>${displayName}</b> (${g.feature})<br>Giá trị: ${g.raw_texts[i]}<br>SHAP: ${g.shap_vals[i] >= 0 ? "+" : ""}${g.shap_vals[i].toFixed(4)}`);
        }
      });

      const tickVals = groups.map((g) => g.y_base);
      const tickTexts = groups.map((g) => (narrow ? truncateAxisLabel(g.short_vi || g.feature, 15) : g.short_vi || g.feature));

      const trace = {
        type: "scatter",
        mode: "markers",
        x: allX,
        y: allY,
        text: allText,
        hoverinfo: "text",
        marker: {
          size: narrow ? 3.8 : 4.6,
          opacity: 0.74,
          color: allC,
          colorscale: [
            [0.0, "#4F46E5"],
            [0.5, "#CBD5E1"],
            [1.0, "#E11D48"],
          ],
          colorbar: {
            title: { text: "Thấp → Cao", side: "right", font: { size: narrow ? 9.5 : 10.5, color: "#64748B" } },
            thickness: narrow ? 8 : 9,
            len: 0.65,
            tickvals: [0.05, 0.95],
            ticktext: ["Thấp", "Cao"],
            tickfont: { size: narrow ? 9.5 : 10, color: "#64748B" },
          },
        },
      };

      const layout = {
        autosize: true,
        margin: narrow ? { t: 12, r: 16, b: 40, l: 100 } : { t: 12, r: 24, b: 42, l: 128 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#475569", size: narrow ? 10 : 11 },
        xaxis: {
          title: { text: narrow ? "Tác động SHAP" : "Tác động SHAP lên Log-odds (Âm: giảm · Dương: tăng)", font: { size: 11, color: "#94A3B8" }, standoff: 8 },
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: true,
          zerolinecolor: "#475569",
          zerolinewidth: 1.3,
          automargin: false,
        },
        yaxis: {
          tickvals: tickVals,
          ticktext: tickTexts,
          showgrid: false,
          automargin: false,
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [trace], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderRocCurvesChart(containerId, curvesData) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const list = curvesData || [];
    if (!list.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-500">Chưa có dữ liệu đường cong ROC.</div>`;
      return;
    }

    const DASH_MAP = {
      "XGBoost": "solid",
      "Logistic Regression": "dash",
      "Neural Network (MLP)": "dot",
      "Random Forest": "dashdot",
    };

    const COLOR_MAP = {
      "XGBoost": "#EA580C",
      "Logistic Regression": "#4F46E5",
      "Neural Network (MLP)": "#7C3AED",
      "Random Forest": "#0D9488",
    };

    renderAfterLayout(el, () => {
      const traces = list.map((c) => {
        const pts = c.points || [];
        return {
          type: "scatter",
          mode: "lines",
          name: `${c.model_name} (${Number(c.auc || 0).toLocaleString("vi-VN", { minimumFractionDigits: 4, maximumFractionDigits: 4 })})`,
          x: pts.map((p) => p.fpr),
          y: pts.map((p) => p.tpr),
          line: {
            color: COLOR_MAP[c.model_name] || c.color || "#4F46E5",
            width: c.model_name === "XGBoost" || c.model_name === "Neural Network (MLP)" ? 2.6 : 2.0,
            dash: DASH_MAP[c.model_name] || "solid",
          },
          hovertemplate: `<b>${c.model_name}</b><br>FPR (Báo nhầm): %{x:.3f}<br>Recall (Bắt đúng): %{y:.3f}<extra></extra>`,
        };
      });

      traces.push({
        type: "scatter",
        mode: "lines",
        name: "Ngẫu nhiên (0,5000)",
        x: [0, 1],
        y: [0, 1],
        line: { color: "#CBD5E1", width: 1.4, dash: "dash" },
        hoverinfo: "skip",
      });

      const layout = {
        autosize: true,
        margin: { t: 12, r: 16, b: 108, l: 54 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        xaxis: {
          title: { text: "Tỷ lệ báo nhầm (FPR)", standoff: 8, font: { size: 11, color: "#94A3B8" } },
          range: [0, 1.01],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          title: { text: "Tỷ lệ bắt đúng (TPR / Recall)", standoff: 8, font: { size: 11, color: "#94A3B8" } },
          range: [0, 1.02],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        legend: {
          orientation: "h",
          x: 0,
          y: -0.22,
          xanchor: "left",
          yanchor: "top",
          bgcolor: "rgba(255,255,255,0)",
          borderwidth: 0,
          font: { size: 10.5, color: "#475569" },
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, traces, layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderPrCurvesChart(containerId, prCurvesData, baselinePosRate) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const list = prCurvesData || [];
    if (!list.length) {
      el.innerHTML = `<div class="h-full flex items-center justify-center text-sm text-slate-600">Chưa có dữ liệu đường cong Precision-Recall.</div>`;
      return;
    }

    const DASH_MAP = {
      "XGBoost": "solid",
      "Logistic Regression": "dash",
      "Neural Network (MLP)": "dot",
      "Random Forest": "dashdot",
    };

    const COLOR_MAP = {
      "XGBoost": "#EA580C",
      "Logistic Regression": "#4F46E5",
      "Neural Network (MLP)": "#7C3AED",
      "Random Forest": "#0D9488",
    };

    renderAfterLayout(el, () => {
      const baseRate = Number(baselinePosRate || 0.0114);
      let maxPrec = Math.max(baseRate * 4, 0.08);
      const traces = list.map((c) => {
        const pts = (c.points || []).filter((p) => Number(p.recall) > 0.005);
        pts.forEach((p) => {
          if (Number(p.precision) > maxPrec && Number(p.recall) >= 0.02) {
            maxPrec = Math.min(0.45, Number(p.precision));
          }
        });
        return {
          type: "scatter",
          mode: "lines",
          name: `${c.model_name} (${Number(c.pr_auc || 0).toLocaleString("vi-VN", { minimumFractionDigits: 4, maximumFractionDigits: 4 })})`,
          x: pts.map((p) => p.recall),
          y: pts.map((p) => p.precision),
          line: {
            color: COLOR_MAP[c.model_name] || c.color || "#4F46E5",
            width: c.model_name === "XGBoost" ? 2.8 : 2.0,
            dash: DASH_MAP[c.model_name] || "solid",
          },
          hovertemplate: `<b>${c.model_name}</b><br>Recall (Độ phủ): %{x:.3f}<br>Precision (Độ chuẩn): %{y:.4f}<extra></extra>`,
        };
      });

      traces.push({
        type: "scatter",
        mode: "lines",
        name: `Nền thực tế (${(baseRate * 100).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%)`,
        x: [0, 1],
        y: [baseRate, baseRate],
        line: { color: "#94A3B8", width: 1.4, dash: "dash" },
        hoverinfo: "skip",
      });

      const layout = {
        autosize: true,
        margin: { t: 12, r: 16, b: 108, l: 58 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        xaxis: {
          title: { text: "Độ phủ bắt đúng (Recall)", standoff: 8, font: { size: 11, color: "#94A3B8" } },
          range: [0, 1.01],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          title: { text: "Độ chính xác (Precision)", standoff: 8, font: { size: 11, color: "#94A3B8" } },
          range: [0, Math.min(1.0, maxPrec * 1.18)],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        legend: {
          orientation: "h",
          x: 0,
          y: -0.22,
          xanchor: "left",
          yanchor: "top",
          bgcolor: "rgba(255,255,255,0)",
          borderwidth: 0,
          font: { size: 10.5, color: "#475569" },
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, traces, layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  function renderSmoteComparisonChart(containerId, smoteSummary) {
    const el = document.getElementById(containerId);
    if (!el || typeof Plotly === "undefined") return;

    const bef = smoteSummary?.before;
    const aft = smoteSummary?.after;
    if (!bef || !aft) return;

    renderAfterLayout(el, () => {
      const stages = ["Trước SMOTE (Train gốc)", "Sau SMOTE (Train cho MLP)"];
      const negVals = [Number(bef.neg || 0), Number(aft.neg || 0)];
      const posVals = [Number(bef.pos || 0), Number(aft.pos || 0)];
      const maxVal = Math.max(...negVals, ...posVals, 10);

      const traceNeg = {
        type: "bar",
        name: "Nhãn 0 (Không mua)",
        x: stages,
        y: negVals,
        marker: { color: "#CBD5E1", line: { width: 0 } },
        text: [
          `${formatNumberVi(bef.neg)} (${String(bef.neg_pct).replace(".", ",")}%)`,
          `${formatNumberVi(aft.neg)} (${String(aft.neg_pct).replace(".", ",")}%)`,
        ],
        textposition: "outside",
        cliponaxis: false,
        textfont: { size: 10.5, color: "#475569", family: FONT_FAMILY },
        hovertemplate: "<b>%{x}</b><br>Nhãn 0: %{y:,.0f} mẫu<extra></extra>",
      };

      const tracePos = {
        type: "bar",
        name: "Nhãn 1 (Mua lại)",
        x: stages,
        y: posVals,
        marker: { color: smoteSummary.smote_applied ? ["#EA580C", "#4F46E5"] : ["#EA580C", "#EA580C"] },
        text: [
          `${formatNumberVi(bef.pos)} (${String(bef.pos_pct).replace(".", ",")}%)`,
          `${formatNumberVi(aft.pos)} (${String(aft.pos_pct).replace(".", ",")}%)`,
        ],
        textposition: "outside",
        cliponaxis: false,
        textfont: { size: 10.5, color: "#0F172A", family: FONT_FAMILY },
        hovertemplate: "<b>%{x}</b><br>Nhãn 1: %{y:,.0f} mẫu<extra></extra>",
      };

      const layout = {
        autosize: true,
        barmode: "group",
        bargap: 0.3,
        bargroupgap: 0.14,
        margin: { t: 48, r: 16, b: 42, l: 54 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: FONT_FAMILY, color: "#64748B", size: 11 },
        xaxis: {
          showgrid: false,
          zeroline: false,
          automargin: false,
        },
        yaxis: {
          title: { text: "Số lượng mẫu Train", standoff: 8, font: { size: 11, color: "#94A3B8" } },
          range: [0, maxVal * 1.28],
          gridcolor: "rgba(15, 23, 42, 0.055)",
          zeroline: false,
          automargin: false,
        },
        legend: {
          orientation: "h",
          x: 0.5,
          y: 1.04,
          xanchor: "center",
          yanchor: "bottom",
          font: { size: 11, color: "#475569" },
        },
        hoverlabel: {
          bgcolor: "#FFFFFF",
          bordercolor: "#CBD5E1",
          font: { color: "#0F172A", size: 12, family: FONT_FAMILY },
        },
      };

      Plotly.newPlot(el, [traceNeg, tracePos], layout, {
        responsive: true,
        displayModeBar: false,
      });
    });
  }

  return {
    renderOrderTrendChart,
    renderCumulativeCurveChart,
    renderElbowSilhouetteChart,
    renderCalinskiHarabaszChart,
    renderRfmScatterChart,
    renderRfmProfileCompareChart,
    renderShapWaterfallChart,
    renderShapGlobalBarChart,
    renderShapBeeswarmChart,
    renderRocCurvesChart,
    renderPrCurvesChart,
    renderSmoteComparisonChart,
  };
})();
