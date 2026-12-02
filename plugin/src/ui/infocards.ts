/**
 * The two cards on top of 설정 → 정보 · 로그 (§1-142):
 *
 * - 캐시 기록: the prompt-cache share of each AI turn's input as a bar per
 *   turn, oldest to newest, then per model and a table. It lived folded in
 *   고급 설정 (§1-138), where it was not found.
 * - AI 대화 목록: every bot's and chat's conversations, searchable; a click
 *   opens one in the agent panel. The panel's 이전 대화 lists only the chat
 *   open now, so a conversation had elsewhere could not be found again.
 *
 * Both read when their pane is first shown (paneShown, called by the
 * settings page), not when settings is built: settings opens often and
 * these are a few hundred rows.
 */
import { el, clear, armed } from './dom';
import { state, type AgentSessionPlace } from '../state';
import { transport } from '../transport';
import { agentPanel, resetAgentPane } from './agentpane';

interface CacheTurn {
  ts: number; model: string; title: string; input: number; cacheRead: number;
  output: number; requests: number; rate: number; cost: number | null;
}
interface CacheModel { model: string; turns: number; input: number; cacheRead: number; hitTurns: number; rate: number }

const fmtN = (n: number) => Math.round(n).toLocaleString();
const pct = (r: number) => `${Math.round(r * 100)}%`;
const when = (ts: number) => {
  const d = new Date(ts * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Cards that read on first sight, by element (see paneShown). */
const onShow = new WeakMap<Element, () => void>();

/** The settings page calls this when a sub-tab's pane is shown. */
export function paneShown(pane: Element): void {
  for (const c of pane.children) onShow.get(c)?.();
}

/** Load the first time the pane is shown, and again when asked. */
function lazy(card: HTMLElement, load: () => Promise<void>): () => void {
  let done = false;
  onShow.set(card, () => { if (!done) { done = true; void load(); } });
  return () => { if (done) void load(); };
}

const SVG = 'http://www.w3.org/2000/svg';
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, kids: Element[] = []): SVGElementTagNameMap[K] {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  for (const c of kids) n.appendChild(c);
  return n;
}

/**
 * One bar per turn, oldest left: its height is the turn's cache rate. A turn
 * with no cache read keeps a short grey stub so it still shows as a turn.
 * The dashed line is the overall rate; hovering a column names the turn.
 */
export function cacheChart(turns: CacheTurn[], overall: number): SVGSVGElement {
  const W = 600, H = 160, L = 30, R = 8, T = 20, B = 18;
  const pw = W - L - R, ph = H - T - B;
  const list = [...turns].reverse();
  const n = Math.max(list.length, 1);
  const step = pw / n;
  const gap = step > 6 ? 2 : step > 3 ? 1 : 0;
  const bw = Math.max(1, step - gap);
  const y = (r: number) => T + ph * (1 - Math.max(0, Math.min(1, r)));
  const root = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cachechart', role: 'img',
    'aria-label': `턴별 캐시율 막대 그래프, ${list.length}턴, 전체 ${pct(overall)}` });
  for (const g of [0, 0.5, 1]) {
    root.appendChild(s('line', { x1: L, x2: W - R, y1: y(g), y2: y(g), class: g === 0 ? 'cc-base' : 'cc-grid' }));
    const t = s('text', { x: L - 5, y: y(g) + 3.5, class: 'cc-axis', 'text-anchor': 'end' });
    t.textContent = pct(g);
    root.appendChild(t);
  }
  list.forEach((t, i) => {
    const x = L + i * step + gap / 2;
    const tip = `${when(t.ts)} · ${t.model || '모델 미상'}\n${t.title || '—'}\n입력 ${fmtN(t.input)} 중 캐시 ${fmtN(t.cacheRead)} = ${pct(t.rate)} · 요청 ${t.requests}회`;
    const col = s('g', { class: 'cc-col' });
    const title = s('title', {});
    title.textContent = tip;
    col.appendChild(title);
    col.appendChild(s('rect', { x: L + i * step, y: T, width: step, height: ph, class: 'cc-hit' }));
    if (t.cacheRead > 0) {
      const top = y(t.rate);
      const h = Math.max(1.5, T + ph - top);
      const r = Math.min(4, bw / 2, h);
      // Rounded at the data end only, square on the baseline.
      col.appendChild(s('path', { class: 'cc-bar', d:
        `M${x},${T + ph} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${T + ph} Z` }));
    } else {
      col.appendChild(s('rect', { x, y: T + ph - 2, width: bw, height: 2, class: 'cc-zero' }));
    }
    root.appendChild(col);
  });
  if (list.length) {
    root.appendChild(s('line', { x1: L, x2: W - R, y1: y(overall), y2: y(overall), class: 'cc-avg' }));
    // Its key sits above the plot, where no bar can cover it.
    root.appendChild(s('line', { x1: W - R - 78, x2: W - R - 60, y1: 8, y2: 8, class: 'cc-avg' }));
    const lab = s('text', { x: W - R, y: 11.5, class: 'cc-avglab', 'text-anchor': 'end' });
    lab.textContent = `전체 ${pct(overall)}`;
    root.appendChild(lab);
    const first = s('text', { x: L, y: H - 4, class: 'cc-axis' });
    first.textContent = when(list[0].ts);
    const last = s('text', { x: W - R, y: H - 4, class: 'cc-axis', 'text-anchor': 'end' });
    last.textContent = when(list[list.length - 1].ts);
    root.append(first, last);
  }
  return root;
}

export function buildCacheCard(onMount?: (refresh: () => void) => void): HTMLElement {
  const body = el('div', { class: 'cachelog' }, [el('div', { class: 'hint', text: '이 탭을 열면 읽습니다.' })]);
  const turnsSel = el('select', {}, ['50', '100', '200', '500'].map(v =>
    el('option', { value: v, text: `최근 ${v}턴`, ...(v === '100' ? { selected: 'selected' } : {}) })));
  const refresh = el('button', { class: 'ghost tiny', text: '새로 읽기' });
  const load = async () => {
    clear(body);
    body.appendChild(el('div', { class: 'hint', text: '읽는 중…' }));
    let data: { turns: CacheTurn[]; byModel: CacheModel[]; rate: number };
    try {
      data = await transport.get('/agent/cache-history', { turns: turnsSel.value || '100' });
    } catch (e) {
      clear(body);
      body.appendChild(el('div', { class: 'hint warn', text: '읽지 못했습니다 (백엔드 업데이트 필요할 수 있음): ' + msg(e) }));
      return;
    }
    clear(body);
    if (!data.turns.length) {
      body.appendChild(el('div', { class: 'hint', text: '아직 기록된 턴이 없습니다.' }));
      return;
    }
    body.appendChild(el('div', { class: 'cachehead', text: `최근 ${data.turns.length}턴 전체 캐시율 ${pct(data.rate)}` }));
    body.appendChild(el('div', { class: 'cachechartwrap' }, [cacheChart(data.turns, data.rate)]));
    for (const m of data.byModel) {
      body.appendChild(el('div', { class: 'hint', text:
        `${m.model || '(모델 미상)'} · ${m.turns}턴 · 캐시율 ${pct(m.rate)} · 캐시 적중 턴 ${m.hitTurns}/${m.turns} · 입력 ${fmtN(m.input)} 중 캐시 ${fmtN(m.cacheRead)}` }));
    }
    const head = el('tr', {}, ['시각', '모델', 'AI 대화', '입력', '캐시 읽기', '캐시율', '요청'].map((h, i) =>
      el('th', { class: i >= 3 ? 'num' : '', text: h })));
    const rows = data.turns.map(t => el('tr', { class: t.cacheRead ? '' : 'nocache' }, [
      el('td', { text: when(t.ts) }),
      el('td', { text: t.model }),
      el('td', { text: t.title || '—', title: t.title }),
      el('td', { class: 'num', text: fmtN(t.input) }),
      el('td', { class: 'num', text: fmtN(t.cacheRead) }),
      el('td', { class: 'num', text: pct(t.rate) }),
      el('td', { class: 'num', text: String(t.requests) }),
    ]));
    body.appendChild(el('details', { class: 'cachehistory' }, [
      el('summary', { text: '턴별 표 보기' }),
      el('div', { class: 'md-tablewrap' }, [
        el('table', { class: 'md-table cachetable' }, [el('thead', {}, [head]), el('tbody', {}, rows)])]),
    ]));
  };
  refresh.addEventListener('click', () => void load());
  turnsSel.addEventListener('change', () => void load());
  const card = el('div', { class: 'card', id: 'cache-card' }, [
    el('h2', { text: '캐시 기록 (턴별 캐시율)' }),
    el('div', { class: 'hint', style: { marginBottom: '6px' }, text:
      '막대 하나 = AI 대화 한 턴(왼쪽이 오래된 턴), 높이 = 그 턴의 입력 중 제공자가 프롬프트 캐시로 읽어 할인한 비율. '
      + '0%가 이어지면 그 제공자·모델이 캐시를 하지 않거나 캐시 토큰을 보고하지 않는 것입니다. '
      + '자동 요약이나 지침·도구가 바뀐 직후의 턴은 캐시가 깨져 낮게 나오는 게 정상입니다. 막대에 마우스를 올리면 그 턴이 보입니다.' }),
    el('div', { class: 'row' }, [turnsSel, refresh]),
    body,
  ]);
  const again = lazy(card, load);
  onMount?.(again);
  return card;
}

/** Close settings, back to the tab that has the agent panel. */
function closeSettings(): void {
  if (state.activeTab === 'settings') document.getElementById('open-settings')?.dispatchEvent(new Event('click', { bubbles: true }));
}

export function buildSessionsCard(onMount?: (refresh: () => void) => void): HTMLElement {
  const search = el('input', { type: 'search', placeholder: '찾기: 대화 제목 · 봇 이름 · 챗 이름 · 내가 쓴 말' }) as HTMLInputElement;
  const meta = el('div', { class: 'hint' });
  const list = el('div');
  const out = el('div');
  const PAGE = 50;
  const more = el('button', { class: 'ghost tiny', text: '더 보기' }) as HTMLButtonElement;
  more.style.display = 'none';
  let seq = 0;
  let shown = 0;
  const rowFor = (r: AgentSessionPlace): HTMLElement => {
    const here = r.chatKey === state.agentChatKey;
    const place = r.bot || r.chat ? `${r.bot || '봇 없음'} · ${r.chat || '챗'}` : '봇 없음(페르소나·모듈)';
    const row = el('div', { class: 'sessrow' + (here ? ' here' : ''), title: '이 대화를 AI 패널에 엽니다' }, [
      el('div', { class: 'grow' }, [
        el('div', {}, [
          el('span', { text: r.title }),
          ...(here ? [el('span', { class: 'sesshere', text: '지금 챗' })] : []),
        ]),
        el('div', { class: 'hint', text:
          `${place} · ${when(r.updatedAt)} · ${r.turns}턴` + (r.cost != null ? ` · $${Number(r.cost).toFixed(4)}` : '') }),
      ]),
    ]);
    // Two presses, like every other delete here; the press never opens the row.
    const del = el('button', { class: 'ghost tiny sessdel', title: '이 AI 대화를 지웁니다 (봇·챗에 반영된 내용과 대기 중인 제안은 그대로)' }) as HTMLButtonElement;
    del.addEventListener('click', (e) => e.stopPropagation());
    armed(del, '삭제', '정말 삭제?', async () => {
      del.disabled = true;
      try {
        if (await state.deleteAgentSession(r.sessionId)) resetAgentPane();
        row.remove();
        shown = Math.max(0, shown - 1);
        meta.textContent = `「${r.title}」 대화를 삭제했습니다.`;
      } catch (e) {
        del.disabled = false;
        clear(out);
        out.appendChild(el('div', { class: 'notice err', text: '삭제하지 못했습니다: ' + msg(e) }));
      }
    });
    row.appendChild(del);
    row.addEventListener('click', async () => {
      clear(out);
      out.appendChild(el('div', { class: 'hint', text: '여는 중…' }));
      let why = '';
      try {
        why = await agentPanel().openSession(r.sessionId, r.chatKey, place);
      } catch (e) {
        why = msg(e);
      }
      clear(out);
      if (why) { out.appendChild(el('div', { class: 'notice err', text: why })); return; }
      closeSettings();
    });
    return row;
  };
  /** The first page (a new search or 새로 읽기), or the next one (더 보기). */
  const load = async (next = false) => {
    const mine = next ? seq : ++seq;
    if (!next) { clear(out); shown = 0; }
    more.disabled = true;
    meta.textContent = next ? meta.textContent : '읽는 중…';
    const q = search.value.trim();
    let page: { sessions: AgentSessionPlace[]; hasMore: boolean };
    try {
      page = await state.allAgentSessions(q, PAGE, shown);
    } catch (e) {
      if (mine !== seq) return;
      more.disabled = false;
      if (!next) { meta.textContent = ''; clear(list); more.style.display = 'none'; }
      list.appendChild(el('div', { class: 'hint warn', text: '읽지 못했습니다 (백엔드 업데이트 필요할 수 있음): ' + msg(e) }));
      return;
    }
    if (mine !== seq) return;
    if (!next) clear(list);
    for (const r of page.sessions) list.appendChild(rowFor(r));
    shown += page.sessions.length;
    more.disabled = false;
    more.style.display = page.hasMore ? '' : 'none';
    more.textContent = `더 보기 (${PAGE}개씩)`;
    meta.textContent = shown
      ? `${q ? `「${q}」 ` : ''}${shown}개${page.hasMore ? ' 표시 중 (더 있음)' : ''} · 누르면 오른쪽 AI 패널에 열립니다.`
      : (q ? `「${q}」에 맞는 대화가 없습니다.` : '아직 AI 대화가 없습니다.');
  };
  more.addEventListener('click', () => void load(true));
  let timer: ReturnType<typeof setTimeout> | null = null;
  search.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void load(), 300);
  });
  const refresh = el('button', { class: 'ghost tiny', text: '새로 읽기' });
  refresh.addEventListener('click', () => void load());
  const card = el('div', { class: 'card', id: 'sessions-card' }, [
    el('h2', { text: 'AI 대화 목록 (모든 봇·챗)' }),
    el('div', { class: 'hint', style: { marginBottom: '6px' }, text:
      'AI 패널의 「이전 대화」는 지금 열린 챗의 대화만 보여 줍니다. 여기서는 모든 봇·챗의 대화를 최근 순으로 찾을 수 있습니다. '
      + '다른 봇·챗의 대화를 누르면 패널에 띄운 뒤 「여기서 이어가기」(지금 봇·챗으로 옮김) 또는 「이 챗의 대화로 전환」을 묻습니다. 읽기만 하려면 둘 다 누르지 않으면 됩니다. '
      + '삭제는 대화 기록만 지웁니다. 그 대화로 봇·챗에 반영한 내용, 대기 중인 제안, 비용 기록은 남습니다.' }),
    el('div', { class: 'row' }, [search, refresh]),
    meta,
    out,
    el('div', { class: 'sesslist' }, [list, more]),
  ]);
  const again = lazy(card, load);
  onMount?.(again);
  return card;
}
