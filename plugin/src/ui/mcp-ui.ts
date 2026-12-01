/**
 * MCP in the panel: the install card (설정 → 고급 기능) and the switch on the
 * picker (the first screen of 봇/챗 편집). The switch only appears once the
 * backend has the add-on loaded; the card is where it gets there.
 */
import { el, clear } from './dom';
import { state } from '../state';
import { transport } from '../transport';
import { copyToClipboard } from '../host';
import { mcp, type McpAddonStatus, type McpBridgeStatus } from '../mcp';

const URL_KEY = 'mcpUrl';

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function mcpToast(text: string, kind: 'ok' | 'err' | '' = ''): void {
  let wrap = document.querySelector<HTMLElement>('.toastwrap');
  if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toastwrap'; document.body.appendChild(wrap); }
  const t = document.createElement('div');
  t.className = 'toast' + (kind ? ' ' + kind : '');
  t.textContent = text;
  wrap.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}
mcp.onNotice = mcpToast;

/** The address an MCP client outside should use. The panel's own backend URL
 * is often not it (127.0.0.1 through PocketRisu, or a LAN address), so it is
 * editable and remembered; the default is the backend URL + /mcp. */
async function savedUrl(): Promise<string> {
  try {
    const v = await Risuai.pluginStorage.getItem(URL_KEY);
    if (typeof v === 'string' && v.trim()) return v.trim();
  } catch { /* storage unavailable: fall back */ }
  return (transport.config.url || '').replace(/\/+$/, '') + '/mcp';
}

/** Codex reads the bearer token from an environment variable, never inline. */
const CODEX_ENV = 'RISUHINA_MCP_TOKEN';

function codexCommand(url: string): string {
  return `codex mcp add risu-hina --url ${url} --bearer-token-env-var ${CODEX_ENV}`;
}

/** Antigravity has no `mcp add`: a remote server is an entry in its
 * mcp_config.json, `serverUrl` (not `url`/`httpUrl`) plus headers. */
function antigravityConfig(url: string, token: string): string {
  return JSON.stringify({ mcpServers: { 'risu-hina': {
    serverUrl: url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
}

function command(url: string, token: string): string {
  // -s user: every folder, not just the one the terminal happened to be in.
  return `claude mcp add -s user --transport http risu-hina ${url} --header "Authorization: Bearer ${token}"`;
}

function ago(at: number): string {
  const s = Math.max(0, Math.round(Date.now() / 1000 - at));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  return `${Math.round(s / 3600)}시간 전`;
}

// --- settings: 고급 기능 → MCP ---------------------------------------------------

export function buildMcpCard(onMount?: (refresh: () => void) => void): HTMLElement {
  const statusLine = el('div', { class: 'hint' });
  const actions = el('div', { class: 'row' });
  const detail = el('div');
  const out = el('pre', { class: 'hint mcpout', style: { display: 'none', maxHeight: '200px', overflow: 'auto', whiteSpace: 'pre-wrap' } });
  let timer: ReturnType<typeof setTimeout> | null = null;

  const render = async (): Promise<void> => {
    if (timer) { clearTimeout(timer); timer = null; }
    clear(actions);
    clear(detail);
    if (!state.health) {
      statusLine.textContent = '백엔드에 연결되면 확인할 수 있습니다.';
      return;
    }
    let st: { addon: McpAddonStatus; bridge: McpBridgeStatus };
    try {
      st = await mcp.status();
    } catch (e) {
      statusLine.textContent = '이 백엔드는 MCP 를 지원하지 않습니다 (백엔드 업데이트 필요): ' + msg(e);
      const again = el('button', { class: 'ghost tiny', text: '다시 확인' });
      again.addEventListener('click', () => void render());
      actions.appendChild(again);
      return;
    }
    const a = st.addon;
    // The picker's switch reads /health; after an install (or removal) the
    // cached health is stale until refreshed.
    if (st.bridge.mounted !== mcp.available) void state.connect();
    if (a.job.running) {
      statusLine.textContent = `설치 중입니다… (${Math.round(Date.now() / 1000 - a.job.startedAt)}초) — 보통 1분 안쪽입니다.`;
      timer = setTimeout(() => void render(), 2000);
      return;
    }
    if (a.job.ok === false) {
      out.style.display = '';
      out.textContent = (a.job.error || '') + '\n\n' + (a.job.output || '');
    }
    if (a.removalPending) {
      statusLine.textContent = '제거 예약됨 — 백엔드를 다시 시작하면 지워집니다.';
      return;
    }
    const install = el('button', { class: 'primary tiny', text: a.reinstallNeeded ? 'MCP 재설치' : 'MCP 설치' }) as HTMLButtonElement;
    install.addEventListener('click', async () => {
      install.disabled = true;
      out.style.display = 'none';
      try {
        const r = await mcp.install();
        if (!r.started) statusLine.textContent = r.reason || '시작하지 못했습니다.';
      } catch (e) {
        statusLine.textContent = '설치를 시작하지 못했습니다: ' + msg(e);
      }
      await render();
    });
    if (!a.installed) {
      statusLine.textContent = a.reinstallNeeded
        ? '백엔드의 파이썬이 바뀌어 다시 설치해야 합니다.'
        : '설치되어 있지 않습니다. 백엔드 설치본에 mcp 패키지(약 30MB)를 내려받아 설치합니다. 릴리스 번들에는 들어 있지 않습니다.';
      actions.appendChild(install);
      return;
    }
    if (!a.loaded) {
      statusLine.textContent = `설치됨 v${a.version} — 불러오지 못했습니다: ${a.loadError || '백엔드를 다시 시작해 주세요.'}`;
    } else {
      statusLine.textContent = `설치됨 v${a.version} · /mcp 동작 중` + (st.bridge.active ? ' · 패널 활성' : ' · 패널 꺼짐');
    }
    const remove = el('button', { class: 'ghost tiny', text: '제거' }) as HTMLButtonElement;
    let armedRemove = false;
    remove.addEventListener('click', async () => {
      if (!armedRemove) { armedRemove = true; remove.textContent = '정말 제거'; setTimeout(() => { armedRemove = false; remove.textContent = '제거'; }, 3000); return; }
      remove.disabled = true;
      try {
        const r = await mcp.uninstall();
        statusLine.textContent = r.restartNeeded ? '제거 예약됨 — 백엔드를 다시 시작하면 지워집니다.' : '제거했습니다.';
        await state.connect();
      } catch (e) {
        statusLine.textContent = '제거하지 못했습니다: ' + msg(e);
      }
      await render();
    });
    actions.appendChild(remove);
    if (!a.loaded) return;

    // Address, token and the one command to paste.
    const url = el('input', { value: await savedUrl(), placeholder: 'https://risuhina.example.com/mcp' }) as HTMLInputElement;
    const tokenBox = el('input', { type: 'password', readonly: 'readonly' }) as HTMLInputElement;
    const cmd = el('pre', { class: 'mcpcmd', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'all' } });
    let token = '';
    const codexCmd = el('pre', { class: 'mcpcmd mcpcodex', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'all' } });
    const agCfg = el('pre', { class: 'mcpcmd mcpantigravity', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'all' } });
    const sync = () => {
      cmd.textContent = command(url.value.trim(), token ? '••••••' : '<토큰>');
      codexCmd.textContent = codexCommand(url.value.trim());
      agCfg.textContent = antigravityConfig(url.value.trim(), token ? '••••••' : '<토큰>');
    };
    try { token = await mcp.token(); tokenBox.value = token; } catch (e) { tokenBox.value = ''; statusLine.textContent += ' · 토큰을 읽지 못했습니다: ' + msg(e); }
    sync();
    url.addEventListener('change', async () => {
      try { await Risuai.pluginStorage.setItem(URL_KEY, url.value.trim()); } catch { /* not remembered */ }
      sync();
    });
    url.addEventListener('input', sync);
    // 127.0.0.1 / localhost is the backend PC itself: an MCP client on another
    // PC cannot reach it. Said up front and again when the field holds one.
    const urlWarn = el('div', { class: 'hint warn', style: { display: 'none' } });
    const checkUrl = () => {
      let host = '';
      try { host = new URL(url.value.trim()).hostname; } catch { /* not a URL yet */ }
      const local = /^(127\.|localhost$|\[?::1\]?$|0\.0\.0\.0$)/.test(host);
      urlWarn.style.display = local ? '' : 'none';
      urlWarn.textContent = local
        ? `${host} 는 백엔드가 설치된 PC 자신입니다. MCP 클라이언트(Claude Code·Codex·Antigravity)가 같은 PC에 있을 때만 접속됩니다.`
        : '';
    };
    url.addEventListener('input', checkUrl);
    checkUrl();
    const show = el('button', { class: 'ghost tiny', text: '보기' });
    show.addEventListener('click', () => { tokenBox.type = tokenBox.type === 'password' ? 'text' : 'password'; show.textContent = tokenBox.type === 'password' ? '보기' : '숨기기'; });
    const copyCmd = el('button', { class: 'primary tiny', text: '명령 복사' });
    copyCmd.addEventListener('click', () => {
      copyCmd.textContent = copyToClipboard(command(url.value.trim(), token)) ? '복사됨' : '복사 실패';
      setTimeout(() => { copyCmd.textContent = '명령 복사'; }, 1500);
    });
    const rotate = el('button', { class: 'ghost tiny', text: '토큰 재발급' }) as HTMLButtonElement;
    let armedRotate = false;
    rotate.addEventListener('click', async () => {
      if (!armedRotate) { armedRotate = true; rotate.textContent = '재발급 (기존 연결 끊김)'; setTimeout(() => { armedRotate = false; rotate.textContent = '토큰 재발급'; }, 3000); return; }
      try { token = await mcp.token(true); tokenBox.value = token; sync(); mcpToast('토큰을 재발급했습니다. MCP 클라이언트에 새 명령을 다시 등록해 주세요.', 'ok'); } catch (e) { mcpToast('재발급 실패: ' + msg(e), 'err'); }
      armedRotate = false; rotate.textContent = '토큰 재발급';
    });

    detail.appendChild(el('label', { class: 'field' }, [el('span', { text: 'MCP 주소 (MCP 클라이언트가 접속할 외부 주소)' }), url]));
    detail.appendChild(urlWarn);
    detail.appendChild(el('div', { class: 'hint' }, [
      '127.0.0.1:6020 같은 로컬 주소는 백엔드와 같은 PC에서만 됩니다. 다른 PC(원격 서버)의 백엔드에 붙이려면 ',
      'Tailscale(예: http://100.x.x.x:6020/mcp — 백엔드를 그 주소에 바인딩해야 함) 또는 ',
      'cloudflared 터널(예: https://내도메인/mcp)이 필요합니다.',
    ]));
    detail.appendChild(el('label', { class: 'field' }, [el('span', { text: 'MCP 토큰 (백엔드 토큰과 별개, 루프백에서도 항상 필요)' }), tokenBox]));
    detail.appendChild(el('div', { class: 'row' }, [show, rotate]));
    const copyCodex = el('button', { class: 'primary tiny', text: 'Codex 명령 복사' });
    copyCodex.addEventListener('click', () => {
      copyCodex.textContent = copyToClipboard(codexCommand(url.value.trim())) ? '복사됨' : '복사 실패';
      setTimeout(() => { copyCodex.textContent = 'Codex 명령 복사'; }, 1500);
    });
    const copyToken = el('button', { class: 'ghost tiny', text: '토큰 복사' });
    copyToken.addEventListener('click', () => {
      copyToken.textContent = token && copyToClipboard(token) ? '복사됨' : '복사 실패';
      setTimeout(() => { copyToken.textContent = '토큰 복사'; }, 1500);
    });
    detail.appendChild(el('div', { class: 'hint', style: { marginTop: '8px' }, text:
      '터미널(PowerShell·cmd·bash)에서 한 번 실행하세요. Claude Code 대화창에 붙여 넣지 마세요 - 토큰이 대화 기록에 남습니다. '
      + '(-s user = 모든 폴더에서 사용, 빼면 실행한 폴더에서만)' }));
    detail.appendChild(cmd);
    detail.appendChild(el('div', { class: 'row' }, [copyCmd]));
    detail.appendChild(el('div', { class: 'hint', style: { marginTop: '8px' } }, [
      `Codex 는 토큰을 환경변수 ${CODEX_ENV} 로 읽습니다. 그 변수를 먼저 만들고(Windows: setx ${CODEX_ENV} "<토큰>" 뒤 새 터미널, `,
      `macOS/Linux: 셸 설정에 export ${CODEX_ENV}="<토큰>") 한 번 실행하세요:`,
    ]));
    detail.appendChild(codexCmd);
    detail.appendChild(el('div', { class: 'row' }, [copyCodex, copyToken]));
    const copyAg = el('button', { class: 'primary tiny', text: 'Antigravity 설정 복사' });
    copyAg.addEventListener('click', () => {
      copyAg.textContent = copyToClipboard(antigravityConfig(url.value.trim(), token)) ? '복사됨' : '복사 실패';
      setTimeout(() => { copyAg.textContent = 'Antigravity 설정 복사'; }, 1500);
    });
    detail.appendChild(el('div', { class: 'hint', style: { marginTop: '8px' } }, [
      'Antigravity 는 명령 대신 설정 파일에 등록합니다. 에이전트 패널의 ⋯ → MCP Servers → Manage MCP Servers → View raw config 로 ',
      'mcp_config.json 을 열고(전역 파일: ~/.gemini/config/mcp_config.json, Windows 는 %USERPROFILE%\\.gemini\\config\\mcp_config.json), ',
      '아래 내용을 넣은 뒤 저장하고 새로고침하세요. 이미 다른 서버가 있으면 "risu-hina" 항목만 mcpServers 안에 추가합니다. ',
      '복사한 설정에는 토큰이 그대로 들어 있습니다 — 이 파일을 공유하거나 저장소에 올리지 마세요.',
    ]));
    detail.appendChild(agCfg);
    detail.appendChild(el('div', { class: 'row' }, [copyAg]));
    detail.appendChild(el('div', { class: 'hint', style: { marginTop: '8px' } }, [
      '사용: 패널 상단(🔄 왼쪽)의 ‘MCP 연결’을 누르고 패널을 열어 둔 채로 Claude Code·Codex·Antigravity 에서 부르세요. ',
      'MCP 는 패널에 열린 봇·챗에서만 동작합니다. 수정은 제안으로 들어오고, 이 패널이나 MCP 클라이언트 쪽(approve_proposals · approve_staged)에서 승인합니다. ',
      'RisuAI 반영도 MCP 클라이언트에서 승인하면 이 패널이 실행합니다. ',
      '토큰은 이 백엔드에서 파이썬 실행(run_python)까지 할 수 있는 권한입니다 — 공유하지 마세요.',
    ]));
  };

  onMount?.(() => void render());
  void render();
  return el('div', { class: 'card' }, [
    el('h2', { text: 'MCP (Claude Code 등에서 부르기)' }),
    statusLine, actions, out, detail,
  ]);
}

// --- the title-row switch (left of 🔄) ----------------------------------------------

/**
 * The 'MCP 연결' switch, built ONCE into the title row and updated in place.
 *
 * It lives in the header rather than on the picker so it is visible from every
 * tab - a panel granting a remote client access should never be out of sight -
 * and so it appears the moment the add-on is installed: it listens to state
 * changes (the MCP card refreshes /health after an install) instead of waiting
 * for a screen to be rebuilt.
 */
export function mcpHeaderSwitch(): HTMLElement {
  const dot = el('span', { class: 'mcpdot' });
  const label = el('span', { class: 'mcplabel' });
  const btn = el('button', { class: 'ghost mcpswitch', style: { display: 'none' } }, [dot, label]) as HTMLButtonElement;
  const sync = () => {
    btn.style.display = mcp.available || mcp.on ? '' : 'none';
    btn.classList.toggle('on', mcp.on);
    btn.classList.toggle('err', mcp.on && !!mcp.error);
    label.textContent = !mcp.on ? 'MCP 연결' : mcp.error ? 'MCP 재연결 중' : 'MCP 연결됨';
    const bot = mcp.context().botName;
    btn.title = !mcp.on
      ? 'Claude Code·Codex·Antigravity 등 MCP 클라이언트가 지금 열린 봇·챗을 다룰 수 있게 합니다. 켠 동안 이 패널을 열어 두세요.'
      : (mcp.error ? '연결 재시도 중: ' + mcp.error + '\n' : '')
        + `MCP 연결됨${bot ? ' · ' + bot : ''} — 누르면 끕니다.\n`
        + (mcp.lastCall ? `호출 ${mcp.calls}회 · 마지막 ${mcp.lastCall.tool} ${ago(mcp.lastCall.at)}` : '아직 호출 없음');
  };
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (mcp.on) await mcp.deactivate();
      else await mcp.activate();
    } catch (e) {
      mcpToast('MCP 를 켜지 못했습니다: ' + msg(e), 'err');
    }
    btn.disabled = false;
    sync();
  });
  mcp.subscribe(sync);
  state.onChange(sync);
  sync();
  return btn;
}
