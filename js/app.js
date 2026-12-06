/**
 * 스마트 대출계산기 UI 컨트롤러
 * - 실시간 계산 & 렌더링
 * - 거치기간 / 중도상환 / DSR 옵션 토글
 * - URL 쿼리스트링 동기화 (네이버 블로그 본문에서 특정 조건 링크 공유 가능)
 * - 텍스트 요약 복사 & CSV(UTF-8 BOM) 엑셀 다운로드
 */
(function () {
  "use strict";

  const Engine = window.LoanEngine;
  const Charts = window.LoanCharts;
  const Config = window.LOAN_CALC_CONFIG || {};

  const METHOD_META = {
    equal_payment: {
      name: "원리금균등분할상환",
      short: "원리금균등",
      desc: "매달 원금과 이자를 합쳐 일정한 금액을 냅니다. 월 지출이 일정해 가계 예산 관리에 가장 유리합니다."
    },
    equal_principal: {
      name: "원금균등분할상환",
      short: "원금균등",
      desc: "매달 같은 금액의 원금을 갚고, 남은 원금에 대한 이자를 냅니다. 초기 부담은 크지만 총 이자가 가장 적습니다."
    },
    bullet: {
      name: "만기일시상환",
      short: "만기일시",
      desc: "대출 기간 동안 매달 이자만 내고, 만기일에 원금을 한 번에 갚습니다. 월 부담은 가장 적지만 총 이자가 가장 많습니다."
    }
  };

  // 앱 상태
  const defaults = Config.defaults || {};
  const state = {
    principal: defaults.principal || 300000000,
    annualRate: defaults.annualRate !== undefined ? defaults.annualRate : 4.2,
    termValue: defaults.termUnit === "months" ? (defaults.termMonths || 360) : Math.round((defaults.termMonths || 360) / 12),
    termUnit: defaults.termUnit || "years",
    method: defaults.method || "equal_payment",

    // 옵션 1: 거치기간
    useGrace: false,
    graceMonths: 12,

    // 옵션 2: 중도상환
    usePrepay: false,
    prepayAmount: 50000000,
    prepayMonth: 12,
    prepayFeeRate: 0.7,
    prepayMode: "reduce_payment", // reduce_payment | reduce_term
    prepayProrated: true,

    // 옵션 3: DSR
    useDsr: false,
    annualIncome: 60000000,
    existingAnnualDebt: 0,
    dsrLimit: 40,
    stressRate: 1.5,

    // 스케줄 뷰
    scheduleView: "yearly" // yearly | monthly
  };

  let lastResult = null;
  let toastTimer = null;

  // DOM 캐시
  const $ = function (id) { return document.getElementById(id); };

  function parseDigits(str) {
    const cleaned = String(str || "").replace(/[^\d]/g, "");
    return cleaned ? parseInt(cleaned, 10) : 0;
  }

  function formatComma(num) {
    return Math.max(0, Math.round(Number(num) || 0)).toLocaleString("ko-KR");
  }

  function getTotalMonths() {
    const val = Math.max(1, Math.floor(Number(state.termValue) || 1));
    return state.termUnit === "years" ? val * 12 : val;
  }

  function formatMonthsDuration(months) {
    const m = Math.max(0, Math.floor(months));
    const yrs = Math.floor(m / 12);
    const rem = m % 12;
    if (yrs > 0 && rem > 0) return yrs + "년 " + rem + "개월";
    if (yrs > 0) return yrs + "년";
    return rem + "개월";
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove("is-visible");
    }, 2400);
  }

  /**
   * URL 쿼리 파라미터에서 초기 상태 복원 (공유 링크 지원)
   */
  function loadStateFromURL() {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.size === 0) return;

      if (params.has("p")) state.principal = Math.max(0, parseInt(params.get("p"), 10) || 0);
      if (params.has("r")) state.annualRate = Math.max(0, Math.min(30, parseFloat(params.get("r")) || 0));
      if (params.has("tu") && (params.get("tu") === "years" || params.get("tu") === "months")) {
        state.termUnit = params.get("tu");
      }
      if (params.has("t")) state.termValue = Math.max(1, parseInt(params.get("t"), 10) || 1);
      if (params.has("m") && METHOD_META[params.get("m")]) state.method = params.get("m");

      if (params.get("g") === "1") {
        state.useGrace = true;
        if (params.has("gm")) state.graceMonths = Math.max(0, parseInt(params.get("gm"), 10) || 0);
      }

      if (params.get("pp") === "1") {
        state.usePrepay = true;
        if (params.has("ppa")) state.prepayAmount = Math.max(0, parseInt(params.get("ppa"), 10) || 0);
        if (params.has("ppm")) state.prepayMonth = Math.max(1, parseInt(params.get("ppm"), 10) || 1);
        if (params.has("ppf")) state.prepayFeeRate = Math.max(0, parseFloat(params.get("ppf")) || 0);
        if (params.has("ppmode")) state.prepayMode = params.get("ppmode") === "reduce_term" ? "reduce_term" : "reduce_payment";
        if (params.has("pppro")) state.prepayProrated = params.get("pppro") !== "0";
      }

      if (params.get("d") === "1") {
        state.useDsr = true;
        if (params.has("di")) state.annualIncome = Math.max(0, parseInt(params.get("di"), 10) || 0);
        if (params.has("de")) state.existingAnnualDebt = Math.max(0, parseInt(params.get("de"), 10) || 0);
        if (params.has("dl")) state.dsrLimit = parseInt(params.get("dl"), 10) === 50 ? 50 : 40;
        if (params.has("ds")) state.stressRate = Math.max(0, parseFloat(params.get("ds")) || 0);
      }
    } catch (e) {
      // ignore malformed URL
    }
  }

  /**
   * 현재 계산 조건을 공유 가능한 URL로 직렬화
   */
  function buildShareUrl() {
    const url = new URL(window.location.href);
    const p = new URLSearchParams();
    p.set("p", String(state.principal));
    p.set("r", String(state.annualRate));
    p.set("t", String(state.termValue));
    p.set("tu", state.termUnit);
    p.set("m", state.method);

    if (state.useGrace) {
      p.set("g", "1");
      p.set("gm", String(state.graceMonths));
    }
    if (state.usePrepay) {
      p.set("pp", "1");
      p.set("ppa", String(state.prepayAmount));
      p.set("ppm", String(state.prepayMonth));
      p.set("ppf", String(state.prepayFeeRate));
      p.set("ppmode", state.prepayMode);
      p.set("pppro", state.prepayProrated ? "1" : "0");
    }
    if (state.useDsr) {
      p.set("d", "1");
      p.set("di", String(state.annualIncome));
      p.set("de", String(state.existingAnnualDebt));
      p.set("dl", String(state.dsrLimit));
      p.set("ds", String(state.stressRate));
    }
    url.search = p.toString();
    return url.toString();
  }

  /**
   * 상태값을 폼 입력 요소에 반영
   */
  function syncInputsFromState() {
    $("inputPrincipal").value = formatComma(state.principal);
    $("inputRate").value = state.annualRate;
    $("inputTerm").value = state.termValue;

    document.querySelectorAll("[data-term-unit]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-term-unit") === state.termUnit);
    });

    document.querySelectorAll("[data-method]").forEach(function (btn) {
      const active = btn.getAttribute("data-method") === state.method;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    });

    // 옵션 카드 열림/닫힘 상태
    setOptionOpen("optCardGrace", "grace", state.useGrace);
    setOptionOpen("optCardPrepay", "prepay", state.usePrepay);
    setOptionOpen("optCardDsr", "dsr", state.useDsr);

    $("inputGraceMonths").value = state.graceMonths;
    $("inputPrepayAmount").value = formatComma(state.prepayAmount);
    $("inputPrepayMonth").value = state.prepayMonth;
    $("inputPrepayFeeRate").value = state.prepayFeeRate;
    $("chkPrepayProrated").checked = state.prepayProrated;

    document.querySelectorAll("[data-prepay-mode]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-prepay-mode") === state.prepayMode);
    });

    $("inputAnnualIncome").value = formatComma(state.annualIncome);
    $("inputExistingDebt").value = formatComma(state.existingAnnualDebt);
    $("inputStressRate").value = state.stressRate;

    document.querySelectorAll("[data-dsr-limit]").forEach(function (btn) {
      btn.classList.toggle("is-active", Number(btn.getAttribute("data-dsr-limit")) === state.dsrLimit);
    });
  }

  function setOptionOpen(cardId, optName, isOpen) {
    const card = $(cardId);
    if (!card) return;
    card.classList.toggle("is-open", isOpen);
    const header = card.querySelector('[data-toggle-option="' + optName + '"]');
    if (header) header.setAttribute("aria-expanded", isOpen ? "true" : "false");
  }

  /**
   * 메인 계산 및 전체 UI 갱신
   */
  function recalculateAndRender() {
    const totalMonths = getTotalMonths();
    const safeGrace = Math.min(state.graceMonths, Math.max(0, totalMonths - 1));

    // 보조 텍스트(읽기) 업데이트
    $("principalReading").textContent = Engine.formatKoreanCurrency(state.principal);
    $("rateReading").textContent = "월 " + (state.annualRate / 12).toFixed(3) + "%";
    $("termReading").textContent = formatMonthsDuration(totalMonths) + " (" + totalMonths + "개월)";
    $("methodDesc").textContent = METHOD_META[state.method].desc;
    $("graceReading").textContent = safeGrace + "개월 (" + formatMonthsDuration(safeGrace) + ")";
    $("graceBulletNotice").classList.toggle("hidden", state.method !== "bullet");
    $("prepayAmountReading").textContent = Engine.formatKoreanCurrency(state.prepayAmount);
    $("incomeReading").textContent = Engine.formatKoreanCurrency(state.annualIncome);
    $("existingDebtReading").textContent = Engine.formatKoreanCurrency(state.existingAnnualDebt);

    const calcParams = {
      principal: state.principal,
      annualRate: state.annualRate,
      totalMonths: totalMonths,
      method: state.method,
      useGrace: state.useGrace,
      graceMonths: safeGrace,
      prepayment: state.usePrepay
        ? {
            enabled: true,
            month: state.prepayMonth,
            amount: state.prepayAmount,
            feeRate: state.prepayFeeRate,
            waiverMonths: 36,
            prorated: state.prepayProrated,
            mode: state.prepayMode
          }
        : null,
      dsr: state.useDsr
        ? {
            enabled: true,
            annualIncome: state.annualIncome,
            existingAnnualDebt: state.existingAnnualDebt,
            limitPercent: state.dsrLimit,
            stressRate: state.stressRate
          }
        : null
    };

    const result = Engine.calculateAll(calcParams);
    lastResult = result;

    renderHero(result);
    renderPrepayResult(result);
    renderDsrResult(result);
    renderComparison(result);
    Charts.renderDonutChart($("donutChartContainer"), result.active.summary.principal, result.active.summary.totalInterest);
    Charts.renderYearlyChart($("yearlyChartContainer"), result.active.yearlySummary);
    renderScheduleTable(result);
  }

  function renderHero(result) {
    const active = result.active;
    const sum = active.summary;
    const method = active.params.method;
    const graceMonths = active.params.graceMonths;

    $("heroMethodBadge").textContent = METHOD_META[method].name;
    $("heroSummaryMeta").textContent =
      Engine.formatKoreanCurrency(sum.principal) +
      " · 연 " + active.params.annualRate + "%" +
      " · " + formatMonthsDuration(active.params.totalMonths);

    let mainLabel = "매월 납입할 금액";
    let mainAmount = sum.firstMonthPayment;
    let subNote = "약 " + Engine.formatKoreanCurrency(mainAmount);

    if (method === "equal_payment") {
      if (graceMonths > 0) {
        mainLabel = "거치 종료 후 월 납입액";
        mainAmount = sum.firstRepayMonthPayment;
        subNote = "거치기간(" + formatMonthsDuration(graceMonths) + ") 중에는 월 " + Engine.formatWon(sum.graceMonthlyPayment) + " (이자만)";
      } else {
        mainLabel = "매월 납입할 금액 (원금+이자)";
        mainAmount = sum.firstMonthPayment;
      }
    } else if (method === "equal_principal") {
      mainLabel = graceMonths > 0 ? "거치 종료 후 첫 달 납입액" : "첫 달 납입액 (매달 감소)";
      mainAmount = sum.firstRepayMonthPayment;
      subNote = "평균 월 " + Engine.formatWon(sum.avgMonthlyPayment) + " · 마지막 달 " + Engine.formatWon(sum.lastMonthPayment);
    } else {
      mainLabel = "매월 납입할 이자";
      mainAmount = sum.firstMonthPayment;
      subNote = "만기 시 원금 " + Engine.formatKoreanCurrency(sum.principal) + " 일시 상환";
    }

    $("heroMainLabel").textContent = mainLabel;
    $("heroMainAmount").textContent = Engine.formatWon(mainAmount);
    $("heroSubReading").textContent = subNote;

    // 거치기간 추가이자 배너
    const graceBanner = $("heroGraceBanner");
    if (graceMonths > 0 && result.graceExtraInterest > 0) {
      graceBanner.classList.remove("hidden");
      $("heroGraceLeft").textContent = "거치기간 " + formatMonthsDuration(graceMonths) + " 적용 시 추가 이자";
      $("heroGraceRight").textContent = "+" + Engine.formatWon(result.graceExtraInterest);
    } else {
      graceBanner.classList.add("hidden");
    }

    $("statPrincipal").textContent = Engine.formatKoreanCurrency(sum.principal);
    $("statTotalInterest").textContent = Engine.formatKoreanCurrency(sum.totalInterest);
    $("statTotalPayment").textContent = Engine.formatKoreanCurrency(sum.totalPayment);

    // 모바일 하단 고정 바 업데이트
    $("stickyLabel").textContent = METHOD_META[method].short + (graceMonths > 0 ? " (거치 후)" : "") + " 월 예상액";
    $("stickyAmount").textContent = Engine.formatWon(mainAmount);
  }

  function renderPrepayResult(result) {
    const card = $("cardPrepayResult");
    const pp = result.prepaymentComparison;
    if (!state.usePrepay || !pp) {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");

    $("prepayModeBadge").textContent = pp.mode === "reduce_term" ? "대출 기간 줄이기" : "월 납입액 줄이기";

    const netTile = $("tileNetSavings");
    netTile.classList.remove("is-green", "is-amber", "is-red");
    netTile.classList.add(pp.netSavings >= 0 ? "is-green" : "is-amber");

    $("resPrepayNet").textContent = (pp.netSavings >= 0 ? "+" : "") + Engine.formatWon(pp.netSavings);
    $("resPrepayNetSub").textContent = pp.netSavings >= 0 ? "수수료를 내고도 이득이에요" : "수수료가 이자 절감액보다 커요";

    $("resPrepayFee").textContent = Engine.formatWon(pp.fee);
    $("resPrepayFeeSub").textContent =
      pp.fee === 0
        ? "수수료 면제 조건 해당"
        : pp.month + "개월차 상환 (" + Engine.formatKoreanCurrency(pp.amount) + ")";

    $("resPrepaySavedInterest").textContent = Engine.formatWon(pp.savedInterest);
    $("resPrepayInterestDiff").textContent =
      "기존 " + Engine.formatKoreanCurrency(pp.baselineTotalInterest) + " → " + Engine.formatKoreanCurrency(pp.newTotalInterest);

    if (pp.mode === "reduce_term") {
      $("resPrepayAfterLabel").textContent = "단축되는 대출 기간";
      $("resPrepayAfterValue").textContent =
        pp.savedMonths > 0 ? formatMonthsDuration(pp.savedMonths) + " 단축" : "기간 변동 없음";
      $("resPrepayAfterSub").textContent = "총 " + formatMonthsDuration(pp.actualMonths) + " 만에 완납";
    } else {
      $("resPrepayAfterLabel").textContent = "중도상환 후 예상 월 납입액";
      $("resPrepayAfterValue").textContent =
        pp.monthlyPaymentAfter === 0 ? "0원 (전액 완납)" : Engine.formatWon(pp.monthlyPaymentAfter);
      const diff = Math.max(0, pp.baselineFirstRepayPayment - (pp.monthlyPaymentAfter || 0));
      $("resPrepayAfterSub").textContent =
        pp.monthlyPaymentAfter === 0
          ? pp.month + "개월차에 대출 종료"
          : "월 약 " + Engine.formatWon(diff) + " 부담 감소";
    }
  }

  function renderDsrResult(result) {
    const card = $("cardDsrResult");
    const dsr = result.dsr;
    if (!state.useDsr || !dsr) {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");

    $("dsrRateBadge").textContent =
      dsr.stressRate > 0
        ? "스트레스 적용 " + dsr.effectiveRate.toFixed(2) + "%"
        : "적용금리 " + dsr.effectiveRate.toFixed(2) + "%";

    const ratioEl = $("resDsrRatio");
    ratioEl.textContent = dsr.dsrRatio.toFixed(1) + "%";
    ratioEl.className = "dsr-big-pct num " + dsr.status;

    const pillEl = $("resDsrStatusPill");
    pillEl.className = "dsr-status-pill " + dsr.status;
    if (dsr.status === "safe") pillEl.textContent = "여유 (한도 이내)";
    else if (dsr.status === "caution") pillEl.textContent = "주의 (한도 근접)";
    else pillEl.textContent = "DSR 한도 초과";

    const fillEl = $("dsrBarFill");
    fillEl.className = "dsr-bar-fill " + dsr.status;
    fillEl.style.width = Math.min(100, dsr.dsrRatio) + "%";

    const marker = $("dsrLimitMarker");
    marker.style.left = Math.min(95, dsr.limitPercent) + "%";
    $("dsrLimitLabel").textContent = "규제 " + dsr.limitPercent + "%";

    const maxTile = $("tileMaxLoan");
    maxTile.classList.remove("is-green", "is-red");
    maxTile.classList.add(dsr.isWithinLimit ? "is-green" : "is-red");

    $("resDsrMaxLoan").textContent = Engine.formatKoreanCurrency(dsr.maxLoanAmount);
    $("resDsrMaxLoanSub").textContent = dsr.isWithinLimit
      ? "현재 신청 금액(" + Engine.formatKoreanCurrency(state.principal) + ") 가능"
      : "현재 신청 금액이 약 " + Engine.formatKoreanCurrency(dsr.excessAmount) + " 초과";

    $("resDsrAnnualDebt").textContent = Engine.formatWon(dsr.totalAnnualDebt);
    $("resDsrBreakdown").textContent =
      "이번 대출 " + Engine.formatKoreanCurrency(dsr.newLoanAnnualDebt) +
      (dsr.existingAnnualDebt > 0 ? " + 기존 " + Engine.formatKoreanCurrency(dsr.existingAnnualDebt) : "");
  }

  function renderComparison(result) {
    const comp = result.comparison;
    const container = $("comparisonList");
    const items = [
      { key: "equal_payment", name: "원리금균등", sub: "월 납입액" },
      { key: "equal_principal", name: "원금균등", sub: "첫 달 납입액" },
      { key: "bullet", name: "만기일시", sub: "월 이자" }
    ];

    const minInterest = Math.min(
      comp.equal_payment.totalInterest,
      comp.equal_principal.totalInterest,
      comp.bullet.totalInterest
    );

    container.innerHTML = items
      .map(function (it) {
        const data = comp[it.key];
        const isActive = state.method === it.key;
        const isLowest = data.totalInterest === minInterest && state.principal > 0 && state.annualRate > 0;
        const monthlyStr =
          it.key === "equal_principal"
            ? Engine.formatWon(data.firstRepayMonthPayment)
            : Engine.formatWon(data.firstRepayMonthPayment);

        return (
          '<div class="compare-item' + (isActive ? " is-active" : "") + '" data-select-method="' + it.key + '" role="button" tabindex="0">' +
          '  <div class="compare-item-top">' +
          '    <span class="compare-name">' + it.name + (isLowest ? '<span class="badge-best">이자 최소</span>' : "") + "</span>" +
          (isActive ? '<span class="card-badge">선택됨</span>' : "") +
          "  </div>" +
          '  <div class="compare-metrics">' +
          "    <div><span>" + it.sub + '</span><strong class="num">' + monthlyStr + "</strong></div>" +
          '    <div><span>총 대출 이자</span><strong class="num">' + Engine.formatKoreanCurrency(data.totalInterest) + "</strong></div>" +
          "  </div>" +
          "</div>"
        );
      })
      .join("");

    // 비교 팁 메시지
    const diffEq = comp.equal_payment.totalInterest - comp.equal_principal.totalInterest;
    const diffBullet = comp.bullet.totalInterest - comp.equal_payment.totalInterest;
    const tipEl = $("comparisonTip");
    if (diffEq > 0) {
      tipEl.textContent =
        "💡 원금균등 선택 시 원리금균등보다 총 이자를 " +
        Engine.formatWon(diffEq) +
        " 아낄 수 있고, 만기일시보다 " +
        Engine.formatWon(diffBullet + diffEq) +
        " 절약됩니다.";
      tipEl.classList.remove("hidden");
    } else {
      tipEl.classList.add("hidden");
    }

    container.querySelectorAll("[data-select-method]").forEach(function (el) {
      el.addEventListener("click", function () {
        state.method = el.getAttribute("data-select-method");
        syncInputsFromState();
        recalculateAndRender();
      });
    });
  }

  function renderScheduleTable(result) {
    const tbody = $("scheduleTableBody");
    const isYearly = state.scheduleView === "yearly";
    $("thPeriod").textContent = isYearly ? "연차" : "회차";

    if (isYearly) {
      const rows = result.active.yearlySummary;
      $("scheduleCountLabel").textContent = "총 " + rows.length + "년";
      tbody.innerHTML = rows
        .map(function (y) {
          const hasPre = y.prepayment > 0;
          return (
            '<tr class="' + (hasPre ? "row-prepay" : "") + '">' +
            "  <td>" + y.year + "년차" + (hasPre ? '<span class="tag-sm tag-prepay">중도</span>' : "") + "</td>" +
            "  <td>" + formatComma(y.principalPaid + y.prepayment) + "</td>" +
            "  <td>" + formatComma(y.interestPaid) + "</td>" +
            "  <td>" + formatComma(y.totalPayment) + "</td>" +
            "  <td>" + formatComma(y.endingBalance) + "</td>" +
            "</tr>"
          );
        })
        .join("");
    } else {
      const rows = result.active.schedule;
      $("scheduleCountLabel").textContent = "총 " + rows.length + "개월";
      tbody.innerHTML = rows
        .map(function (r) {
          const cls = r.prepayment > 0 ? "row-prepay" : r.isGrace ? "row-grace" : "";
          const badge =
            r.prepayment > 0
              ? '<span class="tag-sm tag-prepay">중도</span>'
              : r.isGrace
              ? '<span class="tag-sm tag-grace">거치</span>'
              : "";
          return (
            '<tr class="' + cls + '">' +
            "  <td>" + r.month + "회" + badge + "</td>" +
            "  <td>" + formatComma(r.principalPaid + r.prepayment) + "</td>" +
            "  <td>" + formatComma(r.interestPaid) + "</td>" +
            "  <td>" + formatComma(r.totalOutflow) + "</td>" +
            "  <td>" + formatComma(r.remainingBalance) + "</td>" +
            "</tr>"
          );
        })
        .join("");
    }
  }

  /**
   * 블로그/메신저 붙여넣기용 계산 결과 요약 텍스트 생성
   */
  function buildSummaryText() {
    if (!lastResult) return "";
    const a = lastResult.active;
    const s = a.summary;
    const lines = [
      "[대출 계산 결과 요약]",
      "• 대출금액: " + Engine.formatKoreanCurrency(s.principal) + " (" + Engine.formatWon(s.principal) + ")",
      "• 연 이자율: " + a.params.annualRate + "%",
      "• 대출기간: " + formatMonthsDuration(a.params.totalMonths) + (a.params.graceMonths > 0 ? " (거치 " + formatMonthsDuration(a.params.graceMonths) + " 포함)" : ""),
      "• 상환방식: " + METHOD_META[a.params.method].name,
      "",
      "▶ 월 예상 납입액: " + Engine.formatWon(s.firstRepayMonthPayment) + (a.params.graceMonths > 0 ? " (거치 중 월 " + Engine.formatWon(s.graceMonthlyPayment) + ")" : ""),
      "▶ 총 대출 이자: " + Engine.formatWon(s.totalInterest),
      "▶ 총 상환금액: " + Engine.formatWon(s.totalPayment)
    ];

    if (lastResult.prepaymentComparison) {
      const pp = lastResult.prepaymentComparison;
      lines.push(
        "",
        "[중도상환 시뮬레이션 (" + pp.month + "개월차 " + Engine.formatKoreanCurrency(pp.amount) + ")]",
        "• 중도상환수수료: " + Engine.formatWon(pp.fee),
        "• 절감 이자: " + Engine.formatWon(pp.savedInterest),
        "• 순 절감 효과: " + Engine.formatWon(pp.netSavings)
      );
    }

    if (lastResult.dsr) {
      const d = lastResult.dsr;
      lines.push(
        "",
        "[DSR 분석 (연소득 " + Engine.formatKoreanCurrency(d.annualIncome) + ")]",
        "• 예상 DSR: " + d.dsrRatio.toFixed(1) + "% (기준 " + d.limitPercent + "%, 적용금리 " + d.effectiveRate.toFixed(2) + "%)",
        "• 예상 최대 대출 한도: " + Engine.formatKoreanCurrency(d.maxLoanAmount)
      );
    }

    lines.push("", "계산기 링크: " + buildShareUrl());
    return lines.join("\n");
  }

  function copyToClipboard(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { showToast(successMsg); },
        function () { fallbackCopy(text, successMsg); }
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast(successMsg);
    } catch (e) {
      showToast("복사에 실패했습니다. 직접 선택해 복사해 주세요.");
    }
    document.body.removeChild(ta);
  }

  function exportScheduleCsv() {
    if (!lastResult) return;
    const rows = lastResult.active.schedule;
    const header = ["회차(개월)", "연차", "구분", "납입원금(원)", "대출이자(원)", "정기납입액(원)", "중도상환액(원)", "남은원금(원)"];
    const lines = [header.join(",")];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const tag = r.prepayment > 0 ? "중도상환" : r.isGrace ? "거치기간" : "정상상환";
      lines.push([r.month, r.year, tag, r.principalPaid, r.interestPaid, r.regularPayment, r.prepayment, r.remainingBalance].join(","));
    }
    // 엑셀 한글 깨짐 방지 UTF-8 BOM 추가
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "대출상환스케줄_" + state.principal + "원_" + state.annualRate + "%.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("상환 스케줄 CSV 파일을 저장했어요.");
  }

  /**
   * 이벤트 바인딩
   */
  function bindEvents() {
    // 1. 대출금액 입력 & 빠른 추가
    $("inputPrincipal").addEventListener("input", function (e) {
      state.principal = Math.min(100000000000, parseDigits(e.target.value));
      e.target.value = state.principal > 0 ? formatComma(state.principal) : "";
      recalculateAndRender();
    });

    document.querySelectorAll('[data-chip-group="principal-add"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.hasAttribute("data-set")) {
          state.principal = parseInt(btn.getAttribute("data-set"), 10) || 0;
        } else {
          state.principal = Math.min(100000000000, state.principal + (parseInt(btn.getAttribute("data-add"), 10) || 0));
        }
        $("inputPrincipal").value = formatComma(state.principal);
        recalculateAndRender();
      });
    });

    // 2. 연 이자율
    $("inputRate").addEventListener("input", function (e) {
      state.annualRate = Math.max(0, Math.min(30, parseFloat(e.target.value) || 0));
      recalculateAndRender();
    });

    document.querySelectorAll('[data-chip-group="rate-preset"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.annualRate = parseFloat(btn.getAttribute("data-rate"));
        $("inputRate").value = state.annualRate;
        recalculateAndRender();
      });
    });

    // 3. 대출 기간 & 년/개월 단위 전환
    $("inputTerm").addEventListener("input", function (e) {
      const maxVal = state.termUnit === "years" ? 50 : 600;
      state.termValue = Math.max(1, Math.min(maxVal, parseInt(e.target.value, 10) || 1));
      recalculateAndRender();
    });

    document.querySelectorAll("[data-term-unit]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const nextUnit = btn.getAttribute("data-term-unit");
        if (nextUnit === state.termUnit) return;
        const currentMonths = getTotalMonths();
        state.termUnit = nextUnit;
        state.termValue = nextUnit === "years" ? Math.max(1, Math.round(currentMonths / 12)) : currentMonths;
        syncInputsFromState();
        recalculateAndRender();
      });
    });

    document.querySelectorAll('[data-chip-group="term-preset"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        const months = parseInt(btn.getAttribute("data-months"), 10);
        state.termValue = state.termUnit === "years" ? Math.round(months / 12) : months;
        $("inputTerm").value = state.termValue;
        recalculateAndRender();
      });
    });

    // 4. 상환 방식
    document.querySelectorAll("[data-method]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.method = btn.getAttribute("data-method");
        syncInputsFromState();
        recalculateAndRender();
      });
    });

    // 5. 옵션 토글 (거치 / 중도상환 / DSR)
    document.querySelectorAll("[data-toggle-option]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const opt = btn.getAttribute("data-toggle-option");
        if (opt === "grace") state.useGrace = !state.useGrace;
        else if (opt === "prepay") state.usePrepay = !state.usePrepay;
        else if (opt === "dsr") state.useDsr = !state.useDsr;
        syncInputsFromState();
        recalculateAndRender();
      });
    });

    // 거치기간 입력
    $("inputGraceMonths").addEventListener("input", function (e) {
      state.graceMonths = Math.max(0, parseInt(e.target.value, 10) || 0);
      recalculateAndRender();
    });
    document.querySelectorAll('[data-chip-group="grace-preset"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.graceMonths = parseInt(btn.getAttribute("data-grace"), 10) || 0;
        $("inputGraceMonths").value = state.graceMonths;
        recalculateAndRender();
      });
    });

    // 중도상환 입력
    $("inputPrepayAmount").addEventListener("input", function (e) {
      state.prepayAmount = parseDigits(e.target.value);
      e.target.value = state.prepayAmount > 0 ? formatComma(state.prepayAmount) : "";
      recalculateAndRender();
    });
    document.querySelectorAll('[data-chip-group="prepay-amount"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.hasAttribute("data-prepay-full")) {
          state.prepayAmount = state.principal;
        } else {
          state.prepayAmount = parseInt(btn.getAttribute("data-prepay-set"), 10) || 0;
        }
        $("inputPrepayAmount").value = formatComma(state.prepayAmount);
        recalculateAndRender();
      });
    });
    $("inputPrepayMonth").addEventListener("input", function (e) {
      state.prepayMonth = Math.max(1, parseInt(e.target.value, 10) || 1);
      recalculateAndRender();
    });
    $("inputPrepayFeeRate").addEventListener("input", function (e) {
      state.prepayFeeRate = Math.max(0, Math.min(10, parseFloat(e.target.value) || 0));
      recalculateAndRender();
    });
    document.querySelectorAll('[data-chip-group="prepay-fee"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.prepayFeeRate = parseFloat(btn.getAttribute("data-fee"));
        $("inputPrepayFeeRate").value = state.prepayFeeRate;
        recalculateAndRender();
      });
    });
    document.querySelectorAll("[data-prepay-mode]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.prepayMode = btn.getAttribute("data-prepay-mode");
        syncInputsFromState();
        recalculateAndRender();
      });
    });
    $("chkPrepayProrated").addEventListener("change", function (e) {
      state.prepayProrated = e.target.checked;
      recalculateAndRender();
    });

    // DSR 입력
    $("inputAnnualIncome").addEventListener("input", function (e) {
      state.annualIncome = parseDigits(e.target.value);
      e.target.value = state.annualIncome > 0 ? formatComma(state.annualIncome) : "";
      recalculateAndRender();
    });
    document.querySelectorAll('[data-chip-group="income-preset"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.annualIncome = parseInt(btn.getAttribute("data-income"), 10) || 0;
        $("inputAnnualIncome").value = formatComma(state.annualIncome);
        recalculateAndRender();
      });
    });
    $("inputExistingDebt").addEventListener("input", function (e) {
      state.existingAnnualDebt = parseDigits(e.target.value);
      e.target.value = state.existingAnnualDebt > 0 ? formatComma(state.existingAnnualDebt) : "0";
      recalculateAndRender();
    });
    document.querySelectorAll("[data-dsr-limit]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.dsrLimit = parseInt(btn.getAttribute("data-dsr-limit"), 10);
        syncInputsFromState();
        recalculateAndRender();
      });
    });
    $("inputStressRate").addEventListener("input", function (e) {
      state.stressRate = Math.max(0, Math.min(10, parseFloat(e.target.value) || 0));
      recalculateAndRender();
    });
    document.querySelectorAll('[data-chip-group="stress-preset"] .chip').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.stressRate = parseFloat(btn.getAttribute("data-stress"));
        $("inputStressRate").value = state.stressRate;
        recalculateAndRender();
      });
    });

    // 스케줄 탭 전환
    document.querySelectorAll("[data-schedule-view]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.scheduleView = btn.getAttribute("data-schedule-view");
        document.querySelectorAll("[data-schedule-view]").forEach(function (b) {
          const active = b.getAttribute("data-schedule-view") === state.scheduleView;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        if (lastResult) renderScheduleTable(lastResult);
      });
    });

    // 공유 / 복사 / CSV / 초기화 / 스크롤
    $("btnCopyLink").addEventListener("click", function () {
      const shareUrl = buildShareUrl();
      if (window.history && window.history.replaceState) {
        try { window.history.replaceState(null, "", shareUrl); } catch (e) {}
      }
      copyToClipboard(shareUrl, "현재 계산 조건이 담긴 링크를 복사했어요!");
    });

    $("btnCopySummary").addEventListener("click", function () {
      copyToClipboard(buildSummaryText(), "계산 결과 요약을 복사했어요! 블로그나 카톡에 붙여넣어 보세요.");
    });

    $("btnExportCsv").addEventListener("click", exportScheduleCsv);

    $("btnResetAll").addEventListener("click", function () {
      state.principal = defaults.principal || 300000000;
      state.annualRate = defaults.annualRate !== undefined ? defaults.annualRate : 4.2;
      state.termUnit = "years";
      state.termValue = 30;
      state.method = "equal_payment";
      state.useGrace = false;
      state.graceMonths = 12;
      state.usePrepay = false;
      state.prepayAmount = 50000000;
      state.prepayMonth = 12;
      state.prepayFeeRate = 0.7;
      state.prepayMode = "reduce_payment";
      state.prepayProrated = true;
      state.useDsr = false;
      state.annualIncome = 60000000;
      state.existingAnnualDebt = 0;
      state.dsrLimit = 40;
      state.stressRate = 1.5;
      syncInputsFromState();
      recalculateAndRender();
      showToast("기본 조건으로 초기화했어요.");
    });

    $("btnScrollResult").addEventListener("click", function () {
      $("resultSection").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function applyConfig() {
    if (Config.siteTitle) $("siteTitle").textContent = Config.siteTitle;
    if (Config.siteSubtitle) $("siteSubtitle").textContent = Config.siteSubtitle;

    const blogLink = $("blogBackLink");
    if (Config.blogUrl && Config.blogUrl.trim()) {
      blogLink.href = Config.blogUrl.trim();
      blogLink.innerHTML = "<span>← " + (Config.blogName || "블로그") + "</span>";
      blogLink.classList.remove("hidden");
    }
  }

  function init() {
    applyConfig();
    loadStateFromURL();
    syncInputsFromState();
    bindEvents();
    recalculateAndRender();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
