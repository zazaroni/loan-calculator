/**
 * 순수 SVG 기반 경량 금융 차트 렌더러 (외부 라이브러리 없음 -> 초고속 모바일 로딩)
 */
(function (global) {
  "use strict";

  function formatShortKorean(val) {
    const abs = Math.abs(val);
    if (abs >= 100000000) {
      return (val / 100000000).toFixed(abs >= 1000000000 ? 0 : 1).replace(/\.0$/, "") + "억";
    }
    if (abs >= 10000) {
      return Math.round(val / 10000).toLocaleString("ko-KR") + "만";
    }
    return Math.round(val).toLocaleString("ko-KR");
  }

  /**
   * 1. 원금 vs 이자 비율 도넛 차트
   */
  function renderDonutChart(containerEl, principal, totalInterest) {
    if (!containerEl) return;
    const total = Math.max(1, principal + totalInterest);
    const principalPct = (principal / total) * 100;
    const interestPct = (totalInterest / total) * 100;

    const size = 180;
    const stroke = 22;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;

    const principalLen = (principalPct / 100) * circumference;
    const interestLen = (interestPct / 100) * circumference;

    containerEl.innerHTML =
      '<div class="donut-wrap">' +
      '  <div class="donut-svg-box">' +
      '    <svg viewBox="0 0 ' + size + " " + size + '" class="donut-svg" aria-label="원금과 이자 비중 차트">' +
      '      <circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + radius + '" fill="none" stroke="#E8EDF5" stroke-width="' + stroke + '"/>' +
      '      <circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + radius + '" fill="none" stroke="#2563EB" stroke-width="' + stroke + '"' +
      '        stroke-dasharray="' + principalLen.toFixed(2) + " " + circumference.toFixed(2) + '"' +
      '        transform="rotate(-90 ' + size / 2 + " " + size / 2 + ')" class="donut-seg"/>' +
      '      <circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + radius + '" fill="none" stroke="#F97316" stroke-width="' + stroke + '"' +
      '        stroke-dasharray="' + interestLen.toFixed(2) + " " + circumference.toFixed(2) + '"' +
      '        stroke-dashoffset="' + (-principalLen).toFixed(2) + '"' +
      '        transform="rotate(-90 ' + size / 2 + " " + size / 2 + ')" class="donut-seg"/>' +
      '    </svg>' +
      '    <div class="donut-center">' +
      '      <span class="donut-center-label">이자 비중</span>' +
      '      <strong class="donut-center-value">' + interestPct.toFixed(1) + '%</strong>' +
      '    </div>' +
      '  </div>' +
      '  <div class="donut-legend">' +
      '    <div class="legend-item">' +
      '      <span class="legend-dot dot-principal"></span>' +
      '      <div class="legend-text">' +
      '        <span class="legend-title">대출 원금 <em>(' + principalPct.toFixed(1) + '%)</em></span>' +
      '        <strong class="legend-val">' + window.LoanEngine.formatWon(principal) + '</strong>' +
      '      </div>' +
      '    </div>' +
      '    <div class="legend-item">' +
      '      <span class="legend-dot dot-interest"></span>' +
      '      <div class="legend-text">' +
      '        <span class="legend-title">총 대출 이자 <em>(' + interestPct.toFixed(1) + '%)</em></span>' +
      '        <strong class="legend-val accent-orange">' + window.LoanEngine.formatWon(totalInterest) + '</strong>' +
      '      </div>' +
      '    </div>' +
      '    <div class="legend-total">' +
      '      <span>총 상환금액</span>' +
      '      <strong>' + window.LoanEngine.formatWon(principal + totalInterest) + '</strong>' +
      '    </div>' +
      '  </div>' +
      '</div>';
  }

  /**
   * 2. 연도별 상환액(원금+이자+중도상환) 누적 막대 차트 + 잔액 추이
   */
  function renderYearlyChart(containerEl, yearlySummary) {
    if (!containerEl) return;
    if (!yearlySummary || yearlySummary.length === 0) {
      containerEl.innerHTML = '<p class="empty-msg">표시할 상환 데이터가 없습니다.</p>';
      return;
    }

    // 40년 이하 모두 표시, 너무 많으면 적절히 축 라벨 간격 조정
    const count = yearlySummary.length;
    const width = 620;
    const height = 230;
    const padLeft = 52;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 34;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    // 막대 최대값 계산 (만기일시 마지막 해가 극단적으로 큰 경우 시각적 균형 유지)
    const maxAnnual = Math.max.apply(
      null,
      yearlySummary.map(function (y) {
        return y.principalPaid + y.interestPaid + y.prepayment;
      })
    ) || 1;

    const barGap = count > 25 ? 3 : count > 12 ? 5 : 10;
    const barW = Math.max(4, (plotW - barGap * (count - 1)) / count);
    const labelStep = count <= 10 ? 1 : count <= 20 ? 2 : 5;

    // Y축 가이드라인 3줄
    let gridSvg = "";
    const gridSteps = [0, 0.5, 1];
    for (let g = 0; g < gridSteps.length; g++) {
      const ratio = gridSteps[g];
      const yPos = padTop + plotH * (1 - ratio);
      const val = maxAnnual * ratio;
      gridSvg +=
        '<line x1="' + padLeft + '" y1="' + yPos.toFixed(1) + '" x2="' + (width - padRight) + '" y2="' + yPos.toFixed(1) + '" stroke="#E8EDF4" stroke-dasharray="' + (ratio === 0 ? "0" : "3 3") + '"/>' +
        '<text x="' + (padLeft - 8) + '" y="' + (yPos + 4).toFixed(1) + '" text-anchor="end" class="chart-axis-text">' + formatShortKorean(val) + "</text>";
    }

    let barsSvg = "";
    for (let i = 0; i < count; i++) {
      const item = yearlySummary[i];
      const x = padLeft + i * (barW + barGap);
      const pH = (item.principalPaid / maxAnnual) * plotH;
      const iH = (item.interestPaid / maxAnnual) * plotH;
      const preH = (item.prepayment / maxAnnual) * plotH;

      const yInterest = padTop + plotH - iH;
      const yPrincipal = yInterest - pH;
      const yPrepay = yPrincipal - preH;

      barsSvg += '<g class="chart-bar-group" data-year-idx="' + i + '" tabindex="0">';
      // 투명 히트박스 (모바일 터치 편의)
      barsSvg += '<rect x="' + (x - barGap / 2).toFixed(1) + '" y="' + padTop + '" width="' + (barW + barGap).toFixed(1) + '" height="' + plotH + '" fill="transparent"/>';
      if (iH > 0) {
        barsSvg += '<rect x="' + x.toFixed(1) + '" y="' + yInterest.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(1, iH).toFixed(1) + '" rx="2" fill="#F97316"/>';
      }
      if (pH > 0) {
        barsSvg += '<rect x="' + x.toFixed(1) + '" y="' + yPrincipal.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(1, pH).toFixed(1) + '" rx="2" fill="#2563EB"/>';
      }
      if (preH > 0) {
        barsSvg += '<rect x="' + x.toFixed(1) + '" y="' + yPrepay.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, preH).toFixed(1) + '" rx="2" fill="#10B981"/>';
      }

      // X축 연도 라벨
      if (item.year === 1 || item.year === count || item.year % labelStep === 0) {
        barsSvg += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (height - 10) + '" text-anchor="middle" class="chart-axis-text">' + item.year + "년</text>";
      }
      barsSvg += "</g>";
    }

    const hasPrepay = yearlySummary.some(function (y) { return y.prepayment > 0; });

    containerEl.innerHTML =
      '<div class="bar-chart-header">' +
      '  <div class="bar-legend">' +
      '    <span><i class="swatch swatch-blue"></i>원금</span>' +
      '    <span><i class="swatch swatch-orange"></i>이자</span>' +
      (hasPrepay ? '    <span><i class="swatch swatch-green"></i>중도상환</span>' : "") +
      '  </div>' +
      '  <div class="bar-tooltip" id="yearlyChartTooltip">막대를 누르면 연도별 상세 금액을 볼 수 있어요</div>' +
      '</div>' +
      '<div class="bar-svg-scroll">' +
      '  <svg viewBox="0 0 ' + width + " " + height + '" class="bar-svg" role="img" aria-label="연도별 원금 및 이자 상환 추이">' +
      gridSvg +
      barsSvg +
      '  </svg>' +
      '</div>';

    // 인터랙션 바인딩 (마우스 호버 + 모바일 터치/클릭)
    const tooltipEl = containerEl.querySelector("#yearlyChartTooltip");
    const groups = containerEl.querySelectorAll(".chart-bar-group");

    function showYearInfo(idx) {
      const y = yearlySummary[idx];
      if (!y || !tooltipEl) return;
      groups.forEach(function (g) { g.classList.remove("is-active"); });
      if (groups[idx]) groups[idx].classList.add("is-active");

      const parts = [
        "<strong>" + y.year + "년차</strong>",
        "원금 " + formatShortKorean(y.principalPaid) + "원",
        "이자 " + formatShortKorean(y.interestPaid) + "원"
      ];
      if (y.prepayment > 0) {
        parts.push('<span class="txt-green">중도상환 ' + formatShortKorean(y.prepayment) + "원</span>");
      }
      parts.push("잔액 " + formatShortKorean(y.endingBalance) + "원");
      tooltipEl.innerHTML = parts.join(" · ");
    }

    groups.forEach(function (g) {
      const idx = Number(g.getAttribute("data-year-idx"));
      g.addEventListener("mouseenter", function () { showYearInfo(idx); });
      g.addEventListener("click", function () { showYearInfo(idx); });
      g.addEventListener("focus", function () { showYearInfo(idx); });
    });
  }

  global.LoanCharts = {
    renderDonutChart: renderDonutChart,
    renderYearlyChart: renderYearlyChart
  };
})(window);
