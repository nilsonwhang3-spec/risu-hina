아카라이브(arca.live)에 붙여넣을 HTML을 쓸 때의 제약. 챗로그·소개글·요약 무엇이든
이 규칙을 지켜야 게시 후에도 모양이 남는다.

아카라이브는 Froala WYSIWYG 에디터를 쓰고, 서버 새니타이저가 많은 CSS와 태그를
조용히 제거한다. **제거되면 오류가 아니라 그냥 사라진다** — 붙여넣기 전에는
멀쩡해 보이고 게시 후에 무너지므로, 처음부터 통과하는 것만 쓰는 편이 빠르다.

결과물은 `out/` 에 저장하고, 사용자가 복사해 붙여넣을 수 있게 HTML 그대로 둔다.

**손으로 한 덩어리 HTML 을 쓰지 말고 `scripts/arca_build.py` 로 조립한다.** 색은 맨 위 팔레트
상수(역할별: base·surface·paper·ink·accent·text·mute)에, 크기는 부품 함수의 px 인자에 모아 두면
나중에 "배경 좀 밝게", "카드 한 줄에 둘씩" 같은 요청을 한 곳만 고쳐 다시 빌드할 수 있다.
`<style>` 이 막혀 `var()` 를 못 쓰므로 이것이 유일한 "변수" 방법이다. 이 스크립트가 아래
'배경과 다크 테마'·'이미지 배치' 규칙을 자동으로 적용하고 검사한다.

---

## 핵심 규칙

**차단 CSS** (사용 시 속성 제거 또는 엘리먼트 삭제):
- 레이아웃: `flex`, `grid`, `position`, `z-index`, `overflow`, `gap`
- 효과: `transform`, `animation`, `transition`, `opacity`, `filter`, `backdrop-filter`
- 클리핑: `clip-path` → 엘리먼트 자체가 삭제됨
- 기타: `cursor`, `pointer-events`, `user-select`, `content`, `mix-blend-mode`
- 선택자: `::before`, `::after`, `:hover`, `:nth-child`, `@media`, `@keyframes`

**차단 태그**: `mark`, `small`, `big`, `code`, `kbd`, `audio`, `svg`, `form`, `input`, `select`, `textarea`, `button`, `script`, `style`, `link`, `dl`, `dt`, `dd`

**허용 레이아웃 방식**:
- `display: table` + `display: table-cell` (수평 분할 — 양쪽 모두 필요)
- `display: inline-block` (개별 블록 요소)
- `display: inline-flex` (버튼 행, 배지 — `gap` 대신 `&nbsp;` 사용)
- `float: right` (`<summary>` 안에서만 검증됨)

**허용 CSS**: `color`, `background`, `background-color`, `linear-gradient()`, `radial-gradient()`, `font-*`, `letter-spacing`, `word-spacing`, `line-height`, `text-align`, `text-indent`, `text-decoration`, `text-transform`, `vertical-align`, `padding`, `margin`, `border`, `border-radius`, `border-collapse`, `border-image`, `width`, `max-width`, `min-width`, `height`, `min-height`, `box-shadow`, `text-shadow`, `calc()`, `clamp()`, `font-variant`, `list-style: none`

**필수 패턴**:
- 모든 스타일은 `style=""` 인라인으로
- 빈 `<span>`/`<div>`에는 `&nbsp;` 삽입 (아니면 Froala가 삭제)
- `opacity` 대신 `rgba(R,G,B,A)` 알파 채널 사용
- `border-image`와 `border-radius` 동시 사용 불가 (CSS 스펙 제한)
- `<blockquote>` 스타일은 내부 `<div>`에 적용 (직접 적용 시 제거됨)
- `<table>` 스타일은 `style` 속성으로 (`border`, `cellpadding` HTML 속성 차단)
- `<a>` 태그에 `target="_blank" rel="noopener noreferrer"` 필수
- `<code>` 대신 `<span style="font-family:monospace;...">` 사용
- HTML 주석 `<!-- -->` 자동 삭제됨
- `<style>` 태그 차단 → CSS 변수 `var()` 사용 불가

---

## 배경과 다크 테마

아카라이브는 라이트/다크 테마가 있고, **다크 테마 스크립트가 글 안의 색을 고친다.** 페이지 배경
`#222` 를 기준으로 대비를 재서 다음을 지운다:

| 대상 | 지워지는 조건 | 대처 (`arca_safe()` 가 자동으로) |
|---|---|---|
| 밝은 **단색** 배경 (`background:#f0e8d8`) | `#222` 대비 6 초과 → `initial` | 같은 색 그라디언트 `background:linear-gradient(#f0e8d8,#f0e8d8)` 로 쓴다 — 그라디언트는 남는다 |
| 어두운 글자색 (`color:#333333`) | `#222` 대비 3 미만이고 그 요소에 자기 배경이 없음 | 거의 투명한 배경 `background-color:rgba(0,0,0,0.004)` 를 덧붙인다 |
| `rgba()` 배경 | 지워지지 않음 | 그대로 써도 된다 |

**전체를 감싸는 바깥 틀 하나에 배경을 주면 살아남지 않는다.** 게시 후 바깥 틀 배경이 사라지고 안의
글자가 페이지 색 위에 뜬다. 대신 내용을 **블록(띠)** 으로 나누고 띠마다 전체 폭 배경을 직접 준다:

- 첫 띠만 위 여백(약 26px)과 위→아래 그라디언트, 마지막 띠만 아래 여백(약 18px)
- 중간 띠는 위 0 · 아래 1px 여백 → 이어 붙으면 한 장의 판처럼 보인다
- 단색 띠도 `linear-gradient(c,c)` 로 쓴다 (위 표의 이유)
- 띠 안에 밝은 "종이" 카드를 얹는 식(어두운 바탕 + 밝은 면)이 양쪽 테마에서 가장 안정적이다

`build(blocks, PAL)` 이 블록 목록을 띠로 감싸고 보정·압축까지 한다.

**태그 사이 줄바꿈·공백을 남기지 않는다.** 에디터가 빈 문단(`<p><br></p>`)으로 바꿔 띠 사이에 틈이
생긴다. 최종 HTML 은 한 줄로 압축한다 (`arca_safe()` 가 한다).

---

## 이미지 배치 (모바일 포함)

붙여넣는 방법이 규칙을 정한다: **미리보기 페이지를 브라우저로 열어 화면을 복사해 아카 에디터에
붙여넣는다** (이미지가 아카 CDN 으로 다시 올라간다). 이때 `%` 폭은 복사하던 순간의 px 값으로
굳어 버린다. 그래서 **처음부터 px 고정 폭**을 쓰고, 반응형은 `inline-block` 의 자연스러운 줄바꿈으로 얻는다
(`@media` 는 막혀 있다).

- 패턴: `display:inline-block;width:Npx;vertical-align:top;margin:4px` 감싸개 + 안의 `<img style="width:(N-2)px;border:1px solid …">`
  + 아래 캡션 div (작은 글씨, 가운데). `figure()` 가 만든다.
- 이런 감싸개들을 `text-align:center` 부모(`gallery()`) 안에 나란히 두면 PC 에서는 여러 열, 폰에서는 한 열로 접힌다.
- **한 요소는 300px 안팎 이하**로. 폰 폭 360px 에서 띠 좌우 여백(10px×2)과 카드 안쪽 여백을 빼면
  약 320~340px 가 남는다. 그리드를 담는 카드는 좌우 안쪽 여백을 줄인다(예: 6px).
- 크기 예: 인물 카드 약 270px(PC 3열 · 폰 1열), 썸네일 둘을 한 카드에 120px 안팎씩, 갤러리 190px 안팎(PC 4열).
  정확한 수는 봇마다 정한다 — 원칙은 "고정 px, 감싸개 = 이미지 + 테두리, 300px 이하".
- 이미지에 `width=`/`height=` HTML 속성이나 `max-width:100%` 를 쓰지 않는다.
- 하나를 강조할 때는 고리 그림자: `box-shadow:0 0 0 4px <바탕색>,0 0 0 5px rgba(...),0 8px 26px rgba(0,0,0,.5)`.
- 이미지 수는 줄인다. 한 인물의 복장이 여럿이면 대표 몇 장만 싣고 나머지는 이름만 적는다.
- 이미지 주소는 영어 파일명(한글 URL 피함), webp, 큰 표지는 1024px 안팎으로 줄여 둔다.

**표 대신 div 목록.** 키-값 정보를 `<table>` 로 쓰면 폰에서 오른쪽으로 넘친다. 제목 줄 아래 값 줄을
두는 div 행(`kv()`)으로 쓴다.

---

## 작업 흐름과 검사

1. 팔레트·크기 상수 → 부품 함수 → 블록 목록 순서로 스크립트를 짠다 (`out/` 아래 .py 로 남겨 두면 다음 수정이 쉽다).
2. `html = build(blocks, PAL)` — 차단 구문·div 짝·폰 폭 초과·`%` 폭이 있으면 멈추고 목록을 보여 준다.
3. `write_outputs(html, 'out/<이름>')` → `.md`(붙여넣을 한 줄) + `.html`(다크 페이지 `#2a2a2a` · 최대 폭 960 · `<details open>` 미리보기).
4. 사용자에게는 "미리보기 .html 을 브라우저로 열어 전체 선택·복사 후 아카 에디터에 붙여넣기" 를 안내한다.
5. 가능하면 미리보기를 360px 폭과 라이트/다크 양쪽에서 직접 본다 (view_image 로 스크린샷 확인).

---

## 에디터 자동 동작

| 동작 | 설명 |
|------|------|
| 빈 엘리먼트 제거 | 텍스트 없는 `<span>`/`<div>` → 삭제. `&nbsp;` 삽입으로 방지 |
| 태그 변환 | `<b>`→`<strong>`, `<i>`→`<em>`, `<strike>`→`<s>` |
| blockquote 스타일 제거 | 직접 스타일 제거됨. 내부 `<div>`에 적용 |
| img 자동 처리 | `src`가 아카 CDN으로 재작성, `onerror` 제거, `class="fr-fic fr-dii"` 추가 |
| table 속성 제거 | `border`/`cellpadding` HTML 속성 → `style`로 대체 |
| 빈 `<p>` | `<p><br></p>`로 변환 |

---

## 허용 태그 전체 목록

```
strong, em, u, s, del, ins, sub, sup, pre, a, img, video, iframe
span, div, br, hr, p, h1-h6
blockquote (style 속성 제거됨 → 내부 div/span에 스타일)
details, summary
ul, ol, li
table, thead, tbody, tfoot, tr, th, td
ruby, rt, time
```

---

## 차단 구문 상세

- `<style>` 태그, 외부 CSS, 커스텀 클래스
- HTML 주석 `<!-- -->` (자동 삭제)
- `onclick`, `onmouseover` 등 모든 이벤트 핸들러
- `javascript:` URL (인코딩/중화됨)
- `<table>`의 `border`, `cellpadding` HTML 속성 (style 사용)
- CSS `var()` — 새니타이저가 통과시키지만 `<style>` 차단으로 변수 선언 불가

---

## 코드 블록 대체 패턴

`<code>` 태그가 차단되므로 `<span>`이나 `<pre>`로 대체한다.

### 인라인 코드

```html
<span style="background:#1a0f2e;color:#c89ef0;padding:2px 6px;border-radius:4px;font-size:11px;font-family:monospace;">code</span>
```

### 멀티라인 코드

줄바꿈은 `<br>`, 들여쓰기는 `&nbsp;` 반복.
`white-space:pre-wrap`에만 의존하면 새니타이저가 제거 시 한 줄로 출력될 수 있다.

```html
<div style="font-family:monospace;background:#0d1117;padding:16px;border-radius:8px;border:1px solid #30363d;color:#c9d1d9;font-size:12px;line-height:1.8;">
  <span style="color:#8b949e;">// Comment</span><br>
  <span style="color:#ff7b72;">const</span> <span style="color:#79c0ff;">x</span> = {<br>
  &nbsp;&nbsp;key: <span style="color:#a5d6ff;">"value"</span><br>
  };
</div>
```

### Diff 스타일

```html
<pre style="background:#0d0812;color:#e8d5f0;padding:14px 16px;border-radius:8px;font-size:12px;line-height:1.8;border:1px solid #2a1a2a;box-shadow:0 2px 12px rgba(0,0,0,0.4);border-left:3px solid #6c5ce7;">
<span style="color:#ff6b6b;text-decoration:line-through;">- removed line</span>
<span style="color:#80c080;">+ added line</span>
<span style="color:#888;">// unchanged</span>
</pre>
```

---

## 루비

```html
<ruby>東<rt>ひがし</rt></ruby><ruby>京<rt>きょう</rt></ruby>
```

---

## 타이포그래피 표현

```html
<!-- 드라마틱 타이틀 -->
<div style="font-size:36px;font-weight:900;letter-spacing:-1px;line-height:1.1;color:#fff;text-shadow:0 4px 20px rgba(0,0,0,0.8);">TITLE</div>

<!-- 속삭임 -->
<span style="font-size:11px;letter-spacing:6px;text-transform:uppercase;color:rgba(180,180,200,0.5);">whisper text</span>

<!-- 스몰캡스 -->
<span style="font-variant:small-caps;font-weight:bold;font-size:1.1em;letter-spacing:2px;">Official Notice</span>

<!-- 물결 밑줄 강조 -->
<span style="text-decoration:underline wavy #e74c3c;">dangerous text</span>
```

---

## 색상 휠 레퍼런스

선택에 막혔을 때 참고:

```
WARM:  red #c44848 · orange #d4843c · amber #f4a853 · yellow #d4c44c
NEUT:  gold #d4a44c · bronze #a88448 · taupe #a08870 · gray #606870
COOL:  teal #4ab8a8 · cyan #5db8f0 · blue #5a8fd8 · indigo #7a68d8
COLD:  violet #9a7ad8 · magenta #d868a8 · pink #c47a9a · rose #d86878
```

---
