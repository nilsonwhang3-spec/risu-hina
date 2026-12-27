/**
 * MCP onboarding in four steps: install → address → client → check.
 * One modal; the install runs in the background while the user reads on.
 */
import { el, clear, codeBlock, modal, segCtl } from './dom';
import { state } from '../state';
import { transport, addressKind } from '../transport';
import { mcp } from '../mcp';
import {
  mcpAuthTimes, recommendMcpUrl, tailscaleServing, TAILSCALE_PLACEHOLDER,
  type McpReach, type McpStatusReply,
} from '../mcp-phase';
import { MCP_CLIENTS, clientSnippet, isMcpClientId, type McpClientId, type McpOs } from './mcp-clients';

const URL_KEY = 'mcpUrl';
const CLIENT_KEY = 'mcpClient';
/** A typical install; the bar stops at 95% until the backend says it is done. */
const INSTALL_S = 38;
const POLL_MS = 2_000;
const TEST_PROMPT = 'risu-hina 의 hina_status 도구를 호출해서, 지금 열린 봇과 챗 이름을 알려 줘.';
const STEPS = ['준비', '연결 경로', '클라이언트', '연결 확인'];

/** The three ways in; each is one radio on the address step. */
type Route = 'tailscale' | 'local' | 'custom';
type Tone = '' | 'ok' | 'warn' | 'err';

const MARK: Record<Tone, string> = { '': '◌', ok: '✓', warn: '⚠', err: '✕' };

function routeOf(url: string): Route {
  if (url.includes('.ts.net')) return 'tailscale';
  return addressKind(url).kind === 'loopback' ? 'local' : 'custom';
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function stored(key: string): Promise<string> {
  try {
    const v = await Risuai.pluginStorage.getItem(key);
    return typeof v === 'string' ? v.trim() : '';
  } catch { return ''; }
}

async function remember(key: string, value: string): Promise<void> {
  try { await Risuai.pluginStorage.setItem(key, value); } catch { /* not remembered */ }
}

function hint(value: string): HTMLElement {
  return el('div', { class: 'hint', text: value });
}

function usable(url: string): boolean {
  return !url.includes('<') && addressKind(url).kind !== 'invalid';
}

export function openMcpWizard(opts: { reach?: McpReach | null; step?: number; onClose?: () => void } = {}): () => void {
  let step = opts.step ?? 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let status: McpStatusReply | null = null;
  let statusError = '';
  let installError = '';
  let installAsked = false;
  let reconnected = false;
  let activating = false;
  let activated = false;
  let activateError = '';
  let url = '';
  let token = '';
  let tokenError = '';
  let client: McpClientId = 'claude-code';
  let os: McpOs = /Windows/i.test(navigator.userAgent) ? 'windows' : 'unix';

  const rec = recommendMcpUrl(transport.config.url || '', opts.reach);
  let route: Route = routeOf(rec.url);
  /** The address was chosen or typed here: the stored one no longer applies. */
  let touched = false;
  const head = el('ol', { class: 'stepper-nav' });
  const page = el('div', { class: 'wizpage' });
  const nav = el('div'); // the modal's footer (.modalfoot)
  const body = el('div', {}, [head, page]);
  // Only the parts that change with time are repainted by the poll, so an
  // input being typed into is never replaced.
  let live: () => void = () => { /* nothing on this step */ };

  const installed = (): boolean => {
    const a = status?.addon;
    return !!a && a.installed && a.loaded && !a.reinstallNeeded && !a.job.running && !a.removalPending;
  };
  const blocked = (): boolean => !!statusError || !!status?.addon.removalPending;

  const startInstall = async (): Promise<void> => {
    installAsked = true;
    installError = '';
    try {
      const r = await mcp.install();
      if (!r.started) installError = r.reason || '설치를 시작하지 못했습니다.';
    } catch (e) {
      installError = '설치를 시작하지 못했습니다: ' + msg(e);
    }
    void tick();
  };

  const activate = async (): Promise<void> => {
    if (activating || activated || mcp.on) return;
    activating = true;
    activateError = '';
    try {
      await mcp.activate();
      activated = true;
    } catch (e) {
      activateError = 'MCP 를 켜지 못했습니다: ' + msg(e);
    }
    activating = false;
    if (!closed) live();
  };

  const tick = async (): Promise<void> => {
    if (timer) clearTimeout(timer);
    try {
      status = await mcp.status() as McpStatusReply;
      statusError = '';
    } catch (e) {
      statusError = msg(e);
    }
    if (closed) return;
    const a = status?.addon;
    if (a && !installAsked && !a.job.running && !a.removalPending && (!a.installed || a.reinstallNeeded)) {
      void startInstall();
      return;
    }
    // /health is cached: refresh it once so the title-row switch appears.
    if (installed() && !mcp.available && !reconnected) {
      reconnected = true;
      try { await state.connect(); } catch { /* the next screen change retries */ }
      if (closed) return;
    }
    // One automatic switch-on; a user who turns it off again is not overridden.
    if (step === 3 && installed() && !activateError) void activate();
    live();
    timer = setTimeout(() => void tick(), POLL_MS);
  };

  const next = (label: string, enabled: () => boolean, go: () => void): HTMLButtonElement => {
    const b = el('button', { class: 'primary tiny', text: label }) as HTMLButtonElement;
    b.disabled = !enabled();
    b.addEventListener('click', () => { if (enabled()) go(); });
    return b;
  };

  const goto = (n: number): void => { step = n; draw(); };

  // --- 1. install ---
  const drawPrepare = (): void => {
    const line = el('div', { class: 'statusline' });
    const bar = el('progress', { class: 'wizprog', max: '100', 'aria-label': '설치 진행률', style: { height: '4px' } }) as HTMLProgressElement;
    const out = el('pre', { class: 'mcpout', style: { display: 'none' } });
    const retry = el('button', { class: 'ghost tiny', text: '다시 설치' });
    retry.addEventListener('click', () => void startInstall());
    const retryRow = el('div', { class: 'row', style: { display: 'none' } }, [retry]);
    const forward = next('다음: 연결 경로 →', () => !blocked(), () => goto(1));
    page.append(line, bar, out, retryRow);
    nav.appendChild(forward);
    live = () => {
      const a = status?.addon;
      const failed = !!installError || (!!a && a.job.ok === false && !installed());
      forward.disabled = blocked();
      retryRow.style.display = failed ? '' : 'none';
      out.style.display = failed && a?.job.output ? '' : 'none';
      out.textContent = a ? `${a.job.error || ''}\n\n${a.job.output || ''}`.trim() : '';
      let pct = 0;
      let tone: Tone = '';
      let text = '설치를 준비합니다…';
      if (statusError) {
        tone = 'err';
        text = '상태를 확인하지 못했습니다 (백엔드 업데이트가 필요할 수 있습니다): ' + statusError;
      } else if (!a) {
        text = '확인 중…';
      } else if (a.removalPending) {
        tone = 'warn';
        text = '제거 예약됨 — 백엔드를 다시 시작한 뒤 다시 열어 주세요.';
      } else if (a.job.running) {
        const s = Math.max(0, Date.now() / 1000 - a.job.startedAt);
        pct = Math.min(95, (s / INSTALL_S) * 95);
        text = `설치 중입니다… ${Math.round(s)}초 — 기다리지 않고 다음 단계로 가도 됩니다.`;
      } else if (failed) {
        tone = 'err';
        text = installError || '설치에 실패했습니다.';
      } else if (installed()) {
        pct = 100;
        tone = 'ok';
        text = `설치 완료 (v${a.version})`;
      } else if (a.installed) {
        tone = 'warn';
        text = `설치됐지만 불러오지 못했습니다: ${a.loadError || '백엔드를 다시 시작해 주세요.'}`;
      }
      line.className = tone ? `statusline ${tone}` : 'statusline';
      line.textContent = text;
      bar.value = pct;
    };
  };

  // --- 2. address ---
  const drawRoute = (): void => {
    const backend = (transport.config.url || '').replace(/\/+$/, '');
    let port = '6020';
    let scheme = 'http:';
    try { const u = new URL(backend); port = u.port || port; scheme = u.protocol; } catch { /* default */ }
    const serve = `tailscale serve --bg ${scheme === 'https:' ? '6020' : port}`;
    const local = `http://127.0.0.1:${port}/mcp`;
    const domainUrl = rec.route === 'domain' ? rec.url : 'https://<도메인>/mcp';
    const ipUrl = rec.route === 'tailscale-ip' ? rec.url : `http://<100.x.x.x>:${port}/mcp`;

    const chosen = el('div', { class: 'statusline' });
    const warn = el('div', { class: 'notice' });
    const forward = next('다음: 클라이언트 →', () => usable(url), () => {
      void remember(URL_KEY, url);
      goto(2);
    });
    const check = (): void => {
      forward.disabled = !usable(url);
      chosen.textContent = `선택한 주소: ${url || '(없음)'}`;
      warn.textContent = url.includes('<') ? '<…> 부분을 실제 값으로 바꿔 주세요.'
        : !usable(url) ? '올바른 주소를 넣어 주세요. 예: https://example.com/mcp'
        : addressKind(url).kind === 'loopback'
          ? 'MCP 클라이언트가 백엔드와 같은 PC 에 있을 때만 접속됩니다.' : '';
      warn.style.display = warn.textContent ? '' : 'none';
    };

    const pick = (r: Route, value: string): void => {
      route = r;
      touched = true;
      url = value;
      draw();
      // The redraw replaced the radio: keep arrow-key selection going.
      page.querySelector<HTMLInputElement>('.opt.on input')?.focus();
    };
    const preset = (label: string, r: Route, value: string): HTMLElement => {
      const b = el('button', { class: 'ghost tiny', text: label });
      b.addEventListener('click', () => pick(r, value));
      return b;
    };
    const field = (placeholder: string): HTMLElement => {
      const input = el('input', { value: url, placeholder });
      input.addEventListener('input', () => { touched = true; url = input.value.trim(); check(); });
      return el('label', { class: 'field' }, [el('span', { text: 'MCP 주소' }), input]);
    };

    const options: Array<{ id: Route; label: string; desc: string; value: string; body: () => HTMLElement[] }> = [
      {
        id: 'tailscale',
        label: 'Tailscale (권장)',
        desc: '내 Tailscale 기기에서 https 로 접속합니다.',
        value: rec.route === 'tailscale-serve' ? rec.url : TAILSCALE_PLACEHOLDER,
        body: () => [
          hint(tailscaleServing(opts.reach)
            ? 'Tailscale Serve 가 이미 이 백엔드로 연결돼 있습니다. 아래 명령은 다시 실행하지 않아도 됩니다.'
            : '백엔드 PC 에서 아래 명령을 한 번 실행하세요.'),
          codeBlock(serve),
          field(TAILSCALE_PLACEHOLDER),
          hint('Risu Hina 는 Tailscale 과 제휴하거나 보증받은 관계가 아닙니다. 설치·계정·요금은 Tailscale 의 정책을 따릅니다.'),
          el('div', { class: 'row', style: { marginTop: '8px' } }, [
            el('span', { class: 'hint', text: 'Tailscale 없이 쓰려면' }),
            preset('127.0.0.1 (이 PC)', 'local', local),
          ]),
        ],
      },
      {
        id: 'local',
        label: '127.0.0.1 (이 PC)',
        desc: '백엔드 PC 안에서만 씁니다.',
        value: local,
        body: () => [hint('따로 준비할 것이 없습니다. 다음 단계로 가세요.')],
      },
      {
        id: 'custom',
        label: '직접 입력',
        desc: '자체 HTTPS 도메인 (cloudflared 등) 이나 Tailscale IP 를 씁니다.',
        value: rec.route === 'tailscale-ip' ? ipUrl : domainUrl,
        body: () => [
          el('div', { class: 'row', style: { marginBottom: '8px' } }, [
            preset('자체 HTTPS 도메인', 'custom', domainUrl),
            preset('Tailscale IP 직결', 'custom', ipUrl),
          ]),
          field('https://<도메인>/mcp'),
          hint('Tailscale IP 직결은 백엔드를 그 주소에 바인딩해야 합니다.'),
        ],
      },
    ];
    const group = el('div', { role: 'radiogroup', 'aria-label': '연결 경로' });
    for (const o of options) {
      const on = o.id === route;
      const radio = el('input', { type: 'radio', name: 'mcp-route', value: o.id, checked: on });
      radio.addEventListener('change', () => pick(o.id, o.value));
      group.appendChild(el('label', { class: on ? 'opt on' : 'opt' }, [
        radio,
        el('span', { class: 'grow' }, [el('strong', { text: o.label }), hint(o.desc)]),
      ]));
      if (on) group.appendChild(el('div', { class: 'optbody' }, o.body()));
    }
    page.append(group, chosen, warn);
    nav.appendChild(forward);
    live = () => { /* nothing here changes by itself */ };
    check();
  };

  // --- 3. client ---
  const drawClient = (): void => {
    page.appendChild(segCtl(MCP_CLIENTS.map((c) => ({
      label: c.label,
      on: c.id === client,
      pick: () => { client = c.id; void remember(CLIENT_KEY, c.id); draw(); },
    }))));
    if (client === 'codex' || client === 'claude-desktop') {
      page.appendChild(segCtl((['windows', 'unix'] as McpOs[]).map((o) => ({
        label: o === 'windows' ? 'Windows' : 'macOS / Linux',
        on: o === os,
        pick: () => { os = o; draw(); },
      }))));
    }
    const s = clientSnippet(client, url, token, os);
    // Shown masked, copied whole.
    const block = codeBlock(s.preview, () => (token ? s.copy : ''));
    const copy = block.querySelector('button');
    if (copy) copy.disabled = !token;
    page.append(hint(s.note), block);
    if (tokenError) page.appendChild(el('div', { class: 'notice err', text: tokenError }));
    page.appendChild(el('div', {
      class: 'notice',
      text: '복사한 내용에는 토큰이 그대로 들어 있습니다. 이 토큰은 백엔드에서 파이썬 실행까지 가능한 권한이니 공유하지 마세요.',
    }));
    nav.appendChild(next('다음: 연결 확인 →', () => true, () => {
      void remember(CLIENT_KEY, client);
      activateError = '';
      goto(3);
      void tick();
    }));
    live = () => { /* nothing here changes by itself */ };
  };

  // --- 4. check ---
  const drawCheck = (): void => {
    const list = el('ul', { class: 'checklist', 'aria-live': 'polite' });
    const again = el('button', { class: 'ghost tiny', text: 'MCP 켜기' });
    again.addEventListener('click', () => { activateError = ''; void activate(); });
    const againRow = el('div', { class: 'row', style: { display: 'none' } }, [again]);
    const problem = el('div', { class: 'notice err', style: { display: 'none' } });
    page.append(
      list, againRow, problem,
      hint('MCP 클라이언트를 (다시) 열고 아래 문장을 보내 보세요. 이 패널은 열어 두세요.'),
      codeBlock(TEST_PROMPT),
    );
    nav.appendChild(next('완료', () => true, () => close()));
    let painted = '';
    live = () => {
      againRow.style.display = !mcp.on && !activating && installed() ? '' : 'none';
      const { ok, fail } = mcpAuthTimes(status);
      const rejected = fail > ok;
      const calls = Math.max(mcp.calls, status?.bridge.calls ?? 0);
      const name = status?.bridge.clientName || status?.clients?.[0]?.name || status?.bridge.clients?.[0]?.name || '';
      const at = ok ? ` · 마지막 인증 ${new Date(ok * 1000).toLocaleTimeString()}` : '';
      const items: Array<[Tone, string]> = [
        activateError ? ['err', 'MCP 를 켜지 못했습니다.']
          : mcp.error ? ['warn', 'MCP 재연결 중: ' + mcp.error]
          : mcp.on ? ['ok', 'MCP 켜짐']
          : activating ? ['', 'MCP 켜는 중…']
          : installed() ? ['', 'MCP 꺼짐']
          : ['', '설치가 끝나면 MCP 를 자동으로 켭니다. (1단계에서 진행 상황 확인)'],
        rejected ? ['err', '접속 시도가 인증에 실패했습니다 (401).']
          : name || ok || calls > 0
            ? ['ok', `${name || 'MCP 클라이언트'} 접속됨${at}${calls > 0 ? ` · 도구 호출 ${calls}회` : ''}`]
          : ['', '클라이언트 접속을 기다립니다.'],
      ];
      // Rebuilt only on a change, so the poll does not re-announce the list.
      const key = JSON.stringify(items);
      if (key !== painted) {
        painted = key;
        clear(list);
        for (const [tone, text] of items) {
          list.appendChild(el('li', {}, [
            el('span', { class: tone, 'aria-hidden': 'true', text: MARK[tone] }),
            el('span', { class: 'grow', text }),
          ]));
        }
      }
      problem.textContent = activateError
        || (rejected ? '토큰이 다릅니다 — 3단계의 설정을 다시 복사해 등록해 주세요.' : '');
      problem.style.display = problem.textContent ? '' : 'none';
    };
  };

  const draw = (): void => {
    clear(head);
    clear(page);
    clear(nav);
    STEPS.forEach((s, i) => {
      const label = `${i + 1}. ${s}`;
      const item = el('li', {
        class: i === step ? 'on' : i < step ? 'done' : '',
        'aria-current': i === step ? 'step' : null,
      });
      if (i < step) {
        // Only the steps already passed can be jumped back to.
        const b = el('button', { class: 'ghost tiny', text: label, style: { color: 'inherit' } });
        b.addEventListener('click', () => goto(i));
        item.appendChild(b);
      } else item.textContent = label;
      head.appendChild(item);
    });
    if (step > 0) {
      const back = el('button', { class: 'ghost tiny', text: '← 이전' });
      back.addEventListener('click', () => goto(step - 1));
      nav.appendChild(back);
    }
    nav.appendChild(el('span', { class: 'grow' }));
    [drawPrepare, drawRoute, drawClient, drawCheck][step]!();
    live();
  };

  const close = modal('MCP 연결 설정', body, {
    wide: true,
    sticky: true,
    footer: nav,
    onClose: () => {
      closed = true;
      if (timer) clearTimeout(timer);
      opts.onClose?.();
    },
  });

  url = rec.url;
  draw();
  void (async () => {
    const [savedUrl, savedClient] = await Promise.all([stored(URL_KEY), stored(CLIENT_KEY)]);
    // Not over a choice made while the storage was being read.
    if (savedUrl && !touched) { url = savedUrl; route = routeOf(savedUrl); }
    if (isMcpClientId(savedClient)) client = savedClient;
    try { token = await mcp.token(); } catch (e) { tokenError = '토큰을 읽지 못했습니다: ' + msg(e); }
    if (closed) return;
    if (step > 0) draw();
    await tick();
  })();

  return close;
}
