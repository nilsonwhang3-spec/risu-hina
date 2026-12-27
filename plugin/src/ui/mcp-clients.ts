/**
 * One-click setup text per MCP client. Every generator returns two strings:
 * `preview` for the screen (token masked) and `copy` for the clipboard.
 */
import { addressKind } from '../transport';

export type McpClientId =
  | 'claude-code' | 'codex' | 'cursor' | 'vscode' | 'antigravity' | 'claude-desktop' | 'other';

export type McpOs = 'windows' | 'unix';

export const MCP_CLIENTS: { id: McpClientId; label: string }[] = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'claude-desktop', label: 'Claude Desktop' },
  { id: 'other', label: '기타' },
];

export interface McpSnippet {
  preview: string;
  copy: string;
  /** Where the text goes and what to watch out for. */
  note: string;
}

/** Codex reads the bearer token from an environment variable, never inline. */
export const CODEX_ENV = 'RISUHINA_MCP_TOKEN';

const MASK = '••••';

export function isMcpClientId(v: unknown): v is McpClientId {
  return MCP_CLIENTS.some((c) => c.id === v);
}

function json(v: unknown): string {
  return JSON.stringify(v, null, 2);
}

function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

function text(id: McpClientId, url: string, token: string, os: McpOs): string {
  switch (id) {
    case 'claude-code':
      return `claude mcp add -s user --transport http risu-hina ${url} --header "Authorization: Bearer ${token}"`;
    case 'codex':
      return (os === 'windows' ? `setx ${CODEX_ENV} "${token}"` : `export ${CODEX_ENV}="${token}"`)
        + `\ncodex mcp add risu-hina --url ${url} --bearer-token-env-var ${CODEX_ENV}`;
    case 'cursor':
      return json({ mcpServers: { 'risu-hina': { url, headers: bearer(token) } } });
    case 'vscode':
      return `code --add-mcp '${JSON.stringify({ name: 'risu-hina', type: 'http', url, headers: bearer(token) })}'`;
    case 'antigravity':
      // Antigravity wants `serverUrl`, not `url` / `httpUrl`.
      return json({ mcpServers: { 'risu-hina': { serverUrl: url, headers: bearer(token) } } });
    case 'claude-desktop': {
      // The header goes through env: a space inside an argument is split on Windows.
      const plainRemote = url.startsWith('http://') && addressKind(url).kind !== 'loopback';
      return json({ mcpServers: { 'risu-hina': {
        command: 'npx',
        args: ['-y', 'mcp-remote', url, ...(plainRemote ? ['--allow-http'] : []),
          '--header', 'Authorization:${AUTH_HEADER}'],
        env: { AUTH_HEADER: `Bearer ${token}` },
      } } });
    }
    default:
      return json({ url, headers: bearer(token) });
  }
}

function note(id: McpClientId, os: McpOs): string {
  switch (id) {
    case 'claude-code':
      return '터미널에서 한 번 실행하세요. 대화창에 붙여 넣으면 토큰이 대화 기록에 남습니다.';
    case 'codex':
      return os === 'windows'
        ? '터미널에서 두 줄을 실행한 뒤, Codex 는 새 터미널에서 여세요 (setx 는 새 창부터 적용됩니다).'
        : '두 줄을 실행하세요. export 줄은 셸 설정 파일에도 넣어야 다음 터미널에서 유지됩니다.';
    case 'cursor':
      return '~/.cursor/mcp.json 에 저장하세요. 이미 서버가 있으면 "risu-hina" 항목만 mcpServers 안에 추가합니다.';
    case 'vscode':
      return 'bash·zsh·PowerShell 7.3 이상에서 실행하세요 (cmd·Windows PowerShell 5.1 은 따옴표가 깨집니다).';
    case 'antigravity':
      return 'mcp_config.json (~/.gemini/config/mcp_config.json) 에 넣고 새로고침하세요. 기존 서버가 있으면 "risu-hina" 항목만 추가합니다.';
    case 'claude-desktop':
      return 'Claude Desktop 은 로컬 stdio 브리지(Phase 3 예정) 또는 자체 HTTPS 도메인이 필요합니다. '
        + '아래는 mcp-remote(Node.js 필요)를 쓰는 claude_desktop_config.json 예시입니다.';
    default:
      return 'Streamable HTTP 를 지원하는 클라이언트의 설정에 맞춰 넣으세요.';
  }
}

export function clientSnippet(id: McpClientId, url: string, token: string, os: McpOs = 'windows'): McpSnippet {
  return {
    preview: text(id, url, token ? MASK : '<토큰>', os),
    copy: text(id, url, token || '<토큰>', os),
    note: note(id, os),
  };
}
