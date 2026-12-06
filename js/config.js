/**
 * 사이트 기본 설정 파일
 * 네이버 블로그 링크나 사이트 이름을 바꾸고 싶다면 이 파일만 수정하세요.
 */
window.LOAN_CALC_CONFIG = {
  // 사이트 제목 & 부제목
  siteTitle: "스마트 대출계산기",
  siteSubtitle: "원리금균등 · 원금균등 · 만기일시 · 거치 · 중도상환 · DSR 한눈에 계산",

  // 내 네이버 블로그 연동 설정
  // 예: blogUrl: "https://blog.naver.com/내아이디"
  // 비워두면(""): 블로그 돌아가기 버튼이 자동으로 숨겨집니다.
  blogUrl: "",
  blogName: "내 네이버 블로그",

  // 기본 입력값 (처음 접속 시 보여줄 대표 예시)
  defaults: {
    principal: 300000000,   // 3억원
    annualRate: 4.2,        // 연 4.2%
    termMonths: 360,        // 30년 (360개월)
    termUnit: "years",      // "years" | "months"
    method: "equal_payment" // "equal_payment" | "equal_principal" | "bullet"
  }
};
