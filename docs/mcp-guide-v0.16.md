# Risu Hina v0.16.0: 내 AI 에이전트를 RisuAI 봇 작업에 연결하기

> **⚠️ 주의사항**
>
> 1. NSFW 요소를 다룰 때는 모든 등장인물이 명확히 '성인'임을 명시한 작품이어야 합니다.
> 2. 구독제 AI Subscription을 활용하실 때에는 학습과 로깅 옵션에 주의하시기 바랍니다.
> 3. risu-hina 및 제작자는 잘못된 사용에 대한 책임을 지지 않습니다. 각자의 책임하에 사용해 주세요.

Claude Code, Codex, Cursor, VS Code, Antigravity. 평소 쓰던 AI 에이전트에게 이렇게 말해 보세요.

> "지금 열린 봇 로어북에서 설정 충돌 찾아서 고쳐 줘."

**Risu Hina**는 RisuAI 봇 제작·수정 통합 플러그인입니다. MCP를 지원해서, 외부 AI 에이전트가 Risu Hina를 통해 봇을 직접 읽고 고칠 수 있습니다. v0.16.0에서는 이 연결을 훨씬 찾기 쉽고 설정하기 쉽게 바꿨습니다.

![Risu Hina v0.16.0 MCP 소개 만화](images/mcp-intro-comic.png)

**에이전트가 할 수 있는 일**

- 봇 카드, 로어북, 정규식, Lua 트리거, 에셋 읽기와 편집
- 챗 턴 읽기와 수정
- 백엔드의 파이썬 샌드박스로 대량 점검·가공

수정은 바로 덮어쓰지 않고 **제안(승인 큐)** 으로 쌓입니다. 승인한 것만 작업본에 들어가고, RisuAI에는 **반영**을 해야 써집니다. 승인은 패널에서 직접 할 수도 있고, 에이전트에게 "승인해 줘"라고 시킬 수도 있습니다. 직접 확인하고 싶다면 "제안만 하고 승인은 하지 마"라고 말해 두세요.

---

## 무엇이 달라졌나요?

### 1. 외부 AI 에이전트를 본격 지원합니다

Risu Hina 안의 에이전트 히나뿐 아니라, 이미 구독해서 쓰는 코딩 에이전트도 봇 작업에 투입할 수 있습니다.

### 2. 연결 버튼이 밖으로 나왔습니다

'고급 기능'에 숨어 있던 MCP가 이제 헤더의 **`[MCP 연결]` 상태칩**으로 항상 보입니다. 처음 누르면 4단계 마법사가 열립니다.

- 애드온이 설치되는 동안 다음 단계의 연결 경로와 클라이언트 설정을 미리 진행
- 클라이언트별 설정 원클릭 복사
- 접속이 됐는지 실시간 확인

### 3. 보안을 Tailscale 중심으로 다시 짰습니다

- 다른 기기에서 접속할 때는 `tailscale serve --bg 6020` 하나로 **내 tailnet 전용 HTTPS**를 만드는 방식을 권장합니다. 포트포워딩이나 직접 인증서를 설정할 필요가 없습니다.
- **같은 PC 접속과 일반 API까지 토큰이 항상 필요합니다.**

### ⚠️ 업그레이드 전에 꼭 읽어 주세요

- **백엔드와 플러그인을 함께 0.16.0으로 업데이트하세요.** 한쪽만 올리면 통신하지 않습니다.
  - 플러그인: RisuAI 자동 업데이트 또는 플러그인 화면의 `+`
  - 백엔드: 설정 → 정보 · 로그 → 백엔드 업데이트 (Docker는 `docker compose pull && docker compose up -d`)
- **같은 PC에서 쓰던 기존 사용자(PocketRisu 포함)는 대부분 할 일이 없습니다.** 업그레이드 후 최초 실행부터 **14일 안에** 직접 루프백(`127.0.0.1`)으로 접속하면, 플러그인이 기존 토큰을 **1회 자동 인계**받습니다.
- 자동 인계가 안 되는 경우(14일 경과, 이미 1회 사용, 프록시·다른 기기를 거친 접속 등)에는 백엔드의 `data/token.txt` 값을 ⚙ → **연결**에 직접 넣어 주세요. Docker는 `docker compose exec risu-hina cat /data/token.txt`로 확인합니다.

---

## 3분 만에 MCP 연결하기

**준비물**

- 실행 중인 Risu Hina 백엔드와 플러그인 (둘 다 0.16.0). 설치 방법은 [README](../README.md#설치)를 참고하세요.
- 패널이 백엔드에 연결된 상태
- MCP를 지원하는 AI 에이전트 (이미 설치되어 있어야 합니다)

(3분은 위 준비가 끝난 상태를 기준으로 한 대략적인 시간입니다.)

### Step 1. 헤더의 MCP 버튼 누르기

Risu Hina 패널 위쪽의 **MCP 상태칩**을 누릅니다. 아직 설정 전이라면 마법사가 열립니다. 백엔드 연결이나 토큰 입력이 덜 되어 있으면 연결 설정 화면이 먼저 열립니다.

![헤더 MCP 상태칩과 팝오버](images/mcp-01-header-chip.png)

마법사 1단계(**준비**)에서는 MCP 애드온이 자동으로 설치됩니다. 끝날 때까지 기다리지 않고 **다음**으로 넘어가도 됩니다.

설정을 마친 뒤에는 상태칩을 눌러 MCP를 켜고 끌 수 있고, 옆의 **▾**에서 접속 상태, 주소 복사, 설정 복사, 진단을 볼 수 있습니다.

### Step 2. 연결 경로 고르기

에이전트가 어디에서 접속하는지에 따라 고릅니다.

**Tailscale (권장)**: 다른 기기에서도 접속할 때

Tailscale을 설치하고 로그인한 뒤, **백엔드가 돌아가는 PC**에서 한 번만 실행합니다.

```sh
tailscale serve --bg 6020
tailscale serve status
```

`https://<기기이름>.<테일넷>.ts.net` 주소가 나옵니다. 마법사에는 끝에 `/mcp`를 붙인 주소를 넣습니다. 감지가 되면 자동으로 채워집니다. 처음 쓰는 tailnet이라면 Tailscale이 HTTPS 활성화를 안내할 수 있습니다. 에이전트를 실행하는 기기도 같은 tailnet에 접속해 있어야 합니다.

> 백엔드 포트를 바꿨다면 `6020` 대신 그 포트를 쓰세요.

**127.0.0.1 (이 PC)**: 에이전트와 백엔드가 같은 PC에 있을 때

```text
http://127.0.0.1:6020/mcp
```

따로 준비할 것이 없습니다.

![4단계 마법사 - 연결 경로 설정 (Tailscale 권장)](images/mcp-02-wizard-route.png)

### Step 3. 클라이언트에 등록하기

사용하는 클라이언트 탭을 고르고 **복사**를 누릅니다. 화면에는 토큰이 가려져 보이지만, 복사한 내용에는 실제 토큰이 들어갑니다.

| 클라이언트 | 복사한 내용을 어디에? |
|---|---|
| **Claude Code** | 터미널에서 한 번 실행 |
| **Codex** | 터미널에서 두 줄 실행. Windows는 이후 **새 터미널**에서 Codex 열기. macOS/Linux는 `export` 줄을 셸 설정 파일에도 추가 |
| **Cursor** | `~/.cursor/mcp.json`에 저장 |
| **VS Code** | bash·zsh·PowerShell 7.3 이상에서 실행 (cmd와 Windows PowerShell 5.1은 따옴표가 깨짐) |
| **Antigravity** | `~/.gemini/config/mcp_config.json`에 넣고 새로고침 |
| **Claude Desktop** | 자체 Python stdio 브리지(`python -m app.mcp_stdio`) 설정을 `claude_desktop_config.json`에 넣고 다시 시작. Node.js 불필요 |

설정 파일에 다른 MCP 서버가 이미 있다면, 파일을 통째로 덮어쓰지 말고 `risu-hina` 항목만 `mcpServers` 안에 추가하세요.

![4단계 마법사 - 클라이언트 원클릭 설정 복사](images/mcp-03-wizard-client.png)

> 🔑 **복사한 설정은 비밀번호처럼 다뤄 주세요.** 이 토큰으로는 백엔드에서 파이썬 실행까지 할 수 있습니다. 채팅창, 게시글, 스크린샷, Git 저장소에 올리지 마세요. 복사한 명령을 AI 대화창에 붙여 넣으면 대화 기록에 토큰이 남습니다.

### Step 4. 연결 확인하고 첫 말 걸기

마법사 4단계에 들어가면 MCP가 켜집니다. 에이전트를 (다시) 열고 이렇게 말해 보세요.

```text
risu-hina 상태 알려줘
```

지금 열린 봇과 챗 이름이 돌아오고, 마법사에 **접속됨** 표시가 뜨면 성공입니다. 에이전트가 도구를 부르지 않으면 `risu-hina의 hina_status 도구를 호출해 줘`라고 콕 집어 말해 주세요.

**작업하는 동안 패널은 열어 두세요.** 에이전트는 패널에 열려 있는 봇과 챗을 대상으로 작업합니다.

설정을 마친 뒤에는 **설정 → MCP 연결**에서 연결 상태, 등록된 클라이언트, 고급 설정을 관리할 수 있습니다.

![설정 - MCP 연결 탭](images/mcp-04-settings-tab.png)

---

## 보안 안내 & 고급 설정

### 같은 PC만 쓰기 (`127.0.0.1`)

가장 단순하고 노출 범위가 좁은 방법입니다. 다른 기기에서는 접속할 수 없습니다. 같은 PC라도 토큰은 필요합니다.

### 자체 HTTPS 도메인

cloudflared 터널 같은 것을 이미 운영하고 있다면 마법사에서 **직접 입력 → 자체 HTTPS 도메인**을 골라 `https://<도메인>/mcp`를 넣으면 됩니다. 이 주소는 인터넷에 공개될 수 있으므로 토큰 관리에 특히 주의하고, 가능하면 접근 제한을 함께 걸어 두세요.

**Tailscale IP 직결**(`http://<100.x.x.x>:6020/mcp`)도 고를 수 있습니다. 이때는 백엔드를 그 주소에 바인딩해야 합니다.

### 토큰 재발급

토큰이 새어 나갔을 수 있다면 **설정 → MCP 연결 → 고급 설정 → 토큰 재발급**을 누르세요. 기존 MCP 연결은 모두 끊기므로, 클라이언트 설정을 다시 복사해 등록해야 합니다.

**MCP 토큰은 백엔드 토큰(`data/token.txt`)과 별개입니다.** 위 버튼은 MCP 토큰만 바꿉니다.

### 안 쓸 때는 끄기

상태칩을 눌러 MCP를 끌 수 있습니다. 패널을 X로 닫거나 플러그인을 다시 불러와도 꺼지며, 자동으로 다시 켜지지 않습니다.

---

## AI(LLM)에게 문서를 넘겨서 설치·연결 도움받기

설치나 연결이 막히면 ChatGPT, Claude, Gemini 같은 AI에게 공식 문서를 읽히고 안내를 받을 수 있습니다.

**LLM이 바로 읽을 수 있는 원문 링크 (GitHub Raw)**

- [MCP 연결 가이드](https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/docs/mcp-guide-v0.16.md)
- [전체 설치 가이드](https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/docs/05-install.md)
- [MCP 기술 상세 문서](https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/docs/08-external-api-mcp.md)
- [프로젝트 README](https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/README.md)

**아래 프롬프트를 복사해 괄호 부분을 채운 뒤 붙여넣으세요**

```text
아래 Risu Hina 공식 문서를 읽고, 내 환경에 맞게 MCP 연결을 단계별로 안내해 줘.
- 내 OS / RisuAI 실행 방식: (예: Windows / PocketRisu / Docker)
- 연결할 AI 클라이언트: (예: Claude Code / Codex / Cursor)
- MCP 가이드: https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/docs/mcp-guide-v0.16.md
- 설치 가이드: https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/docs/05-install.md
- MCP 상세 문서: https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/docs/08-external-api-mcp.md
```

> 🔑 질문할 때 토큰이나 토큰이 포함된 설정은 붙여넣지 마세요.

---

## 자주 묻는 질문

### Q. RisuAI 패널을 닫으면 어떻게 되나요?

MCP 접근도 꺼집니다. 보지 않는 사이에 원격 에이전트가 계속 접근하지 못하도록 한 동작입니다. 다시 작업하려면 패널을 열고 **MCP 연결**을 켜 주세요. 클라이언트를 다시 등록할 필요는 없습니다.

### Q. 같은 PC에서만 쓰는데 Tailscale이 꼭 필요한가요?

아니요. `http://127.0.0.1:6020/mcp`를 쓰면 됩니다. Tailscale은 다른 기기에서 접속할 때를 위한 선택 사항입니다.

### Q. Claude Desktop은 지원하나요?

네. 자체 Python stdio 브리지(`python -m app.mcp_stdio`)로 Node.js 없이 바로 연결할 수 있습니다. 마법사의 **Claude Desktop** 탭에서 OS를 고르고, 복사한 설정을 `claude_desktop_config.json`(Windows `%APPDATA%\Claude\claude_desktop_config.json`, macOS `~/Library/Application Support/Claude/claude_desktop_config.json`)에 넣은 뒤 Claude Desktop을 다시 시작하세요. 설치 폴더 경로는 본인 환경에 맞게 고쳐야 합니다. Python이 설치되지 않은 다른 PC에서는 `npx -y mcp-remote`(Node.js 필요)도 쓸 수 있습니다.

### Q. 연결이 안 돼요.

- **401 / 인증 실패**: 마법사 3단계에서 설정을 다시 복사해 등록하세요.
- **도구가 "MCP 연결을 켜 주세요"라고 답함**: 패널을 열고 상태칩이 켜져 있는지 확인하세요.
- **다른 기기에서 접속 안 됨**: 주소가 `127.0.0.1`이 아닌지, 두 기기가 같은 tailnet에 있는지, `tailscale serve status`가 정상인지 확인하세요.
- 상태칩 옆 **▾ → 진단**을 누르면 현재 상태를 볼 수 있습니다.

---

## 고지

Risu Hina는 [MIT License](../LICENSE)로 배포됩니다. 현재 BETA입니다.

Tailscale 연동은 선택 사항이며 별도 설치가 필요합니다. Tailscale 호스팅 서비스에는 해당 서비스의 계정·이용약관·요금 정책이 적용됩니다. risu-hina는 Tailscale Inc.와 제휴하거나 공식 승인을 받은 프로젝트가 아닙니다.

- [최신 릴리스 다운로드](https://github.com/nilsonwhang3-spec/risu-hina/releases/latest)
- [문제 제보 (Issues)](https://github.com/nilsonwhang3-spec/risu-hina/issues)
