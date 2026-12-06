/**
 * 한국 금융 표준 대출 계산 엔진 (Pure JS, DOM 의존성 없음)
 * - 원리금균등분할상환 (equal_payment)
 * - 원금균등분할상환 (equal_principal)
 * - 만기일시상환 (bullet)
 * - 거치기간 (graceMonths)
 * - 중도상환 시뮬레이션 (기간 유지 vs 기간 단축, 3년 잔존기간 일할 수수료 / 고정 수수료)
 * - DSR 계산 및 스트레스 DSR 가산금리, 최대 대출 가능 한도 역산
 */
(function (global) {
  "use strict";

  /**
   * 숫자를 반올림하여 정수로 반환 (원 단위)
   */
  function roundWon(value) {
    return Math.round(Number(value) || 0);
  }

  /**
   * 원리금균등 월 납입금(PMT) 계산 (소수 유지)
   */
  function calcPMT(principal, monthlyRate, months) {
    if (months <= 0 || principal <= 0) return 0;
    if (monthlyRate === 0) return principal / months;
    const factor = Math.pow(1 + monthlyRate, months);
    return (principal * (monthlyRate * factor)) / (factor - 1);
  }

  /**
   * 월 납입액(PMT)이 주어졌을 때 최대 대출 가능 원금(PV) 역산
   */
  function calcPV(monthlyPayment, monthlyRate, months) {
    if (months <= 0 || monthlyPayment <= 0) return 0;
    if (monthlyRate === 0) return monthlyPayment * months;
    const factor = Math.pow(1 + monthlyRate, months);
    return (monthlyPayment * (factor - 1)) / (monthlyRate * factor);
  }

  /**
   * 중도상환 수수료 계산
   * 한국 은행 표준: 중도상환금액 × 수수료율 × (잔존기간 / 기준면제기간(기본 3년=36개월))
   * 단, 대출기간이 기준면제기간보다 짧은 경우 기준기간 = 대출기간
   */
  function calcPrepaymentFee(prepayAmount, feeRatePercent, prepayMonth, totalMonths, feeWaiverMonths, prorated) {
    if (prepayAmount <= 0 || feeRatePercent <= 0) return 0;
    const rate = feeRatePercent / 100;

    if (!prorated) {
      return roundWon(prepayAmount * rate);
    }

    const baseMonths = Math.min(feeWaiverMonths || 36, totalMonths);
    if (prepayMonth >= baseMonths) {
      return 0; // 면제기간 경과
    }
    const remainingRatio = Math.max(0, (baseMonths - prepayMonth) / baseMonths);
    return roundWon(prepayAmount * rate * remainingRatio);
  }

  /**
   * 기본 상환 스케줄 생성 (중도상환 옵션 포함)
   */
  function simulateLoan(rawParams) {
    const principal = Math.max(0, Number(rawParams.principal) || 0);
    const annualRate = Math.max(0, Number(rawParams.annualRate) || 0);
    const totalMonths = Math.max(1, Math.floor(Number(rawParams.totalMonths) || 1));
    const method = rawParams.method || "equal_payment";
    const useGrace = Boolean(rawParams.useGrace);
    const rawGrace = useGrace ? Math.max(0, Math.floor(Number(rawParams.graceMonths) || 0)) : 0;
    // 만기일시상환은 거치기간 개념이 별도 적용되지 않음
    const graceMonths = method === "bullet" ? 0 : Math.min(rawGrace, Math.max(0, totalMonths - 1));

    const monthlyRate = annualRate / 100 / 12;
    const repayMonths = totalMonths - graceMonths;

    // 중도상환 설정
    const prepayCfg = rawParams.prepayment && rawParams.prepayment.enabled ? rawParams.prepayment : null;
    const prepayMonth = prepayCfg ? Math.max(1, Math.min(totalMonths - 1, Math.floor(Number(prepayCfg.month) || 1))) : 0;
    const requestedPrepayAmount = prepayCfg ? Math.max(0, Number(prepayCfg.amount) || 0) : 0;
    const prepayMode = prepayCfg ? (prepayCfg.mode || "reduce_payment") : "reduce_payment"; // "reduce_payment" | "reduce_term"
    const prepayFeeRate = prepayCfg ? Math.max(0, Number(prepayCfg.feeRate) || 0) : 0;
    const prepayWaiverMonths = prepayCfg ? Math.max(1, Math.floor(Number(prepayCfg.waiverMonths) || 36)) : 36;
    const prepayProrated = prepayCfg ? (prepayCfg.prorated !== false) : true;

    const schedule = [];
    let balance = principal;
    let totalInterest = 0;
    let totalPrincipalPaid = 0;

    // 초기 월 납입기준 계산
    let currentPMT = method === "equal_payment" ? calcPMT(principal, monthlyRate, repayMonths) : 0;
    let currentFixedPrincipal = method === "equal_principal" ? principal / repayMonths : 0;

    let actualPrepayAmount = 0;
    let prepayFee = 0;
    let prepayApplied = false;
    let monthlyPaymentAfterPrepay = null;
    let originalMonthlyPaymentAfterGrace = method === "equal_payment" ? roundWon(currentPMT) : null;

    for (let month = 1; month <= totalMonths; month++) {
      if (balance <= 0) break;

      const isGrace = month <= graceMonths;
      const isFinalScheduledMonth = month === totalMonths;
      const interest = roundWon(balance * monthlyRate);
      let principalPaid = 0;

      if (method === "bullet") {
        principalPaid = isFinalScheduledMonth ? balance : 0;
      } else if (isGrace) {
        principalPaid = 0;
      } else if (method === "equal_payment") {
        if (isFinalScheduledMonth) {
          principalPaid = balance;
        } else {
          const targetPayment = roundWon(currentPMT);
          principalPaid = Math.max(0, targetPayment - interest);
          if (principalPaid >= balance) {
            principalPaid = balance;
          }
        }
      } else if (method === "equal_principal") {
        if (isFinalScheduledMonth) {
          principalPaid = balance;
        } else {
          principalPaid = roundWon(currentFixedPrincipal);
          if (principalPaid >= balance) {
            principalPaid = balance;
          }
        }
      }

      balance = Math.max(0, balance - principalPaid);

      // 중도상환 처리 (해당 회차 정기 납입 직후 추가 상환)
      let extraPrepay = 0;
      if (prepayCfg && month === prepayMonth && requestedPrepayAmount > 0 && balance > 0) {
        extraPrepay = Math.min(requestedPrepayAmount, balance);
        balance = Math.max(0, balance - extraPrepay);
        actualPrepayAmount = extraPrepay;
        prepayFee = calcPrepaymentFee(
          extraPrepay,
          prepayFeeRate,
          month,
          totalMonths,
          prepayWaiverMonths,
          prepayProrated
        );
        prepayApplied = true;

        // 중도상환 이후 납입조건 재계산
        if (balance > 0) {
          const remainingMonthsAfter = totalMonths - month;
          const remainingGraceAfter = Math.max(0, graceMonths - month);
          const remainingRepayMonths = Math.max(1, remainingMonthsAfter - remainingGraceAfter);

          if (prepayMode === "reduce_payment") {
            if (method === "equal_payment") {
              currentPMT = calcPMT(balance, monthlyRate, remainingRepayMonths);
              monthlyPaymentAfterPrepay = roundWon(currentPMT);
            } else if (method === "equal_principal") {
              currentFixedPrincipal = balance / remainingRepayMonths;
              const nextInterest = roundWon(balance * monthlyRate);
              monthlyPaymentAfterPrepay = roundWon(currentFixedPrincipal) + nextInterest;
            } else if (method === "bullet") {
              monthlyPaymentAfterPrepay = roundWon(balance * monthlyRate);
            }
          } else if (prepayMode === "reduce_term") {
            // 월 납입금 유지 -> 자연스럽게 잔액이 0이 되는 시점에 조기 완납됨
            if (method === "equal_payment") {
              monthlyPaymentAfterPrepay = roundWon(currentPMT);
              // 거치기간 중 중도상환이었다면 거치 종료 후 원래 PMT 유지
              if (currentPMT <= balance * monthlyRate && monthlyRate > 0) {
                currentPMT = calcPMT(balance, monthlyRate, remainingRepayMonths);
                monthlyPaymentAfterPrepay = roundWon(currentPMT);
              }
            } else if (method === "equal_principal") {
              const nextInterest = roundWon(balance * monthlyRate);
              monthlyPaymentAfterPrepay = roundWon(currentFixedPrincipal) + nextInterest;
            } else if (method === "bullet") {
              monthlyPaymentAfterPrepay = roundWon(balance * monthlyRate);
            }
          }
        } else {
          monthlyPaymentAfterPrepay = 0;
        }
      }

      const regularPayment = principalPaid + interest;
      totalInterest += interest;
      totalPrincipalPaid += principalPaid + extraPrepay;

      schedule.push({
        month: month,
        year: Math.ceil(month / 12),
        isGrace: isGrace,
        principalPaid: principalPaid,
        interestPaid: interest,
        regularPayment: regularPayment,
        prepayment: extraPrepay,
        totalOutflow: regularPayment + extraPrepay,
        remainingBalance: balance
      });

      if (balance <= 0) break;
    }

    const actualMonths = schedule.length;
    const firstRow = schedule[0] || { regularPayment: 0, interestPaid: 0, principalPaid: 0 };
    const lastRow = schedule[actualMonths - 1] || firstRow;

    // 거치 종료 후 첫 상환 회차
    const firstRepayRow = schedule.find(function (row) { return !row.isGrace; }) || firstRow;
    const regularPaymentsOnly = schedule.map(function (r) { return r.regularPayment; });
    const avgMonthlyPayment = actualMonths > 0
      ? roundWon(regularPaymentsOnly.reduce(function (a, b) { return a + b; }, 0) / actualMonths)
      : 0;

    // 연도별 집계
    const yearlySummary = [];
    const yearMap = {};
    for (let i = 0; i < schedule.length; i++) {
      const row = schedule[i];
      if (!yearMap[row.year]) {
        yearMap[row.year] = {
          year: row.year,
          monthsCount: 0,
          principalPaid: 0,
          interestPaid: 0,
          prepayment: 0,
          totalPayment: 0,
          endingBalance: row.remainingBalance
        };
        yearlySummary.push(yearMap[row.year]);
      }
      const y = yearMap[row.year];
      y.monthsCount += 1;
      y.principalPaid += row.principalPaid;
      y.interestPaid += row.interestPaid;
      y.prepayment += row.prepayment;
      y.totalPayment += row.regularPayment + row.prepayment;
      y.endingBalance = row.remainingBalance;
    }

    return {
      params: {
        principal: principal,
        annualRate: annualRate,
        totalMonths: totalMonths,
        method: method,
        graceMonths: graceMonths
      },
      summary: {
        principal: principal,
        totalInterest: totalInterest,
        totalPayment: principal + totalInterest,
        firstMonthPayment: firstRow.regularPayment,
        firstRepayMonthPayment: firstRepayRow.regularPayment,
        lastMonthPayment: lastRow.regularPayment,
        avgMonthlyPayment: avgMonthlyPayment,
        graceMonthlyPayment: graceMonths > 0 ? firstRow.interestPaid : 0,
        actualMonths: actualMonths,
        savedMonths: Math.max(0, totalMonths - actualMonths),
        originalMonthlyPaymentAfterGrace: originalMonthlyPaymentAfterGrace
      },
      prepaymentResult: prepayApplied ? {
        applied: true,
        month: prepayMonth,
        amount: actualPrepayAmount,
        fee: prepayFee,
        mode: prepayMode,
        monthlyPaymentAfter: monthlyPaymentAfterPrepay,
        actualMonths: actualMonths,
        savedMonths: Math.max(0, totalMonths - actualMonths)
      } : null,
      schedule: schedule,
      yearlySummary: yearlySummary
    };
  }

  /**
   * 3가지 상환방식 비교 + 거치기간 추가이자 + 중도상환 절감효과 통합 계산
   */
  function calculateAll(params) {
    // 1. 현재 선택된 옵션 그대로 계산
    const active = simulateLoan(params);

    // 2. 중도상환 미적용 기준(베이스라인) 계산 — 중도상환 절감액 산출용
    const baseParamsNoPrepay = Object.assign({}, params, { prepayment: null });
    const baseline = simulateLoan(baseParamsNoPrepay);

    // 3. 거치기간 미적용 기준 계산 — 거치기간 추가 이자 산출용
    let graceExtraInterest = 0;
    if (params.useGrace && params.graceMonths > 0 && params.method !== "bullet") {
      const noGraceParams = Object.assign({}, baseParamsNoPrepay, { useGrace: false, graceMonths: 0 });
      const noGraceResult = simulateLoan(noGraceParams);
      graceExtraInterest = Math.max(0, baseline.summary.totalInterest - noGraceResult.summary.totalInterest);
    }

    // 4. 중도상환 순 절감 효과 보강
    let prepaymentComparison = null;
    if (active.prepaymentResult && active.prepaymentResult.applied) {
      const savedInterest = Math.max(0, baseline.summary.totalInterest - active.summary.totalInterest);
      const netSavings = savedInterest - active.prepaymentResult.fee;
      prepaymentComparison = Object.assign({}, active.prepaymentResult, {
        baselineTotalInterest: baseline.summary.totalInterest,
        newTotalInterest: active.summary.totalInterest,
        savedInterest: savedInterest,
        netSavings: netSavings,
        baselineFirstRepayPayment: baseline.summary.firstRepayMonthPayment
      });
    }

    // 5. 3가지 상환방식 동시 비교 (동일 원금·금리·기간·거치 기준)
    const methods = ["equal_payment", "equal_principal", "bullet"];
    const comparison = {};
    for (let i = 0; i < methods.length; i++) {
      const m = methods[i];
      const res = simulateLoan(Object.assign({}, params, { method: m }));
      comparison[m] = {
        method: m,
        firstMonthPayment: res.summary.firstMonthPayment,
        firstRepayMonthPayment: res.summary.firstRepayMonthPayment,
        lastMonthPayment: res.summary.lastMonthPayment,
        avgMonthlyPayment: res.summary.avgMonthlyPayment,
        totalInterest: res.summary.totalInterest,
        totalPayment: res.summary.totalPayment,
        actualMonths: res.summary.actualMonths
      };
    }

    // 6. DSR 계산 (옵션 활성화 시)
    let dsrResult = null;
    if (params.dsr && params.dsr.enabled) {
      dsrResult = calculateDSR(params, params.dsr);
    }

    return {
      active: active,
      baseline: baseline,
      graceExtraInterest: graceExtraInterest,
      prepaymentComparison: prepaymentComparison,
      comparison: comparison,
      dsr: dsrResult
    };
  }

  /**
   * DSR (총부채원리금상환비율) 계산 및 최대 대출 한도 역산
   * - 스트레스 DSR 가산금리 반영 가능
   */
  function calculateDSR(loanParams, dsrParams) {
    const annualIncome = Math.max(0, Number(dsrParams.annualIncome) || 0);
    const existingAnnualDebt = Math.max(0, Number(dsrParams.existingAnnualDebt) || 0);
    const dsrLimitPercent = Math.max(1, Number(dsrParams.limitPercent) || 40);
    const stressRate = Math.max(0, Number(dsrParams.stressRate) || 0);

    const principal = Math.max(0, Number(loanParams.principal) || 0);
    const baseRate = Math.max(0, Number(loanParams.annualRate) || 0);
    const effectiveRate = baseRate + stressRate;
    const totalMonths = Math.max(1, Math.floor(Number(loanParams.totalMonths) || 1));
    const years = totalMonths / 12;
    const method = loanParams.method || "equal_payment";
    const monthlyRate = effectiveRate / 100 / 12;

    // 이번 대출의 DSR 산정용 연간 원리금 상환액 계산
    let newLoanAnnualDebt = 0;
    const effectiveYears = Math.max(1, years);
    if (principal > 0) {
      if (method === "equal_payment") {
        // 원리금균등: (스트레스 금리 적용) 월 원리금 × min(12, 총개월수)
        const pmt = calcPMT(principal, monthlyRate, totalMonths);
        newLoanAnnualDebt = roundWon(pmt * Math.min(12, totalMonths));
      } else if (method === "equal_principal") {
        // 원금균등: (총 원금 + 총 이자) / max(1, 대출기간(년))
        const sim = simulateLoan({
          principal: principal,
          annualRate: effectiveRate,
          totalMonths: totalMonths,
          method: "equal_principal",
          useGrace: false
        });
        newLoanAnnualDebt = roundWon((principal + sim.summary.totalInterest) / effectiveYears);
      } else {
        // 만기일시상환: 연간 이자 + 원금/산정만기 (최소 1년)
        const annualInterest = principal * (effectiveRate / 100);
        newLoanAnnualDebt = roundWon(annualInterest + principal / effectiveYears);
      }
    }

    const totalAnnualDebt = newLoanAnnualDebt + existingAnnualDebt;
    const dsrRatio = annualIncome > 0 ? (totalAnnualDebt / annualIncome) * 100 : 0;
    const newLoanDsrRatio = annualIncome > 0 ? (newLoanAnnualDebt / annualIncome) * 100 : 0;
    const existingDsrRatio = annualIncome > 0 ? (existingAnnualDebt / annualIncome) * 100 : 0;

    // DSR 한도 기준 최대 대출 가능 금액 역산 (스트레스금리 적용 기준)
    const maxAnnualDebtAllowed = annualIncome * (dsrLimitPercent / 100);
    const availableAnnualDebt = Math.max(0, maxAnnualDebtAllowed - existingAnnualDebt);
    const monthsPerYear = Math.min(12, totalMonths);
    const availableMonthlyPayment = availableAnnualDebt / monthsPerYear;

    let maxLoanAmount = 0;
    if (availableAnnualDebt > 0) {
      if (method === "bullet") {
        const annualRateDec = effectiveRate / 100;
        const denom = annualRateDec + 1 / effectiveYears;
        maxLoanAmount = denom > 0 ? roundWon(availableAnnualDebt / denom) : 0;
      } else {
        // 원리금균등 기준 역산 (은행 DSR 한도 산출 표준)
        maxLoanAmount = roundWon(calcPV(availableMonthlyPayment, monthlyRate, totalMonths));
      }
    }

    let status = "safe"; // safe | caution | danger
    if (dsrRatio > dsrLimitPercent) {
      status = "danger";
    } else if (dsrRatio >= dsrLimitPercent * 0.75) {
      status = "caution";
    }

    return {
      annualIncome: annualIncome,
      existingAnnualDebt: existingAnnualDebt,
      newLoanAnnualDebt: newLoanAnnualDebt,
      totalAnnualDebt: totalAnnualDebt,
      effectiveRate: effectiveRate,
      stressRate: stressRate,
      limitPercent: dsrLimitPercent,
      dsrRatio: Number(dsrRatio.toFixed(2)),
      newLoanDsrRatio: Number(newLoanDsrRatio.toFixed(2)),
      existingDsrRatio: Number(existingDsrRatio.toFixed(2)),
      maxLoanAmount: maxLoanAmount,
      isWithinLimit: dsrRatio <= dsrLimitPercent,
      excessAmount: Math.max(0, principal - maxLoanAmount),
      status: status
    };
  }

  /**
   * 숫자를 한국식 금액 표기로 변환 (예: 350000000 -> "3억 5,000만원")
   */
  function formatKoreanCurrency(amount) {
    const num = Math.round(Number(amount) || 0);
    if (num === 0) return "0원";
    const sign = num < 0 ? "-" : "";
    const abs = Math.abs(num);

    const jo = Math.floor(abs / 1000000000000);
    const eok = Math.floor((abs % 1000000000000) / 100000000);
    const man = Math.floor((abs % 100000000) / 10000);
    const won = abs % 10000;

    const parts = [];
    if (jo > 0) parts.push(jo.toLocaleString("ko-KR") + "조");
    if (eok > 0) parts.push(eok.toLocaleString("ko-KR") + "억");
    if (man > 0) parts.push(man.toLocaleString("ko-KR") + "만");
    if (won > 0 && jo === 0 && eok === 0) {
      parts.push(won.toLocaleString("ko-KR"));
    } else if (won > 0 && parts.length < 2) {
      parts.push(won.toLocaleString("ko-KR"));
    }

    return sign + parts.join(" ") + "원";
  }

  function formatWon(amount) {
    return Math.round(Number(amount) || 0).toLocaleString("ko-KR") + "원";
  }

  const LoanEngine = {
    calcPMT: calcPMT,
    calcPV: calcPV,
    calcPrepaymentFee: calcPrepaymentFee,
    simulateLoan: simulateLoan,
    calculateAll: calculateAll,
    calculateDSR: calculateDSR,
    formatKoreanCurrency: formatKoreanCurrency,
    formatWon: formatWon
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = LoanEngine;
  } else {
    global.LoanEngine = LoanEngine;
  }
})(typeof window !== "undefined" ? window : globalThis);
