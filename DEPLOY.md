# 무료 배포 & 네이버 블로그 연동 가이드

이 프로젝트는 **별도 빌드 도구(Node.js 등) 없이 바로 배포되는 정적 웹앱**입니다.
아래 방법 중 편한 곳으로 무료 배포한 뒤, 네이버 블로그 본문에 링크 카드나 버튼으로 연결해 보세요.

---

## 1단계: 내 블로그 주소 연결 (선택)

`js/config.js` 파일을 열어 `blogUrl`과 `blogName`을 본인 네이버 블로그로 입력하면, 계산기 우측 상단에 **"← 내 블로그"** 돌아가기 버튼이 자동으로 표시됩니다.

```js
window.LOAN_CALC_CONFIG = {
  siteTitle: "스마트 대출계산기",
  blogUrl: "https://blog.naver.com/내블로그아이디",
  blogName: "내 블로그"
};
```

---

## 2단계: 무료 배포 (3가지 중 택 1)

### 방법 A. Netlify Drop (가장 쉬움 · 30초 완료)
1. [https://app.netlify.com/drop](https://app.netlify.com/drop) 에 접속해 무료 회원가입/로그인합니다.
2. 이 프로젝트 폴더(`Loan-Calculator`)를 브라우저 화면에 그대로 **드래그 앤 드롭**합니다.
3. 즉시 `https://xxxx.netlify.app` 무료 주소가 생성됩니다! (Site configuration에서 원하는 이름으로 변경 가능)

### 방법 B. GitHub Pages (영구 무료 · 추천)
이미 `.github/workflows/deploy-pages.yml` 자동 배포 설정이 포함되어 있습니다.
1. GitHub에 새 저장소(예: `loan-calculator`)를 만듭니다.
2. 이 폴더를 Git으로 푸시합니다:
   ```powershell
   git init
   git add .
   git commit -m "Initial loan calculator"
   git branch -M main
   git remote add origin https://github.com/내아이디/loan-calculator.git
   git push -u origin main
   ```
3. GitHub 저장소의 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 선택합니다.
4. 약 1분 뒤 `https://내아이디.github.io/loan-calculator/` 주소로 배포됩니다.

### 방법 C. Cloudflare Pages / Vercel
- GitHub 저장소 연결 또는 폴더 업로드만으로 무료 HTTPS 배포가 완료됩니다(`vercel.json` 포함).

---

## 3단계: 공유 링크 카드(OG) 주소 최종 반영 ★중요★

네이버 블로그와 카카오톡은 **절대 주소(`https://...`)**로 적혀 있어야 링크 카드 썸네일(`og-image.png`)을 정상 표시합니다.

배포가 끝나고 본인의 사이트 주소(예: `https://my-loan-calc.netlify.app`)가 생기면, `index.html`에서 `YOUR-DOMAIN.example` 4곳을 본인 주소로 바꿔 다시 올려 주세요:

```html
<meta property="og:url" content="https://내배포주소/" />
<meta property="og:image" content="https://내배포주소/assets/og-image.png" />
<meta property="og:image:secure_url" content="https://내배포주소/assets/og-image.png" />
<meta name="twitter:image" content="https://내배포주소/assets/og-image.png" />
```

---

## 4단계: 네이버 블로그 본문에 예쁘게 넣는 팁

1. **기본 링크 카드 삽입**: 스마트에디터 ONE 본문에 배포된 URL을 붙여넣고 엔터를 치면 `og-image.png`가 들어간 미리보기 카드가 자동 생성됩니다.
2. **글 주제에 딱 맞는 조건이 미리 입력된 링크 넣기 (꿀팁!)**:
   - 예를 들어 *"주택담보대출 3억 4.2% 30년 월 상환액"* 포스팅을 쓸 때, 계산기에서 해당 조건을 입력한 뒤 **"🔗 현재 조건 링크 복사"** 버튼을 눌러 복사된 URL을 블로그 본문에 넣으면, 독자가 클릭하자마자 그 조건이 그대로 채워진 계산기 화면이 열립니다!
3. **이미지 버튼 활용**: 본문에 깔끔한 버튼 이미지("👉 내 조건으로 대출 이자 바로 계산하기")를 올리고 해당 이미지에 계산기 URL을 링크로 걸면 클릭률이 훨씬 높아집니다.
4. **OG 썸네일이 바로 안 바뀔 때**: 네이버 블로그나 카톡이 예전 정보를 캐싱한 경우, URL 뒤에 `?v=2`를 붙이거나 [카카오톡 OG 캐시 초기화 도구](https://developers.kakao.com/tool/debugger/sharing)를 사용하면 즉시 갱신됩니다.
