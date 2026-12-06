/**
 * The agent panel.
 *
 * Two things it must never blur:
 *
 *  - A proposal is not an edit. Staged items render as a review list with
 *    explicit 승인 / 거부, and the turn list shows them as previews. The agent
 *    is instructed to say "제안했습니다" rather than "고쳤습니다"; the UI has to
 *    hold up the same distinction visually.
 *  - Cost is per turn, small, and honest. An unpriced model shows "가격 미설정",
 *    never $0.00 - a cost line that silently reads zero is worse than one that
 *    admits it does not know.
 *
 * The tool trace is glyphs, not function names: a run that lists, reads twice
 * and then proposes should read as a sentence, and repeats collapse to ×N so a
 * long run does not become a wall of identical chips.
 */
import { el, clear, popover, TOOL_GLYPH, PAPER_PLANE, ICON, pollWhileVisible } from './dom';
import { state, type StagedEdit, type AgentSession, type AgentSessionInfo, type PendingAction, type WorkPlan } from '../state';
import { renderMarkdown } from './markdown';
import { workspaceImage, evictBlob, smallScreen } from './blobimg';
import { showArtifact } from './artifact';
import { clientLog } from '../transport';
import { activeHalf } from './shell';
import { installDrop } from './tree';
import { collect, applyOne } from './leaveguard';

type ScreenKind = 'chat' | 'bot' | 'persona' | 'module';

/** What the panel is editing: a module on the card tabs is a module, not the bot. */
function screenKind(): ScreenKind {
  const half = activeHalf();
  if (half === 'bot' && state.cardTarget) return 'module';
  return half;
}

/**
 * The input's prompt and the empty conversation's words, per screen. The
 * examples are starting points for the material in front of the user - a
 * persona or a module has no turns and no greetings to talk about.
 */
const SCREEN_WORDS: Record<ScreenKind, { where: string; title: string; knows: string; examples: string[] }> = {
  chat: {
    where: '챗',
    title: '조정해야 할 항목을 상담하세요',
    knows: 'AI 에이전트는 현재 탭뿐만 아니라 선택된 봇 및 챗의 전반적인 정보를 모두 알고 있습니다.',
    examples: [
      '대화에서 페르소나를 조금 더 착한 사람으로 조정해줘',
      '{{char}}에게 고백한 일을 없던 걸로 해줘',
      '챗 이사가고 싶어. 전체 항목을 체계적으로 요약해서 챗 로어북에 넣고, 10턴만 남겨줘',
    ],
  },
  bot: {
    where: '봇',
    title: '봇(카드)에서 조정할 항목을 상담하세요',
    knows: 'AI 에이전트는 현재 탭뿐만 아니라 선택된 봇 및 챗의 전반적인 정보를 모두 알고 있습니다.',
    examples: [
      '봇 로어북을 훑어서 겹치거나 빈 항목을 정리하고 폴더로 묶어줘',
      '퍼스트 메시지와 대체 인사말의 말투를 설명(desc)과 맞춰줘',
      '에셋 이름 끝의 확장자를 떼고, 감정 이미지 이름을 감정 단어로 통일해줘',
    ],
  },
  persona: {
    where: '페르소나',
    title: '페르소나에서 조정할 항목을 상담하세요',
    knows: 'AI 에이전트는 열려 있는 페르소나와 함께 연 모듈을 알고 있습니다. 봇이 선택되어 있으면 그 봇도 참고합니다.',
    examples: [
      '이 페르소나 설명을 외모·성격·말투·배경 항목으로 나눠 정리해줘',
      '설명에서 특정 봇에만 맞는 내용을 빼고 어느 봇에서나 쓸 수 있게 다듬어줘',
      '이 페르소나를 바탕으로 성격이 정반대인 새 페르소나를 하나 만들어줘',
    ],
  },
  module: {
    where: '모듈',
    title: '모듈에서 조정할 항목을 상담하세요',
    knows: 'AI 에이전트는 지금 편집 중인 모듈과 함께 연 모듈을 알고 있습니다. 봇이 선택되어 있으면 그 봇도 참고합니다.',
    examples: [
      '이 모듈의 로어북을 훑어서 겹치거나 빈 항목을 정리하고 폴더로 묶어줘',
      '모듈 토글을 정리하고, 토글을 끄면 관련 Regex·로어북도 꺼지게 맞춰줘',
      '특정 봇 이름에 기대는 부분을 찾아서 어느 봇에 붙여도 동작하게 바꿔줘',
    ],
  },
};

const IMG_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
/** Tools whose result is a queued proposal (studio_generate queues 2+ images). */
const PROPOSING_TOOL = /^(propose_|stage_|studio_generate$)/;

/** A phone or tablet: the primary pointer is a finger (iPad in landscape is
 * wider than smallScreen's breakpoint but still types on a screen keyboard). */
function touchInput(): boolean {
  try { return smallScreen() || window.matchMedia('(pointer: coarse)').matches; } catch { return false; }
}

export interface AgentPanelHooks {
  /** Show staged proposals as previews in the turn list. */
  onStagedChanged: (staged: StagedEdit[]) => void;
  onApplied: () => void | Promise<void>;
  notice: (text: string, kind?: 'ok' | 'err' | '') => void;
}

export class AgentPanel {
  readonly root: HTMLElement;
  private log: HTMLElement;
  private stagedBox: HTMLElement;
  private input: HTMLTextAreaElement;
  private send: HTMLButtonElement;
  private status: HTMLElement;
  private historyBtn: HTMLButtonElement;
  private busy = false;
  private loaded = false;
  private destroyed = false;
  private picker: HTMLInputElement;
  /** Workspace paths uploaded for the message being composed. */
  private attached: string[] = [];
  private attachBar = el('div', { class: 'attachbar', style: { display: 'none' } });
  /** "Using ChatGPT plan" by the composer while the preset runs on it (SIWC UI guidelines). */
  private planLine = el('div', { class: 'chatgptplan', style: { display: 'none' } }, [
    el('span', { text: 'ChatGPT 요금제 사용 중' }),
    el('a', { href: 'https://chatgpt.com/settings/usage', target: '_blank', rel: 'noopener', text: '사용량 관리' }),
  ]);
  /** GitHub Copilot quotas, in the same spot, while the preset runs on a Copilot key. */
  private copilotLine = el('div', { class: 'chatgptplan copilotusage', style: { display: 'none' } });
  private copilotAt = 0;
  private actionBox: HTMLElement;
  /** out/ paths already offered, so the card does not churn every refresh. */
  private planBox = el('div', { class: 'agentplan' });
  private modeButton = el('button', { class: 'ghost tiny', text: '실행 모드', title: '계획 모드에서는 조사와 계획 작성만 진행합니다' });
  /** Manual 승인 <-> Auto 승인, per conversation (자동 승인 및 반영). */
  private autoButton = el('button', { class: 'ghost tiny autotoggle', text: 'Manual 승인' }) as HTMLButtonElement;
  private planOpen = false;
  private folds: Record<string, boolean> = {};
  private outSeen = '';
  private outPrimed = false;
  /** 자동 승인 및 반영 (this conversation): a pass is running / a 반영 waits for the turn to end. */
  private autoRunning = false;
  private applyAfterTurn = false;

  constructor(private hooks: AgentPanelHooks) {
    this.log = el('div', { class: 'agentlog' });
    // Only the reader's own scrolling moves the pin; content growing beneath
    // a pinned reader is followed by scroll(), and the tray growing over the
    // log (a card redrawn) is followed by the observer below.
    this.log.addEventListener('scroll', () => {
      this.pinned = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 48;
    }, { passive: true });
    try {
      new ResizeObserver(() => { if (this.pinned) this.log.scrollTop = this.log.scrollHeight; }).observe(this.log);
    } catch { /* old engines: scroll() still follows new content */ }
    this.stagedBox = el('div', { class: 'stagedbox' });
    this.actionBox = el('div', { class: 'stagedbox' });
    this.status = el('div', { class: 'hint grow' });
    this.modeButton.addEventListener('click', () => void this.switchMode());
    this.autoButton.addEventListener('click', () => this.toggleAuto());

    const fresh = el('button', {
      class: 'ghost tiny', title: '지금 대화를 접고 새 대화를 시작합니다', text: '새 대화',
    });
    fresh.addEventListener('click', () => void this.newConversation());

    this.historyBtn = el('button', {
      class: 'ghost tiny', title: '이전 대화 목록', text: '이전 대화',
    });
    this.historyBtn.addEventListener('click', () => void this.openHistory());

    this.input = el('textarea', { class: 'agentinput' });
    this.syncPlaceholder();
    this.input.addEventListener('keydown', (e) => {
      const ev = e as KeyboardEvent;
      // Enter sends, Shift+Enter newlines - the chat convention. Multi-line
      // instructions are common enough that the escape hatch has to exist.
      // On a touch device (phone, iPad) Enter is a newline and only the send
      // button sends: an on-screen keyboard has no Shift+Enter to reach for,
      // and a stray return sent half-written instructions.
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !touchInput()) {
        ev.preventDefault();
        void this.submit();
      }
    });

    this.send = el('button', { class: 'primary sendbtn', title: touchInput() ? '보내기' : '보내기 (Enter)', html: PAPER_PLANE });
    this.send.addEventListener('click', () => void this.submit());
    // iPhone (§1-53): a tap on the button blurred the textarea, the keyboard
    // closed, the layout shifted, and the click landed nowhere. Keeping focus
    // on pointerdown and submitting on touchend makes the tap count.
    this.send.addEventListener('mousedown', (e) => e.preventDefault());
    this.send.addEventListener('touchend', (e) => { e.preventDefault(); void this.submit(); }, { passive: false });

    // --- attachments ---------------------------------------------------------
    //
    // A file dropped here goes to the workspace's uploads/, and the message
    // names it. That is the honest shape: the agent reads files with a tool, so
    // handing it a path costs a line where pasting the contents would cost the
    // whole file on every turn of the tool loop - and would still be unreadable
    // for anything that is not text.
    this.picker = el('input', { type: 'file', multiple: true, style: { display: 'none' } });
    this.picker.addEventListener('change', () => {
      void this.attachAll(Array.from(this.picker.files ?? []));
      this.picker.value = '';
    });
    const clip = el('button', {
      class: 'ghost attachbtn', title: '파일 첨부 — 워크스페이스에 올라갑니다',
      html: ICON.clip,
    });
    clip.addEventListener('click', () => this.picker.click());

    // Paste and drop are the two ways people actually attach things; a button
    // alone gets used once and then forgotten.
    this.input.addEventListener('paste', (e) => {
      const files = Array.from((e as ClipboardEvent).clipboardData?.files ?? []);
      if (!files.length) return;
      e.preventDefault();
      void this.attachAll(files);
    });
    // (Drops target the whole panel now - installDrop below the root.)

    this.root = el('div', { class: 'agentpanel' }, [
      el('div', { class: 'agenthead' }, [this.status, this.modeButton, this.autoButton, fresh, this.historyBtn]),
      this.planBox,
      this.log,
      ...this.proposalTray(),
      this.attachBar,
      this.planLine,
      this.copilotLine,
      // The two buttons stack beside the box, attach above send: the box is
      // two lines tall anyway, and a clip on the far left read as a third
      // control competing with the text rather than an option on sending.
      el('div', { class: 'agentcompose' }, [this.input, el('div', { class: 'agentbtns' }, [clip, this.send]), this.picker]),
    ]);

    // The WHOLE panel takes drops (log, chips, compose): OS files upload as
    // before (folders now walked via collectDrop), and internal drags - tree
    // rows, studio cells, fragment cards, card assets - attach as reference
    // chips, no upload: the agent reads paths itself (read_file/list_files).
    // Installed once here: the panel is a shared instance re-parented between
    // tabs, so these listeners survive every re-mount.
    installDrop(this.root, {
      into: () => '',
      effect: 'copy',
      onFiles: (_p, incoming) => void this.attachAll(incoming.map((i) => i.file)),
      onMove: (_p, sources) => this.attachPaths(sources),
      onAssets: (names) => this.attachAssets(names),
    });
  }

  /**
   * Upload files and remember them until the next message goes out.
   *
   * Uploaded immediately rather than on send: the user should be able to see
   * that it worked, and a failure should surface while they are still looking
   * at the file rather than after they have written a paragraph about it.
   */
  private async attachAll(files: File[]): Promise<void> {
    for (const file of files) {
      const chip = el('span', { class: 'attachchip' }, [
        el('span', { text: file.name }),
        el('span', { class: 'hint', text: '올리는 중…' }),
      ]);
      this.attachBar.appendChild(chip);
      this.attachBar.style.display = 'flex';
      try {
        const isText = /[.](md|txt|json|jsonl|csv|py|html?|css|js|ya?ml|xml|log|sql)$/i.test(file.name);
        let saved;
        if (isText) {
          saved = await state.uploadFile(file.name, await file.text());
        } else {
          const buf = new Uint8Array(await file.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
          saved = await state.uploadFile(file.name, btoa(bin), true);
        }
        this.attached.push(saved.path);
        clear(chip);
        const drop = el('button', { class: 'ghost tiny', text: '×', title: '이 메시지에서 빼기' });
        drop.addEventListener('click', () => {
          this.attached = this.attached.filter((p) => p !== saved.path);
          chip.remove();
          if (!this.attachBar.children.length) this.attachBar.style.display = 'none';
        });
        chip.appendChild(el('span', { text: saved.path }));
        chip.appendChild(drop);
      } catch (e) {
        clear(chip);
        chip.classList.add('bad');
        chip.appendChild(el('span', { text: `${file.name} — ${msg(e)}` }));
      }
    }
  }

  /** Reference chips for workspace paths dragged in: no upload - the path
   * already lives in the space, and the agent reads it itself. (This is the
   * 경로 복사 workaround turned into a gesture.) */
  private attachPaths(paths: string[]): void {
    for (const path of paths) {
      if (!path || this.attached.includes(path)) continue;
      this.attached.push(path);
      const chip = el('span', { class: 'attachchip', title: path });
      if (IMG_RE.test(path)) chip.appendChild(workspaceImage(path, path.split('/').pop() ?? path, { thumb: true }));
      chip.appendChild(el('span', { text: path.split('/').pop() || path }));
      const drop = el('button', { class: 'ghost tiny', text: '×', title: '이 메시지에서 빼기' });
      drop.addEventListener('click', () => {
        this.attached = this.attached.filter((q) => q !== path);
        chip.remove();
        if (!this.attachBar.children.length) this.attachBar.style.display = 'none';
      });
      chip.appendChild(drop);
      this.attachBar.appendChild(chip);
      this.attachBar.style.display = 'flex';
    }
  }

  /** Card assets have no workspace path: the chip carries the NAME and the
   * composed message points the agent at list_assets / fetch_assets. */
  private attachedAssets: string[] = [];
  private attachAssets(names: string[]): void {
    for (const name of names) {
      if (!name || this.attachedAssets.includes(name)) continue;
      this.attachedAssets.push(name);
      const chip = el('span', { class: 'attachchip', title: '카드 에셋: ' + name }, [
        el('span', { class: 'hint', text: '에셋' }),
        el('span', { text: name }),
      ]);
      const drop = el('button', { class: 'ghost tiny', text: '×', title: '이 메시지에서 빼기' });
      drop.addEventListener('click', () => {
        this.attachedAssets = this.attachedAssets.filter((q) => q !== name);
        chip.remove();
        if (!this.attachBar.children.length) this.attachBar.style.display = 'none';
      });
      chip.appendChild(drop);
      this.attachBar.appendChild(chip);
      this.attachBar.style.display = 'flex';
    }
  }

  private clearAttachments(): void {
    this.attached = [];
    this.attachedAssets = [];
    clear(this.attachBar);
    this.attachBar.style.display = 'none';
  }

  /** Load once per chat; re-entering the tab must not re-fetch the transcript. */
  async load(force = false): Promise<void> {
    if (this.loaded && !force) return;
    this.loaded = true;
    await this.render();
  }

  invalidate(): void {
    this.loaded = false;
  }

  /** How many past messages one open parses: a phone reloads the whole
   * page when the tab runs out of memory, so it starts small and pages in
   * on request (§1-55). */
  private static pageSize(): number { return smallScreen() ? 40 : 200; }

  private async render(sessionId?: string, limit = AgentPanel.pageSize()): Promise<void> {
    clear(this.log);
    // A session is bound to a chat (the workspace, the approval queue, the
    // scope DB all hang off it). With none selected the backend can only say
    // "chatKey is required" - say the useful sentence instead of the error.
    // No bot open in RisuAI: persona and module editing talk from the
    // backend's home chat. Fetching it changes the agent context, which
    // rebuilds this panel (agentpane.syncAgentContext) - so just wait here.
    if (!state.agentChatKey && (state.editMode === 'persona' || state.editMode === 'module') && state.health) {
      this.loaded = false;
      this.log.appendChild(el('div', { class: 'hint agentloading', text: '대화를 준비하는 중입니다…' }));
      void state.ensureHome().catch((e) => { this.status.textContent = e instanceof Error ? e.message : String(e); });
      return;
    }
    if (!state.agentChatKey) {
      // Not loaded: the next mount retries, so picking a chat later un-gates
      // the panel without an explicit invalidate.
      this.loaded = false;
      this.status.textContent = '';
      this.log.appendChild(el('div', { class: 'notice' }, [
        el('div', { text: '아직 봇의 챗이 선택되지 않았습니다.' }),
        el('div', { class: 'hint', text: '챗 탭에서 챗을 하나 고르면 여기서 히나를 부를 수 있습니다.' }),
      ]));
      this.send.disabled = true;
      return;
    }
    // The conversation last had somewhere else (another chat or bot): keep it
    // on screen and ask whether it continues here (§1-100).
    if (!sessionId && !this.carryDecided && state.carry && state.carry.chatKey !== state.agentChatKey) {
      const wait = el('div', { class: 'hint agentloading', text: '대화를 불러오는 중입니다…' });
      this.log.appendChild(wait);
      const carried = await state.carriedSession(limit);
      if (this.destroyed) return;
      wait.remove();
      if (carried?.session) { this.renderCarried(carried); return; }
    }
    const loading = el('div', { class: 'hint agentloading', text: '대화를 불러오는 중입니다…' });
    this.log.appendChild(loading);
    try {
      const s = await state.agentSession(sessionId, limit);
      if (this.destroyed) return;
      loading.remove();
      this.setPlan(s.plan ?? { revision: 0, mode: 'execute', document: '', tasks: [] });
      if (!s.agentReady) {
        this.status.textContent = '';
        this.log.appendChild(el('div', { class: 'notice' }, [
          el('div', { text: '에이전트 자격증명이 아직 설정되지 않았습니다.' }),
          el('div', {
            class: 'hint',
            text: '오른쪽 위 ⚙ → 에이전트에서 Base URL · Model(키가 필요한 곳이면 API Key도)을 넣고 연결 테스트를 해 주세요.',
          }),
        ]));
        this.send.disabled = true;
        return;
      }
      this.send.disabled = false;
      this.status.textContent = s.session ? '' : '새 대화';

      const hidden = Math.max(0, (s.messagesTotal ?? s.messages.length) - s.messages.length);
      if (hidden > 0) {
        const more = el('button', { class: 'ghost tiny', text: `이전 메시지 ${hidden}개 더 보기` });
        more.addEventListener('click', () => { void this.render(s.session?.sessionId, limit + AgentPanel.pageSize() * 4); });
        this.log.appendChild(el('div', { class: 'bubble note' }, [more]));
      }
      for (const m of s.messages) {
        if (m.role === 'user') this.addBubble('user', String(m.content ?? ''));
        else if (m.role === 'assistant') {
          this.addBubble('assistant', String(m.content ?? ''), m.usage ?? undefined, m.cost);
        }
      }
      this.syncPlaceholder();
      if (!s.messages.length) this.log.appendChild(this.welcome());
      this.setStaged(s.staged ?? []);
      void this.refreshActions();
      void this.refreshOutputs();
      this.scroll(true);
    } catch (e) {
      this.status.textContent = e instanceof Error ? e.message : String(e);
    }
  }

  /** A conversation shown from another chat until the user says where it goes. */
  private pendingCarry = '';
  /** "이 챗의 대화로" was chosen: this panel shows its own chat's conversation. */
  private carryDecided = false;

  /**
   * The last conversation, from the chat it was had in, with the question on
   * top: continue it here, or switch to this chat's own. Sending a message
   * counts as continuing - the user is typing into what they see.
   */
  private renderCarried(s: AgentSession): void {
    const from = state.carry?.label || '다른 챗';
    const sid = s.session!.sessionId;
    this.pendingCarry = sid;
    state.sessionId = '';
    clear(this.log);
    const keep = el('button', { class: 'primary tiny', text: '여기서 이어가기' }) as HTMLButtonElement;
    const own = el('button', { class: 'ghost tiny', text: '이 챗의 대화로 전환' }) as HTMLButtonElement;
    const banner = el('div', { class: 'carrybanner' }, [
      el('div', { text: `이 대화는 「${from}」에서 하던 대화입니다. 지금 「${state.agentPlaceLabel()}」에서 이어갈까요?` }),
      el('div', { class: 'hint', text: '이어가면 대화와 맥락은 그대로이고, 이제부터 툴과 제안은 지금 봇·챗에 적용됩니다. 그대로 메시지를 보내도 이어가기로 처리합니다.' }),
      el('div', { class: 'row' }, [keep, own]),
    ]);
    keep.addEventListener('click', async () => {
      keep.disabled = own.disabled = true;
      try {
        await this.carryHere();
        banner.remove();
      } catch (e) {
        keep.disabled = own.disabled = false;
        this.hooks.notice('대화를 옮기지 못했습니다: ' + msg(e), 'err');
      }
    });
    own.addEventListener('click', () => {
      this.pendingCarry = '';
      this.carryDecided = true;
      void this.render();
    });
    this.log.appendChild(banner);
    for (const m of s.messages) {
      if (m.role === 'user') this.addBubble('user', String(m.content ?? ''));
      else if (m.role === 'assistant') this.addBubble('assistant', String(m.content ?? ''), m.usage ?? undefined, m.cost);
    }
    this.send.disabled = s.agentReady === false;
    this.status.textContent = '다른 챗의 대화';
    void this.refreshStaged();
    this.scroll(true);
  }

  /**
   * Show one conversation picked from 정보·로그 → AI 대화 목록. This chat's
   * opens as it is; another chat's is shown with the carry question on top
   * (여기서 이어가기 / 이 챗의 대화로 전환), the same as after a bot switch.
   * Returns why it could not, or '' when it is on screen.
   */
  async openSession(sessionId: string, chatKey: string, label: string): Promise<string> {
    if (this.busy) return '히나가 아직 작업 중입니다. 끝난 뒤 다시 눌러 주세요.';
    if (!state.agentChatKey) return '지금 열린 봇·챗이 없습니다. 챗 탭에서 챗을 고른 뒤 다시 눌러 주세요.';
    this.loaded = true;
    if (chatKey === state.agentChatKey) {
      this.pendingCarry = '';
      this.carryDecided = true;
      await this.render(sessionId);
      return '';
    }
    state.pointCarry(sessionId, chatKey, label);
    this.pendingCarry = '';
    this.carryDecided = false;
    await this.render();
    return this.pendingCarry === sessionId ? '' : '그 대화를 읽지 못했습니다(메시지가 없거나 지워진 대화).';
  }

  /** Move the shown conversation to this chat (session.move). */
  private async carryHere(): Promise<void> {
    const sid = this.pendingCarry;
    if (!sid) return;
    await state.moveSession(sid);
    this.pendingCarry = '';
    this.status.textContent = '';
    this.note(`↪ 이 대화를 「${state.agentPlaceLabel()}」로 옮겨 이어갑니다.`, 'ok');
    void state.workPlan().then((p) => this.setPlan(p)).catch(() => {});
  }

  /**
   * "Copilot (Free) · 채팅 198/200 · 프리미엄 0/0 · 12-01 초기화 · 사용량": the quotas
   * GitHub's editors show, read after every turn (the backend caches a minute,
   * `force` skips it after a turn). Hidden when the preset is not on Copilot.
   */
  private async refreshCopilot(force = false): Promise<void> {
    if (!state.health?.copilot) { this.copilotLine.style.display = 'none'; return; }
    if (!force && Date.now() - this.copilotAt < 30_000) return;
    this.copilotAt = Date.now();
    try {
      const u = await state.copilotUsage(force);
      if (this.destroyed) return;
      const label: Record<string, string> = { chat: '채팅', premium_interactions: '프리미엄', completions: '완성' };
      const bits = ['chat', 'premium_interactions'].filter((k) => u.quotas[k]).map((k) => {
        const q = u.quotas[k];
        return `${label[k]} ${q.unlimited ? '무제한' : `${q.remaining ?? '?'}/${q.entitlement ?? '?'}`}`;
      });
      const plan = /free/i.test(u.plan) ? 'Free' : /pro_?plus|pro\+/i.test(u.plan) ? 'Pro+' : /pro/i.test(u.plan) ? 'Pro'
        : /business/i.test(u.plan) ? 'Business' : /enterprise/i.test(u.plan) ? 'Enterprise' : '';
      clear(this.copilotLine);
      // One line on a phone: short words, the reset date in the tooltip.
      this.copilotLine.title = `GitHub Copilot ${u.plan}` + (u.resetDate ? ` · ${u.resetDate} 초기화` : '');
      this.copilotLine.append(
        el('span', { class: 'cpusage', text: `Copilot${plan ? ' ' + plan : ''} · ${bits.join(' · ')}` }),
        el('a', { href: u.usageUrl, target: '_blank', rel: 'noopener', text: '관리' }),
      );
      this.copilotLine.style.display = '';
    } catch (e) {
      clear(this.copilotLine);
      this.copilotLine.append(el('span', { text: 'GitHub Copilot 사용량을 읽지 못했습니다: ' + msg(e) }));
      this.copilotLine.style.display = '';
    }
  }

  /** The input's prompt names the half that is open: 봇 on a bot tab, 챗 on
   * a chat tab (the user read "챗에서" while editing a card). Called on every
   * mount too - load() dedupes renders, and a tab switch changes the half. */
  syncPlaceholder(): void {
    const where = SCREEN_WORDS[screenKind()].where;
    this.input.placeholder = `${where}에서 수정이나 조정이 필요한 부분을 말씀하세요. 궁금한 점이 있다면 무엇이든 물어보세요.`;
    this.planLine.style.display = state.health?.chatgptPlan ? '' : 'none';
    void this.refreshCopilot();
    // The welcome's examples follow the half as well.
    const w = this.log.querySelector('.welcome');
    if (w) w.replaceWith(this.welcome());
  }

  /**
   * What an empty conversation says.
   *
   * A blank panel with a cursor asks "what can this do?" and answers nothing.
   * The three examples are the three sizes of job this tool was built for -
   * one turn, many turns, and restructuring the whole chat - so they double as
   * a description of the tool. Clicking one fills the box rather than sending
   * it: they are starting points to edit, not commands.
   */
  private welcome(): HTMLElement {
    // The examples follow the tab bar's mode: a chat's three sizes of job, or
    // the card's - the agent is the same, the material in front of it differs.
    const words = SCREEN_WORDS[screenKind()];
    const examples = words.examples;
    const box = el('div', { class: 'welcome' }, [
      el('div', { class: 'welcome-title', text: words.title }),
      el('div', {
        class: 'hint',
        text: '고칠 곳을 말씀하시면 제안을 만듭니다. 편집·에셋 제안을 승인하면 작업본에 저장됩니다. RisuAI에 저장·등록하려면 별도로 반영을 눌러 주세요.',
      }),
      el('div', {
        class: 'hint',
        text: words.knows,
      }),
    ]);
    for (const text of examples) {
      const b = el('button', { class: 'exbtn' }, [
        el('span', { class: 'exmark', text: '→' }),
        el('span', { text }),
      ]);
      b.addEventListener('click', () => {
        this.input.value = text;
        this.input.focus();
      });
      box.appendChild(b);
    }
    box.appendChild(el('div', {
      class: 'hint welcome-foot',
      text: '파일은 아래 클립 버튼이나 붙여넣기·끌어놓기로 올리실 수 있습니다.',
    }));
    return box;
  }

  /**
   * Files the agent left in out/ since the last look.
   *
   * Each new file gets one line in the log, where the conversation is, and
   * that line opens the file in the files tab. There used to be a pinned card
   * listing every output with a download button; it sat between the log and
   * the input and grew with every file, so after a long session it took more
   * of the panel than the conversation did. The files tab is the place that
   * lists files; the log only has to say that one appeared.
   */
  private async refreshOutputs(): Promise<void> {
    try {
      const listing = await state.fileOutputs();
      if (this.destroyed) return;
      // Deliverables live at projects/<봇>/out/ in the global space (§1-33;
      // the legacy hina/<봇>/out is still watched for an old backend). Every
      // bot's out is watched: only one agent runs here at a time, and a
      // fresh file in any of them is this turn's product.
      const files = listing.areas
        .filter((a) => a.area === 'projects' || a.area === 'hina')
        .flatMap((a) => a.files)
        .filter((f) => /^(projects|hina)\/[^/]+\/out\//.test(f.path));
      const stamp = files.map((f) => `${f.path}:${f.size}:${f.modified}`).join('|');
      // The first look is the baseline - files from earlier sessions are
      // already in the files tab and do not need announcing again. A flag,
      // not "was the stamp empty": an empty out/ has an empty stamp, and the
      // first file would otherwise be taken for the baseline.
      if (!this.outPrimed) {
        this.outPrimed = true;
        this.outSeen = stamp;
        return;
      }
      if (stamp === this.outSeen) return;
      const before = new Set(this.outSeen.split('|').map((s) => s.split(':')[0]));
      this.outSeen = stamp;
      const fresh = files.filter((f) => !before.has(f.path));
      if (!fresh.length) return;
      state.touchFiles(fresh.map((f) => f.path));
      // Artifacts already announced themselves with a chip; images read as a
      // strip; the rest stay one outline line each.
      const plain = fresh.filter((f) => !f.path.includes('/out/artifacts/') && !IMG_RE.test(f.name));
      const pics = fresh.filter((f) => !f.path.includes('/out/artifacts/') && IMG_RE.test(f.name));
      for (const f of plain) {
        const line = el('button', { class: 'outline', title: '파일 탭에서 엽니다' }, [
          el('span', { class: 'glyph', text: '📄' }),
          el('span', { class: 'grow', text: `${f.name} · ${fmtSize(f.size)} — out/ 에 저장했습니다. 파일 탭에서 열기 →` }),
        ]);
        line.addEventListener('click', () => state.requestOpenFile(f.path));
        this.log.appendChild(line);
      }
      if (pics.length) {
        const strip = el('div', { class: 'imgstrip' });
        for (const f of pics.slice(0, 8)) {
          const thumb = workspaceImage(f.path, f.name, { thumb: true });
          thumb.style.cursor = 'pointer';
          thumb.addEventListener('click', () =>
            showArtifact({ path: f.path, title: f.name, kind: 'image' }, { flipMobile: true }));
          strip.appendChild(thumb);
        }
        if (pics.length > 8) {
          const more = el('button', { class: 'ghost tiny', text: `외 ${pics.length - 8}장` });
          more.addEventListener('click', () => state.requestOpenFile(pics[0].path));
          strip.appendChild(more);
        }
        this.log.appendChild(strip);
      }
      this.scroll();
    } catch { /* the panel already reports connection failure */ }
  }

  /** Proposals that are not transcript edits - lorebook, memory, snapshots. */
  private async refreshActions(): Promise<void> {
    const gen = ++this.actionsGen;
    try {
      const acts = await state.actions();
      // A read that started before a decision and answered after a newer one
      // redrew the approved row (the card "stayed" after 승인): only the
      // newest read draws.
      if (gen === this.actionsGen) this.setActions(acts);
    } catch { /* the panel already reports connection failure */ }
  }

  /** Read counters: a queue answer older than the last one issued is dropped. */
  private actionsGen = 0;
  private stagedGen = 0;

  private setActions(items: PendingAction[]): void {
    if (this.destroyed) return;
    clear(this.actionBox);
    if (!items.length) return;

    /** One decision, shared by the row buttons and the bulk buttons. */
    const decideOne = async (a: PendingAction, approve: boolean, quiet = false): Promise<boolean> => {
      try {
        const said = await state.decideAction(a.id, approve);
        if (!quiet) this.hooks.notice(said, approve ? 'ok' : '');
        // The outcome also goes into the conversation, where it stays -
        // a notice fades, and the question "did it run?" comes later.
        this.note((approve ? '✔ 승인·실행: ' : '✖ 거절: ') + a.summary + (said ? ' — ' + said : ''),
                  approve ? 'ok' : '');
        return true;
      } catch (e) {
        if (!quiet) this.hooks.notice('실행하지 못했습니다: ' + msg(e), 'err');
        this.note('✖ 실행 실패: ' + a.summary + ' — ' + msg(e), 'err');
        return false;
      }
    };

    const rows = items.map((a) => {
      const yes = el('button', { class: 'primary tiny', text: a.byHost ? '승인·실행' : '승인' });
      const no = el('button', { class: 'ghost tiny', text: '거절' });
      const busy = el('span', { class: 'hint', text: '' });
      const decide = async (approve: boolean) => {
        yes.disabled = true;
        no.disabled = true;
        // The row says what is happening while it happens; a host action can
        // take seconds, and a silent button reads as a dead one.
        busy.textContent = approve ? '실행 중…' : '거절 중…';
        const ok = await decideOne(a, approve);
        if (ok) {
          await this.refreshActions();
          if (approve) await this.hooks.onApplied();
        } else {
          busy.textContent = '';
          yes.disabled = false;
          no.disabled = false;
          // Decided elsewhere meanwhile (title row, MCP, 검수): re-read, so a
          // row whose id is gone leaves instead of failing on every click.
          await this.refreshActions();
        }
      };
      yes.addEventListener('click', () => void decide(true));
      no.addEventListener('click', () => void decide(false));

      return el('div', { class: 'stagedrow' }, [
        // Host actions touch the live RisuAI chat rather than our working copy,
        // which is a different kind of consequence and says so.
        a.kind === 'studio_batch' ? el('span', { class: 'badge warn', text: '생성' })
          : a.byHost ? el('span', { class: 'badge err', text: 'RisuAI' }) : el('span', { class: 'badge', text: '작업본' }),
        el('span', { class: 'grow', text: a.summary }),
        busy, yes, no,
      ]);
    });

    // Twelve asset additions in one turn are twelve rows; deciding them one
    // click each was the complaint. The bulk buttons run through the queue
    // in order (host actions have to happen one at a time anyway) and report
    // as they go; a failure stops the run so the rest can be looked at.
    const progress = el('span', { class: 'hint', text: '' });
    const allYes = el('button', { class: 'primary tiny', text: `전체 승인·실행 (${items.length})` }) as HTMLButtonElement;
    const allNo = el('button', { class: 'ghost tiny', text: '전체 거절' }) as HTMLButtonElement;
    const decideAll = async (approve: boolean) => {
      allYes.disabled = allNo.disabled = true;
      for (const b of Array.from(this.actionBox.querySelectorAll('.stagedrow button'))) (b as HTMLButtonElement).disabled = true;
      let done = 0;
      let failed = false;
      for (const a of items) {
        progress.textContent = `${approve ? '실행' : '거절'} 중 ${done + 1}/${items.length}…`;
        const ok = await decideOne(a, approve, true);
        if (!ok) { failed = true; break; }
        done += 1;
      }
      const said = approve
        ? `승인 요청 ${done}건을 실행했습니다.` + (failed ? ' 실패한 항목에서 멈췄습니다.' : '')
        : `승인 요청 ${done}건을 거절했습니다.`;
      this.hooks.notice(said, failed ? 'err' : 'ok');
      await this.refreshActions();
      if (approve && done) await this.hooks.onApplied();
    };
    allYes.addEventListener('click', () => void decideAll(true));
    allNo.addEventListener('click', () => void decideAll(false));

    // A long queue folds: the first few rows, then a count that unfolds the
    // rest, so the card between the log and the input stays a card.
    const FOLD = 6;
    const shown = rows.slice(0, FOLD);
    const rest = rows.slice(FOLD);
    const restBox = el('div', { style: { display: 'none' } }, rest);
    const unfold = rest.length
      ? el('button', { class: 'ghost tiny', text: `그 외 ${rest.length}건 보기` })
      : null;
    unfold?.addEventListener('click', () => {
      const open = restBox.style.display === 'none';
      restBox.style.display = open ? '' : 'none';
      unfold.textContent = open ? '접기' : `그 외 ${rest.length}건 보기`;
    });

    const actCard = this.foldCard('actions', `승인 요청 ${items.length}건`, [
      el('div', { class: 'hint', text: '승인해야 실행됩니다. 전사 수정이 아닌 변경입니다.' }),
      items.length > 1 ? el('div', { class: 'row', style: { margin: '6px 0' } }, [allYes, allNo, progress]) : null,
      ...shown,
      restBox,
      unfold,
    ], items.map((a) => a.id).join(','));
    if (actCard) this.actionBox.appendChild(actCard);
    if (this.autoOn()) void this.autoRun();
  }

  // --- 자동 승인 및 반영 (Auto 승인) -------------------------------------------------------
  //
  // The Manual/Auto toggle in the header, beside 실행 모드: per conversation,
  // remembered in this browser by session id; a new conversation starts Manual. While
  // on, the conversation's proposals are approved as they arrive (turn edits
  // included) and, once the turn has ended, every unapplied scope without a
  // conflict is written to RisuAI - what 상단 반영 → 모두 반영 does. Image
  // generation (studio_batch) costs Anlas and stays a manual click.

  private static readonly AUTO_KEY = 'hina.autoApproveSessions';

  /**
   * The Auto conversations, held in memory (module-wide, so a re-created
   * panel keeps them) and mirrored to localStorage as a convenience. Reading
   * the mode back from localStorage alone left the toggle stuck on Manual
   * wherever that storage refuses writes (2026-11-16 report: the note
   * appeared, the button never changed).
   */
  private static autoSet: Set<string> = (() => {
    try {
      const v = JSON.parse(localStorage.getItem(AgentPanel.AUTO_KEY) || '[]');
      return new Set(Array.isArray(v) ? v.map(String) : []);
    } catch { return new Set<string>(); }
  })();

  /** Auto chosen before the conversation had a session id; stored once it has one. */
  private static autoNext = false;

  autoOn(): boolean {
    const sid = state.sessionId;
    return sid ? (AgentPanel.autoNext || AgentPanel.autoSet.has(sid)) : AgentPanel.autoNext;
  }

  private setAuto(on: boolean): void {
    const sid = state.sessionId;
    AgentPanel.autoNext = on && !sid;
    if (!sid) return;
    if (on) AgentPanel.autoSet.add(sid);
    else AgentPanel.autoSet.delete(sid);
    try {
      localStorage.setItem(AgentPanel.AUTO_KEY, JSON.stringify([...AgentPanel.autoSet].slice(-50)));
    } catch { /* memory still holds it for this page */ }
  }

  /** The header toggle's face follows the conversation on screen. */
  private syncAuto(): void {
    if (AgentPanel.autoNext && state.sessionId) this.setAuto(true);
    const on = this.autoOn();
    this.autoButton.textContent = on ? 'Auto 모드 On' : 'Manual 승인';
    this.autoButton.classList.toggle('on', on);
    this.autoButton.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.autoButton.title = on
      ? '이 대화의 AI 제안을 자동으로 승인하고, 턴이 끝나면 RisuAI 에 반영합니다 — 눌러서 Manual 로'
      : 'AI 제안을 하나씩 직접 승인합니다 — 눌러서 Auto 로';
  }

  toggleAuto(): void {
    const on = !this.autoOn();
    this.setAuto(on);
    this.syncAuto();
    if (on) {
      this.note('⚡ Auto 모드 On (이 대화만): 앞으로 AI 제안(턴 수정 포함)을 바로 승인·실행하고, 턴이 끝나면 '
        + '반영할 변경을 RisuAI 에 자동으로 반영합니다. 단, 이미지 생성(Anlas 소모)과 RisuAI 쪽과 충돌이 있는 반영은 '
        + '직접 처리해야 합니다. 직접 고쳐 두고 아직 반영하지 않은 변경도 함께 반영되니, 중요한 봇은 먼저 스냅샷을 '
        + '남겨 두세요. 새 대화는 다시 Manual 로 시작합니다.', 'ok');
      void this.autoRun();
    } else {
      this.note('Manual 승인 모드: 이후 AI 제안은 승인 카드나 상단 승인 버튼에서 직접 승인하고, 반영도 직접 합니다.');
    }
  }

  /** Approve what waits (except image generation), then 반영 if the turn is over. */
  private async autoRun(): Promise<void> {
    if (this.autoRunning || this.destroyed || !this.autoOn()) return;
    this.autoRunning = true;
    let approved = 0;
    try {
      const [acts, staged] = await Promise.all([
        state.actions().catch(() => [] as PendingAction[]),
        state.stagedEdits().catch(() => [] as StagedEdit[]),
      ]);
      for (const a of acts) {
        if (a.kind === 'studio_batch') continue;
        try {
          const said = await state.decideAction(a.id, true);
          approved += 1;
          this.note('⚡ 자동 승인·실행: ' + a.summary + (said ? ' — ' + said : ''), 'ok');
        } catch (e) {
          // Stop here: what follows may depend on this one.
          this.note('✖ 자동 승인 실패: ' + a.summary + ' — ' + msg(e), 'err');
          break;
        }
      }
      if (staged.length) {
        try {
          const r = await state.approveStaged(true);
          approved += r.decided;
          this.note(`⚡ 턴 수정 제안 ${r.decided}건을 자동 승인해 ${r.applied}건을 적용했습니다.`, 'ok');
        } catch (e) {
          this.note('✖ 턴 수정 자동 승인 실패: ' + msg(e), 'err');
        }
      }
      if (approved) {
        this.applyAfterTurn = true;
        await this.hooks.onApplied();
      }
    } finally {
      this.autoRunning = false;
    }
    // Re-reading redraws the cards; with nothing approvable left that pass
    // approves nothing and stops, so this cannot loop.
    if (approved) await this.refreshStaged();
    if (this.applyAfterTurn && !this.busy) await this.autoApply();
  }

  /** 반영 of every scope with unapplied work and no conflict - after the turn. */
  private async autoApply(): Promise<void> {
    if (this.autoRunning || this.destroyed || !this.autoOn()) return;
    this.applyAfterTurn = false;
    this.autoRunning = true;
    const back = state.activeChatKey;
    try {
      const summary = await state.dirtySummary();
      if (!summary) return;
      const done: string[] = [];
      for (const d of collect(summary)) {
        if (d.conflicts) {
          this.note(`⚠ ${d.label}: RisuAI 쪽과 충돌 ${d.conflicts}건이 있어 자동 반영하지 않았습니다. 상단 반영에서 해결해 주세요.`, 'err');
          continue;
        }
        try {
          await applyOne(d);
          done.push(d.label);
        } catch (e) {
          this.note(`✖ ${d.label} 자동 반영 실패: ${msg(e)}`, 'err');
          break;
        }
      }
      if (done.length) this.note(`⚡ ${done.join(', ')} 을(를) RisuAI 에 자동 반영하고 저장을 확인했습니다.`, 'ok');
    } catch (e) {
      this.note('✖ 자동 반영 실패: ' + msg(e), 'err');
    } finally {
      this.autoRunning = false;
      // A chat's 반영 opens that chat; come back to the one the user was on.
      if (back && back !== state.activeChatKey && state.workspace?.chats.some((c) => c.chatKey === back)) {
        try { await state.loadTurns(back); } catch { /* stay where the write left us */ }
      }
      state.bump();
    }
  }

  private async newConversation(): Promise<void> {
    if (this.busy) return;
    try {
      await state.newAgentSession();
      // 새 대화 answers the carry question too: without this, render() saw the
      // last conversation from another chat, dropped the session just made and
      // offered to continue the old one - the first press only "worked" on a
      // second press.
      this.pendingCarry = '';
      this.carryDecided = true;
      state.forgetCarry();
      await this.render(state.sessionId);
      this.hooks.notice('새 대화를 시작했습니다.', 'ok');
    } catch (e) {
      this.hooks.notice('새 대화를 시작하지 못했습니다: ' + msg(e), 'err');
    }
  }

  private async openHistory(): Promise<void> {
    const body = el('div', {}, [el('div', { class: 'hint', text: '불러오는 중입니다…' })]);
    const close = popover(this.historyBtn, body);
    try {
      const sessions = await state.agentSessions();
      clear(body);
      if (!sessions.length) {
        body.appendChild(el('div', { class: 'hint', text: '이전 대화가 없습니다.' }));
        return;
      }
      for (const s of sessions) {
        const row = el('div', { class: 'sessrow' }, [
          el('div', { class: 'grow' }, [
            el('div', { text: s.title }),
            el('div', {
              class: 'hint',
              text: `${s.turns}턴` + (s.cost != null ? ` · $${Number(s.cost).toFixed(4)}` : ''),
            }),
          ]),
        ]);
        row.addEventListener('click', async () => {
          close();
          await this.render(s.sessionId);
        });
        body.appendChild(row);
      }
    } catch (e) {
      clear(body);
      body.appendChild(el('div', { class: 'hint', text: msg(e) }));
    }
  }

  /** Interval id for the elapsed clock, so a teardown can stop it. */
  private timer: number | null = null;

  private clearTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private addBubble(role: 'user' | 'assistant', text: string,
                    usage?: Record<string, unknown>, cost?: number | null): HTMLElement {
    const body = el('div', { class: 'bubble-body' });
    // The user's own text is shown verbatim - they typed it, and rendering it
    // would mangle a pasted snippet. Only the model's prose gets markdown.
    if (role === 'assistant') setMarkdown(body, text);
    else body.textContent = text;
    const node = el('div', { class: `bubble ${role}` }, [body]);
    if (role === 'assistant') node.appendChild(this.costLine(usage, cost));
    this.log.appendChild(node);
    this.trimLog();
    return body;
  }

  /** A one-line event in the conversation (an approval ran, a run was stopped). */
  private note(text: string, kind: 'ok' | 'err' | '' = ''): void {
    this.log.appendChild(el('div', { class: 'bubble note' + (kind ? ' ' + kind : ''), text }));
    this.trimLog();
    this.scroll();
  }

  private costLine(usage?: Record<string, unknown>, cost?: number | null): HTMLElement {
    const bits: string[] = [];
    if (cost !== null && cost !== undefined) {
      bits.push('$' + Number(cost).toFixed(4));
    } else if (usage) {
      // Never render an unknown price as zero.
      bits.push('가격 미설정');
    }
    if (usage) {
      const i = usage.input, o = usage.output, t = usage.toolCalls;
      if (i != null || o != null) bits.push(`${fmtTok(i)}↑ / ${fmtTok(o)}↓`);
      if (t) bits.push(`툴 ${t}회`);
    }
    return el('div', { class: 'costline', text: bits.join(' · ') });
  }

  /** Send `text` as if the user typed it. False when a turn is running. */
  sendText(text: string): boolean {
    if (this.busy) return false;
    this.input.value = text;
    void this.submit();
    return true;
  }

  private async submit(): Promise<void> {
    const typed = this.input.value.trim();
    // An attachment on its own is a complete message: "here, look at this".
    if ((!typed && !this.attached.length && !this.attachedAssets.length) || this.busy || this.modeButton.disabled) return;

    // The paths go in the message rather than the file contents. The agent has
    // read_file, so it fetches what it needs and only what it needs - and a
    // pasted file would otherwise be re-sent on every turn of the tool loop.
    const files = this.attached.slice();
    const assets = this.attachedAssets.slice();
    const extras: string[] = [];
    if (files.length) {
      extras.push('첨부한 파일/폴더: ' + files.join(', ')
        + '\n(워크스페이스 경로입니다. 파일은 read_file 로 읽고, 폴더는 list_files 로 안을 봐 주세요.)');
    }
    if (assets.length) {
      extras.push('첨부한 카드 에셋: ' + assets.join(', ')
        + '\n(list_assets 로 확인하고 fetch_assets 로 scratch/ 에 꺼내 봐 주세요.)');
    }
    const prompt = extras.length
      ? (typed ? typed + '\n\n' : '') + extras.join('\n\n')
      : typed;

    if (this.pendingCarry) {
      try {
        await this.carryHere();
        this.log.querySelector('.carrybanner')?.remove();
      } catch (e) {
        this.hooks.notice('대화를 옮기지 못했습니다: ' + msg(e), 'err');
        return;
      }
    }

    this.busy = true;
    this.modeButton.disabled = true;
    this.input.value = '';
    this.clearAttachments();
    this.send.disabled = true;
    const empty = this.log.querySelector('.empty');
    if (empty) empty.remove();
    this.addBubble('user', prompt);

    // The live bubble is a sequence, in the order things happened: a run of
    // tool chips, then the prose the model wrote after them, then the next
    // run of chips, and so on. One chip strip pinned above one prose block
    // put every later tool call above text it came after, which read as the
    // model having done its reading before it spoke when it had not.
    const bubble = el('div', { class: 'bubble assistant' });
    this.log.appendChild(bubble);
    let contextNotice: HTMLElement | null = null;
    let contextCount = 0;
    // A running clock, not just a spinner.
    //
    // An agent turn here is minutes, not seconds - it reads dozens of turns and
    // runs scripts between tokens. Three bouncing dots answer "is it alive"
    // but not "has this been going for 20 seconds or four minutes", which is
    // the question that decides whether to wait or interrupt.
    const elapsed = el('span', { class: 'elapsed', text: '0m 0s' });
    const thinkingText = el('span', { class: 'thinkingtext', text: '생각하는 중입니다…' });
    // 중단: aborts the stream; the backend saves the prompt and what arrived
    // so far into the history, so the next turn still knows what was asked.
    const abort = new AbortController();
    this.abortCtl = abort;
    const stopBtn = el('button', { class: 'ghost tiny stopbtn', text: '중단', title: '이 턴을 중단합니다' });
    stopBtn.addEventListener('click', () => { void state.stopAgent(); abort.abort(); stopBtn.disabled = true; });
    const thinking = el('div', { class: 'thinking' }, [
      el('span', { class: 'dots' }, [el('i'), el('i'), el('i')]),
      thinkingText,
      elapsed,
      stopBtn,
    ]);
    // Always the last thing in the bubble: segments are inserted before it.
    bubble.appendChild(thinking);

    const startedAt = Date.now();
    const tick = () => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      elapsed.textContent = `${Math.floor(s / 60)}m ${s % 60}s`;
    };
    // Kept in `this` so a panel teardown mid-run cannot leave it running. It
    // runs until the turn ends - not until the first text arrives - so the
    // clock next to "스크립트 중입니다…" keeps moving and says the turn is
    // alive; a frozen clock there used to look like a hang.
    this.clearTimer();
    this.timer = setInterval(tick, 1000) as unknown as number;

    const setThinking = (on: boolean, label?: string) => {
      thinking.style.display = on ? 'flex' : 'none';
      if (label) thinkingText.textContent = label;
    };
    /** The turn is over: stop the clock, keep the row as the turn's footer. */
    const finish = (label: string) => {
      stopBtn.style.display = 'none';
      this.clearTimer();
      tick();
      elapsed.classList.add('done');
      thinking.style.display = 'flex';
      thinkingText.textContent = label;
      thinking.querySelector('.dots')?.classList.add('stopped');
    };

    // Segments: the current prose block and the current chip strip. Opening
    // one closes the other, so alternation lands in document order.
    let textNode: HTMLElement | null = null;
    let textAcc = '';
    let tracker: TraceTracker | null = null;
    const proseSegment = (): HTMLElement => {
      if (!textNode) {
        textNode = el('div', { class: 'bubble-body' });
        bubble.insertBefore(textNode, thinking);
        textAcc = '';
        tracker = null;
      }
      return textNode;
    };
    const traceSegment = (): TraceTracker => {
      if (!tracker) {
        const strip = el('div', { class: 'trace' });
        bubble.insertBefore(strip, thinking);
        tracker = new TraceTracker(strip);
        textNode = null;
      }
      return tracker;
    };
    this.scroll(true);

    // Permission prompts: while the turn runs, the backend may be waiting on
    // a shell / pip request. Poll and draw each once, with three answers -
    // each card goes in at the point of the sequence it was asked at.
    const shown = new Set<string>();
    const askPermit = (p: { id: string; kind: string; summary: string; detail: string }) => {
      const card = el('div', { class: 'permit' });
      const decide = async (allow: boolean, always: boolean) => {
        for (const b of Array.from(card.querySelectorAll('button'))) (b as HTMLButtonElement).disabled = true;
        try {
          await state.decidePermit(p.id, allow, always);
          card.classList.add(allow ? 'allowed' : 'denied');
          card.appendChild(el('div', { class: 'hint', text: allow ? (always ? '허용 (이번 턴 동안 계속 허용)' : '허용') : '거부' }));
        } catch (e) {
          card.appendChild(el('div', { class: 'notice err', text: msg(e) }));
        }
      };
      const allow = el('button', { class: 'primary tiny', text: '허용' });
      const deny = el('button', { class: 'ghost tiny', text: '거부' });
      const always = el('button', { class: 'ghost tiny', text: '이번 턴 항상 허용', title: '이 턴이 끝날 때까지 같은 종류의 요청을 묻지 않고 허용합니다' });
      allow.addEventListener('click', () => void decide(true, false));
      deny.addEventListener('click', () => void decide(false, false));
      always.addEventListener('click', () => void decide(true, true));
      card.appendChild(el('div', { class: 'permit-title', text: (p.kind === 'studio_batch' ? '이 설정으로 배치를 실행할까요?' : p.kind === 'pip' ? '패키지 설치 허용?' : '셸 명령 실행 허용?') + ' ' + p.summary }));
      card.appendChild(el('pre', { class: 'mono', text: p.detail }));
      if (p.kind === 'studio_batch') { allow.textContent = '이 설정으로 실행'; deny.textContent = '취소'; }
      card.appendChild(el('div', { class: 'row' }, p.kind === 'studio_batch' ? [allow, deny] : [allow, deny, always]));
      bubble.insertBefore(card, thinking);
      // A new prose block after the card, not the one before it.
      textNode = null;
      tracker = null;
      this.scroll();
    };
    const stopPermitPoll = pollWhileVisible(() => {
      void (async () => {
        try {
          for (const p of await state.permits()) {
            if (shown.has(p.id)) continue;
            shown.add(p.id);
            askPermit(p);
          }
        } catch { /* the stream reports real failures */ }
      })();
    }, 1500);

    // Streamed prose is re-rendered as markdown at most every 120ms, not per
    // token: a 30KB answer used to rebuild its whole DOM thousands of times
    // (§1-55). Any other event flushes first so order is kept.
    let textTimer: ReturnType<typeof setTimeout> | null = null;
    let textTarget: HTMLElement | null = null;
    const segmentText = new WeakMap<HTMLElement, string>();
    const flushText = (): void => {
      if (textTimer !== null) { clearTimeout(textTimer); textTimer = null; }
      if (textTarget) { setMarkdown(textTarget, segmentText.get(textTarget) ?? ''); this.scroll(); }
    };
    const scheduleText = (node: HTMLElement): void => {
      if (textTarget !== node) { flushText(); textTarget = node; }
      if (textTimer === null) textTimer = setTimeout(flushText, 120);
    };

    // Set when a propose_* / stage_* call starts; its toolResult draws the card.
    let proposingTool = false;
    // Text hides the "…중입니다" row; when the text stops and nothing else
    // comes, the model is usually writing a tool call (a 740-asset proposal
    // took minutes), so the row comes back instead of the turn looking over.
    let quietTimer: ReturnType<typeof setTimeout> | null = null;
    const quiet = (): void => {
      if (quietTimer !== null) { clearTimeout(quietTimer); quietTimer = null; }
    };
    try {
      for await (const ev of state.agentChat(prompt, abort.signal)) {
        if (this.destroyed) break;
        const e = ev as Record<string, unknown>;
        // Keep-alive while the model thinks silently (§1-114); not an event.
        if (e.type === 'ping') continue;
        quiet();
        if (e.type !== 'text') flushText();
        switch (e.type) {
          case 'plan': {
            this.setPlan(e.plan as WorkPlan);
            break;
          }
          case 'card-writeback': {
            const status = el('div', { class: 'notice', text: '요청하신 변경을 RisuAI에 저장하는 중입니다…' });
            bubble.insertBefore(status, thinking);
            // Keep consuming the stream while the plugin uploads/verifies.
            // The backend tool awaits the recorded result, not this UI callback.
            void state.requestedCardWriteback(String(e.id || ''), String(e.charKey || ''), String(e.chatKey || ''))
              .then(detail => { status.className = 'notice ok'; status.textContent = detail; })
              .catch(error => { status.className = 'notice err'; status.textContent = String(error); });
            break;
          }
          case 'host-run': {
            // A host action the user asked the agent for (a new module): the
            // panel runs it at once and the waiting tool reads the outcome.
            const status = el('div', { class: 'notice', text: '요청하신 작업을 RisuAI에서 실행하는 중입니다…' });
            bubble.insertBefore(status, thinking);
            void state.requestedHostAction(String(e.id || ''), String(e.chatKey || ''))
              .then(detail => { status.className = 'notice ok'; status.textContent = detail; })
              .catch(error => { status.className = 'notice err'; status.textContent = String(error); });
            break;
          }
          case 'context': {
            if (!contextNotice) {
              contextNotice = el('div', { class: 'hint context-notice' });
              bubble.insertBefore(contextNotice, thinking);
            }
            if (e.method === 'preserved') {
              contextNotice.textContent = e.summaryFailed ? '요약 미완료 · 기존 맥락 보존' : '기존 맥락 보존';
            } else {
              contextCount += 1;
              const size = e.beforeTokens != null && e.afterTokens != null
                ? `${Number(e.beforeTokens).toLocaleString()} → ${Number(e.afterTokens).toLocaleString()}토큰 (추정)`
                : `${Number(e.beforeChars).toLocaleString()} → ${Number(e.afterChars).toLocaleString()}자`;
              contextNotice.textContent = `맥락 압축 ${contextCount}회 · ${size}`;
            }
            this.scroll();
            break;
          }
          case 'job': {
            state.touchFiles();
            break;
          }
          case 'text': {
            const node = proseSegment();
            textAcc += String(e.text ?? '');
            segmentText.set(node, textAcc);
            // Text is arriving, so the indicator would only repeat "alive";
            // it comes back the moment the model turns to a tool again.
            setThinking(false);
            scheduleText(node);
            quietTimer = setTimeout(() => { quietTimer = null; setThinking(true, '다음 단계를 준비하는 중입니다…'); }, 2500);
            break;
          }
          case 'wait': {
            // The backend is waiting out a Vertex 429 before sending the same
            // request again (§1-128): say so, or the turn looks frozen.
            const n = Number(e.attempt ?? 0), of = Number(e.tries ?? 0), s = Number(e.seconds ?? 0);
            setThinking(true, `모델 서버가 붐빕니다(429) · 약 ${s}초 뒤 다시 보냅니다 (${n}/${of})`);
            // A model that thinks before its first token stays silent after
            // the resend; the countdown line must not outlive the wait.
            quietTimer = setTimeout(() => { quietTimer = null; setThinking(true, `다시 보냈습니다 (${n}/${of}) · 응답을 기다리는 중입니다…`); }, Math.max(1, s) * 1000);
            this.scroll();
            break;
          }
          case 'toolDraft': {
            // The model is still writing a tool call's arguments (§1-103):
            // no card can exist until it finishes, so say how far it got.
            const name = String(e.name ?? '');
            const chars = Number(e.chars ?? 0);
            const label = PROPOSING_TOOL.test(name) ? '제안 작성 중' : `${TOOL_GLYPH[name]?.[1] ?? (name || '도구 호출')} 준비 중`;
            setThinking(true, `${label}… ${chars.toLocaleString()}자`);
            this.scroll();
            break;
          }
          case 'tool': {
            // Naming the tool answers "is it stuck?" during the long quiet
            // stretch while it reads: a spinner alone does not.
            const name = String(e.name ?? '?');
            // A skill load is the one call whose argument is the whole story:
            // "스킬" says nothing, "스킬: 말투 통일" says what the agent decided.
            const detail = name === 'load_skill' ? skillArg(e.args) : '';
            if (PROPOSING_TOOL.test(name)) proposingTool = true;
            traceSegment().push(name, detail);
            setThinking(true, (TOOL_GLYPH[name]?.[1] ?? name) + (detail ? `: ${detail}` : '') + ' 중입니다…');
            this.scroll();
            break;
          }
          case 'toolResult': {
            // The proposal is queued the moment the tool returns. The title-row
            // 승인 counts the queue on its own clock, so drawing the card only
            // at 'done' let that button light up before the card it approves
            // was in the chat. Draw it now.
            if (proposingTool) { proposingTool = false; void this.refreshStaged(); }
            break;
          }
          case 'artifact': {
            // The tool already wrote the file; this shows it in the centre
            // pane mid-turn, and leaves a chip that reopens it after 닫기.
            const spec = { path: String(e.path ?? ''), title: String(e.title ?? ''),
                           kind: e.kind as 'markdown' | 'image' | 'text' | undefined };
            if (!spec.path) break;
            showArtifact(spec);
            const chip = el('button', { class: 'outline artifactchip', title: '중앙 패널에 다시 엽니다' }, [
              el('span', { class: 'glyph', text: '📊' }),
              el('span', { class: 'grow', text: `${spec.title || spec.path} — 중앙 패널에 표시했습니다` }),
            ]);
            chip.addEventListener('click', () => showArtifact(spec, { flipMobile: true }));
            this.log.appendChild(chip);
            this.scroll();
            break;
          }
          case 'images': {
            // Fresh images from a tool (a batch's saved paths): a thumbnail
            // strip in place, each opening large in the artifact viewer.
            const paths = Array.isArray(e.paths) ? (e.paths as string[]).filter(Boolean) : [];
            if (!paths.length) break;
            // The files (and studio) tabs learn of the new images NOW, not on
            // a manual 새로고침 - the §1-28 report ("생성해도 새로고침 해야
            // 보임") was exactly this missing bump. Cached thumbnails for
            // those paths go too: a re-run under the same names must show
            // the new pictures (§1-42).
            evictBlob(paths);
            state.touchFiles(paths);
            const strip = el('div', { class: 'imgstrip' });
            for (const p of paths.slice(0, 8)) {
              const name = p.slice(p.lastIndexOf('/') + 1);
              const thumb = workspaceImage(p, name, { thumb: true });
              thumb.style.cursor = 'pointer';
              thumb.addEventListener('click', () =>
                showArtifact({ path: p, title: name, kind: 'image' }, { flipMobile: true }));
              strip.appendChild(thumb);
            }
            // 검수: the studio's inspection tab on the batch's folder - that
            // is where these get chosen, so the strip offers the way there.
            const folder = String(e.folder || '') || paths[0].slice(0, paths[0].lastIndexOf('/'));
            const inspect = el('button', { class: 'ghost tiny', text: paths.length > 8 ? `외 ${paths.length - 8}장 · 검수` : '검수',
                                           title: '에셋 스튜디오 검수 탭에서 이 폴더를 엽니다' });
            // Straight into the GROUP these landed in (§1-62, user: "해당 그룹
            // 라우트로 바로바로 채택/수정/버림"): the flags on every candidate
            // of that group, the fresh ones ringed, 이전/다음 to the rest.
            inspect.addEventListener('click', () => state.requestOpenStudio(folder, 'group', paths));
            strip.appendChild(inspect);
            if (e.label) strip.appendChild(el('div', { class: 'hint', text: String(e.label) }));
            // Above the "…중입니다" row, like text: a strip under it read as the turn having stopped (§1-51).
            bubble.insertBefore(strip, thinking);
            this.scroll();
            break;
          }
          case 'viewed': {
            // What a vision tool LOOKED at (§1-42): a small strip, no files-tab
            // bump (nothing new was written), no 검수 button.
            const paths = Array.isArray(e.paths) ? (e.paths as string[]).filter(Boolean) : [];
            if (!paths.length) break;
            const strip = el('div', { class: 'imgstrip viewed' });
            for (const p of paths.slice(0, 8)) {
              const name = p.slice(p.lastIndexOf('/') + 1);
              const thumb = workspaceImage(p, name, { thumb: true });
              thumb.style.cursor = 'pointer';
              thumb.addEventListener('click', () =>
                showArtifact({ path: p, title: name, kind: 'image' }, { flipMobile: true }));
              strip.appendChild(thumb);
            }
            strip.appendChild(el('div', { class: 'hint', text: `👁 ${String(e.label || '보기')}`
              + (paths.length > 8 ? ` · 외 ${paths.length - 8}장` : '') + (e.mode ? ` · ${String(e.mode)}` : '') }));
            // Above the "…중입니다" row, like text: a strip under it read as the turn having stopped (§1-51).
            bubble.insertBefore(strip, thinking);
            this.scroll();
            break;
          }
          case 'suggestions': {
            // Review verdicts were written into a folder's selection file:
            // the 검수 tab re-reads on its next draw (filesRev), and the chip
            // is the way there.
            state.touchFiles([]);
            const folder = String(e.folder || '');
            const chip = el('button', { class: 'outline', title: '검수 탭에서 제안을 확인하고 적용합니다' }, [
              el('span', { class: 'glyph', text: '🏷' }),
              el('span', { class: 'grow', text: `검수 제안 ${Number(e.count) || 0}건 (채택 ${Number(e.use) || 0} · 버림 ${Number(e.delete) || 0} · 수정 ${Number(e.inpaint) || 0}) — 검수 열기 →` }),
            ]);
            chip.addEventListener('click', () => state.requestOpenStudio(folder, 'all'));
            this.log.appendChild(chip);
            this.scroll();
            break;
          }
          case 'open': {
            // A tool asked for a screen: only the studio's 검수 tab so far.
            if (e.screen === 'inspect' && e.folder) state.requestOpenStudio(String(e.folder));
            break;
          }
          case 'done': {
            // The model is done, the panel is not: the staged edits, the
            // approval queue and the out/ files are fetched next, and with
            // the clock stopped and the dots frozen that fetch looked like a
            // hang right before the cards appeared. Keep it visibly alive
            // until the cards are in, then mark the turn finished.
            state.rememberCarry();
            setThinking(true, '제안·변경 카드를 정리하는 중입니다…');
            await this.refreshStaged();
            // The turn may have written files ANYWHERE in the space
            // (write_file into studio/, a script into scratch/), and the
            // out/-watcher above only sees hina/*/out. One rev bump per
            // finished turn keeps the files and studio tabs honest without
            // anyone pressing 새로고침 (§1-28).
            state.touchFiles();
            finish('완료');
            bubble.appendChild(this.costLine(
              e.usage as Record<string, unknown> | undefined,
              (e.cost as number | null | undefined) ?? null));
            // The model ended on a question ("이대로 진행할까요?"): answer with
            // one click instead of typing (§1-49). The buttons are only a
            // typed reply - nothing is approved by them.
            if (/(할까요|진행|괜찮|해도 될|원하시|할지|고를까요|어떻게)[^\n?]{0,40}\?\s*$/.test(textAcc.trim())) {
              const yes = el('button', { class: 'primary tiny', text: '네, 진행해 주세요' });
              const no = el('button', { class: 'ghost tiny', text: '아니요' });
              const row = el('div', { class: 'row quickreply' }, [yes, no]);
              yes.addEventListener('click', () => { row.remove(); this.sendText('네, 그대로 진행해 주세요.'); });
              no.addEventListener('click', () => { row.remove(); this.input.value = '아니요, '; this.input.focus(); });
              bubble.appendChild(row);
            }
            // A turn ends when the model stops, not when the job is done. One
            // click asks it to pick up where it left off, history and all.
            const more = el('button', { class: 'ghost tiny continuebtn', text: '계속 이어서', title: '방금 턴에서 끝내지 못한 작업을 이어갑니다' });
            more.addEventListener('click', () => {
              more.remove();
              this.input.value = '이어서 진행해 주세요: 내 마지막 메시지(직전 요청)에서 끝내지 못한 작업만 마저 해 주세요. 그 전에 이미 끝난 요청은 다시 하지 마세요.';
              void this.submit();
            });
            bubble.appendChild(el('div', { class: 'row', style: { marginTop: '4px' } }, [more]));
            if (typeof e.total === 'number') {
              this.status.textContent = `이 대화 누적 $${e.total.toFixed(4)}`;
            }
            break;
          }
          case 'error':
            finish('중단됨');
            bubble.appendChild(
              el('div', { class: 'notice err', text: String(e.error ?? '알 수 없는 오류가 발생했습니다') }));
            void clientLog('error', 'agent stream error', { error: e.error });
            break;
        }
      }
    } catch (e) {
      finish('중단됨');
      bubble.appendChild(el('div', { class: 'notice err', text: msg(e) }));
      // A dropped fetch (a phone's "Load failed") ends only THIS side: the
      // backend may still be working the request. The next message stops
      // that turn and keeps its request in the conversation (§1-56).
      if (!abort.signal.aborted) {
        bubble.appendChild(el('div', { class: 'hint', text:
          '연결이 끊겼습니다. 백엔드에서는 이 요청이 계속 진행 중일 수 있습니다 — 다음 메시지를 보내면 그 턴을 멈추고, 끊긴 요청까지 대화에 남긴 채 이어갑니다.' }));
      }
      void clientLog('error', 'agent chat failed', { error: String(e) });
    } finally {
      quiet();
      flushText();
      stopPermitPoll();
      this.abortCtl = null;
      // A turn that ended without the clock being stopped (an early return,
      // a stream that closed without 'done') still gets its footer.
      if (this.timer !== null) finish('종료');
      this.busy = false;
      this.modeButton.disabled = false;
      if (this.applyAfterTurn && this.autoOn()) void this.autoApply();
      void this.refreshCopilot(true);
      if (!this.destroyed && state.sessionId) void state.workPlan().then((p) => this.setPlan(p)).catch(() => {});
      this.send.disabled = false;
      this.scroll();
    }
  }

  /** The turn in flight, so a teardown can stop it. */
  private abortCtl: AbortController | null = null;

  /** Take the panel down for good: the running turn, its clock, its DOM. */
  destroy(): void {
    this.destroyed = true;
    try { this.abortCtl?.abort(); } catch { /* not running */ }
    this.clearTimer();
    this.root.remove();
  }

  /** How many entries the log keeps on screen: the panel lives as long as
   * the page, and a long afternoon of tool cards and thumbnails is what a
   * phone runs out of memory on (§1-55). */
  private static maxLog(): number { return smallScreen() ? 60 : 300; }

  /** Fold the oldest entries once the log is past its cap. */
  private trimLog(): void {
    const max = AgentPanel.maxLog();
    let extra = this.log.childElementCount - max;
    if (extra <= 0) return;
    let fold = this.log.querySelector(':scope > .foldnote') as HTMLElement | null;
    let n = fold ? Number(fold.dataset.n || 0) : 0;
    while (extra-- > 0) {
      const first = fold ? fold.nextElementSibling : this.log.firstElementChild;
      if (!first) break;
      first.remove();
      n += 1;
    }
    if (!fold) {
      fold = el('div', { class: 'bubble note foldnote' });
      this.log.insertBefore(fold, this.log.firstChild);
    }
    fold.dataset.n = String(n);
    fold.textContent = `이전 항목 ${n}개를 접었습니다 (메모리) — 대화 목록에서 열면 다시 볼 수 있습니다`;
  }

  /** Re-read the proposal queues (an MCP client added to them). */
  refreshPending(): void {
    void this.refreshStaged();
  }

  private async refreshStaged(): Promise<void> {
    if (this.destroyed) return;
    // The queues are read alongside the change summaries, not after them:
    // those emit, the title-row 승인 re-counts 300ms later, and a card drawn
    // after two more round trips came in behind the lit button.
    const sGen = ++this.stagedGen;
    const aGen = ++this.actionsGen;
    const [, staged, acts] = await Promise.all([
      Promise.all([state.refreshChanges(), state.refreshBotChanges()]),
      state.stagedEdits().catch(() => null),
      state.actions().catch(() => null),
    ]);
    try {
      // Several reads overlap in a turn (each proposing tool, the title-row
      // 승인, the MCP poll); one that answers late must not bring back rows
      // a newer read already saw decided.
      if (staged && sGen === this.stagedGen) this.setStaged(staged);
      if (acts && aGen === this.actionsGen) this.setActions(acts);
      await this.refreshOutputs();
    } catch { /* the turn already reported its own failure */ }
  }

  private setStaged(items: StagedEdit[]): void {
    if (this.destroyed) return;
    clear(this.stagedBox);
    this.hooks.onStagedChanged(items);
    if (!items.length) return;

    const label = (op: string) => op === 'edit' ? '수정' : op === 'delete' ? '삭제' : '삽입';
    const byOp = items.reduce<Record<string, number>>((a, i) => {
      a[i.op] = (a[i.op] ?? 0) + 1;
      return a;
    }, {});
    const summary = Object.entries(byOp).map(([op, n]) => `${label(op)} ${n}`).join(' · ');

    const approve = el('button', { class: 'primary', text: '전체 승인하고 적용' });
    approve.addEventListener('click', async () => {
      approve.disabled = true;
      const was = approve.textContent;
      approve.textContent = '적용 중…';
      try {
        const r = await state.approveStaged(true);
        const said = `제안 ${r.decided}건을 승인해 ${r.applied}건을 적용했습니다.`;
        this.hooks.notice(said, 'ok');
        this.note('✔ ' + said, 'ok');
        await this.refreshStaged();
        await this.hooks.onApplied();
      } catch (e) {
        this.hooks.notice('적용에 실패했습니다: ' + msg(e), 'err');
        this.note('✖ 적용 실패: ' + msg(e), 'err');
      } finally {
        approve.disabled = false;
        approve.textContent = was;
      }
    });

    const reject = el('button', { class: 'ghost', text: '전체 거부' });
    reject.addEventListener('click', async () => {
      reject.disabled = true;
      try {
        await state.approveStaged(false);
        this.hooks.notice('제안을 거부했습니다.', 'ok');
        await this.refreshStaged();
      } catch (e) {
        this.hooks.notice('거부에 실패했습니다: ' + msg(e), 'err');
      } finally {
        reject.disabled = false;
      }
    });

    const stagedCard = this.foldCard('staged', `승인 대기 ${items.length}건`, [
      el('div', { class: 'hint', text: summary + ' — 왼쪽 패널에 미리보기로 표시했습니다.' }),
      ...items.slice(0, 8).map((i) => el('div', { class: 'stagedrow' }, [
        el('span', { class: 'badge warn', text: label(i.op) }),
        el('span', { class: 'grow hint', text: `#${i.seq ?? '?'} ${i.reason || ''}` }),
      ])),
      items.length > 8 ? el('div', { class: 'hint', text: `그 외 ${items.length - 8}건` }) : null,
      el('div', { class: 'row', style: { marginTop: '8px' } }, [approve, reject]),
    ], items.map((i) => i.id).join(','));
    if (stagedCard) this.stagedBox.appendChild(stagedCard);
    if (this.autoOn()) void this.autoRun();
  }

  /**
   * The two proposal cards share one tray between the log and the input, and
   * the tray - not the log - is what scrolls when they are long.
   *
   * Each card used to take up to 42% on its own and refuse to shrink, so two
   * open cards plus the plan and the input left the log 0px tall and pushed
   * the input below the screen: on an iPad in landscape (cards arrive open
   * there) the conversation vanished the moment a proposal came in. The grip
   * above the tray drags its height and a tap on it folds or opens every card.
   */
  private proposalTray(): HTMLElement[] {
    const tray = el('div', { class: 'agenttray' }, [this.stagedBox, this.actionBox]);
    const grip = el('div', {
      class: 'traygrip', role: 'separator',
      title: '끌어서 제안 영역 크기 조절 · 탭하면 모두 접기/펼치기',
    });
    const KEY = 'hina.trayMax';
    const apply = (px: number | null) => { tray.style.maxHeight = px ? `${px}px` : ''; };
    try { const v = Number(localStorage.getItem(KEY)); if (v > 0) apply(v); } catch { /* fine */ }

    let startY = 0;
    let startH = 0;
    let moved = false;
    grip.addEventListener('pointerdown', (e) => {
      const ev = e as PointerEvent;
      startY = ev.clientY;
      startH = tray.getBoundingClientRect().height;
      moved = false;
      grip.setPointerCapture(ev.pointerId);
      grip.classList.add('dragging');
    });
    grip.addEventListener('pointermove', (e) => {
      const ev = e as PointerEvent;
      if (!grip.hasPointerCapture(ev.pointerId)) return;
      const dy = startY - ev.clientY;
      if (!moved && Math.abs(dy) < 6) return;
      moved = true;
      // Up to most of the panel; the log keeps its own floor in CSS.
      const max = Math.max(60, this.root.clientHeight * 0.8);
      apply(Math.round(Math.min(max, Math.max(40, startH + dy))));
    });
    const end = (e: Event) => {
      const ev = e as PointerEvent;
      if (!grip.hasPointerCapture(ev.pointerId)) return;
      grip.releasePointerCapture(ev.pointerId);
      grip.classList.remove('dragging');
      if (moved) {
        try { localStorage.setItem(KEY, String(parseInt(tray.style.maxHeight, 10) || 0)); } catch { /* fine */ }
        return;
      }
      if (ev.type === 'pointercancel') return;
      // A tap: fold everything if anything is open, otherwise open them all.
      const cards = Array.from(tray.querySelectorAll<HTMLDetailsElement>('details.proposal-fold'));
      const open = !cards.some((c) => c.open);
      for (const c of cards) c.open = open;
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    // A double tap puts the tray back to its default size.
    grip.addEventListener('dblclick', () => {
      apply(null);
      try { localStorage.removeItem(KEY); } catch { /* fine */ }
    });
    return [grip, tray];
  }

  /**
   * One tray card. `sig` names what it holds (the queue's ids): ✕ hides the
   * card until that changes (§1-100). Cards that stayed - a queue the user
   * meant to decide later, a result they had read - took a slice of the
   * conversation each and left it narrower and narrower; the title row's
   * 승인 still counts what is hidden, so nothing is lost by closing one.
   */
  private foldCard(key: string, title: string, children: (Node | null)[], sig = ''): HTMLElement | null {
    if (sig && this.dismissed[key] === sig) return null;
    const card = el('details', { class: 'card staged proposal-fold' });
    card.open = this.folds[key] ?? !smallScreen();
    const close = el('button', { class: 'ghost tiny trayclose', text: '✕', title: '이 카드 닫기 — 상단 승인 버튼에서 계속 볼 수 있습니다' });
    close.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (sig) this.dismissed[key] = sig;
      card.remove();
    });
    card.appendChild(el('summary', {}, [el('span', { class: 'grow', text: title + ' · 펼치기/접기' }), close]));
    card.appendChild(el('div', { class: 'proposal-body' }, children));
    card.addEventListener('toggle', () => { this.folds[key] = card.open; });
    return card;
  }

  /** Tray cards closed with ✕, by the queue they showed. */
  private dismissed: Record<string, string> = {};

  private setPlan(plan: WorkPlan): void {
    if (this.destroyed) return;
    this.syncAuto();
    this.modeButton.textContent = plan.mode === 'plan' ? '계획 모드' : '실행 모드';
    clear(this.planBox);
    if (!plan.document && !plan.tasks.length && plan.mode !== 'plan') return;
    const done = plan.tasks.filter((t) => t.status === 'completed').length;
    const current = plan.tasks.find((t) => t.status === 'in_progress');
    const panel = el('details');
    panel.open = this.planOpen;
    panel.addEventListener('toggle', () => { this.planOpen = panel.open; });
    panel.appendChild(el('summary', { text: `계획 · Todo ${done}/${plan.tasks.length}` + (current ? ` · ${current.title}` : '') }));
    const body = el('div', { class: 'plan-body' });
    body.appendChild(el('div', { class: 'hint', text: plan.mode === 'plan'
      ? '조사와 계획 작성만 진행합니다. 검토 후 실행 모드로 전환하세요.'
      : '계획을 참조해 하나씩 진행합니다. 개별 변경 제안은 별도 승인이 필요합니다.' }));
    if (plan.document) body.appendChild(renderMarkdown(plan.document));
    const labels = { pending: '대기', in_progress: '진행 중', blocked: '차단', completed: '완료' };
    for (const task of plan.tasks) body.appendChild(el('div', { class: 'plan-task' }, [
      el('span', { class: 'badge', text: labels[task.status] }),
      el('span', { text: task.title }),
      task.evidence ? el('div', { class: 'hint', text: task.evidence }) : null,
    ]));
    panel.appendChild(body);
    this.planBox.appendChild(panel);
  }

  private async switchMode(): Promise<void> {
    if (this.busy || this.modeButton.disabled) return;
    this.modeButton.disabled = true;
    const sendDisabled = this.send.disabled;
    this.send.disabled = true;
    try {
      const latest = await state.workPlan();
      if (this.destroyed) return;
      this.setPlan(await state.workPlan(latest.mode === 'plan' ? 'execute' : 'plan', latest.revision));
    } catch (e) { this.hooks.notice(msg(e), 'err'); }
    finally { this.modeButton.disabled = false; this.send.disabled = sendDisabled; }
  }

  /**
   * Follow the bottom only while the reader is there. Every stream event used
   * to jump to the end, so scrolling up to read during a long turn was undone
   * a moment later; `force` is for a new turn and a freshly loaded log.
   */
  private scroll(force = false): void {
    if (force) this.pinned = true;
    if (!this.pinned) return;
    this.log.scrollTop = this.log.scrollHeight;
  }

  /** The reader is at (or near) the bottom of the log. */
  private pinned = true;
}

/**
 * Renders the tool trace, collapsing consecutive repeats into ×N.
 *
 * An agent that reads eight ranges in a row produces eight identical chips
 * otherwise, which buries the one call that mattered.
 */
class TraceTracker {
  private lastName = '';
  private count = 0;
  private chip: HTMLElement | null = null;

  constructor(private mount: HTMLElement) {}

  push(name: string, detail = ''): void {
    if (name === this.lastName && this.chip && !detail) {
      this.count += 1;
      const x = this.chip.querySelector('.tx');
      if (x) x.textContent = `×${this.count}`;
      else this.chip.appendChild(el('span', { class: 'tx', text: `×${this.count}` }));
      return;
    }
    const [glyph, label] = TOOL_GLYPH[name] ?? ['🔧', name];
    this.chip = el('span', { class: 'tchip' + (detail ? ' skill' : ''), title: name + (detail ? ` ${detail}` : '') }, [
      el('span', { text: glyph }),
      el('span', { text: detail ? `${label}: ${detail}` : label }),
    ]);
    this.mount.appendChild(this.chip);
    this.lastName = name;
    this.count = 1;
  }
}

/** The `name` argument of a load_skill call, from the streamed args. */
function skillArg(args: unknown): string {
  if (!args) return '';
  try {
    const v = typeof args === 'string' ? JSON.parse(args) : args;
    const name = (v as Record<string, unknown>)?.name;
    return typeof name === 'string' ? name.slice(0, 40) : '';
  } catch {
    const m = /"name"\s*:\s*"([^"]{1,40})/.exec(String(args));
    return m ? m[1] : '';
  }
}

/** Replace a node's contents with rendered markdown. */
function setMarkdown(node: HTMLElement, text: string): void {
  clear(node);
  node.appendChild(renderMarkdown(text, { image: (p, a) => workspaceImage(p, a, { thumb: true }) }));
}

function fmtSize(n: number): string {
  if (!n) return '0B';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function fmtTok(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '?';
  return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
}

export type { AgentSessionInfo };
