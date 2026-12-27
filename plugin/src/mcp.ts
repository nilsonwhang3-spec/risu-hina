/**
 * The panel's half of MCP (backend: mcpbridge.py / mcpserver.py).
 *
 * An MCP client (Claude Code) talks to the backend's `/mcp` directly, but the
 * backend only lets it act while a panel holds the door open: 'MCP 연결' in
 * the title row starts a long poll that tells the backend which bot and chat are
 * open here, and carries back the one thing only this iframe can do - the
 * requested card save to RisuAI.
 *
 * Why a long poll and not an interval: a hidden or occluded RisuAI tab gets
 * its timers throttled to about once a minute, which would drop the lease the
 * moment the user switches to their terminal. A fetch that the backend holds
 * for 20s and that is re-issued as soon as it returns involves no timer.
 *
 * Deliberately not persisted: after a plugin reload the switch is off again,
 * so a panel nobody is watching never keeps granting a remote client access.
 */
import { transport } from './transport';
import { state } from './state';
import { evictBlob } from './ui/blobimg';
import { pollWhileVisible } from './ui/dom';
import type { McpReach, McpStatusReply } from './mcp-phase';

export type { McpStatusReply } from './mcp-phase';

const URL_KEY = 'mcpUrl';
const KNOCK_POLL_MS = 30_000;

export interface McpAddonStatus {
  installed: boolean;
  version: string;
  wanted: string;
  loaded: boolean;
  loadError: string;
  reinstallNeeded: boolean;
  removalPending?: boolean;
  path: string;
  python: string;
  job: { running: boolean; startedAt: number; finishedAt: number; ok: boolean | null; output: string; error: string };
}

export interface McpBridgeStatus {
  enabled: boolean;
  active: boolean;
  mounted: boolean;
  calls: number;
  lastCall: { tool: string; at: number; ok: boolean } | null;
  clientName: string;
  lastAttemptAt?: number | null;
  lastAuthenticatedAt?: number | null;
  auth?: { lastFailAt: number; failsLastMin: number; locked: boolean } | null;
  clients?: Array<{ name: string; firstSeen: number; lastSeen: number }>;
}

interface PollReply {
  lastAuthenticatedAt?: number;
  clientName?: string;
  enabled: boolean;
  jobs: { type: string; id: string; charKey: string; chatKey: string; kind?: string; screen?: string; folder?: string; paths?: string[] }[];
  pending?: { actions: number; staged: number; rev: string };
  lastCall?: McpBridgeStatus['lastCall'];
  calls?: number;
}

const POLL_TIMEOUT_MS = 40_000;
const RETRY_MS = 3_000;

class McpBridge {
  on = false;
  error = '';
  calls = 0;
  lastCall: McpBridgeStatus['lastCall'] = null;
  /** The last /mcp/status reply and why the last read failed. */
  lastStatus: McpStatusReply | null = null;
  statusError = '';
  /** The MCP address the user settled, '' when none is stored. */
  savedUrl = '';
  private pendingRev = '';
  private loopId = 0;
  private listeners = new Set<() => void>();
  /** Called when a poll reports that the proposal queue changed. */
  onPendingChanged: () => void = () => { /* set by the agent pane */ };
  /** Where a finished host job is announced (a toast, set by the shell). */
  onNotice: (text: string, kind: 'ok' | 'err' | '') => void = () => { /* none yet */ };

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) { try { fn(); } catch { /* one listener must not stop the rest */ } }
  }

  /** Whether the backend has the add-on loaded and /mcp mounted. */
  get available(): boolean {
    return !!state.health?.mcp?.mounted;
  }

  async status(): Promise<McpStatusReply> {
    try {
      this.lastStatus = await transport.post('/mcp/status', {}) as McpStatusReply;
      this.statusError = '';
    } catch (e) {
      this.lastStatus = null;
      this.statusError = e instanceof Error ? e.message : String(e);
      this.changed();
      throw e;
    }
    this.changed();
    return this.lastStatus;
  }

  /** How the backend can be reached from outside; null on a backend without it. */
  async fetchReach(checkUrl?: string): Promise<McpReach | null> {
    try {
      return await transport.post('/mcp/reach', checkUrl ? { url: checkUrl } : {}) as McpReach;
    } catch { return null; }
  }

  async loadUrl(): Promise<string> {
    try {
      const v = await Risuai.pluginStorage.getItem(URL_KEY);
      this.savedUrl = typeof v === 'string' ? v.trim() : '';
    } catch { /* storage unavailable */ }
    this.changed();
    return this.savedUrl;
  }

  async saveUrl(url: string): Promise<void> {
    this.savedUrl = url.trim();
    try { await Risuai.pluginStorage.setItem(URL_KEY, this.savedUrl); } catch { /* not remembered */ }
    this.changed();
  }

  /** The stored address, else the one derived from the backend's own. */
  url(): string {
    return this.savedUrl || (transport.config.url || '').replace(/\/+$/, '') + '/mcp';
  }

  async install(): Promise<{ started: boolean; reason?: string }> {
    return await transport.post('/mcp/install', {}) as { started: boolean; reason?: string };
  }

  async uninstall(): Promise<{ removed: boolean; restartNeeded?: boolean; reason?: string }> {
    if (this.on) await this.deactivate();
    return await transport.post('/mcp/uninstall', {}) as { removed: boolean; restartNeeded?: boolean; reason?: string };
  }

  async token(rotate = false): Promise<string> {
    const r = await transport.post('/mcp/token', rotate ? { rotate: true } : {}) as { token: string };
    return r.token;
  }

  context(): Record<string, unknown> {
    const chat = state.workspace?.chats.find((c) => c.chatKey === state.activeChatKey);
    return {
      charKey: state.activeCharKey || '',
      chatKey: state.agentChatKey || '',
      botName: state.workspace?.characterName || String(state.character?.name || ''),
      chatName: chat?.name || '',
      mode: state.activeTab === 'chats' ? '' : state.agentMode,
      persona: state.editMode === 'persona' ? (state.persona?.key ?? '') : '',
      // The module the card tabs show and every module opened (§1-95).
      target: state.cardTarget,
      modules: state.openModules.map((m) => m.key).join(','),
      linked: state.linkedNotOpen,
    };
  }

  async activate(): Promise<void> {
    this.error = '';
    await transport.post('/mcp/bridge/activate', { context: this.context() });
    this.on = true;
    this.changed();
    void this.loop(++this.loopId);
  }

  async deactivate(): Promise<void> {
    this.on = false;
    this.loopId++;
    this.changed();
    try {
      await transport.post('/mcp/bridge/deactivate', {});
    } catch { /* the lease runs out on its own */ }
  }

  private async loop(id: number): Promise<void> {
    while (this.on && id === this.loopId) {
      try {
        const r = await transport.post('/mcp/bridge/poll',
          { context: { ...this.context(), pendingRev: this.pendingRev } }, POLL_TIMEOUT_MS) as PollReply;
        if (id !== this.loopId) return;
        if (!r.enabled) {
          // Usually the backend restarted (update, service restart) and lost
          // the switch while this panel - which the user left on - is still
          // here: switch it back on. If that is refused (add-on removed, route
          // gone), give up and say so.
          try {
            await transport.post('/mcp/bridge/activate', { context: this.context() });
            if (id !== this.loopId) return;
            continue;
          } catch {
            this.on = false;
            this.error = '백엔드에서 MCP 가 꺼졌습니다. 다시 켜 주세요.';
            this.changed();
            return;
          }
        }
        const hadError = !!this.error;
        this.error = '';
        const callsMoved = (r.calls ?? 0) !== this.calls;
        this.calls = r.calls ?? this.calls;
        this.lastCall = r.lastCall ?? this.lastCall;
        const rev = r.pending?.rev ?? '';
        if (rev !== this.pendingRev) {
          const first = this.pendingRev === '';
          this.pendingRev = rev;
          if (!first) this.onPendingChanged();
        }
        for (const job of r.jobs || []) await this.run(job);
        const b = this.lastStatus?.bridge;
        let seen = false;
        if (b) {
          seen = (!!r.lastAuthenticatedAt && !b.lastAuthenticatedAt) || (!!r.clientName && r.clientName !== b.clientName);
          b.lastAuthenticatedAt = r.lastAuthenticatedAt ?? b.lastAuthenticatedAt;
          b.clientName = r.clientName || b.clientName;
        }
        if (hadError || callsMoved || seen) this.changed();
      } catch (e) {
        if (id !== this.loopId) return;
        this.error = e instanceof Error ? e.message : String(e);
        this.changed();
        await new Promise((res) => setTimeout(res, RETRY_MS));
      }
    }
  }

  private async run(job: PollReply['jobs'][number]): Promise<void> {
    if (job.type === 'host-action') return this.runHostAction(job);
    // Files an MCP call wrote (upload_file, a batch, a script): the files and
    // studio tabs show them now, and a picture re-written under the same name
    // is fetched again instead of its cached thumbnail (§1-100).
    if (job.type === 'files') {
      const paths = Array.isArray(job.paths) ? job.paths.filter(Boolean) : [];
      if (paths.length) evictBlob(paths);
      state.touchFiles(paths.length ? paths : undefined);
      return;
    }
    if (job.type === 'host-run') {
      try {
        const said = await state.requestedHostAction(job.id, job.chatKey);
        this.onNotice('MCP 요청 실행: ' + said, 'ok');
      } catch (e) {
        this.onNotice('MCP 요청 실행 실패: ' + (e instanceof Error ? e.message : String(e)), 'err');
      }
      this.onPendingChanged();
      return;
    }
    // studio_open: the client asked for the 검수 tab at a folder.
    if (job.type === 'open') {
      if (job.screen === 'inspect' && job.folder) state.requestOpenStudio(String(job.folder));
      return;
    }
    if (job.type !== 'card-writeback') return;
    try {
      const said = await state.requestedCardWriteback(job.id, job.charKey, job.chatKey);
      this.onNotice('MCP 요청으로 반영: ' + said, 'ok');
      this.onPendingChanged();
    } catch (e) {
      this.onNotice('MCP 요청 반영 실패: ' + (e instanceof Error ? e.message : String(e)), 'err');
    }
  }

  /**
   * An approval from the MCP client of something only this iframe can do
   * (반영, 사본 저장, 복제 봇): the same decideAction as the 승인·실행 button.
   * A job for a bot or chat that is not open here is left pending - the
   * backend tool times out and says so, and the proposal is not lost.
   */
  private async runHostAction(job: PollReply['jobs'][number]): Promise<void> {
    const ours = job.charKey === state.activeCharKey || state.openModules.some((m) => m.key === job.charKey);
    if (!ours || (CHAT_HOST_KINDS.has(job.kind || '') && job.chatKey !== state.activeChatKey)) {
      this.onNotice('MCP 승인 요청을 건너뛰었습니다: 이 패널에 열린 봇·챗의 작업이 아닙니다.', 'err');
      return;
    }
    try {
      const said = await state.decideAction(job.id, true, job.chatKey, '');
      this.onNotice('MCP 승인·실행: ' + said, 'ok');
    } catch (e) {
      this.onNotice('MCP 승인 실행 실패: ' + (e instanceof Error ? e.message : String(e)), 'err');
    }
    this.onPendingChanged();
  }
}

/** Kinds that act on the chat open in this panel (writeBack / saveCopy). */
const CHAT_HOST_KINDS = new Set(['host_writeback', 'host_save_copy']);

export const mcp = new McpBridge();

// Switched off, a client's knock (lastAttemptAt) only shows in /mcp/status.
// A panel closed with X keeps the page "visible" but has no width.
pollWhileVisible(() => { void mcp.status().catch(() => { /* shown as unsupported */ }); }, KNOCK_POLL_MS,
  () => mcp.available && !mcp.on && window.innerWidth > 0);

// The bot/chat the MCP client acts on must follow the panel at once, not at
// the next poll (which the backend may hold for 20s): a changed context is
// sent on its own. `activate` doubles as "update the context".
let sentContext = '';
state.onChange(() => {
  if (!mcp.on) { sentContext = ''; return; }
  const ctx = mcp.context();
  const key = JSON.stringify(ctx);
  if (key === sentContext) return;
  sentContext = key;
  void transport.post('/mcp/bridge/activate', { context: ctx }).catch(() => { sentContext = ''; });
});

// Best effort when the RisuAI window itself closes: the request may not make
// it out of a page that is going away. The backend does not rely on it - the
// held poll's disconnect, or the 15s lease running out, switches MCP off.
try {
  window.addEventListener('pagehide', () => {
    if (mcp.on) void transport.post('/mcp/bridge/deactivate', {}).catch(() => { /* page is gone */ });
  });
} catch { /* no window (tests) */ }
