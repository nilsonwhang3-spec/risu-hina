/**
 * Tab 3 - backend connection, agent credentials, and a connection diagnostic.
 *
 * The diagnostic exists because connection failure is going to be the most
 * common problem here and it has several distinct causes that look identical
 * from the UI: wrong URL, wrong token, backend down, or - on web RisuAI - the
 * request being relayed through sv.risuai.xyz instead of reaching the backend
 * at all. Reporting what was actually observed beats guessing.
 */
import { el, clear, armed, modal } from './dom';
import { state, type ApiKeyEntry, type ProviderProfile } from '../state';
import { buildPresetsCard, buildCodexBox, buildAdvancedCard } from './presets';
import { buildSkillsCard } from './skills';
import { buildAgentNotesCard } from './agent-notes';
import { agentPanel } from './agentpane';
import { buildDebugCard, buildUpdateCard } from './debugpanel';
import { localHttpsHint, originOf, plainHttpHint, RELAY_RISK, transport, TOKEN_HOWTO } from '../transport';
import { copyToClipboard } from '../host';
import { buildMcpCard } from './mcp-ui';
import { buildStorageCleanup } from './storage-cleanup';
import { v5UsageText, v5UsageTitle } from './v5usage';
import { buildCacheCard, buildSessionsCard, paneShown } from './infocards';

let aboutMount: HTMLElement | null = null;

/**
 * Build once, refresh only what depends on state.
 *
 * Rebuilding on every state change looked fine until a test drove it: the
 * diagnostic calls state.connect(), connect() emits, the emit re-renders this
 * tab, and the freshly written diagnostic output is wiped before the user can
 * read it. The agent test result had the same fate. Anything long-lived here -
 * a half-typed API key included - has to survive an unrelated state change.
 */
/**
 * Cards that load from the backend register here, so a connection that
 * comes up AFTER the settings page was built (the page opened before the
 * probe finished, or 저장하고 연결 fixed the URL) re-reads them. Without
 * this a card kept the "token not sent" refusal it got before the route
 * was proven direct, under a header that already said connected.
 */
const refreshers: (() => void | Promise<void>)[] = [];
let watchedHealth: boolean | null = null;
let watchedVersion = '';

export function refreshSettingsCards(): void {
  for (const fn of refreshers) { try { void fn(); } catch { /* one card must not stop the rest */ } }
}

state.onChange(() => {
  const ok = !!state.health;
  const version = state.health?.version ?? '';
  if (watchedHealth === null) { watchedHealth = ok; watchedVersion = version; return; }
  // A backend update is not always seen as disconnect -> connect: the panel
  // can go straight from the old health to the new one. The cards then kept
  // the old backend's answers (the MCP card said "not supported" until a
  // reload), so a changed version refreshes them too.
  if ((ok && !watchedHealth) || (ok && version && version !== watchedVersion)) refreshSettingsCards();
  watchedHealth = ok;
  if (version) watchedVersion = version;
});

export function renderSettingsTab(mount: HTMLElement): void {
  if (mount.querySelector('.pad')) {
    refreshAbout();
    return;
  }
  clear(mount);
  refreshers.length = 0;
  watchedHealth = !!state.health;

  // Sub-tabs, because these are four unrelated jobs and stacking them made a
  // page you scroll past three things to reach the fourth. Each section is
  // built once and hidden with CSS - a half-typed key must survive a tab
  // switch, and rebuilding would lose it.
  aboutMount = el('div');
  refreshAbout();

  const sections: [string, HTMLElement[]][] = [
    // The backend update sits with the connection, right under it: it is the
    // first thing to press when the two sides disagree, and it was buried on
    // the last page before.
    ['연결', [buildConnectionCard(), buildUpdateCard(), buildSpaceCard(), buildDiagnosticCard(), buildAssetsCard()]],
    ['MCP 연결', [buildMcpCard((refresh) => { refreshers.push(refresh); })]],
    ['API 키/인증', [buildKeysCard()]],
    ['에이전트', [buildPresetsCard({
      onMount: (refresh) => { refreshers.push(refresh); },
      onChanged: async () => {
        await state.connect();
        // The agent panel renders once and keeps it. Without this, changing
        // credentials here leaves it still saying they are not set.
        agentPanel().invalidate();
      },
    }), buildAdvancedCard(buildAgentNotesCard(refresh => refreshers.push(refresh)))]],
    ['스킬', [buildSkillsCard({ onMount: (refresh) => { refreshers.push(refresh); } })]],
    // Its own tab (§1-102, user): some people have hundreds of bots. Four
    // sections since §1-106: 봇·챗·모듈 · 스냅샷 · 이미지 · 임시파일.
    ['저장공간 정리', [buildStorageCleanup((refresh) => { refreshers.push(refresh); })]],
    // §1-142: the cache history (moved from 고급 설정) and every chat's AI
    // conversations on top - both were hard to find where they were.
    ['정보 · 로그', [buildCacheCard(r => refreshers.push(r)), buildSessionsCard(r => refreshers.push(r)),
      buildCatalogCard(), buildDebugCard(), aboutMount]],
  ];

  const bar = el('div', { class: 'subtabs' });
  const body = el('div', { class: 'pad' });
  const panes = sections.map(([label, cards], i) => {
    const pane = el('div', { class: 'subpane' + (i === 0 ? ' active' : '') }, cards);
    const btn = el('button', { class: 'subtab' + (i === 0 ? ' active' : ''), text: label });
    btn.addEventListener('click', () => {
      for (const [j, other] of panes.entries()) {
        other.pane.classList.toggle('active', j === i);
        other.btn.classList.toggle('active', j === i);
      }
      // Cards that read on first sight (infocards.ts) load now.
      paneShown(pane);
    });
    bar.appendChild(btn);
    body.appendChild(pane);
    return { pane, btn };
  });
  void panes;

  // The sub-tab bar goes up to the shell's tab row while settings is open
  // (연결 · API 키/인증 · 에이전트 …); the page keeps only its panes.
  // A visible way out, at the end of the section row (the gear toggles too).
  const closeBtn = el('button', { class: 'ghost tiny settingsclose', text: '✕ 닫기', title: '설정을 닫고 보던 탭으로 돌아갑니다' });
  closeBtn.addEventListener('click', () => { document.getElementById('open-settings')?.dispatchEvent(new Event('click', { bubbles: true })); });
  bar.appendChild(el('span', { class: 'spacer' }));
  bar.appendChild(closeBtn);
  settingsBar = bar;
  mount.appendChild(el('div', { class: 'settingswrap' }, [body]));
}

let settingsBar: HTMLElement | null = null;

/** ⚙ → 연결, token field focused (the title row's [토큰 넣기]). The settings
 * page may have been on another sub-tab; it is built on first open, so this
 * waits a frame for it. */
export function focusTokenField(): void {
  const go = (): boolean => {
    const input = document.getElementById('backend-token') as HTMLInputElement | null;
    if (!input) return false;
    const pane = input.closest('.subpane');
    if (pane && !pane.classList.contains('active')) {
      const panes = [...document.querySelectorAll('.subpane')];
      const i = panes.indexOf(pane);
      const btn = settingsBar?.querySelectorAll('.subtab')[i] as HTMLElement | undefined;
      btn?.dispatchEvent(new Event('click', { bubbles: true }));
    }
    try { input.focus(); input.scrollIntoView?.({ block: 'center' }); } catch { /* bare DOM */ }
    return true;
  };
  if (!go()) setTimeout(go, 0);
}

/** The sub-tab bar, for the shell to place in the tab row (null until first render). */
export function getSettingsBar(): HTMLElement | null {
  return settingsBar;
}

function refreshAbout(): void {
  if (!aboutMount) return;
  clear(aboutMount);
  aboutMount.appendChild(buildAboutCard());
}

function buildConnectionCard(): HTMLElement {
  const cfg = transport.config;
  const url = el('input', { value: cfg.url, placeholder: 'http://127.0.0.1:6020' });
  const token = el('input', { value: cfg.token, type: 'password', placeholder: 'data/token.txt', id: 'backend-token',
    autocomplete: 'off', 'aria-describedby': 'backend-token-help' }) as HTMLInputElement;
  const out = el('div', { class: 'hint' });
  // https:// on a loopback/private address never connects (plain-HTTP backend).
  const httpsWarn = el('div', { class: 'hint schemewarn' });
  const checkScheme = (): void => { httpsWarn.textContent = localHttpsHint(url.value) || plainHttpHint(url.value); };
  url.addEventListener('input', checkScheme);
  checkScheme();

  // A token belongs to the server it came from: another origin in the URL
  // empties the field, unless the user typed a token after that.
  let tokenTyped = false;
  const otherOrigin = (): boolean => originOf(url.value) !== originOf(transport.config.url);
  const dropForeignToken = (): void => { if (otherOrigin() && !tokenTyped) token.value = ''; };
  token.addEventListener('input', () => { tokenTyped = true; });
  url.addEventListener('change', () => { tokenTyped = false; dropForeignToken(); });

  // Plain http to a public domain is saved only on a second, explicit click.
  let plainOk = '';
  const save = el('button', { class: 'primary', text: '저장하고 연결' });
  url.addEventListener('input', () => { plainOk = ''; save.textContent = '저장하고 연결'; });

  // Web RisuAI + public domain: the token waits for this button.
  const allow = el('button', { class: 'ghost tiny', text: '위험을 이해했고, 이 주소로 토큰 보내기' }) as HTMLButtonElement;
  const consentBox = el('div', { class: 'notice' }, [
    el('div', { text: RELAY_RISK + ' "직접 요청 보내기"를 켰는지 확인한 뒤 눌러 주세요.' }),
    el('div', { class: 'row' }, [allow]),
  ]);
  const syncConsent = (): void => { consentBox.style.display = transport.relayConsentNeeded ? '' : 'none'; };
  state.onChange(syncConsent);
  syncConsent();
  allow.addEventListener('click', async () => {
    allow.disabled = true;
    try {
      await transport.allowRelayOrigin();
      const ok = await state.connect();
      out.textContent = ok ? `연결되었습니다 · 백엔드 v${state.health?.version}` : '실패했습니다: ' + state.connectError;
      if (ok) refreshSettingsCards();
    } finally {
      allow.disabled = false;
    }
  });

  save.addEventListener('click', async () => {
    dropForeignToken();
    const plain = plainHttpHint(url.value);
    if (plain && plainOk !== url.value) {
      plainOk = url.value;
      save.textContent = '평문 http 로 저장 (한 번 더 누르기)';
      out.textContent = plain;
      return;
    }
    save.textContent = '저장하고 연결';
    save.disabled = true;
    out.textContent = '연결하는 중입니다…';
    try {
      // pluginCustomStorage survives plugin updates; the //@arg fields did
      // not (and are gone from the header since 0.7.2).
      await Risuai.pluginStorage.setItem('backend', { url: url.value, token: token.value });
      transport.configure({ url: url.value, token: token.value });
      const ok = await state.connect();
      out.textContent = ok
        ? `연결되었습니다 · 백엔드 v${state.health?.version}`
        : '실패했습니다: ' + state.connectError;
      // Every other card loaded against the old (or no) connection.
      if (ok) refreshSettingsCards();
    } finally {
      save.disabled = false;
    }
  });

  // See / copy the token in use: another device needs the same one, and
  // after an automatic claim the user never typed it (Phase 0).
  const showToken = el('button', { class: 'ghost tiny', text: '토큰 보기', 'aria-pressed': 'false' }) as HTMLButtonElement;
  showToken.addEventListener('click', () => {
    const shown = token.type === 'password';
    token.type = shown ? 'text' : 'password';
    showToken.textContent = shown ? '토큰 숨기기' : '토큰 보기';
    showToken.setAttribute('aria-pressed', String(shown));
  });
  const copyToken = el('button', { class: 'ghost tiny', text: '토큰 복사' }) as HTMLButtonElement;
  copyToken.addEventListener('click', () => {
    const v = token.value.trim() || transport.config.token;
    copyToken.textContent = v && copyToClipboard(v) ? '복사됨' : '복사할 토큰 없음';
    setTimeout(() => { copyToken.textContent = '토큰 복사'; }, 1500);
  });
  // A token the panel got by itself (the claim) shows up in the field.
  const syncTokenControls = (): void => {
    const live = transport.config.token;
    if (live && !token.value && !otherOrigin() && document.activeElement !== token) token.value = live;
    const has = !!(token.value.trim() || live);
    showToken.style.display = has ? '' : 'none';
    copyToken.style.display = has && !!state.health ? '' : 'none';
  };
  token.addEventListener('input', syncTokenControls);
  state.onChange(syncTokenControls);
  syncTokenControls();

  return el('div', { class: 'card' }, [
    el('h2', { text: '백엔드 연결' }),
    el('label', { class: 'field' }, [el('span', { text: 'URL' }), url]),
    httpsWarn,
    el('label', { class: 'field' }, [
      el('span', { text: '토큰 (항상 필요합니다 — 127.0.0.1 포함)' }), token,
    ]),
    el('div', { class: 'hint', id: 'backend-token-help' }, [
      '백엔드 PC 에서 토큰 확인: ', el('code', { text: TOKEN_HOWTO }),
    ]),
    el('div', { class: 'row' }, [save, showToken, copyToken]),
    out,
    consentBox,
    el('div', { class: 'hint', style: { marginTop: '8px' } }, [
      '127.0.0.1은 PocketRisu 서버 입장의 루프백입니다. 이 브라우저가 도는 PC가 아닙니다.',
    ]),
  ]);
}

function buildSpaceCard(): HTMLElement {
  const path = el('input', { placeholder: '(비우면 기본: <data>/space)' }) as HTMLInputElement;
  const out = el('div', { class: 'hint' });
  const save = el('button', { class: 'primary tiny', text: '저장' }) as HTMLButtonElement;
  const load = async (): Promise<void> => {
    try {
      const d = await state.diagnostics(false) as { space?: { path?: string; migrated?: boolean } };
      const sp = d.space ?? {};
      out.textContent = `현재: ${sp.path ?? state.health?.space ?? '(연결 안 됨)'}`
        + (sp.migrated ? ' · 기존 파일 이관 완료' : '');
    } catch {
      out.textContent = state.health?.space ? `현재: ${state.health.space}` : '';
    }
  };
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      await transport.post('/config', { config: { workspace: { globalPath: path.value.trim() } } });
      out.textContent = '저장했습니다. 파일은 자동으로 옮겨지지 않습니다 — 경로를 바꿨다면 기존 폴더를 직접 옮겨 주세요.';
    } catch (e) {
      out.textContent = '저장하지 못했습니다: ' + msg(e);
    } finally {
      save.disabled = false;
    }
  });
  refreshers.push(load);
  void load();
  const copy = el('button', { class: 'ghost tiny', text: '복사', title: '경로를 클립보드로' });
  copy.addEventListener('click', () => {
    const v = path.value.trim() || state.health?.space || '';
    copy.textContent = v && copyToClipboard(v) ? '복사됨' : '복사';
    setTimeout(() => { copy.textContent = '복사'; }, 1500);
  });
  return el('div', { class: 'card' }, [
    el('h2', { text: '파일 공간' }),
    el('div', { class: 'hint', text: '모든 봇이 공유하는 하나의 파일 공간입니다: projects(직접 관리) · studio(이미지 라이브러리) · hina(AI 작업).' }),
    el('label', { class: 'field' }, [el('span', { text: '경로' }), path]),
    el('div', { class: 'row' }, [save, copy]),
    out,
  ]);
}


function buildDiagnosticCard(): HTMLElement {
  const out = el('div', { class: 'outbox' });

  const run = el('button', { text: '연결 진단' });
  run.addEventListener('click', async () => {
    run.disabled = true;
    clear(out);
    try {
      await transport.detectPlatform();
      const t0 = Date.now();
      const ok = await state.connect();
      const ms = Date.now() - t0;
      const h = state.health;

      const rows: [string, string][] = [
        ['호스트', transport.hostPlatform],
        ['라우팅', transport.routeKind === 'direct' ? '직접 연결 확인됨' : '확인 안 됨'],
        ['토큰 부착', transport.tokenAttached ? '허용됨' : '보류 중'],
        ['왕복 시간', ms + 'ms'],
      ];
      if (h) {
        rows.push(['백엔드 버전', h.version]);
        rows.push(['백엔드가 본 클라이언트', String(h.clientIp)]);
        rows.push(['루프백으로 인식', h.loopback ? '예 (토큰은 필요)' : '아니오 (토큰 필요)']);
        rows.push(['에이전트 설정', h.agentReady ? '완료' : '미완료']);
      }
      out.appendChild(el('div', { class: ok ? 'notice ok' : 'notice err' },
        [ok ? '백엔드에 직접 닿았습니다.' : '연결에 실패했습니다: ' + state.connectError]));
      out.appendChild(el('pre', {
        class: 'mono',
        text: rows.map(([k, v]) => `${k.padEnd(22)} ${v}`).join('\n'),
      }));

      // Only when the probe actually failed: a successful connect has just
      // proven the route direct and attached the token, and saying otherwise
      // underneath a green line is exactly the message that would not go away.
      if (!ok && transport.hostPlatform === 'web' && !transport.tokenAttached) {
        out.appendChild(el('div', { class: 'notice' }, [
          el('div', { text: 'web RisuAI에서 직접 연결이 확인되지 않아 토큰을 보내지 않았습니다.' }),
          el('div', {
            class: 'hint',
            text: '대개는 백엔드 앞의 터널·VPN 이 아직 안 열린 것이고, 패널이 30초마다 다시 시도합니다. '
              + '계속 실패하면 위에 인용된 응답을 보세요 — HTML 이나 다른 서버의 답이면 URL 이 잘못된 것이고, '
              + 'sv.risuai.xyz 의 오류면 RisuAI 의 고급 설정 → 비권장 설정 보이기 → "직접 요청 보내기"(Use Plain Fetch)가 꺼져 요청이 릴레이된 것입니다.',
          }),
        ]));
      }
    } finally {
      run.disabled = false;
    }
  });

  return el('div', { class: 'card' }, [
    el('h2', { text: '연결 진단' }),
    el('div', { class: 'row' }, [run]),
    out,
  ]);
}

/**
 * The asset store's knobs: PocketRisu's save directory for the fast path
 * (the backend reads risuai.db directly instead of the plugin pushing every
 * image), the store's size, and the manual GC.
 */
function buildAssetsCard(): HTMLElement {
  const savePath = el('input', { placeholder: 'D:\\path\\to\\Risuai-NodeOnly\\save  (PocketRisu 의 save 폴더, 백엔드와 같은 PC일 때)' }) as HTMLInputElement;
  const stats = el('div', { class: 'hint' });
  const out = el('div', { class: 'outbox' });

  const load = async (): Promise<void> => {
    try {
      const { config } = await state.getConfig();
      const pr = (config.pocketrisu || {}) as { savePath?: string };
      savePath.value = pr.savePath || '';
    } catch { /* offline: leave blank */ }
    try {
      const d = await state.diagnostics(false) as { assets?: { blobs?: number; bytes?: number; fastPath?: boolean; serverWrite?: boolean; dir?: string } };
      const a = d.assets || {};
      stats.textContent = `스토어 ${a.blobs ?? '?'}개 · ${((a.bytes ?? 0) / 1048576).toFixed(1)}MB · ${a.dir ?? ''}`
        + (a.fastPath ? ' · SQLite 고속 경로 사용 중' : '') + (a.serverWrite ? ' · 서버 쓰기 가능' : '');
    } catch { stats.textContent = ''; }
  };
  void load();

  const save = el('button', { class: 'primary', text: '저장' });
  save.addEventListener('click', async () => {
    save.disabled = true;
    clear(out);
    try {
      await state.setConfig({ pocketrisu: { savePath: savePath.value.trim() } });
      await load();
      out.appendChild(el('div', { class: 'notice ok', text: '저장했습니다. 다음 에셋 동기화부터 적용됩니다.' }));
    } catch (e) {
      out.appendChild(el('div', { class: 'notice err', text: '저장 실패: ' + (e instanceof Error ? e.message : String(e)) }));
    } finally {
      save.disabled = false;
    }
  });

  const gc = el('button', { text: '스토어 정리 (GC)' });
  gc.title = '어느 봇의 목록에도 없는 파일 중 7일이 지난 것을 지웁니다';
  gc.addEventListener('click', async () => {
    gc.disabled = true;
    clear(out);
    try {
      const r = await transport.post<{ removed: number; freed: number; orphanKeys: number }>('/assets/gc', {});
      await load();
      out.appendChild(el('div', { class: 'notice ok', text: `정리했습니다: 파일 ${r.removed}개 · ${(r.freed / 1048576).toFixed(1)}MB 확보 · 고아 키 ${r.orphanKeys}개` }));
    } catch (e) {
      out.appendChild(el('div', { class: 'notice err', text: 'GC 실패: ' + (e instanceof Error ? e.message : String(e)) }));
    } finally {
      gc.disabled = false;
    }
  });

  return el('div', { class: 'card' }, [
    el('h2', { text: '포켓리스 직렬연결 (포켓리스 사용시만)' }),
    el('label', { class: 'field' }, [el('span', { text: 'PocketRisu save 폴더 (선택 · 백엔드와 같은 PC일 때만)' }), savePath]),
    el('div', { class: 'row' }, [save, gc]),
    stats,
    out,
    el('div', { class: 'hint', style: { marginTop: '8px' } }, [
      '비워 두면 플러그인이 에셋을 읽어 올립니다(웹 계정 사용자는 백엔드가 허브에서 직접 받습니다). ',
      '경로를 주면 백엔드가 risuai.db 를 읽기 전용으로 열어 빠진 에셋을 곧바로 채웁니다.',
    ]),
  ]);
}

/**
 * NovelAI - its own card, under the general keys.
 *
 * A NovelAI token is not a provider credential an agent preset picks from a
 * list: nothing chooses between NovelAI tokens, exactly one is in play, and
 * what a person wants to see next to it is the balance rather than the key
 * length. So it gets a card of its own, the way the web-search provider does
 * in the next tab, instead of being one anonymous row among the gateway keys.
 *
 * It is still stored as an `api_keys` row (provider `novelai`) - one place for
 * secrets - so nothing downstream had to learn about a second store.
 */
function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function buildNaiCard(): { root: HTMLElement; refresh: () => Promise<void> } {
  const meters = el('div', { class: 'row', style: { gap: '8px', marginBottom: '8px' } });
  const input = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'NovelAI 퍼시스턴트 토큰' }) as HTMLInputElement;
  const out = el('div', { class: 'outbox' });
  const save = el('button', { class: 'primary tiny', text: '저장' }) as HTMLButtonElement;
  const test = el('button', { class: 'ghost tiny', text: '연결 확인' }) as HTMLButtonElement;
  let existingId = '';

  const refresh = async (): Promise<void> => {
    clear(meters);
    let st;
    try {
      st = await state.studio.status();
    } catch (e) {
      meters.appendChild(el('span', { class: 'hint err', text: msg(e) }));
      return;
    }
    if (!st.configured) {
      meters.appendChild(el('span', { class: 'hint', text: st.note || '토큰이 아직 없습니다.' }));
    } else if (st.account) {
      const a = st.account;
      meters.append(
        el('span', { class: 'badge', title: '레퍼런스 인코딩과 디렉터 툴이 쓰는 잔량', text: `Anlas ${a.anlas}` }),
        // Two currencies, neither derived from the other (docs/09 §2).
        el('span', { class: 'badge' + (a.usageNegative ? ' warn' : ''), title: v5UsageTitle(a), text: v5UsageText(a) }),
        el('span', { class: 'hint', text: `tier ${a.tier ?? '?'}${a.active ? '' : ' · 만료'}` }),
      );
    } else if (st.error) {
      meters.appendChild(el('span', { class: 'hint err', text: st.error }));
    }
    try {
      const { keys } = await state.apiKeys();
      const hit = keys.find((k) => (k.provider || '').toLowerCase() === 'novelai');
      existingId = hit?.id ?? '';
      input.placeholder = hit?.apiKey?.set
        ? `설정됨 (${hit.apiKey.length}자) — 바꿀 때만 입력`
        : 'NovelAI 퍼시스턴트 토큰';
    } catch { /* the card still works without the list */ }
  };

  save.addEventListener('click', async () => {
    const v = input.value.trim();
    if (!v) { out.textContent = '토큰을 입력해 주세요.'; return; }
    save.disabled = true;
    out.textContent = '';
    try {
      await state.saveApiKey({ name: 'NovelAI', provider: 'novelai', apiKey: v, baseUrl: '', note: '' },
                             existingId || undefined);
      input.value = '';
      await refresh();
      out.textContent = '저장했습니다.';
    } catch (e) {
      out.textContent = msg(e);
    } finally { save.disabled = false; }
  });

  test.addEventListener('click', async () => {
    test.disabled = true;
    out.textContent = '확인 중…';
    try {
      const st = await state.studio.status();
      out.textContent = st.configured && st.account
        ? `연결됨 — Anlas ${st.account.anlas}, tier ${st.account.tier}`
        : (st.error || st.note || '토큰이 없습니다.');
    } catch (e) {
      out.textContent = msg(e);
    } finally { test.disabled = false; }
  });

  const root = el('div', { class: 'card' }, [
    el('h2', { text: 'NovelAI' }),
    el('div', { class: 'hint', style: { marginBottom: '8px' }, text:
      '에셋 스튜디오가 이미지를 생성할 때 씁니다. NovelAI 계정 설정의 퍼시스턴트 토큰을 넣으세요. '
      + '토큰 없이도 스튜디오에서 이미지를 넣고, 고르고, 봇에 반영하는 것은 됩니다.' }),
    meters,
    el('label', { class: 'field' }, [el('span', { text: '퍼시스턴트 토큰' }), input]),
    el('div', { class: 'row' }, [save, test]),
    out,
  ]);
  return { root, refresh };
}

/**
 * API 키 - credentials kept apart from presets. A preset points at one of
 * these (or carries its own); rotating a key happens here, once.
 */
function buildKeysCard(): HTMLElement {
  const listMount = el('div');
  const out = el('div', { class: 'outbox' });
  const say = (text: string, kind: 'ok' | 'err' | '' = '') => {
    clear(out);
    out.appendChild(el('div', { class: 'notice ' + kind, text }));
  };
  let keepSentinel = '__keep__';

  // Add and edit open a focused modal; the card itself stays a list.
  const openForm = (existing: ApiKeyEntry | null): void => {
    let close = (): void => { /* set below */ };
    const box = form(existing, () => close());
    close = modal(existing ? 'API 키 수정' : 'API 키 추가', box, { sticky: true });
  };
  const form = (existing: ApiKeyEntry | null, onClose: () => void): HTMLElement => {
    // Four fields: name, provider, key, note. The endpoint comes from the
    // provider (models.dev, or a pinned list) - a custom gateway is the one
    // case that needs the URL, behind 직접 지정.
    const name = el('input', { value: existing?.name ?? '', placeholder: '이름 (확인용, 예: 내 Gemini 키)' }) as HTMLInputElement;
    const provider = el('input', { value: existing?.provider ?? '', placeholder: '프로바이더 (예: google, openai, openrouter, vercel)', list: 'hina-providers' }) as HTMLInputElement;
    const providerList = el('datalist', { id: 'hina-providers' }, ['google', 'openai', 'anthropic', 'openrouter', 'vercel', 'github-copilot', 'groq', 'deepseek', 'xai', 'mistral', 'ollama']
      .map((p) => el('option', { value: p })));
    // What the chosen provider expects - its URL, how the key travels, its
    // quirks - from the backend's profile table, so the form says it before
    // the first failed request does.
    const provNote = el('div', { class: 'notice', style: { marginTop: '-4px', marginBottom: '10px', display: 'none' } });
    let profiles: ProviderProfile[] = [];
    const syncProv = () => {
      const want = provider.value.trim().toLowerCase();
      const p = want ? profiles.find((x) => x.id === want || x.name.toLowerCase() === want
        || x.hosts.some((h) => want.includes(h))) : null;
      const vertex = p?.id === 'vertex' || ['vertex', 'vertex ai', 'vertexai'].includes(want);
      copilot = p?.id === 'github-copilot' || ['copilot', 'github copilot', 'github-copilot'].includes(want);
      keyRow.style.display = copilot ? 'none' : '';
      ghBox.style.display = copilot ? '' : 'none';
      if (copilot && !name.value.trim()) name.value = 'GitHub Copilot';
      clear(provNote);
      provNote.style.display = p ? '' : 'none';
      vertexRow.style.display = vertex ? '' : 'none';
      vertexPicker.style.display = vertex ? '' : 'none';
      keyLabel.textContent = vertex ? '서비스 계정 JSON' : 'API 키';
      apiKey.placeholder = existing?.apiKey?.set ? `설정됨 (${existing.apiKey.length}자) — 바꿀 때만 입력`
        : vertex ? 'JSON 파일을 선택하거나 내용을 붙여넣으세요' : 'API 키';
      if (vertex) syncVertexUrl();
      if (!p) return;
      provNote.appendChild(el('div', {}, [el('b', { text: p.name })]));
      provNote.appendChild(el('div', { class: 'hint', text: p.api ? 'API 주소: ' + p.api : vertex ? 'API 주소: JSON의 프로젝트 ID와 리전으로 자동 설정' : 'API 주소: 프로젝트마다 다릅니다 — 아래 Base URL 직접 지정' }));
      provNote.appendChild(el('div', { class: 'hint', text: '인증: ' + p.auth }));
      if (p.modelExample) provNote.appendChild(el('div', { class: 'hint', text: '모델 이름 예: ' + p.modelExample }));
      if (p.note) provNote.appendChild(el('div', { class: 'hint', text: p.note }));
      if (p.docs) provNote.appendChild(el('a', { href: p.docs, target: '_blank', rel: 'noopener', class: 'hint', text: '문서 ↗' }));
      if (!p.api) urlRow.style.display = '';
    };
    provider.addEventListener('input', syncProv);
    void state.providers().then((list) => {
      profiles = list;
      clear(providerList);
      for (const p of list) providerList.appendChild(el('option', { value: p.id, text: p.name }));
      syncProv();
    }).catch(() => { /* the static list above stays */ });
    const apiKey = el('input', { type: 'password', autocomplete: 'new-password', placeholder: existing?.apiKey?.set ? `설정됨 (${existing.apiKey.length}자) — 바꿀 때만 입력` : 'API 키' }) as HTMLInputElement;
    const keyLabel = el('span', { text: 'API 키' });
    const keyRow = el('label', { class: 'field' }, [keyLabel, apiKey]);
    // GitHub Copilot: no key to paste - GitHub's device login (an 8-letter
    // code typed at github.com/login/device, from any device). The token
    // stays on the backend; saving sends the login's state to claim it.
    let copilot = false;
    let ghClaim = '';
    let stopGh: (() => void) | null = null;
    const ghLine = el('div', { class: 'hint', text: existing?.provider === 'github-copilot' && existing.apiKey.set
      ? `로그인됨${existing.note ? ' · ' + existing.note : ''} — 계정을 바꾸려면 다시 로그인` : 'GitHub 계정으로 로그인하면 키 대신 쓰입니다.' });
    const ghOut = el('div');
    const ghBtn = el('button', { class: 'primary tiny', text: 'GitHub 로그인 (기기 코드)' }) as HTMLButtonElement;
    ghBtn.addEventListener('click', async () => {
      ghBtn.disabled = true;
      stopGh?.();
      clear(ghOut);
      ghClaim = '';
      try {
        const r = await state.copilotLoginStart();
        const code = el('div', { class: 'mono', style: { fontSize: '1.6em', letterSpacing: '0.12em', fontWeight: '700', margin: '4px 0' }, text: r.userCode });
        const copy = el('button', { class: 'ghost tiny', text: '코드 복사' });
        copy.addEventListener('click', () => { copy.textContent = copyToClipboard(r.userCode) ? '복사됨' : '복사 실패'; });
        const wait = el('div', { class: 'hint', text: 'GitHub 승인을 기다리는 중…' });
        // The code first, then the link: on a phone the GitHub page replaces
        // this screen, so the code has to be read (or copied) before leaving.
        const notice = el('div', { class: 'notice ghdevice' }, [
          el('div', { class: 'row' }, [code, copy]),
          el('div', {}, [el('a', { href: r.verificationUri, target: '_blank', rel: 'noopener', text: r.verificationUri + ' 열기' })]),
          el('div', { class: 'hint', text: `코드를 복사한 뒤 위 주소(다른 기기여도 됨)에 입력하고 승인하세요. ${Math.round(r.expiresIn / 60)}분 안에 해야 합니다. 승인하고 이 화면으로 돌아오면 자동으로 이어집니다.` }),
          wait,
        ]);
        ghOut.appendChild(notice);
        // A phone-height form put the code below the fold with nothing to say
        // it had appeared (§1-132).
        try { notice.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* old engine */ }
        // Desktop: open GitHub beside the panel. Touch / narrow: never - the
        // page would cover the code before the user has seen it.
        const phone = window.matchMedia?.('(max-width: 760px), (pointer: coarse)').matches;
        if (!phone) { try { window.open(r.verificationUri, '_blank', 'noopener'); } catch { /* the link is there */ } }
        let alive = true;
        stopGh = () => { alive = false; };
        const tick = async (): Promise<void> => {
          if (!alive || !ghOut.isConnected) return;
          try {
            const st = await state.copilotLoginStatus(r.state);
            if (st.done) {
              ghClaim = r.state;
              clear(ghOut);
              ghOut.appendChild(el('div', { class: 'notice ok', text: `GitHub ${st.login || ''} 로그인 완료 — Copilot 사용 가능 확인. 저장을 누르세요.` }));
              ghLine.textContent = '';
              return;
            }
            if (st.error) { clear(ghOut); ghOut.appendChild(el('div', { class: 'notice err', text: st.error })); return; }
          } catch { /* keep waiting */ }
          setTimeout(() => void tick(), Math.max(3, r.interval) * 1000);
        };
        setTimeout(() => void tick(), Math.max(3, r.interval) * 1000);
      } catch (e) {
        ghOut.appendChild(el('div', { class: 'notice err', text: e instanceof Error ? e.message : String(e) }));
      } finally {
        ghBtn.disabled = false;
      }
    });
    const ghBox = el('div', { style: { display: 'none', marginBottom: '10px' } }, [
      el('div', { class: 'field' }, [el('span', { text: 'GitHub 계정' }), ghLine, el('div', { class: 'row' }, [ghBtn])]),
      ghOut,
      el('div', { class: 'notice warn', style: { marginTop: '6px' }, text:
        'GitHub Copilot 을 GitHub 편집기 밖에서 쓰는 것은 GitHub 약관상 회색지대입니다. 자신의 책임 하에 사용해 주세요.' }),
    ]);
    const note = el('input', { value: existing?.note ?? '', placeholder: '메모 (선택)' }) as HTMLInputElement;
    const baseUrl = el('input', { value: existing?.baseUrl ?? '', placeholder: 'Base URL (프로바이더 이름으로 못 찾을 때만 · 예: https://generativelanguage.googleapis.com/v1beta/openai)' }) as HTMLInputElement;
    const urlRow = el('label', { class: 'field', style: { display: existing?.baseUrl ? '' : 'none' } }, [el('span', { text: 'Base URL 직접 지정' }), baseUrl]);
    const oldRegion = existing?.baseUrl?.match(/locations\/([^/]+)/)?.[1] ?? 'global';
    const region = el('input', { value: oldRegion, placeholder: 'global' }) as HTMLInputElement;
    const vertexFile = el('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } }) as HTMLInputElement;
    const vertexPicker = el('button', { class: 'ghost tiny', text: '서비스 계정 JSON 선택', style: { display: 'none' } });
    const vertexRow = el('label', { class: 'field', style: { display: 'none' } }, [el('span', { text: 'Vertex 리전' }), region]);
    const syncVertexUrl = () => {
      try {
        const data = JSON.parse(apiKey.value || '{}') as { project_id?: string };
        const project = String(data.project_id ?? '').trim();
        const location = region.value.trim().toLowerCase() || 'global';
        if (!project) return;
        const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
        baseUrl.value = `https://${host}/v1/projects/${project}/locations/${location}/endpoints/openapi`;
        urlRow.style.display = '';
      } catch { /* the backend supplies the authoritative JSON validation */ }
    };
    vertexPicker.addEventListener('click', () => vertexFile.click());
    vertexFile.addEventListener('change', async () => {
      const file = vertexFile.files?.[0];
      if (!file) return;
      apiKey.value = await file.text();
      if (!name.value.trim()) name.value = 'Google Vertex AI';
      syncVertexUrl();
    });
    region.addEventListener('input', syncVertexUrl);
    const urlToggle = el('button', { class: 'ghost tiny', text: 'Base URL 직접 지정' });
    urlToggle.addEventListener('click', () => { urlRow.style.display = urlRow.style.display === 'none' ? '' : 'none'; });
    const save = el('button', { class: 'primary tiny', text: existing ? '저장' : '추가' }) as HTMLButtonElement;
    const cancel = el('button', { class: 'ghost tiny', text: '취소' });
    const box = el('div', { class: 'keyform' }, [
      el('label', { class: 'field' }, [el('span', { text: '이름' }), name]),
      el('label', { class: 'field' }, [el('span', { text: '프로바이더' }), provider, providerList]),
      el('div', { class: 'hint', style: { marginTop: '-4px', marginBottom: '10px' }, text: '이름을 고르면 주소를 압니다. 주소가 따로 있으면 아래 직접 지정.' }),
      // Copilot's login sits right under the provider: the profile note
      // below it is long, and on a phone it pushed the code off-screen.
      ghBox,
      provNote,
      keyRow,
      vertexPicker, vertexFile, vertexRow,
      el('label', { class: 'field' }, [el('span', { text: '메모' }), note]),
      urlRow,
      el('div', { class: 'row' }, [save, cancel, urlToggle]),
    ]);
    cancel.addEventListener('click', () => { stopGh?.(); onClose(); });
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        await state.saveApiKey({
          name: name.value, provider: provider.value, baseUrl: baseUrl.value, note: note.value,
          region: region.value || 'global',
          apiKey: copilot
            ? (ghClaim ? 'copilot-device:' + ghClaim : (existing ? keepSentinel : ''))
            : apiKey.value ? apiKey.value : (existing ? keepSentinel : ''),
        }, existing?.id);
        stopGh?.();
        say(existing ? '키를 저장했습니다. 이 키를 쓰는 프리셋에 바로 적용됩니다.' : '키를 추가했습니다. 에이전트 탭의 프리셋에서 고를 수 있습니다.', 'ok');
        onClose();
        await draw();
      } catch (e) {
        say(e instanceof Error ? e.message : String(e), 'err');
      } finally {
        save.disabled = false;
      }
    });
    return box;
  };

  const draw = async (): Promise<void> => {
    clear(listMount);
    listMount.appendChild(el('div', { class: 'hint', text: '읽는 중입니다…' }));
    try {
      const r = await state.apiKeys();
      keepSentinel = r.keepSentinel || keepSentinel;
      clear(listMount);
      if (!r.keys.length) listMount.appendChild(el('div', { class: 'hint', text: '저장된 키가 없습니다.' }));
      for (const k of r.keys) {
        const edit = el('button', { class: 'ghost tiny', text: '수정' });
        const del = el('button', { class: 'ghost tiny' });
        const row = el('div', { class: 'verrow keyrow' }, [
          el('div', { class: 'grow' }, [
            el('div', {}, [
              el('span', { text: k.name }),
              k.provider ? el('span', { class: 'badge', style: { marginLeft: '6px' }, text: k.provider }) : null,
              !k.apiKey.set ? el('span', { class: 'badge warn', style: { marginLeft: '6px' }, text: '키 없음' }) : null,
            ]),
            el('div', { class: 'hint', text: [k.baseUrl || '(URL 없음)', k.apiKey.set ? `키 ${k.apiKey.length}자` : '', k.note].filter(Boolean).join(' · ') }),
          ]),
          edit, del,
        ]);
        edit.addEventListener('click', () => { openForm(k); });
        armed(del, '삭제', '정말?', async () => {
          try { await state.deleteApiKey(k.id); await draw(); } catch (e) { say(e instanceof Error ? e.message : String(e), 'err'); }
        });
        listMount.appendChild(row);
      }
    } catch (e) {
      clear(listMount);
      listMount.appendChild(el('div', { class: 'notice err', text: e instanceof Error ? e.message : String(e) }));
    }
  };
  const add = el('button', { class: 'primary', text: '키 추가' });
  add.addEventListener('click', () => { openForm(null); });
  refreshers.push(draw);
  void draw();

  // The OpenAI subscription is a credential too, so its login lives here;
  // a preset then picks it the way it picks a key. Present only when the
  // backend offers that path at all (its operator turns it on).
  const offered = true;
  const nai = buildNaiCard();
  refreshers.push(nai.refresh);
  void nai.refresh();

  const codex = buildCodexBox(null, true);
  codex.root.style.display = '';
  if (offered) {
    refreshers.push(codex.refresh);
    void codex.refresh();
  }

  return el('div', {}, [
    el('div', { class: 'card' }, [
      el('h2', { text: 'API 키' }),
      el('div', { class: 'hint', style: { marginBottom: '8px' }, text:
        '프로바이더·게이트웨이의 키를 한 곳에 둡니다. 에이전트 프리셋은 여기 키를 고르거나 직접 입력할 수 있고, 키를 바꾸면 그 키를 쓰는 프리셋 전부에 바로 적용됩니다. 키는 백엔드 data/ 에만 저장되며 화면에는 길이만 보입니다.' }),
      listMount,
      el('div', { class: 'row', style: { marginTop: '8px' } }, [add]),
      out,
    ]),
    // NovelAI below the general keys: exactly one is ever in play, and what
    // belongs beside it is the balance, not a key length in a list.
    nai.root,
    offered ? codex.root : null,
  ]);
}

/**
 * 모델 카탈로그 - models.dev through the backend's daily cache. Which base
 * URL a provider uses and what its models are called, searchable, so a
 * preset does not start from a guess.
 */
function buildCatalogCard(): HTMLElement {
  const input = el('input', { placeholder: '프로바이더나 모델 이름 (예: gemini, anthropic, deepseek)' }) as HTMLInputElement;
  const out = el('div', { class: 'outbox' });
  const meta = el('div', { class: 'hint' });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = async (refresh = false) => {
    const q = input.value.trim();
    clear(out);
    if (q.length < 2 && !refresh) { meta.textContent = ''; return; }
    out.appendChild(el('div', { class: 'hint', text: '찾는 중…' }));
    try {
      const r = await state.modelCatalog(q, '', refresh);
      clear(out);
      meta.textContent = `models.dev · 프로바이더 ${r.totalProviders}개` + (r.cachedAt ? ` · 갱신 ${new Date(r.cachedAt * 1000).toLocaleString()}` : '') + (r.stale ? ' · 오래됨' : '');
      if (r.providers.length) {
        out.appendChild(el('div', { class: 'sectiontitle', text: `프로바이더 ${r.providers.length}` }));
        for (const p of r.providers.slice(0, 20)) {
          out.appendChild(el('div', { class: 'verrow' }, [
            el('div', { class: 'grow' }, [
              el('div', { text: `${p.name} (${p.id}) · 모델 ${p.models}개` }),
              el('div', { class: 'hint mono', text: p.api || '(OpenAI 호환 URL 미기재)' }),
              p.doc ? el('div', { class: 'hint', text: p.doc }) : null,
            ]),
          ]));
        }
      }
      if (r.models.length) {
        out.appendChild(el('div', { class: 'sectiontitle', style: { marginTop: '8px' }, text: `모델 ${r.models.length}${r.truncated ? '+' : ''}` }));
        const rows = r.models.map((m) =>
          `${m.provider.padEnd(14)} ${m.id.padEnd(40)} ${m.context ? Math.round(m.context / 1000) + 'k' : '-'}`.padEnd(62)
          + ` ${m.costIn != null ? '$' + m.costIn + '/' + m.costOut : '-'}${m.reasoning ? ' · reasoning' : ''}${m.toolCall ? ' · tools' : ''}`);
        out.appendChild(el('pre', { class: 'mono', style: { maxHeight: '360px' }, text: rows.join('\n') }));
      }
      if (!r.providers.length && !r.models.length) out.appendChild(el('div', { class: 'hint', text: '없습니다.' }));
    } catch (e) {
      clear(out);
      out.appendChild(el('div', { class: 'notice err', text: e instanceof Error ? e.message : String(e) }));
    }
  };
  input.addEventListener('input', () => { if (timer) clearTimeout(timer); timer = setTimeout(() => void run(), 300); });
  const refreshBtn = el('button', { class: 'ghost tiny', text: '지금 갱신' });
  refreshBtn.addEventListener('click', () => void run(true));
  return el('div', { class: 'card' }, [
    el('h2', { text: '모델 카탈로그' }),
    el('div', { class: 'hint', style: { marginBottom: '8px' }, text:
      '주요 프로바이더의 API 주소와 모델 이름·컨텍스트·가격을 models.dev 에서 찾습니다(백엔드가 하루 한 번 받아 둠). 프리셋 편집기의 “카탈로그에서 찾기”도 같은 자료입니다.' }),
    el('div', { class: 'row' }, [input, refreshBtn]),
    meta,
    out,
  ]);
}

function buildAboutCard(): HTMLElement {
  const h = state.health;
  return el('div', { class: 'card' }, [
    el('h2', { text: '정보' }),
    el('pre', {
      class: 'mono',
      text: [
        `플러그인   v${__PLUGIN_VERSION__}`,
        `백엔드     ${h ? 'v' + h.version : '미연결'}`,
        `워크스페이스 ${h?.workspaces ?? '?'}개`,
      ].join('\n'),
    }),
  ]);
}
