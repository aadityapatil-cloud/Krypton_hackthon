(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const tooltipEl = document.getElementById("chart-tooltip");
  let benchmarkData = null;
  let inferenceScale = "log";

  const fmtPct = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : `${(v * 100).toFixed(2)}%`);
  const fmtInt = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : Math.round(v).toLocaleString("en-US"));
  const fmtSec = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : `${Number(v).toFixed(4)} s`);
  const fmtMs = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : `${Number(v).toFixed(2)} ms/doc`);

  function svgEl(tag, attrs = {}, text = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    if (text !== null) el.textContent = text;
    return el;
  }

  function showTooltip(evt, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.hidden = false;
    const pad = 12;
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    const rect = tooltipEl.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 8) x = evt.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 8) y = evt.clientY - rect.height - pad;
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function hideTooltip() {
    tooltipEl.hidden = true;
  }

  function attachTip(el, html) {
    el.style.cursor = "pointer";
    el.addEventListener("mouseenter", (e) => showTooltip(e, html));
    el.addEventListener("mousemove", (e) => showTooltip(e, html));
    el.addEventListener("mouseleave", hideTooltip);
  }

  // Tab navigation
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.tab;
      document.getElementById("view-dashboard").hidden = target !== "dashboard";
      document.getElementById("view-playground").hidden = target !== "playground";
    });
  });

  // Scale toggle for Chart 4
  document.getElementById("btn-scale-log").addEventListener("click", () => {
    inferenceScale = "log";
    document.getElementById("btn-scale-log").classList.add("active");
    document.getElementById("btn-scale-linear").classList.remove("active");
    if (benchmarkData) renderInferenceChart(benchmarkData);
  });
  document.getElementById("btn-scale-linear").addEventListener("click", () => {
    inferenceScale = "linear";
    document.getElementById("btn-scale-linear").classList.add("active");
    document.getElementById("btn-scale-log").classList.remove("active");
    if (benchmarkData) renderInferenceChart(benchmarkData);
  });

  async function init() {
    try {
      const [healthRes, benchRes] = await Promise.all([
        fetch("/api/health"),
        fetch("/api/benchmark"),
      ]);

      if (healthRes.ok) {
        const health = await healthRes.json();
        const readyCount = Object.values(health.models_ready || {}).filter(Boolean).length;
        document.getElementById("health-pill").textContent = `API Online · ${readyCount} Active Detectors`;
      }

      if (!benchRes.ok) {
        throw new Error(`Failed to load /api/benchmark (${benchRes.status})`);
      }

      benchmarkData = await benchRes.json();
      renderDashboard(benchmarkData);
    } catch (err) {
      document.getElementById("health-pill").textContent = "Error loading metrics";
      console.error(err);
    }
  }

  function renderDashboard(data) {
    const models = data.model_comparison || [];
    const activeModels = models.filter((m) => m.status === "OK");
    const notReadyModels = models.filter((m) => m.status !== "OK");

    // Determine best model dynamically by Micro F1
    const best = [...activeModels].sort((a, b) => (b.micro_f1 || 0) - (a.micro_f1 || 0))[0];

    if (best) {
      document.getElementById("kpi-best-model").textContent = best.model;
      document.getElementById("kpi-micro-f1").textContent = fmtPct(best.micro_f1);
      document.getElementById("kpi-macro-f1").textContent = fmtPct(best.macro_f1);
      document.getElementById("kpi-precision").textContent = fmtPct(best.precision);
      document.getElementById("kpi-recall").textContent = fmtPct(best.recall);
    }

    // NOT_READY notice
    if (notReadyModels.length > 0) {
      const notice = document.getElementById("not-ready-notice");
      const nr = notReadyModels[0];
      document.getElementById("not-ready-text").textContent =
        `${nr.model} is marked ${nr.status} — ${nr.error || "Excluded from active detection."}`;
      notice.hidden = false;
    }

    renderMicroF1Chart(activeModels, best ? best.model : null);
    renderPrecisionRecallChart(activeModels, best ? best.model : null);
    renderCrfEntityChart(data.per_entity_metrics || [], best ? best.model : "CRF");
    renderInferenceChart(data);
    renderTpFpFnChart(activeModels, best ? best.model : null);
    renderSummaryTable(data, best ? best.model : null);
    renderEntityMatrixTable(data.per_entity_metrics || [], activeModels, best ? best.model : null);
  }

  // Chart 1: Model-wise Micro F1 Comparison
  function renderMicroF1Chart(activeModels, bestName) {
    const container = document.getElementById("chart-micro-f1");
    container.innerHTML = "";

    const sorted = [...activeModels].sort((a, b) => (b.micro_f1 || 0) - (a.micro_f1 || 0));
    const W = 560;
    const H = 270;
    const pad = { top: 16, right: 76, bottom: 28, left: 86 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Model-wise Micro F1 comparison" });

    // Gridlines 0% to 100%
    [0, 0.25, 0.5, 0.75, 1.0].forEach((tick) => {
      const x = pad.left + tick * plotW;
      svg.appendChild(svgEl("line", { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: "#e2e8f0", "stroke-dasharray": tick === 0 ? "" : "3,3" }));
      svg.appendChild(svgEl("text", { x, y: H - 8, "text-anchor": "middle", fill: "#64748b", "font-size": 11 }, `${(tick * 100).toFixed(0)}%`));
    });

    const rowH = plotH / sorted.length;
    const barH = Math.min(28, rowH * 0.58);

    sorted.forEach((m, idx) => {
      const isBest = m.model === bestName;
      const y = pad.top + idx * rowH + (rowH - barH) / 2;
      const w = (m.micro_f1 || 0) * plotW;
      const color = isBest ? "#059669" : "#3b82f6";

      svg.appendChild(svgEl("text", {
        x: pad.left - 10,
        y: y + barH / 2 + 4,
        "text-anchor": "end",
        fill: isBest ? "#065f46" : "#1e293b",
        "font-size": 12,
        "font-weight": isBest ? 700 : 600,
      }, isBest ? `★ ${m.model}` : m.model));

      const rect = svgEl("rect", {
        x: pad.left,
        y,
        width: Math.max(2, w),
        height: barH,
        rx: 5,
        fill: color,
      });
      attachTip(rect, `<strong>${m.model}</strong><br/>Micro F1: ${fmtPct(m.micro_f1)}<br/>Macro F1: ${fmtPct(m.macro_f1)}<br/>Docs: ${m.documents}`);
      svg.appendChild(rect);

      svg.appendChild(svgEl("text", {
        x: pad.left + w + 8,
        y: y + barH / 2 + 4,
        fill: isBest ? "#065f46" : "#334155",
        "font-size": 12,
        "font-weight": isBest ? 700 : 600,
      }, fmtPct(m.micro_f1)));
    });

    container.appendChild(svg);
  }

  // Chart 2: Precision vs Recall Comparison
  function renderPrecisionRecallChart(activeModels, bestName) {
    const container = document.getElementById("chart-precision-recall");
    container.innerHTML = "";

    const legend = document.createElement("div");
    legend.className = "chart-legend";
    legend.innerHTML = `
      <span class="legend-item"><span class="legend-swatch" style="background:#2563eb"></span>Precision</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#10b981"></span>Recall</span>
    `;
    container.appendChild(legend);

    const order = ["CRF", "Hybrid", "spaCy", "GLiNER", "Regex"];
    const sorted = [...activeModels].sort((a, b) => order.indexOf(a.model) - order.indexOf(b.model));

    const W = 560;
    const H = 250;
    const pad = { top: 20, right: 16, bottom: 34, left: 46 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Precision vs Recall comparison" });

    [0, 0.25, 0.5, 0.75, 1.0].forEach((tick) => {
      const y = pad.top + plotH - tick * plotH;
      svg.appendChild(svgEl("line", { x1: pad.left, y1: y, x2: pad.left + plotW, y2: y, stroke: "#e2e8f0", "stroke-dasharray": tick === 0 ? "" : "3,3" }));
      svg.appendChild(svgEl("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#64748b", "font-size": 10.5 }, `${(tick * 100).toFixed(0)}%`));
    });

    const groupW = plotW / sorted.length;
    const barW = Math.min(26, groupW * 0.28);

    sorted.forEach((m, idx) => {
      const cx = pad.left + idx * groupW + groupW / 2;
      const isBest = m.model === bestName;

      const pH = (m.precision || 0) * plotH;
      const rH = (m.recall || 0) * plotH;

      const pRect = svgEl("rect", {
        x: cx - barW - 2,
        y: pad.top + plotH - pH,
        width: barW,
        height: pH,
        rx: 4,
        fill: "#2563eb",
      });
      attachTip(pRect, `<strong>${m.model}</strong><br/>Precision: ${fmtPct(m.precision)}<br/>TP: ${fmtInt(m.tp)}, FP: ${fmtInt(m.fp)}`);
      svg.appendChild(pRect);

      const rRect = svgEl("rect", {
        x: cx + 2,
        y: pad.top + plotH - rH,
        width: barW,
        height: rH,
        rx: 4,
        fill: "#10b981",
      });
      attachTip(rRect, `<strong>${m.model}</strong><br/>Recall: ${fmtPct(m.recall)}<br/>TP: ${fmtInt(m.tp)}, FN: ${fmtInt(m.fn)}`);
      svg.appendChild(rRect);

      svg.appendChild(svgEl("text", { x: cx - barW / 2 - 2, y: pad.top + plotH - pH - 5, "text-anchor": "middle", fill: "#1e40af", "font-size": 9.5, "font-weight": 600 }, fmtPct(m.precision)));
      svg.appendChild(svgEl("text", { x: cx + barW / 2 + 2, y: pad.top + plotH - rH - 5, "text-anchor": "middle", fill: "#065f46", "font-size": 9.5, "font-weight": 600 }, fmtPct(m.recall)));

      svg.appendChild(svgEl("text", {
        x: cx,
        y: H - 10,
        "text-anchor": "middle",
        fill: isBest ? "#065f46" : "#1e293b",
        "font-size": 11.5,
        "font-weight": isBest ? 700 : 600,
      }, isBest ? `★ ${m.model}` : m.model));
    });

    container.appendChild(svg);
  }

  // Chart 3: CRF Entity-wise F1 Score for all 6 PII categories
  function renderCrfEntityChart(perEntityRows, bestName) {
    const container = document.getElementById("chart-crf-entities");
    container.innerHTML = "";

    const crfRows = perEntityRows.filter((r) => r.model === bestName);
    const W = 560;
    const H = 270;
    const pad = { top: 16, right: 76, bottom: 28, left: 126 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "CRF Entity-wise F1 Score" });

    [0, 0.25, 0.5, 0.75, 1.0].forEach((tick) => {
      const x = pad.left + tick * plotW;
      svg.appendChild(svgEl("line", { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: "#e2e8f0", "stroke-dasharray": tick === 0 ? "" : "3,3" }));
      svg.appendChild(svgEl("text", { x, y: H - 8, "text-anchor": "middle", fill: "#64748b", "font-size": 11 }, `${(tick * 100).toFixed(0)}%`));
    });

    const rowH = plotH / Math.max(1, crfRows.length);
    const barH = Math.min(24, rowH * 0.6);

    crfRows.forEach((row, idx) => {
      const y = pad.top + idx * rowH + (rowH - barH) / 2;
      const w = (row.f1 || 0) * plotW;

      svg.appendChild(svgEl("text", {
        x: pad.left - 10,
        y: y + barH / 2 + 4,
        "text-anchor": "end",
        fill: "#1e293b",
        "font-size": 11,
        "font-weight": 600,
      }, row.entity));

      const rect = svgEl("rect", {
        x: pad.left,
        y,
        width: Math.max(2, w),
        height: barH,
        rx: 5,
        fill: "#0d9488",
      });
      attachTip(rect, `<strong>${row.entity} (${bestName})</strong><br/>F1: ${fmtPct(row.f1)}<br/>Precision: ${fmtPct(row.precision)}<br/>Recall: ${fmtPct(row.recall)}<br/>TP: ${fmtInt(row.tp)} · FP: ${fmtInt(row.fp)} · FN: ${fmtInt(row.fn)}`);
      svg.appendChild(rect);

      svg.appendChild(svgEl("text", {
        x: pad.left + w + 8,
        y: y + barH / 2 + 4,
        fill: "#0f766e",
        "font-size": 11.5,
        "font-weight": 700,
      }, fmtPct(row.f1)));
    });

    container.appendChild(svg);
  }

  // Chart 4: Model Inference Time & Loading Time Comparison
  function renderInferenceChart(data) {
    const container = document.getElementById("chart-inference-time");
    container.innerHTML = "";

    const legend = document.createElement("div");
    legend.className = "chart-legend";
    legend.innerHTML = `
      <span class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>Model Loading Time (load_sec)</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#4f46e5"></span>Inference Time on 666 Docs (total_inference_sec)</span>
    `;
    container.appendChild(legend);

    const rows = (data.inference_benchmark || []).filter((r) => r.status === "OK");
    const W = 560;
    const H = 250;
    const pad = { top: 16, right: 100, bottom: 32, left: 74 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Model loading and inference time comparison" });

    const maxLinear = Math.max(...rows.map((r) => Math.max(r.load_sec || 0, r.total_inference_sec || 0)), 1);
    const mapX = (sec) => {
      if (!sec || sec <= 0) return 0;
      if (inferenceScale === "log") {
        // log10(sec * 100 + 1) mapped cleanly from 0.01s to maxLinear
        const minLog = 0;
        const maxLog = Math.log10(maxLinear * 100 + 1);
        return (Math.log10(sec * 100 + 1) - minLog) / (maxLog - minLog) * plotW;
      }
      return (sec / maxLinear) * plotW;
    };

    const ticks = inferenceScale === "log" ? [0.01, 0.1, 1, 10, 100, 1000] : [0, maxLinear * 0.25, maxLinear * 0.5, maxLinear * 0.75, maxLinear];
    ticks.forEach((t) => {
      if (t > maxLinear * 1.05 && inferenceScale === "log") return;
      const x = pad.left + mapX(t);
      svg.appendChild(svgEl("line", { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: "#e2e8f0", "stroke-dasharray": "3,3" }));
      svg.appendChild(svgEl("text", { x, y: H - 8, "text-anchor": "middle", fill: "#64748b", "font-size": 10 }, `${t < 1 ? t : Math.round(t)}s`));
    });

    const rowH = plotH / rows.length;
    const barH = Math.min(12, rowH * 0.3);

    rows.forEach((r, idx) => {
      const yTop = pad.top + idx * rowH + (rowH - barH * 2 - 4) / 2;
      const loadW = mapX(r.load_sec || 0);
      const infW = mapX(r.total_inference_sec || 0);

      svg.appendChild(svgEl("text", {
        x: pad.left - 8,
        y: yTop + barH + 3,
        "text-anchor": "end",
        fill: r.model === "CRF" ? "#065f46" : "#1e293b",
        "font-size": 11.5,
        "font-weight": r.model === "CRF" ? 700 : 600,
      }, r.model));

      // Load time bar
      const loadRect = svgEl("rect", {
        x: pad.left,
        y: yTop,
        width: Math.max(r.load_sec > 0 ? 3 : 0, loadW),
        height: barH,
        rx: 3,
        fill: "#f59e0b",
      });
      attachTip(loadRect, `<strong>${r.model} — Model Loading</strong><br/>Load Time: ${fmtSec(r.load_sec)}`);
      svg.appendChild(loadRect);

      // Inference time bar
      const infRect = svgEl("rect", {
        x: pad.left,
        y: yTop + barH + 4,
        width: Math.max(3, infW),
        height: barH,
        rx: 3,
        fill: "#4f46e5",
      });
      attachTip(infRect, `<strong>${r.model} — Inference (666 docs)</strong><br/>Total Inference: ${fmtSec(r.total_inference_sec)}<br/>Latency: ${fmtMs(r.ms_per_doc)}<br/>Load Time: ${fmtSec(r.load_sec)}`);
      svg.appendChild(infRect);

      svg.appendChild(svgEl("text", {
        x: pad.left + Math.max(loadW, infW) + 6,
        y: yTop + barH + 5,
        fill: "#334155",
        "font-size": 10.5,
        "font-weight": 600,
      }, `${Number(r.total_inference_sec).toFixed(2)}s (${Number(r.ms_per_doc).toFixed(2)} ms/doc)`));
    });

    container.appendChild(svg);
  }

  // Chart 5: TP, FP, FN Comparison
  function renderTpFpFnChart(activeModels, bestName) {
    const container = document.getElementById("chart-tp-fp-fn");
    container.innerHTML = "";

    const legend = document.createElement("div");
    legend.className = "chart-legend";
    legend.innerHTML = `
      <span class="legend-item"><span class="legend-swatch" style="background:#059669"></span>True Positives (TP)</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>False Positives (FP)</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#dc2626"></span>False Negatives (FN)</span>
    `;
    container.appendChild(legend);

    const order = ["CRF", "Hybrid", "spaCy", "GLiNER", "Regex"];
    const sorted = [...activeModels].sort((a, b) => order.indexOf(a.model) - order.indexOf(b.model));

    const W = 980;
    const H = 260;
    const pad = { top: 24, right: 20, bottom: 36, left: 56 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const maxVal = Math.max(...sorted.map((m) => Math.max(m.tp || 0, m.fp || 0, m.fn || 0)), 1);
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "TP, FP, and FN comparison" });

    [0, 0.25, 0.5, 0.75, 1.0].forEach((tick) => {
      const val = Math.round(tick * maxVal);
      const y = pad.top + plotH - tick * plotH;
      svg.appendChild(svgEl("line", { x1: pad.left, y1: y, x2: pad.left + plotW, y2: y, stroke: "#e2e8f0", "stroke-dasharray": tick === 0 ? "" : "3,3" }));
      svg.appendChild(svgEl("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#64748b", "font-size": 11 }, val.toLocaleString("en-US")));
    });

    const groupW = plotW / sorted.length;
    const barW = Math.min(34, groupW * 0.22);

    sorted.forEach((m, idx) => {
      const cx = pad.left + idx * groupW + groupW / 2;
      const isBest = m.model === bestName;
      const series = [
        { key: "TP", val: m.tp || 0, color: "#059669", offset: -barW - 4 },
        { key: "FP", val: m.fp || 0, color: "#f59e0b", offset: 0 },
        { key: "FN", val: m.fn || 0, color: "#dc2626", offset: barW + 4 },
      ];

      series.forEach((s) => {
        const h = (s.val / maxVal) * plotH;
        const x = cx + s.offset - barW / 2;
        const y = pad.top + plotH - h;
        const rect = svgEl("rect", {
          x,
          y,
          width: barW,
          height: Math.max(2, h),
          rx: 4,
          fill: s.color,
        });
        attachTip(rect, `<strong>${m.model} — ${s.key}</strong><br/>Count: ${fmtInt(s.val)}<br/>Micro F1: ${fmtPct(m.micro_f1)}`);
        svg.appendChild(rect);

        svg.appendChild(svgEl("text", {
          x: x + barW / 2,
          y: y - 5,
          "text-anchor": "middle",
          fill: "#334155",
          "font-size": 10.5,
          "font-weight": 600,
        }, fmtInt(s.val)));
      });

      svg.appendChild(svgEl("text", {
        x: cx,
        y: H - 10,
        "text-anchor": "middle",
        fill: isBest ? "#065f46" : "#1e293b",
        "font-size": 12,
        "font-weight": isBest ? 700 : 600,
      }, isBest ? `★ ${m.model}` : m.model));
    });

    container.appendChild(svg);
  }

  function renderSummaryTable(data, bestName) {
    const tbody = document.querySelector("#model-summary-table tbody");
    tbody.innerHTML = "";
    const models = data.model_comparison || [];

    models.forEach((m) => {
      const tr = document.createElement("tr");
      const isBest = m.model === bestName;
      const isNotReady = m.status !== "OK";
      if (isBest) tr.className = "row-best";
      if (isNotReady) tr.className = "row-not-ready";

      const statusBadge = isNotReady
        ? `<span class="status-pill status-not-ready">${m.status}</span>`
        : `<span class="status-pill status-ok">${m.status}</span>`;

      const bestBadge = isBest ? `<span class="status-pill status-best">BEST</span>` : "";

      tr.innerHTML = `
        <td>${m.model}${bestBadge}</td>
        <td>${statusBadge}</td>
        <td class="num">${fmtInt(m.documents)}</td>
        <td class="num">${fmtInt(m.tp)}</td>
        <td class="num">${fmtInt(m.fp)}</td>
        <td class="num">${fmtInt(m.fn)}</td>
        <td class="num">${fmtPct(m.precision)}</td>
        <td class="num">${fmtPct(m.recall)}</td>
        <td class="num">${fmtPct(m.micro_f1)}</td>
        <td class="num">${fmtPct(m.macro_f1)}</td>
        <td class="num">${fmtSec(m.load_sec)}</td>
        <td class="num">${fmtSec(m.total_inference_sec)}</td>
        <td class="num">${fmtMs(m.ms_per_doc)}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderEntityMatrixTable(perEntityRows, activeModels, bestName) {
    const tbody = document.querySelector("#entity-matrix-table tbody");
    tbody.innerHTML = "";
    const entities = ["NAME_STUDENT", "EMAIL", "PHONE_NUM", "STREET_ADDRESS", "URL_PERSONAL", "USERNAME"];

    activeModels.forEach((m) => {
      const tr = document.createElement("tr");
      if (m.model === bestName) tr.className = "row-best";
      const cells = entities.map((ent) => {
        const match = perEntityRows.find((r) => r.model === m.model && r.entity === ent);
        return `<td class="num">${match ? fmtPct(match.f1) : "—"}</td>`;
      }).join("");
      tr.innerHTML = `<td>${m.model}${m.model === bestName ? ' <span class="status-pill status-best">BEST</span>' : ""}</td>${cells}`;
      tbody.appendChild(tr);
    });
  }

  // Playground interactions
  document.getElementById("btn-load-sample").addEventListener("click", () => {
    document.getElementById("pg-input").value =
      "Hi, my name is Aarav Mehta. Reach me at aarav.mehta@example.org or +91 98765 43210. " +
      "My portfolio is https://aaravmehta.dev, username @aarav_m, and office is 42 MG Road, Bengaluru.";
  });

  document.getElementById("btn-redact").addEventListener("click", async () => {
    const text = document.getElementById("pg-input").value;
    const model = document.getElementById("pg-model").value;
    const mode = document.getElementById("pg-mode").value;
    const outBox = document.getElementById("pg-output");
    const cmpBox = document.getElementById("pg-compare-output");
    cmpBox.hidden = true;

    const res = await fetch("/api/redact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, model, mode }),
    });
    const body = await res.json();
    outBox.hidden = false;
    if (!res.ok) {
      document.getElementById("pg-redacted-text").textContent = body.detail || "Request failed";
      document.getElementById("pg-entities-list").innerHTML = "";
      return;
    }
    document.getElementById("pg-meta").textContent = `${body.model} · ${body.count} entities · ${body.inference_ms} ms`;
    document.getElementById("pg-redacted-text").textContent = body.redacted_text;
    const list = document.getElementById("pg-entities-list");
    list.innerHTML = body.entities.length
      ? body.entities.map((e) => `<span class="entity-chip"><strong>${e.label}</strong>: ${e.text}</span>`).join("")
      : "<span class='table-sub'>No PII entities detected.</span>";
  });

  document.getElementById("btn-compare").addEventListener("click", async () => {
    const text = document.getElementById("pg-input").value;
    const cmpBox = document.getElementById("pg-compare-output");
    document.getElementById("pg-output").hidden = true;
    cmpBox.hidden = false;
    cmpBox.innerHTML = "<div class='pg-panel'>Running comparison...</div>";

    const res = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, models: ["regex", "crf", "spacy"] }),
    });
    const body = await res.json();
    cmpBox.innerHTML = Object.entries(body.results || {}).map(([name, info]) => `
      <div class="pg-panel">
        <h4>${name} <span class="badge-subtle">${info.status} · ${info.inference_ms} ms</span></h4>
        <pre class="pg-pre">${info.redacted_text || info.error || ""}</pre>
      </div>
    `).join("");
  });

  init();
})();
