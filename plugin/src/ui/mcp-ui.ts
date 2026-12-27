/**
 * MCP in the panel: the card (설정 → MCP 연결) and the switch in the title row.
 * Both read one phase (mcp-phase.ts); setting it up is the wizard's job
 * (mcp-wizard.ts), and these two show where it stands and run it afterwards.
 */
import { el, armed, copyButton, popover } from './dom';
import { state } from '../state';
import { transport, addressKind } from '../transport';
import { mcp } from '../mcp';
import { mcpPhase, mcpAuthTimes, recommendMcpUrl, type McpPhase, type McpPhaseInfo, type McpReach } from '../mcp-phase';
import { clientSnippet, isMcpClientId, type McpClientId, type McpOs } from './mcp-clients';
import { openMcpWizard } from './mcp-wizard';
import { focusTokenField } from './tab-settings';

const CLIENT_KEY = 'mcpClient';
const INSTALL_POLL_MS = 2_000;

/** The phases where there is something to switch on and off. */
const USABLE = new Set<McpPhase>(['ready', 'knock', 'waiting', 'connected', 'error']);

const SYMBOL: Record<McpPhase, string> = {
  'no-backend': '○', 'token-needed': '⚠', unsupported: '⚠', 'not-installed': '○', reinstall: '⚠',
  installing: '◌', 'install-failed': '⚠', 'restart-needed': '⚠', 'needs-address': '○',
  ready: '○', knock: '◐', waiting: '◌', connected: '●', error: '⚠',
};

/** The status line's colour; phases left out are neutral. */
const TONE: Partial<Record<McpPhase, 'ok' | 'warn' | 'err'>> = {
  'token-needed': 'warn', unsupported: 'warn', reinstall: 'warn', 'restart-needed': 'warn', knock: 'warn',
  'install-failed': 'err', error: 'err', connected: 'ok',
};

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

function ago(at: number): string {
  const s = Math.max(0, Math.round(Date.now() / 1000 - at));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  if (s < 86400) return `${Math.round(s / 3600)}시간 전`;
  return `${Math.round(s / 86400)}일 전`;
}

// --- shared state ----------------------------------------------------------------

function phaseNow(): McpPhaseInfo {
  return mcpPhase({
    health: state.health,
    status: mcp.lastStatus,
    statusError: mcp.statusError,
    bridge: mcp,
    // A panel already switched on is past the address question.
    savedUrl: mcp.savedUrl || (mcp.on ? mcp.url() : ''),
    tokenNeeded: state.tokenNeeded,
  });
}

/** Switched on always counts: it must stay possible to switch off. */
function usable(phase: McpPhase): boolean {
  return mcp.on || USABLE.has(phase);
}

let installTimer: ReturnType<typeof setTimeout> | undefined;
let reconnectedFor: boolean | null = null;

/** Re-read the stored address and /mcp/status; subscribers repaint from there. */
async function refreshMcp(): Promise<void> {
  if (installTimer) { clearTimeout(installTimer); installTimer = undefined; }
  await mcp.loadUrl();
  if (!state.health || state.tokenNeeded) return;
  let st;
  try { st = await mcp.status(); } catch { return; /* shown as unsupported */ }
  if (st.addon.job.running) {
    installTimer = setTimeout(() => void refreshMcp(), INSTALL_POLL_MS);
    return;
  }
  // /health is cached: after an install or removal it is stale until re-read.
  const mounted = st.bridge.mounted;
  if (mounted === mcp.available) reconnectedFor = null;
  else if (reconnectedFor !== mounted) {
    reconnectedFor = mounted;
    await state.connect();
  }
}

let wizardOpening = false;

async function openWizard(step?: number): Promise<void> {
  if (wizardOpening) return;
  wizardOpening = true;
  const reach = await mcp.fetchReach();
  openMcpWizard({
    reach,
    step,
    onClose: () => { wizardOpening = false; void refreshMcp(); },
  });
}

function openConnectionSettings(): void {
  if (state.activeTab !== 'settings') {
    document.getElementById('open-settings')?.dispatchEvent(new Event('click', { bubbles: true }));
  }
  focusTokenField();
}

/** What the one button does before the setup is finished. */
function setupAction(phase: McpPhase): { label: string; run: () => void } {
  if (phase === 'no-backend' || phase === 'token-needed') {
    return { label: '연결 설정 열기', run: openConnectionSettings };
  }
  return { label: '마법사 열기', run: () => void openWizard(phase === 'needs-address' ? 1 : 0) };
}

async function toggle(): Promise<void> {
  try {
    if (mcp.on) await mcp.deactivate();
    else await mcp.activate();
  } catch (e) {
    mcpToast('MCP 를 켜지 못했습니다: ' + msg(e), 'err');
  }
}

function button(label: string, run: () => void, cls = 'ghost tiny'): HTMLButtonElement {
  const b = el('button', { class: cls, text: label }) as HTMLButtonElement;
  b.addEventListener('click', run);
  return b;
}

function knownClients(): Array<{ name: string; firstSeen: number; lastSeen: number }> {
  const s = mcp.lastStatus;
  return [...(s?.clients ?? s?.bridge.clients ?? [])].sort((a, b) => b.lastSeen - a.lastSeen);
}

function clientRows(): HTMLElement[] {
  const list = knownClients();
  if (list.length) {
    return list.map((c) => el('div', { class: 'hint', text: `${c.name || '이름 없는 클라이언트'} · 마지막 접속 ${ago(c.lastSeen)}` }));
  }
  const name = mcp.lastStatus?.bridge.clientName;
  return [el('div', { class: 'hint', text: name ? name : '아직 접속한 클라이언트가 없습니다.' })];
}

function diagnosis(): string {
  const s = mcp.lastStatus;
  const info = phaseNow();
  const { attempt, ok, fail } = mcpAuthTimes(s);
  const auth = s?.auth ?? s?.bridge.auth;
  const at = (t: number): string => (t ? ago(t) : '없음');
  return [
    `상태: ${info.label} (${info.phase})`,
    mcp.statusError ? `상태 조회 실패: ${mcp.statusError}` : '',
    s ? `애드온: ${s.addon.installed ? 'v' + s.addon.version : '설치 안 됨'} · /mcp ${s.bridge.mounted ? '마운트됨' : '마운트 안 됨'}` : '',
    s?.addon.loadError ? `불러오기 오류: ${s.addon.loadError}` : '',
    `패널 스위치: ${mcp.on ? '켜짐' : '꺼짐'}${mcp.error ? ' · ' + mcp.error : ''}`,
    `마지막 인증 성공: ${at(ok)}`,
    `꺼진 동안의 접속 시도: ${at(attempt)}`,
    `마지막 인증 실패: ${at(fail)}${auth?.locked ? ' · 잠시 차단됨' : ''}`,
    `호출 ${Math.max(mcp.calls, s?.bridge.calls ?? 0)}회`
      + (mcp.lastCall ? ` · 마지막 ${mcp.lastCall.tool} ${ago(mcp.lastCall.at)}${mcp.lastCall.ok ? '' : ' (실패)'}` : ''),
  ].filter(Boolean).join('\n');
}

// --- settings: MCP 연결 -------------------------------------------------------------

export function buildMcpCard(onMount?: (refresh: () => void) => void): HTMLElement {
  const title = el('h2', { text: 'MCP (Claude Code 등에서 부르기)' });
  const card = el('div', { class: 'card' }, [title]);
  let reach: McpReach | null = null;
  let token = '';
  let tokenError = '';
  let tokenShown = false;
  let advancedOpen = false;
  let busy = false;
  let painted = '';

  const installed = (): boolean => !!mcp.lastStatus?.addon.installed && !mcp.lastStatus.addon.removalPending;

  const signature = (): string => {
    const info = phaseNow();
    return JSON.stringify([info, mcp.on, mcp.savedUrl, installed(), busy, token, tokenError, reach,
      mcp.lastStatus?.bridge.clientName,
      knownClients().map((c) => [c.name, Math.floor(c.lastSeen / 60)])]);
  };

  /** Repaint only on a change, and never under a field being typed into. */
  const paint = (force = false): void => {
    const next = signature();
    const typing = document.activeElement?.tagName === 'INPUT' && card.contains(document.activeElement);
    if (!force && (next === painted || typing)) return;
    painted = next;
    draw();
  };

  const draw = (): void => {
    // Everything but the title: the blocks are the card's own children.
    while (card.lastChild && card.lastChild !== title) card.removeChild(card.lastChild);
    const info = phaseNow();
    const ready = usable(info.phase);

    // 1. where it stands, and the one button
    const tone = TONE[info.phase];
    const line = el('div', { class: tone ? `statusline ${tone}` : 'statusline' }, [
      el('div', { class: 'grow' }, [
        el('strong', { text: `${SYMBOL[info.phase]} ${info.label}` }),
        info.description ? el('div', { class: 'hint', text: info.description }) : null,
      ]),
    ]);
    if (info.phase === 'unsupported' || info.phase === 'restart-needed') {
      line.appendChild(button('다시 확인', () => void refreshMcp()));
    }
    if (ready) {
      const b = button(mcp.on ? 'MCP 끄기' : 'MCP 켜기', () => {
        busy = true;
        paint(true);
        void toggle().then(() => { busy = false; paint(true); });
      }, mcp.on ? 'ghost tiny' : 'primary tiny');
      b.disabled = busy;
      b.setAttribute('aria-pressed', String(mcp.on));
      line.appendChild(b);
    } else {
      const a = setupAction(info.phase);
      line.appendChild(button(a.label, a.run, 'primary tiny'));
    }
    card.appendChild(line);
    if (info.phase === 'no-backend' || info.phase === 'token-needed' || info.phase === 'unsupported') return;

    // 2. the route, in one line
    const rec = recommendMcpUrl(transport.config.url || '', reach);
    const url = mcp.savedUrl || rec.url;
    const complete = !url.includes('<') && addressKind(url).kind !== 'invalid';
    const copyUrl = copyButton(() => url, '주소 복사');
    copyUrl.disabled = !complete;
    card.appendChild(el('div', { class: 'row' }, [
      el('span', { class: 'hint grow', style: { wordBreak: 'break-all' }, text: `연결 경로${mcp.savedUrl ? '' : ' (추천)'}: ${url}` }),
      copyUrl,
      button('마법사 열기', () => void openWizard(installed() ? 1 : 0)),
    ]));
    if (complete && addressKind(url).kind === 'loopback') {
      card.appendChild(el('div', { class: 'hint warn', text: '백엔드가 설치된 PC 자신의 주소입니다. MCP 클라이언트가 같은 PC 에 있을 때만 접속됩니다.' }));
    }

    // 3. my clients
    if (installed()) {
      card.appendChild(el('div', { class: 'hint', style: { marginTop: '8px' }, text: '등록된 내 클라이언트' }));
      card.append(...clientRows());
      card.appendChild(el('div', { class: 'row' }, [button('＋ 다른 클라이언트 추가', () => void openWizard(2))]));
    }

    // 4. advanced
    const more = el('details', { class: 'fold' }, [el('summary', { text: '고급 설정' })]) as HTMLDetailsElement;
    more.open = advancedOpen;
    more.addEventListener('toggle', () => { advancedOpen = more.open; });
    const inner = el('div', { class: 'foldbody' });
    more.appendChild(inner);
    card.appendChild(more);
    drawRoutes(inner, url, rec);
    if (installed()) {
      drawToken(inner);
      const remove = el('button', { class: 'ghost tiny' }) as HTMLButtonElement;
      armed(remove, '애드온 제거', '정말 제거', () => {
        remove.disabled = true;
        void (async () => {
          try {
            const r = await mcp.uninstall();
            mcpToast(r.restartNeeded ? '제거 예약됨 — 백엔드를 다시 시작하면 지워집니다.' : '제거했습니다.', 'ok');
            await state.connect();
          } catch (e) {
            mcpToast('제거하지 못했습니다: ' + msg(e), 'err');
          }
          await refreshMcp();
        })();
      });
      inner.appendChild(el('div', { class: 'row', style: { marginTop: '8px' } }, [remove]));
    }
  };

  const drawRoutes = (into: HTMLElement, url: string, rec: ReturnType<typeof recommendMcpUrl>): void => {
    let port = '6020';
    try { port = new URL(transport.config.url || '').port || port; } catch { /* default */ }
    const input = el('input', { value: url, placeholder: 'https://<도메인>/mcp' }) as HTMLInputElement;
    const note = el('div', { class: 'hint schemewarn' });
    const commit = (): void => {
      const v = input.value.trim();
      if (v && (v.includes('<') || addressKind(v).kind === 'invalid')) {
        note.textContent = '<…> 부분을 실제 값으로 바꾼 올바른 주소를 넣어 주세요. 아직 저장하지 않았습니다.';
        return;
      }
      note.textContent = '';
      void mcp.saveUrl(v).then(() => { input.blur(); paint(true); });
    };
    input.addEventListener('change', commit);
    const presets: [string, string][] = [
      ['Tailscale Serve', rec.route === 'tailscale-serve' ? rec.url : 'https://<node>.ts.net/mcp'],
      ['127.0.0.1', `http://127.0.0.1:${port}/mcp`],
      ['자체 HTTPS 도메인', rec.route === 'domain' ? rec.url : 'https://<도메인>/mcp'],
      ['Tailscale IP', rec.route === 'tailscale-ip' ? rec.url : `http://<100.x.x.x>:${port}/mcp`],
    ];
    const row = el('div', { class: 'row' }, presets.map(([label, value]) => {
      const b = button(label, () => { input.value = value; commit(); if (value.includes('<')) input.focus(); });
      b.setAttribute('aria-pressed', String(url === value));
      return b;
    }));
    row.appendChild(button('직접 입력', () => { input.focus(); input.select?.(); }));
    into.append(
      el('div', { class: 'hint', text: '연결 경로 직접 선택' }),
      row,
      el('label', { class: 'field' }, [el('span', { text: 'MCP 주소 (MCP 클라이언트가 접속할 주소)' }), input]),
      note,
      el('div', { class: 'hint', text: `Tailscale Serve 는 백엔드 PC 에서 tailscale serve --bg ${port} 를 한 번 실행해야 합니다. Tailscale IP 직결은 백엔드를 그 주소에 바인딩해야 합니다.` }),
    );
  };

  const drawToken = (into: HTMLElement): void => {
    const box = el('input', { type: tokenShown ? 'text' : 'password', readonly: 'readonly', value: token }) as HTMLInputElement;
    const show = button(tokenShown ? '숨기기' : '보기', () => {
      tokenShown = !tokenShown;
      box.type = tokenShown ? 'text' : 'password';
      show.textContent = tokenShown ? '숨기기' : '보기';
    });
    const rotate = el('button', { class: 'ghost tiny' }) as HTMLButtonElement;
    armed(rotate, '토큰 재발급', '재발급 (기존 연결 끊김)', () => {
      void (async () => {
        try {
          token = await mcp.token(true);
          tokenError = '';
          mcpToast('토큰을 재발급했습니다. MCP 클라이언트에 새 설정을 다시 등록해 주세요.', 'ok');
          paint(true);
        } catch (e) { mcpToast('재발급 실패: ' + msg(e), 'err'); }
      })();
    });
    into.append(
      el('label', { class: 'field' }, [el('span', { text: 'MCP 토큰 (백엔드 토큰과 별개)' }), box]),
      el('div', { class: 'row' }, [show, copyButton(() => token, '토큰 복사'), rotate]),
      el('div', { class: 'hint', text: tokenError || '이 토큰은 백엔드에서 파이썬 실행(run_python)까지 가능한 권한입니다. 공유하지 마세요.' }),
    );
  };

  const load = async (): Promise<void> => {
    await refreshMcp();
    if (state.health && !state.tokenNeeded) {
      reach = await mcp.fetchReach();
      if (installed()) {
        try { token = await mcp.token(); tokenError = ''; } catch (e) { token = ''; tokenError = '토큰을 읽지 못했습니다: ' + msg(e); }
      }
    }
    paint(true);
  };

  let hadAddon = false;
  mcp.subscribe(() => {
    // Installed from the wizard while this card was already open: read the token.
    const has = installed();
    if (has && !hadAddon && !token) { hadAddon = true; void load(); return; }
    hadAddon = has;
    paint();
  });
  state.onChange(() => paint());
  onMount?.(() => void load());
  draw();
  void load();
  return card;
}

// --- the title-row switch (left of 🔄) ----------------------------------------------

/** The last-picked client's setup text, for the popover's 설정 복사. */
async function lastClient(): Promise<McpClientId> {
  try {
    const v = await Risuai.pluginStorage.getItem(CLIENT_KEY);
    if (isMcpClientId(v)) return v;
  } catch { /* storage unavailable */ }
  return 'claude-code';
}

async function switchMenu(anchor: HTMLElement): Promise<() => boolean> {
  await refreshMcp();
  // Read before the menu opens: the copy must happen inside the click itself.
  let token = '';
  try { token = await mcp.token(); } catch { /* 설정 복사 stays disabled */ }
  const client = await lastClient();
  const os: McpOs = /Windows/i.test(navigator.userAgent) ? 'windows' : 'unix';
  const info = phaseNow();
  const url = mcp.url();

  const diag = el('pre', { class: 'hint mcpout', style: { display: 'none', whiteSpace: 'pre-wrap' } });
  const copyConfig = copyButton(() => (token ? clientSnippet(client, url, token, os).copy : ''), '설정 복사');
  copyConfig.disabled = !token;
  let close: () => void = () => { /* set below */ };
  const body = el('div', { class: 'mcppop' }, [
    el('strong', { text: `${SYMBOL[info.phase]} ${info.label}` }),
    info.description ? el('div', { class: 'hint', text: info.description }) : null,
    ...clientRows(),
    el('div', { class: 'row' }, [copyButton(() => url, '주소 복사'), copyConfig]),
    el('div', { class: 'row' }, [
      button('마법사 열기', () => { close(); void openWizard(1); }),
      button('진단', () => {
        const show = diag.style.display === 'none';
        diag.style.display = show ? '' : 'none';
        if (show) diag.textContent = diagnosis();
      }),
    ]),
    diag,
  ]);
  close = popover(anchor, body);
  return () => {
    const open = body.isConnected;
    if (open) close();
    return open;
  };
}

/**
 * The 'MCP 연결' switch, built ONCE into the title row and updated in place.
 *
 * It is always there, so the setup can be found from it: before the setup is
 * done it opens the wizard (or the connection settings), afterwards it is a
 * split button - on/off, and ▾ for the details. It lives in the header so a
 * panel granting a remote client access is never out of sight.
 */
export function mcpHeaderSwitch(): HTMLElement {
  const symbol = el('span', { class: 'mcpsym', 'aria-hidden': 'true' });
  const label = el('span', { class: 'mcplabel' });
  const btn = el('button', { class: 'ghost mcpswitch' }, [symbol, label]) as HTMLButtonElement;
  const more = el('button', { class: 'ghost mcpswitch mcpmore', text: '▾', title: 'MCP 상태와 설정',
    'aria-label': 'MCP 상태와 설정 열기', 'aria-haspopup': 'dialog' }) as HTMLButtonElement;
  const group = el('span', { class: 'mcpgroup' }, [btn, more]);

  const sync = (): void => {
    const info = phaseNow();
    const ready = usable(info.phase);
    const connected = info.phase === 'connected';
    const text = info.phase === 'ready' ? 'MCP 연결'
      : connected ? 'MCP 연결됨'
      : info.phase === 'error' ? 'MCP 연결 오류'
      : `MCP ${info.label}`;
    symbol.textContent = SYMBOL[info.phase];
    label.textContent = text;
    btn.classList.toggle('setup', !ready && info.phase !== 'installing');
    btn.classList.toggle('split', ready);
    btn.classList.toggle('installing', info.phase === 'installing');
    btn.classList.toggle('knock', info.phase === 'knock');
    btn.classList.toggle('waiting', info.phase === 'waiting');
    btn.classList.toggle('connected', connected);
    btn.classList.toggle('on', mcp.on);
    btn.classList.toggle('err', info.phase === 'error');
    more.style.display = ready ? '' : 'none';
    more.classList.toggle('on', mcp.on);
    more.classList.toggle('err', info.phase === 'error');

    const action = ready ? (mcp.on ? '누르면 끕니다' : '누르면 켭니다')
      : info.phase === 'no-backend' || info.phase === 'token-needed' ? '누르면 연결 설정을 엽니다'
      : '누르면 설정 마법사를 엽니다';
    if (ready) btn.setAttribute('aria-pressed', String(mcp.on));
    else btn.removeAttribute('aria-pressed');
    btn.setAttribute('aria-label', `${text} - ${action}`);
    const bot = mcp.context().botName;
    btn.title = [
      info.description,
      mcp.on && bot ? `대상: ${bot}` : '',
      mcp.on && mcp.lastCall ? `호출 ${mcp.calls}회 · 마지막 ${mcp.lastCall.tool} ${ago(mcp.lastCall.at)}` : '',
      action,
    ].filter(Boolean).join('\n');
  };

  btn.addEventListener('click', async () => {
    const { phase } = phaseNow();
    if (!usable(phase)) { setupAction(phase).run(); return; }
    btn.disabled = true;
    await toggle();
    btn.disabled = false;
    sync();
  });

  let closeMenu: (() => boolean) | null = null;
  more.addEventListener('click', async () => {
    if (closeMenu?.()) { closeMenu = null; return; }
    more.disabled = true;
    try { closeMenu = await switchMenu(more); } finally { more.disabled = false; }
  });

  // Re-read the status when the connection itself changes, not on every emit.
  let seen = '';
  const onState = (): void => {
    const key = JSON.stringify([!!state.health, state.health?.version, state.tokenNeeded, mcp.available]);
    if (key !== seen) { seen = key; void refreshMcp(); }
    sync();
  };
  mcp.subscribe(sync);
  state.onChange(onState);
  onState();
  return group;
}
