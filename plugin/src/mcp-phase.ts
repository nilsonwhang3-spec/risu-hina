/**
 * Where the MCP setup stands, as one value, and which address to suggest.
 * Pure: no DOM, no network - the card, the header switch and the wizard can
 * all ask the same question and get the same answer.
 */
import { addressKind, type HealthInfo } from './transport';
import type { McpAddonStatus, McpBridgeStatus } from './mcp';

export type McpPhase =
  | 'no-backend' | 'token-needed' | 'unsupported' | 'not-installed' | 'reinstall'
  | 'installing' | 'install-failed' | 'restart-needed' | 'needs-address'
  | 'ready' | 'knock' | 'waiting' | 'connected' | 'error';

/** Phase 2 fields of /mcp/status. All optional: an older backend sends none. */
export interface McpAuthExtras {
  lastAttemptAt?: number | null;
  lastAuthenticatedAt?: number | null;
  auth?: { lastFailAt: number; failsLastMin: number; locked: boolean } | null;
  clients?: Array<{ name: string; firstSeen: number; lastSeen: number }>;
}

export type McpStatusReply = McpAuthExtras & {
  addon: McpAddonStatus;
  bridge: McpBridgeStatus & McpAuthExtras;
};

export interface McpPhaseInput {
  health: HealthInfo | null;
  /** The /mcp/status reply; null while unread or when the call failed. */
  status: McpStatusReply | null;
  /** The /mcp/status call failed (an older backend, usually). */
  statusError?: string;
  /** The panel's switch (the `mcp` bridge object fits). */
  bridge: { on: boolean; error: string; calls?: number };
  /** The stored MCP address, '' when the user never settled one. */
  savedUrl: string;
  /** The backend wants a token this panel does not have, or refused it. */
  tokenNeeded?: boolean;
  /** Unix seconds; defaults to now. */
  now?: number;
}

export interface McpPhaseInfo {
  phase: McpPhase;
  label: string;
  symbol: string;
  description: string;
}

const META: Record<McpPhase, [label: string, symbol: string, description: string]> = {
  'no-backend': ['백엔드 연결 필요', '○', '백엔드에 연결되면 MCP 를 설정할 수 있습니다.'],
  'token-needed': ['백엔드 토큰 필요', '!', '설정에서 백엔드 토큰을 먼저 입력해 주세요.'],
  unsupported: ['백엔드 업데이트 필요', '✕', '이 백엔드는 MCP 를 지원하지 않습니다.'],
  'not-installed': ['설치 전', '○', 'MCP 패키지(약 30MB)를 백엔드에 설치합니다.'],
  reinstall: ['재설치 필요', '↻', '백엔드의 파이썬이 바뀌어 다시 설치해야 합니다.'],
  installing: ['설치 중', '…', '보통 1분 안쪽입니다.'],
  'install-failed': ['설치 실패', '✕', '설치 출력을 확인하고 다시 시도해 주세요.'],
  'restart-needed': ['재시작 필요', '↻', '백엔드를 다시 시작해 주세요.'],
  'needs-address': ['접속 주소 설정 필요', '!', 'MCP 클라이언트가 접속할 주소를 정해 주세요.'],
  ready: ['준비됨', '○', '‘MCP 연결’을 켜면 사용할 수 있습니다.'],
  knock: ['접속 시도 감지', '!', '클라이언트가 접속을 시도했습니다. ‘MCP 연결’을 켜 주세요.'],
  waiting: ['접속 대기', '◌', '켜져 있습니다. MCP 클라이언트의 접속을 기다립니다.'],
  connected: ['연결됨', '●', 'MCP 클라이언트가 접속했습니다.'],
  error: ['연결 오류', '✕', ''],
};

/** A knock older than this is history, not something to act on. */
const KNOCK_S = 300;

/**
 * The newest knock (an authenticated call while switched off), success and
 * rejected token (401), wherever the backend put them.
 */
export function mcpAuthTimes(status: McpStatusReply | null): { attempt: number; ok: number; fail: number } {
  const sources = status ? [status, status.bridge] : [];
  let attempt = 0;
  let ok = 0;
  let fail = 0;
  for (const s of sources) {
    attempt = Math.max(attempt, Number(s?.lastAttemptAt) || 0);
    ok = Math.max(ok, Number(s?.lastAuthenticatedAt) || 0);
    fail = Math.max(fail, Number(s?.auth?.lastFailAt) || 0);
  }
  return { attempt, ok, fail };
}

function info(phase: McpPhase, description?: string): McpPhaseInfo {
  const [label, symbol, fallback] = META[phase];
  return { phase, label, symbol, description: description || fallback };
}

export function mcpPhase(input: McpPhaseInput): McpPhaseInfo {
  const { health, status, bridge } = input;
  if (!health) return info('no-backend');
  if (input.tokenNeeded) return info('token-needed');
  if (input.statusError || (!status && !health.mcp)) return info('unsupported', input.statusError);

  const a = status?.addon;
  if (a) {
    if (a.job.running) return info('installing');
    if (a.removalPending) return info('restart-needed', '제거 예약됨 — 백엔드를 다시 시작하면 지워집니다.');
    if (a.job.ok === false && (!a.installed || a.reinstallNeeded)) return info('install-failed', a.job.error);
    if (a.reinstallNeeded) return info('reinstall');
    if (!a.installed) return info('not-installed');
    if (!a.loaded) return info('restart-needed', a.loadError);
  }
  const mounted = status ? status.bridge.mounted : !!health.mcp?.mounted;
  if (!mounted) return info(status ? 'restart-needed' : 'not-installed');
  if (!input.savedUrl.trim()) return info('needs-address');

  const { attempt, ok, fail } = mcpAuthTimes(status);
  const now = input.now ?? Date.now() / 1000;
  if (!bridge.on) {
    return info(attempt && now - attempt < KNOCK_S ? 'knock' : 'ready');
  }
  if (bridge.error) return info('error', bridge.error);
  if (fail > ok && now - fail < KNOCK_S) return info('error', '접속 시도가 인증에 실패했습니다 (401). 토큰이 든 설정을 다시 등록해 주세요.');
  const calls = Math.max(bridge.calls ?? 0, status?.bridge.calls ?? 0);
  return info(calls > 0 || ok || status?.bridge.clientName ? 'connected' : 'waiting');
}

// --- the suggested address ---------------------------------------------------------

/** What the backend can tell about how it is reachable (Phase 2; all optional). */
export interface McpReach {
  tailscale?: {
    /** `installed` / `ip` are the older spellings of `cli` / `ips`. */
    cli?: boolean | string | null;
    installed?: boolean;
    running?: boolean;
    dnsName?: string | null;
    ips?: string[] | null;
    ip?: string | null;
    serve?: { proxiesPort?: boolean | number | null } | null;
  } | null;
  bind?: { host?: string; port?: number } | null;
  docker?: unknown;
  candidates?: unknown[] | null;
  hairpin?: { ok?: boolean; status?: number } | null;
}

/** `tailscale serve` already forwards to this backend. */
export function tailscaleServing(reach?: McpReach | null): boolean {
  const p = reach?.tailscale?.serve?.proxiesPort;
  if (typeof p === 'number') return p > 0 && (!reach?.bind?.port || p === reach.bind.port);
  return p === true;
}

export type McpRoute = 'tailscale-serve' | 'tailscale-ip' | 'loopback' | 'domain';

export interface McpRecommendation {
  url: string;
  route: McpRoute;
  /** Whether Tailscale is visible from here (reach, or the backend address itself). */
  tailscale: boolean;
}

export const TAILSCALE_PLACEHOLDER = 'https://<node>.ts.net/mcp';

function parse(url: string): URL | null {
  try { return new URL(url.trim()); } catch { return null; }
}

export function recommendMcpUrl(backendUrl: string, reach?: McpReach | null): McpRecommendation {
  const base = backendUrl.trim().replace(/\/+$/, '');
  const own = base + '/mcp';
  const { kind } = addressKind(base);
  const host = parse(base)?.hostname.toLowerCase() ?? '';
  const dns = (reach?.tailscale?.dnsName ?? '').replace(/\.+$/, '');
  const onTsNet = host.endsWith('.ts.net');
  const ts = reach?.tailscale;
  const seen = !!(dns || ts?.ip || ts?.ips?.length || ts?.installed || ts?.cli);
  const tailscale = seen || onTsNet || kind === 'tailscale';

  if (onTsNet) return { url: own, route: 'tailscale-serve', tailscale };
  if (dns) return { url: `https://${dns}/mcp`, route: 'tailscale-serve', tailscale };
  if (kind === 'domain') return { url: own, route: 'domain', tailscale };
  if (kind === 'tailscale') return { url: own, route: 'tailscale-ip', tailscale };
  if (kind === 'loopback' && !tailscale) return { url: own, route: 'loopback', tailscale };
  return { url: TAILSCALE_PLACEHOLDER, route: 'tailscale-serve', tailscale };
}
