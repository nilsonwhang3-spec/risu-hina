/**
 * The one agent panel, shared by every tab that has a right pane.
 *
 * There is one conversation with one agent. Building a panel per tab would give
 * three histories, three cost lines and three "새 대화" buttons for something
 * the user experiences as a single chat - and switching tabs would silently
 * change which one they were talking to.
 *
 * So the panel is created once and re-parented. Its hooks are mutable rather
 * than fixed at construction, because what a staged proposal should *do*
 * depends on where you are looking: in the editor it paints a preview over the
 * turn list, and elsewhere there is no turn list to paint on.
 */
import { AgentPanel, type AgentPanelHooks } from './agent';
import { state, type StagedEdit } from '../state';
import { mcp } from '../mcp';
import { addOnDecided, setAutoToggle } from './pendingpop';

let panel: AgentPanel | null = null;
let panelContext = '';

/** Whoever is currently interested in staged proposals and notices. */
let hooks: AgentPanelHooks = {
  onStagedChanged: () => { /* nobody is listening outside the editor */ },
  onApplied: () => { /* nor here */ },
  notice: () => { /* the tab supplies its own */ },
};

export function agentPanel(): AgentPanel {
  syncAgentContext();
  if (!panel) {
    // The indirection matters: the panel captures this object once, and the
    // tabs swap what it points at.
    panel = new AgentPanel({
      onStagedChanged: (s: StagedEdit[]) => hooks.onStagedChanged(s),
      onApplied: () => hooks.onApplied(),
      notice: (t, k) => hooks.notice(t, k),
    });
    const p = panel;
    setAutoToggle({ isOn: () => p.autoOn(), toggle: () => p.toggleAuto() });
  }
  return panel;
}

/** Point the shared panel's callbacks at the tab that is now showing it. */
export function bindAgent(next: Partial<AgentPanelHooks>): void {
  hooks = { ...hooks, ...next };
}

/**
 * Move the panel into this container.
 *
 * `appendChild` moves rather than copies, so the panel keeps its DOM - the
 * half-typed message and any run in flight survive. The scroll position does
 * not: a detached element loses its scroll offset, so a tab switch used to
 * land the conversation at the top. It is saved and put back after layout.
 */
// A prompt a screen asked for (검수's AI 재검수): typed into the one panel.
state.onChange(() => {
  syncAgentContext();
  const text = state.promptRequest;
  if (!text) return;
  state.promptRequest = null;
  if (!agentPanel().sendText(text)) toastBusy();
});

// An MCP client's proposals arrive without a turn stream; the MCP long poll
// says when the queue moved, and the panel and the bars' counts refresh.
mcp.onPendingChanged = () => {
  panel?.refreshPending();
  state.bump();
};
// The same queue decided from the title row's 승인 popover.
addOnDecided(() => panel?.refreshPending());

function toastBusy(): void {
  let wrap = document.querySelector<HTMLElement>('.toastwrap');
  if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toastwrap'; document.body.appendChild(wrap); }
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = '히나가 아직 작업 중입니다 - 끝나면 다시 눌러 주세요.';
  wrap.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

export function mountAgent(into: HTMLElement): void {
  const p = agentPanel();
  if (p.root.parentElement !== into) {
    const log = p.root.querySelector('.agentlog') as HTMLElement | null;
    const top = log?.scrollTop ?? 0;
    // Pinned to the bottom stays pinned even if the log grew meanwhile.
    const atBottom = !!log && log.scrollHeight - log.scrollTop - log.clientHeight < 4;
    into.appendChild(p.root);
    if (log) {
      const restore = () => { log.scrollTop = atBottom ? log.scrollHeight : top; };
      restore();
      requestAnimationFrame(restore);
    }
  }
  p.syncPlaceholder();
  void p.load();
}

function syncAgentContext(): void {
  const key = JSON.stringify([state.contextRevision, state.activeCharKey, state.agentChatKey]);
  if (key === panelContext) return;
  panelContext = key;
  resetAgentPane();
  state.sessionId = '';
}

export function resetAgentPane(): void {
  // The old panel's DOM, timers and stream go with it - it used to be
  // dropped from the variable and left in whichever column held it (§1-55).
  panel?.destroy();
  panel = null;
}
