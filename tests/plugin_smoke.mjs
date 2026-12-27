/**
 * Plugin smoke test: run the built bundle against a real backend.
 *
 * `tsc --noEmit` proves the types line up and `node --check` proves it parses.
 * Neither runs the code, and the bug class that reached a live chat in
 * active-recall was a ReferenceError in a branch nobody executed. So the bundle
 * is loaded here with a real DOM (linkedom) and a stub host, then driven
 * through the flows a user actually takes.
 *
 * The backend is the real one, started as a child process, so the request
 * shapes are checked against the server rather than against a mock that agrees
 * with whatever the client sends.
 *
 *   node tests/plugin_smoke.mjs
 */
import { readFileSync, existsSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// linkedom is a devDependency of the plugin package, not of the repo root, so
// it is resolved from there rather than duplicated into a second node_modules.
const pluginRequire = createRequire(pathToFileURL(resolve(ROOT, 'plugin/package.json')));
const { parseHTML } = pluginRequire('linkedom');
const pkgVersion = JSON.parse(readFileSync(resolve(ROOT, 'plugin/package.json'), 'utf8')).version;
const BUNDLE = resolve(ROOT, `plugin/dist/risu-hina-${pkgVersion}.js`);

const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) console.log(`  ok   ${name}`);
  else { console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`); failures.push(name); }
};

const freePort = () => new Promise((res) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

// --- backend ----------------------------------------------------------------

async function startBackend() {
  const port = await freePort();
  const data = mkdtempSync(join(tmpdir(), 'risuhina-plugin-'));
  let py = resolve(ROOT, 'pyserver/.venv/Scripts/python.exe');
  if (!existsSync(py)) py = 'python';
  // The MCP add-on, when tests/test_mcp.py has cached an install: seeded so
  // the picker's switch exists. Without it the smoke checks its absence.
  const tag = spawnSync(py, ['-c', "import sys;print(f'py{sys.version_info.major}{sys.version_info.minor}')"],
    { encoding: 'utf8' }).stdout.trim();
  const mcpCache = resolve(ROOT, '.cache/mcp-addon', tag);
  const mcpSeeded = !!tag && existsSync(mcpCache);
  if (mcpSeeded) cpSync(mcpCache, join(data, 'addons', 'mcp', tag), { recursive: true });
  const proc = spawn(py, [resolve(ROOT, 'pyserver/run.py')], {
    cwd: resolve(ROOT, 'pyserver'),
    env: {
      ...process.env,
      RISUHINA_PORT: String(port),
      RISUHINA_HOST: '127.0.0.1',
      RISUHINA_DATA_DIR: data,
      RISUHINA_TOKEN: 'plugin-smoke-token',
      RISUHINA_REQUIRE_TOKEN: '1',
      PYTHONIOENCODING: 'utf-8',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url + '/health');
      const j = await r.json();
      if (j.service === 'risu-hina') return { url, port, data, proc, token: 'plugin-smoke-token', log: () => log, mcpSeeded };
    } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('backend did not start:\n' + log);
}

// --- host stub --------------------------------------------------------------

function makeChat(id, name, n) {
  return {
    id, name, note: '', localLore: [], fmIndex: 0,
    arKey: 'someone-elses-stamp',
    modelBinding: { provider: 'p' },
    hypaV3Data: { summaries: [{ text: 's', chatMemos: [`${id}-m1`] }] },
    scriptstate: { '$affection': 3, '$met': true, route: 'A', tags: ['x', 'y'] },
    message: Array.from({ length: n }, (_, i) => ({
      role: i % 2 ? 'char' : 'user',
      data: i % 2
        ? `<Thoughts>내부 추론 ${i}</Thoughts>\n<pk-panel>상태창</pk-panel>\n턴 ${i}: **페데리코**는 신전에 있다. "여기 있었군." '설마 벌써?'`
        : `턴 ${i}: 페데리코는 어디에 있다.`,
      time: 1778892822492 + i * 1000,
      chatId: `${id}-m${i}`,
      ...(i % 2 ? { generationInfo: { model: 'x', inputTokens: 10 } } : {}),
    })),
  };
}

function makeHost(backendUrl, token) {
  const liveChar = {
    name: 'Parma Knights', chaId: 'cha-smoke', type: 'character',
    desc: '설명', firstMessage: '첫 인사',
    image: 'assets/portrait.png',
    globalLore: [{ key: ['k'], content: 'c' }],
    alternateGreetings: ['대체 인사 하나'],
    // forkExtra is a field the schema does not model - it must survive edits.
    customscript: [{ comment: '치환', in: 'foo', out: 'bar', type: 'editdisplay', forkExtra: 7 }],
    triggerscript: [{
      comment: '스모크 트리거', type: 'start', conditions: [], lowLevelAccess: true,
      effect: [{ type: 'triggerlua', code: 'local n = 1\nprint(n)' }],
    }],
    chatFolders: [{ id: 'f1', name: '보관함', color: '#8b5cf6' }],
    // One loose chat plus a folder, so both list paths render.
    chats: [
      makeChat('chatA', '플레이스루 A', 10),
      { ...makeChat('chatB', '옛 플레이스루', 4), folderId: 'f1' },
    ],
    chatPage: 0,
  };
  const calls = [];
  const storage = new Map();
  // 0.7.2: the //@arg fields are gone; the backend address lives only in
  // pluginStorage, which is what a real install has after ⚙ → 연결.
  storage.set('backend', { url: backendUrl, token });
  const dbWrites = [];
  let selectedChar = 0;
  // RisuAI's user personas (§1-89): the first is the selected one.
  const personas = [
    { name: '기본 유저', personaPrompt: '선택된 페르소나', icon: 'assets/me.png', id: 'p-me' },
    { name: '탐정', personaPrompt: '사립 탐정이다.', icon: '', id: 'p-det' },
  ];
  let selectedPersona = 0;
  // RisuAI modules (§1-95): db.modules, the first turned on for the bot.
  const modules = [
    { id: 'mod-a', name: '에셋 모듈', description: '에셋', assets: [], lorebook: [], trigger: [],
      regex: [{ comment: '치환', in: 'a', out: 'b', type: 'editdisplay' }], customModuleToggle: 'on=켜기' },
    { id: 'mod-b', name: '상태창', description: '범용', regex: [], trigger: [],
      lorebook: [{ key: '상태', secondkey: '', insertorder: 100, comment: '상태', content: '규칙', mode: 'normal', alwaysActive: true, selective: false }] },
  ];
  liveChar.modules = ['mod-a'];

  return {
    liveChar,
    calls,
    dbWrites,
    api: {
      async getArgument(k) {
        calls.push('getArgument');
        if (k === 'backend_url') return backendUrl;
        if (k === 'backend_token') return token;
        return '';
      },
      async setArgument() { calls.push('setArgument'); },
      async getRuntimeInfo() {
        calls.push('getRuntimeInfo');
        return { apiVersion: '3.0', platform: 'node', saveMethod: 'local' };
      },
      async nativeFetch(url, opts = {}) {
        calls.push('nativeFetch');
        // Record how the health probe was made: it must be a POST, which no
        // CDN answers from its cache (a cached GET /health error page cost a
        // real deployment a minute of "not connected" on every open).
        if (url.endsWith('/health')) calls.push('health:' + (opts.method || 'GET'));
        // The real bridge rejects a POST with no body; mirror that so the
        // client's own guard is exercised.
        if ((opts.method === 'POST' || opts.method === 'PUT') && opts.body === undefined) {
          throw new Error('Body is required for POST and PUT requests');
        }
        if (opts.networkRoute !== 'local_network') {
          throw new Error('every request must carry networkRoute:local_network');
        }
        if (opts.interceptor === 'openai_streaming') {
          throw new Error('openai_streaming takes the buffering WS path');
        }
        if (fetchHook) { const r = await fetchHook(url, opts); if (r) return r; }
        return await fetch(url, { method: opts.method || 'GET', headers: opts.headers, body: opts.body });
      },
      async getCurrentCharacterIndex() { calls.push('getCurrentCharacterIndex'); return selectedChar; },
      async getCurrentChatIndex() {
        calls.push('getCurrentChatIndex');
        if (selectedChar < 0) throw new TypeError("Cannot read properties of undefined (reading 'chatPage')");
        return liveChar.chatPage;
      },
      async getCharacterFromIndex() { calls.push('getCharacterFromIndex'); return structuredClone(liveChar); },
      async setCharacterToIndex(i, char) {
        calls.push('setCharacterToIndex');
        // The real host replaces the object whole; mirroring that is what lets
        // the card write-back tests see their fields land (or fail to).
        const next = structuredClone(char);
        for (const k of Object.keys(liveChar)) delete liveChar[k];
        Object.assign(liveChar, next);
      },
      async getDatabase(keys) {
        calls.push('getDatabase');
        const out = {};
        if (!keys || keys === 'all' || keys.includes('characters')) out.characters = [structuredClone(liveChar)];
        if (!keys || keys === 'all' || keys.includes('personas')) out.personas = structuredClone(personas);
        if (!keys || keys === 'all' || keys.includes('selectedPersona')) out.selectedPersona = selectedPersona;
        if (!keys || keys === 'all' || keys.includes('modules')) out.modules = structuredClone(modules);
        if (!keys || keys === 'all' || keys.includes('enabledModules')) out.enabledModules = [];
        return out;
      },
      async setDatabase(patch) {
        calls.push('setDatabase');
        dbWrites.push(structuredClone(patch));
        if (patch.personas) personas.splice(0, personas.length, ...structuredClone(patch.personas));
        if (patch.modules) modules.splice(0, modules.length, ...structuredClone(patch.modules));
      },
      async checkCharOrder() { calls.push('checkCharOrder'); },
      async getChatFromIndex(ci, chi) { calls.push('getChatFromIndex'); return structuredClone(liveChar.chats[chi] ?? null); },
      async setChatToIndex(ci, chi, chat) {
        calls.push('setChatToIndex');
        if (liveChar.chats[chi]) liveChar.chats[chi] = structuredClone(chat);
      },
      async showContainer() { calls.push('showContainer'); },
      async hideContainer() { calls.push('hideContainer'); },
      async registerSetting(name, cb) { calls.push('registerSetting'); registered.push({ id: 's1', cb }); return { id: 's1' }; },
      async registerButton(a, cb) { calls.push('registerButton'); registered.push({ id: 'b1', cb }); return { id: 'b1' }; },
      async unregisterUIPart() { calls.push('unregisterUIPart'); },
      async readImage(path) {
        calls.push('readImage');
        // A 1x1 GIF: enough for the blob path to run end to end.
        return new Uint8Array([71,73,70,56,57,97,1,0,1,0,128,0,0,0,0,0,255,255,255,33,
                               249,4,1,0,0,0,0,44,0,0,0,0,1,0,1,0,0,2,2,68,1,0,59]);
      },
      async saveAsset(data) {
        calls.push('saveAsset');
        // The real host names the key by content hash and always .png.
        let h = 0;
        for (const b of data) h = (h * 31 + b) >>> 0;
        return 'assets/smoke' + h.toString(16) + '.png';
      },
      pluginStorage: {
        async getItem(k) { return storage.get(k); },
        async setItem(k, v) { storage.set(k, v); },
        async removeItem(k) { storage.delete(k); },
      },
      async onUnload(cb) { calls.push('onUnload'); unload = cb; },
      async alert() {}, async alertError() {},
    },
    selectNone() { selectedChar = -1; },
    personas,
    modules,
    selectPersona(i) { selectedPersona = i; },
    storage,
  };
}

// Phase 0 token migration: lets a test fake /health's auth field and
// /auth/claim (the backend half lives in pyserver, built separately).
let fetchHook = null;

const registered = [];
let unload = null;

// --- DOM --------------------------------------------------------------------

function installDom() {
  const { window, document } = parseHTML(
    '<!doctype html><html><head></head><body></body></html>',
  );
  globalThis.window = window;
  globalThis.document = document;
  globalThis.Event = window.Event;
  // linkedom emits focus events but does not track document.activeElement.
  document.addEventListener('focus', (event) => { document.activeElement = event.target; }, true);
  document.addEventListener('blur', (event) => {
    if (document.activeElement === event.target) document.activeElement = document.body;
  }, true);
  globalThis.Node = window.Node;
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.MutationObserver = window.MutationObserver;
  globalThis.HTMLInputElement = window.HTMLInputElement;
  globalThis.HTMLTextAreaElement = window.HTMLTextAreaElement;
  globalThis.Blob = window.Blob ?? globalThis.Blob;
  globalThis.URL.createObjectURL = () => 'blob:stub';
  globalThis.URL.revokeObjectURL ??= () => {};
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  // linkedom has no layout, so measured heights are 0. The turn list treats a
  // zero height as "not measured yet" and keeps its estimate, which is exactly
  // the path we want covered here.
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return { height: 0, width: 0, top: 0, left: 0, right: 0, bottom: 0 };
  };
  document.execCommand = () => true;
  // The panel remembers folds and run settings in localStorage; give it one
  // so those paths run instead of silently no-op'ing in the catch.
  const webStore = new Map();
  globalThis.localStorage = {
    getItem: (k) => (webStore.has(k) ? webStore.get(k) : null),
    setItem: (k, v) => { webStore.set(k, String(v)); },
    removeItem: (k) => { webStore.delete(k); },
    clear: () => { webStore.clear(); },
  };
  return document;
}

const clickById = (document, id) => {
  const node = document.getElementById(id);
  if (!node) return false;
  node.dispatchEvent(new window.Event('click', { bubbles: true }));
  return true;
};

const findButton = (document, text) =>
  [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes(text));

// Icon-only buttons carry their old label as the tooltip's prefix.
const findByTitle = (document, prefix) =>
  [...document.querySelectorAll('button')].find((b) => (b.title || '').startsWith(prefix));

const clickByTitle = (document, prefix) => {
  const b = findByTitle(document, prefix);
  if (!b) return false;
  b.dispatchEvent(new window.Event('click', { bubbles: true }));
  return true;
};

const clickButton = (document, text) => {
  const b = findButton(document, text);
  if (!b) return false;
  b.dispatchEvent(new window.Event('click', { bubbles: true }));
  return true;
};

const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

// The first screen (§1-89): three mode cards, one unfolds. These go to it
// and unfold a card (left open if it already is).
const openLanding = async (document, mode) => {
  clickById(document, 'tab-chats');
  await settle(300);
  const card = document.querySelector(`.modecard[data-mode="${mode}"]`);
  if (card && !card.classList.contains('open')) {
    card.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(300);
  }
  return card;
};
// 봇 편집 → 현재 작업본 → 편집.
const enterBot = async (document) => {
  await openLanding(document, 'bot');
  const b = document.querySelector('.snaplist .chatitem.current button');
  b?.dispatchEvent(new window.Event('click', { bubbles: true }));
  return !!b;
};

// linkedom has no KeyboardEvent constructor, so the key rides on a plain Event.
// The handler only reads `.key`, which is the part worth exercising anyway.
const pressEscape = (document) => {
  const ev = new window.Event('keydown', { bubbles: true });
  ev.key = 'Escape';
  document.dispatchEvent(ev);
};

// Tools live in the left toolbar and their options render into the right
// panel. Activating by data-tool rather than by label keeps the test honest
// about which control it is driving.
const clickTool = (document, tool) => {
  const b = document.querySelector('.tool[data-tool="' + tool + '"]');
  b?.dispatchEvent(new window.Event('click', { bubbles: true }));
  return !!b;
};

const optionInput = (document, placeholder) =>
  [...document.querySelectorAll('.rpanel.active input')]
    .find((i) => i.getAttribute('placeholder') === placeholder);

// --- run --------------------------------------------------------------------

const backend = await startBackend();
console.log(`backend: ${backend.url}`);

const document = installDom();
const host = makeHost(backend.url, 'plugin-smoke-token');
globalThis.Risuai = host.api;

const errors = [];
process.on('unhandledRejection', (e) => errors.push('unhandledRejection: ' + (e?.message ?? e)));

try {
  new Function(readFileSync(BUNDLE, 'utf8'))();
} catch (e) {
  errors.push('bundle threw on load: ' + e.stack);
}
await settle(200);

console.log('\ntest_registration');
check('registered an entry point', registered.length >= 1, String(registered.length));
check('registered an unload handler', typeof unload === 'function');

console.log('\ntest_open_and_bootstrap');
try {
  await registered[0].cb();
} catch (e) {
  errors.push('open() threw: ' + e.stack);
}
await settle(1500);

check('showContainer called before painting', host.calls.includes('showContainer'));
check('shell rendered', !!document.querySelector('.wrap'));
// Content views in the tab bar; settings is a header verb, not a view. The
// middle of the bar is modal: chat tabs and bot tabs share the slot and only
// one set is visible at a time.
// + the tab row's ＋ 모듈 (§1-95).
check('fourteen tabs present (13 content + ＋ 모듈)', document.querySelectorAll('.tab').length === 14,
      [...document.querySelectorAll('.tab')].map((t) => t.textContent).join(','));
check('the workspace files tab is set apart', !!document.querySelector('.tabs .tabsep')
      && document.querySelector('.tabs .tabsep')?.nextElementSibling?.id === 'tab-files');
check('and named for what it is', /워크스페이스 파일/.test(document.getElementById('tab-files')?.textContent || ''));
// The studio is the one tab that is not about a bot at all; it sits in the
// same set-apart zone, after the separator.
check('the asset studio tab is present', !!document.getElementById('tab-studio'));
// The bot half opens first (0.6.1): bot tabs visible, chat tabs hidden.
check('chat tabs start hidden (bot mode)',
      document.getElementById('tab-editor')?.style.display === 'none'
      && document.getElementById('tab-meta')?.style.display !== 'none');
check('no chat bar on the chat picker', document.querySelector('.toolslot .chatbar')?.style.display === 'none');
check('settings is not one of them',
      ![...document.querySelectorAll('.tab')].some((t) => t.textContent === '설정'));
check('settings is reachable from the header',
      document.getElementById('open-settings')?.closest('header') === document.querySelector('header'));
check('backend reached', host.calls.filter((c) => c === 'nativeFetch').length > 0);
{
  // The merge summary the shell announces after a re-open, and the conflict
  // gate on 반영. Both are new in 0.9 and neither has any other coverage.
  const notice = document.querySelector('.shellnotice')?.textContent || '';
  check('a first open announces no merge', !/RisuAI 쪽 변경/.test(notice), notice.slice(0, 80));
}
check('the health probe is a POST, uncacheable by any relay',
      host.calls.includes('health:POST') && !host.calls.includes('health:GET'),
      host.calls.filter((c) => c.startsWith('health:')).join(','));

console.log('\ntest_landing');
{
  // §1-89: the first screen is three modes; nothing is unfolded until one
  // is pressed, and the open's steps are gone once the bot is up.
  clickById(document, 'tab-chats');
  await settle(400);
  const cards = [...document.querySelectorAll('.modecard')].map((c) => c.getAttribute('data-mode'));
  check('four mode cards', cards.join(',') === 'bot,chat,persona,module', cards.join(','));
  check('none unfolded at first', !document.querySelector('.modecard.open') && !document.querySelector('.modebody'));
  check('the open has finished: no blocking boot box', !document.querySelector('.bootbox:not(.slim)'));
  check('the mode cards are usable', [...document.querySelectorAll('.modecard')].every((c) => !c.disabled));
  check('no mode chip on the first screen', document.querySelector('.tabs .modechip')?.style.display === 'none');
  // The scroller survives re-renders (it used to be rebuilt, jumping to the top).
  const pad = document.querySelector('.panel.active .pad');
  await openLanding(document, 'chat');
  check('the scroller is kept across re-renders', !!pad && document.querySelector('.panel.active .pad') === pad);
  check('chat list rendered', !!document.querySelector('.chatitem'));
  await openLanding(document, 'bot');
  check('one card unfolds at a time', document.querySelectorAll('.modecard.open').length === 1
        && document.querySelector('.modecard.open')?.getAttribute('data-mode') === 'bot');
  check('bot unfolds the current working copy first',
        /현재 작업본/.test(document.querySelector('.snaplist .chatitem.current')?.textContent || ''));
}

console.log('\ntest_chat_selection_layout');
{
  await openLanding(document, 'bot');
  check('bot section rendered', !!document.querySelector('.botcard'));
  check('portrait attempted', host.calls.includes('readImage'));
  await openLanding(document, 'chat');
  check('loose chat listed', document.querySelectorAll('.chatlist .chatitem').length >= 1,
        String(document.querySelectorAll('.chatitem').length));
  check('folder rendered', !!document.querySelector('.folder'));
  // 30-50 chats across folders is normal, so folders start collapsed.
  check('folder starts collapsed',
        !document.querySelector('.folderbody.open'));
  const fh = document.querySelector('.folderhead');
  fh?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('folder expands on click', !!document.querySelector('.folderbody.open'));
  // An unfolded folder stays unfolded through the screen's re-renders.
  await openLanding(document, 'chat');
  check('an open folder survives a re-render', !!document.querySelector('.folderbody.open'));
  // 선택 (‹ 뒤로) is the way to the dashboard: every card folded (§1-89).
  clickById(document, 'tab-chats');
  await settle(300);
  check('선택 folds the first screen back to the dashboard', !document.querySelector('.modecard.open'));
  await openLanding(document, 'bot');
  // The bot-switching note is an aside under the bot, not a warning banner.
  check('bot-switch note lives in the bot section',
        /다른 봇을 편집하시려면/.test(document.querySelector('.botcard').textContent || ''));
}

console.log('\ntest_asset_sync');
{
  // The background importer starts right after the text upload: the card's
  // one asset (the portrait) is read out of the host and lands in the store,
  // after which the backend reports the bot complete and the picker says so.
  const auth = { Authorization: 'Bearer plugin-smoke-token' };
  const wsList = await (await fetch(backend.url + '/workspace', { headers: auth })).json();
  const ck = wsList.workspaces?.[0]?.charKey || '';
  check('workspace known to the backend', !!ck, JSON.stringify(wsList).slice(0, 120));
  let status = null;
  for (let i = 0; i < 20 && !(status && status.complete); i++) {
    await settle(250);
    status = await (await fetch(backend.url + '/assets/status?charKey=' + encodeURIComponent(ck), { headers: auth })).json();
  }
  check('the store holds the portrait', status?.present === 1 && status?.total === 1, JSON.stringify(status).slice(0, 200));
  check('and reports the bot complete', status?.complete === true);
  check('readImage was used for the missing key', host.calls.filter((c) => c === 'readImage').length >= 1);
  await openLanding(document, 'bot');
  await settle(300);
  const line = document.querySelector('.botcard .assetsync');
  check('the bot card shows the sync result', /에셋 1\/1개/.test(line?.textContent || ''), line?.textContent);
  // A finished, complete sync offers no button: the picker's job is "pick
  // what to edit", and 다시 동기화 only appears when there is something to
  // retry (an error, a cancel, or failed items). 🔄 restarts it either way.
  check('a clean finished sync offers no retry button', !findButton(line, '다시 동기화'),
        line?.textContent);
  check('and no progress bar once done', !line?.querySelector('.assetbar'));
  // A second sync sends nothing: the store already has the key. Counted on
  // the wire (the picker's portrait thumbnail also calls readImage, so host
  // calls would not tell the two apart).
  const uploads = () => (backend.log().match(/POST \/assets\/upload/g) || []).length;
  const uploadsBefore = uploads();
  check('the first sync uploaded once', uploadsBefore === 1, String(uploadsBefore));
  clickButton(line, '다시 동기화');
  await settle(1200);
  check('a second sync uploads nothing', uploads() === uploadsBefore, `${uploadsBefore} -> ${uploads()}`);
  const again = await (await fetch(backend.url + '/assets/status?charKey=' + encodeURIComponent(ck), { headers: auth })).json();
  check('and is still complete', again?.complete === true && again?.present === 1);
}

console.log('\ntest_health_status');
{
  // Health lives inside the title row now: one dot and a version rather than a
  // second full-width strip above a panel whose job is showing a long transcript.
  const bar = document.querySelector('.status');
  check('status chip exists', !!bar);
  check('it sits in the title row', bar.closest('header') === document.querySelector('header'));
  check('the title row is the first child of the shell',
        document.querySelector('.wrap').firstElementChild === document.querySelector('header'));
  check('it reports the backend version', /백엔드 v/.test(bar.textContent || ''),
        (bar.textContent || '').slice(0, 80));
  // No agent credentials in the test backend, so it should warn, not claim ok.
  check('it flags the missing agent config', bar.className.includes('warn'), bar.className);
  check('there is no separate health strip', !document.querySelector('.healthbar'));
}

console.log('\ntest_editor_tab');
clickById(document, 'tab-editor');
await settle(700);
const turnNodes = document.querySelectorAll('.turn');
check('turns rendered', turnNodes.length > 0, String(turnNodes.length));
check('virtualised', turnNodes.length <= 10, String(turnNodes.length));
// A pencil, not the word - it sits on every row of a 394-row list.
check('every turn has a visible edit button',
      [...turnNodes].every((t) => !!t.querySelector('button[title="이 턴 편집"]')));
check('tools sit above the chat', document.querySelectorAll('.toolrow .tool').length >= 6,
      String(document.querySelectorAll('.toolrow .tool').length));
// The chat-level verbs are the shell's, rendered ahead of the tab's own tools.
check('the chat bar is present', !!document.querySelector('.toolslot .chatbar'));
check('it carries 반영 · 스냅샷 · 버전',
      ['apply', 'snapshot', 'versions'].every((t) => !!document.querySelector('.chatbar .tool[data-tool="' + t + '"]')));
check('the editor tool row no longer has its own 반영',
      !document.querySelector('.tabslot .tool[data-tool="apply"]'));
check('the chat bar comes first',
      document.querySelector('.toolslot')?.firstElementChild?.classList.contains('chatbar'));
check('the change line says nothing is pending yet',
      /변경 없음/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
      document.querySelector('.chatbar .changesum')?.textContent);
// Files are their own view now; a second entry point in the editor was the
// same browser rendered into a third of a column.
check('the editor no longer duplicates the file browser',
      !document.querySelector('.toolrow .tool[data-tool="files"]'));
// Promoted out of the middle column: boxed into a third of the width it read
// as a property of the transcript rather than as this tab's actions.
check('the tool row spans the whole tab',
      !!document.querySelector('.toolslot .toolrow'));
check('it is not inside the transcript column',
      !document.querySelector('.left .toolrow'));
check('right panel has two tabs', document.querySelectorAll('.rtab').length === 2,
      String(document.querySelectorAll('.rtab').length));
check('AI agent is the default right tab',
      document.querySelector('.rpanel.agentwrap').classList.contains('active'));
check('turn explorer column exists', !!document.querySelector('.explorer'));
check('explorer groups turns by 50',
      document.querySelectorAll('.expgroup').length >= 1,
      String(document.querySelectorAll('.expgroup').length));
check('a resize gutter exists', !!document.querySelector('.gutter'));

// Switching to the options tab must still work and start empty.
[...document.querySelectorAll('.rtab')].find((b) => b.textContent === '상세옵션')
  ?.dispatchEvent(new window.Event('click', { bubbles: true }));
await settle(200);
check('options panel starts empty', /위 도구를 선택하시면/.test(document.body.innerHTML));

console.log('\ntest_turn_edit_modal');
{
  const row = document.querySelector('.turn');
  const seq = row.querySelector('.turn-no')?.textContent;
  row.querySelector('button[title="이 턴 편집"]')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  const box = document.querySelector('.modalbox');
  check('the pencil opens a modal', !!box);
  check('it names the turn', new RegExp('턴 ' + seq).test(
        box?.querySelector('.modalhead')?.textContent || ''),
        box?.querySelector('.modalhead')?.textContent);
  const area = box?.querySelector('textarea.turnedit');
  // The whole reason it left the row: a few lines was not enough for a turn
  // that is routinely a screen of prose. The height is in the stylesheet, so
  // that is where it has to be checked - linkedom computes no styles.
  check('the box carries the tall class', area?.classList.contains('turnedit'),
        area?.className);
  check('and that class is sized in viewport heights',
        /textarea[.]turnedit[^}]*min-height:[^;]*vh/.test(
          document.querySelector('style')?.textContent || ''),
        (document.querySelector('style')?.textContent || '')
          .slice((document.querySelector('style')?.textContent || '')
            .indexOf('textarea.turnedit'), 200));
  check('it holds the turn text', (area?.value || '').length > 5, (area?.value || '').slice(0, 60));
  check('the length is counted', /자/.test(box?.textContent || ''));

  area.value = '모달에서 고친 본문입니다.';
  [...box.querySelectorAll('button')].find((b) => b.textContent === '저장')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1100);
  check('saving closes the modal', !document.querySelector('.modalbox'));
  check('the edit is in the list',
        /모달에서 고친 본문입니다/.test(document.querySelector('.turn')?.textContent || ''),
        (document.querySelector('.turn')?.textContent || '').slice(0, 120));
  check('and the turn is marked changed',
        !!document.querySelector('.turn.changed'));

  // Reopening a changed turn offers the frozen original to compare against.
  document.querySelector('.turn button[title="이 턴 편집"]')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  check('the original is shown for comparison',
        !!findButton(document.querySelector('.modalbox'), '원본으로 되돌리기'));
  clickButton(document.querySelector('.modalbox'), '원본으로 되돌리기');
  await settle(200);
  check('reverting refills the box, without saving',
        !/모달에서 고친/.test(document.querySelector('.modalbox textarea')?.value || ''),
        (document.querySelector('.modalbox textarea')?.value || '').slice(0, 60));
  [...document.querySelectorAll('.modalbox button')].find((b) => b.textContent === '취소')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);
  check('cancelling leaves the edit in place',
        !!document.querySelector('.turn.changed'));
}

console.log('\ntest_view_modes');
{
  const bodyText = () => [...document.querySelectorAll('.turn-body')].map((n) => n.textContent).join('\n');
  check('clean mode is the default - thinking block hidden', !bodyText().includes('내부 추론'));
  check('clean mode renders emphasis as an element',
        document.querySelectorAll('.turn-body strong').length > 0);
  // The card's own regexes colour these on the chat screen; the stored text is
  // flat, so reading a log here was a wall of one colour.
  check('double-quoted speech is coloured',
        document.querySelectorAll('.turn-body .speech').length > 0,
        String(document.querySelectorAll('.turn-body .speech').length));
  check('single-quoted thought is coloured',
        document.querySelectorAll('.turn-body .thought').length > 0,
        String(document.querySelectorAll('.turn-body .thought').length));
  check('the quote marks are kept, since edits target the raw text',
        [...document.querySelectorAll('.turn-body .speech')]
          .every((n) => /^["\u201C]/.test(n.textContent || '')));

  check('view tool activates', clickTool(document, 'view'));
  await settle(300);
  check('three view modes offered', document.querySelectorAll('.modebtn').length === 3,
        String(document.querySelectorAll('.modebtn').length));
  check('strip options are visible in clean mode',
        document.querySelectorAll('.rpanel.active label.checkrow').length === 5,
        String(document.querySelectorAll('.rpanel.active label.checkrow').length));

  const mode = (m) => document.querySelector('.modebtn[data-mode="' + m + '"]');
  mode('raw').dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(400);
  check('raw mode shows the thinking block', bodyText().includes('내부 추론'));
  check('raw mode shows the asterisks', bodyText().includes('**'));
  check('raw mode colours nothing', document.querySelectorAll('.turn-body .speech').length === 0);
  // The strip toggles cannot do anything outside clean mode, so they leave
  // the screen rather than sit greyed out.
  check('strip options hidden outside clean mode',
        document.querySelector('.stripopts')?.style.display === 'none',
        String(document.querySelector('.stripopts')?.style.display));

  mode('rendered').dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(400);
  check('rendered mode says it is not implemented yet',
        /아직 준비 중입니다/.test(document.body.innerHTML));
  check('rendered mode falls back to clean, not raw', !bodyText().includes('내부 추론'));

  clickTool(document, 'view');
  await settle(200);
  check('clicking the active tool closes it', /위 도구를 선택하시면/.test(document.body.innerHTML));
}

console.log('\ntest_turn_numbers_and_range');
{
  const nos = () => [...document.querySelectorAll('.turn .turn-no')].map((n) => n.textContent);
  check('every rendered turn carries its number',
        document.querySelectorAll('.turn').length === document.querySelectorAll('.turn-no').length,
        `${document.querySelectorAll('.turn').length} turns / ${document.querySelectorAll('.turn-no').length} numbers`);
  check('the numbers are the seq values', nos().includes('0') && nos().includes('3'), nos().join(','));

  check('view tool reopens', clickTool(document, 'view'));
  await settle(300);
  const rangeRow = document.querySelector('.rpanel.active .rangerow');
  const range = [...(rangeRow?.querySelectorAll('input') ?? [])];
  // Scoped: a substring match on 적용 also hits the rendered-mode hint.
  const applyRange = () => [...(rangeRow?.querySelectorAll('button') ?? [])]
    .find((b) => b.textContent === '적용')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  check('a start and an end field are offered', range.length === 2, String(range.length));

  range[0].value = '2';
  range[1].value = '4';
  applyRange();
  await settle(500);
  const shown = nos().map(Number);
  check('only the range is listed', shown.length === 3 && Math.min(...shown) === 2
        && Math.max(...shown) === 4, shown.join(','));
  check('the filter announces itself', /2–4번 턴만 보고 있습니다/.test(document.body.innerHTML));
  check('the count line reports the narrowing', /표시 3/.test(document.body.innerHTML));

  // Reversed input is a typo, not an error worth stopping for.
  range[0].value = '6';
  range[1].value = '5';
  applyRange();
  await settle(500);
  check('a reversed range is read in order', nos().map(Number).sort().join(',') === '5,6',
        nos().join(','));

  // An empty box means the end of the chat, not turn 0 - Number('') is 0.
  range[0].value = '7';
  range[1].value = '';
  applyRange();
  await settle(500);
  check('an empty end field runs to the last turn',
        nos().map(Number).sort((a, b) => a - b).join(',') === '7,8,9', nos().join(','));

  clickButton(document, '전체 보기');
  await settle(500);
  check('clearing restores every turn', document.querySelectorAll('.turn').length > 3,
        String(document.querySelectorAll('.turn').length));
  check('the filter bar is gone',
        document.querySelector('.filterbar')?.style.display === 'none',
        String(document.querySelector('.filterbar')?.style.display));

  clickTool(document, 'view');
  await settle(200);
}

console.log('\ntest_find_replace');
{
  check('find tool activates', clickTool(document, 'find'));
  await settle(300);
  const pattern = optionInput(document, '찾을 문자열');
  const replacement = optionInput(document, '바꿀 문자열');
  check('find inputs present', !!pattern && !!replacement);
  check('regex switch is gone',
        [...document.querySelectorAll('.rpanel.active')].every((n) => !/정규식/.test(n.textContent || '')));

  const applyBtn = () => [...document.querySelectorAll('.rpanel.active button')]
    .find((b) => b.textContent === '적용');
  check('apply disabled before preview', applyBtn() && applyBtn().disabled);

  pattern.value = '페데리코';
  replacement.value = '페데리꼬';
  clickButton(document, '미리보기');
  await settle(900);
  check('preview renders in the turn list', document.querySelectorAll('.turn.preview').length > 0,
        String(document.querySelectorAll('.turn.preview').length));
  check('apply enabled after preview', applyBtn() && !applyBtn().disabled);

  applyBtn().dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  check('preview cleared after apply', document.querySelectorAll('.turn.preview').length === 0);
  check('turns show as changed', document.querySelectorAll('.turn.changed').length > 0,
        String(document.querySelectorAll('.turn.changed').length));
  await settle(400);
  check('the chat bar counts the edited turns',
        /턴 수정 \d+/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);
  check('and badges the 반영 button',
        (document.querySelector('.chatbar .applybadge')?.textContent || '') !== '0'
        && document.querySelector('.chatbar .applybadge')?.style.display !== 'none');
}

console.log('\ntest_write_back_to_host');
{
  const before = JSON.stringify(host.liveChar.chats[0].message);
  check('반영 opens from the chat bar', clickTool(document, 'apply'));
  await settle(300);
  check('it opens a popover with the verbs', !!document.querySelector('.popover .applypop'));
  check('the popover names what will be written',
        /턴 수정/.test(document.querySelector('.popover')?.textContent || ''),
        document.querySelector('.popover')?.textContent?.slice(0, 120));
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(900);
  check('setChatToIndex was called', host.calls.includes('setChatToIndex'));
  const after = host.liveChar.chats[0].message;
  check('host chat actually changed', JSON.stringify(after) !== before);
  check('edit landed in the host', after.some((m) => m.data.includes('페데리꼬')),
        after[0]?.data ?? '');
  check('chatIds preserved', after.every((m, i) => m.chatId === `chatA-m${i}`));
  check('generationInfo preserved',
        after[1]?.generationInfo?.inputTokens === 10, JSON.stringify(after[1] ?? {}));
  check('message count unchanged', after.length === 10, String(after.length));
  // §1-89: the title-row 반영 count drops with the bar's, not a round trip
  // (or an 8s poll) later.
  for (let t = 0; t < 3000 && document.querySelector('.chatbar .applybadge')?.style.display !== 'none'; t += 50) await settle(50);
  await settle(80);
  check('the title-row 반영 count drops with the chat bar',
        document.querySelector('header .commitchip.apply .commitn')?.textContent === '0',
        document.querySelector('header .commitchip.apply')?.textContent);
}

console.log('\ntest_commit_rebases_the_baseline');
{
  await settle(1000);
  // The reported bug: after a write-back every edited turn stayed struck
  // through, because the baseline never moved and the panel kept diffing
  // against the pre-edit text. A shipped edit is not a pending edit.
  const stillChanged = document.querySelectorAll('.turn.changed').length;
  check('no turn is still marked changed after a successful write-back',
        stillChanged === 0, String(stillChanged));
  const struck = document.querySelectorAll('.diff-del').length;
  check('nothing is still rendered struck through', struck === 0, String(struck));
  check('the chat bar is back to 변경 없음',
        /변경 없음/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);
}

console.log('\ntest_unverified_write_keeps_the_working_copy');
{
  // A resolved setChatToIndex is not a kept write: mainline's save encoder
  // can skip it, another RisuAI window can save its stale copy over ours.
  // The host here swallows the write; the panel must keep the edits, say so,
  // and neither commit nor re-read (the re-read is what used to replace the
  // working copy with the text the write had just failed to change).
  check('find tool activates', clickTool(document, 'find'));
  await settle(300);
  // The tool button toggles; if find was already the active tool the first
  // click closed it - click again until the inputs are actually there.
  if (!optionInput(document, '찾을 문자열')) { clickTool(document, 'find'); await settle(300); }
  optionInput(document, '찾을 문자열').value = '페데리꼬';
  optionInput(document, '바꿀 문자열').value = '페데리코';
  clickButton(document, '미리보기');
  await settle(900);
  const applyBtn = () => [...document.querySelectorAll('.rpanel.active button')]
    .find((b) => b.textContent === '적용');
  applyBtn().dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);

  const before = JSON.stringify(host.liveChar.chats[0].message);
  const real = host.api.setChatToIndex;
  host.api.setChatToIndex = async () => { host.calls.push('setChatToIndex:dropped'); };
  clickTool(document, 'apply');
  await settle(300);
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(900);
  check('the write was attempted and dropped', host.calls.includes('setChatToIndex:dropped'));
  check('the popover says the write was not kept',
        /받지 않았습니다/.test(document.querySelector('.popover')?.textContent || ''),
        document.querySelector('.popover')?.textContent?.slice(0, 160));
  check('the host chat is untouched',
        JSON.stringify(host.liveChar.chats[0].message) === before);
  await settle(400);
  check('the edits are still pending',
        /턴 수정 \d+/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);

  // The host comes back; the same press now lands, verifies, and commits.
  host.api.setChatToIndex = real;
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1500);
  check('the retry landed',
        host.liveChar.chats[0].message.some((m) => m.data.includes('페데리코')));
  await settle(600);
  check('and the chat bar is clean again',
        /변경 없음/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);
}

console.log('\ntest_discard_button_resolves_the_session');
{
  // 변경 취소 lives on the bar itself now, visible only while something is
  // pending, and discards the whole chat scope in two clicks.
  const discardBtn = () => document.querySelector('.chatbar [data-tool="discard"]');
  check('discard is hidden while clean', discardBtn()?.style.display === 'none',
        discardBtn()?.style.display);

  check('find tool activates', clickTool(document, 'find'));
  await settle(300);
  if (!optionInput(document, '찾을 문자열')) { clickTool(document, 'find'); await settle(300); }
  optionInput(document, '찾을 문자열').value = '페데리코';
  optionInput(document, '바꿀 문자열').value = '페데리꼬';
  clickButton(document, '미리보기');
  await settle(900);
  const applyBtn = () => [...document.querySelectorAll('.rpanel.active button')]
    .find((b) => b.textContent === '적용');
  applyBtn().dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);

  check('discard appears once something is pending', discardBtn()?.style.display !== 'none');
  // The 반영 popover no longer carries a reset row - one verb, one place.
  clickTool(document, 'apply');
  await settle(300);
  check('the popover no longer hides a reset row',
        !/기준선으로 되돌리기/.test(document.querySelector('.popover')?.textContent || ''));
  clickTool(document, 'apply');
  await settle(200);

  const before = JSON.stringify(host.liveChar.chats[0].message);
  discardBtn().dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('first click only arms', /정말 버릴까요/.test(discardBtn()?.textContent || ''),
        discardBtn()?.textContent);
  discardBtn().dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  check('the discard names what went',
        /버렸습니다.*턴 \d+건/.test(document.querySelector('.notice.ok')?.textContent || ''),
        document.querySelector('.notice.ok')?.textContent);
  check('the chat bar is clean after the discard',
        /변경 없음/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);
  check('and the host was never written', JSON.stringify(host.liveChar.chats[0].message) === before);
  await settle(300);
  check('discard hides again once clean', discardBtn()?.style.display === 'none',
        discardBtn()?.style.display);
}

console.log('\ntest_leave_guard_resolves_on_every_exit');
{
  // No path out of an edit leaves work silently pending: X, the 선택 tab and
  // the mode switch all funnel through the leave guard, which offers 반영 /
  // 버리기 / 계속 편집 and does not move until one of them answers.
  const dirtyIt = async (from, to) => {
    clickTool(document, 'find');
    await settle(300);
    if (!optionInput(document, '찾을 문자열')) { clickTool(document, 'find'); await settle(300); }
    optionInput(document, '찾을 문자열').value = from;
    optionInput(document, '바꿀 문자열').value = to;
    clickButton(document, '미리보기');
    await settle(900);
    [...document.querySelectorAll('.rpanel.active button')]
      .find((b) => b.textContent === '적용')
      .dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(1200);
  };
  await dirtyIt('페데리코', '페데리꼬');

  // X asks first, and staying really stays.
  const hides = () => host.calls.filter((c) => c === 'hideContainer').length;
  const hidesBefore = hides();
  document.querySelector('header button[title="닫기"]')
    .dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  check('closing asks first', /미반영 변경/.test(document.querySelector('.modalback')?.textContent || ''),
        document.querySelector('.modalback')?.textContent?.slice(0, 120));
  check('the container did not hide', hides() === hidesBefore);
  clickButton(document.querySelector('.modalbox'), '계속 편집');
  await settle(300);
  check('staying closes the prompt and keeps the panel', !document.querySelector('.modalback'));

  // §1-76: moving around no longer asks - the chat stays dirty, and the
  // title-row 반영 names it and writes it from any tab.
  document.getElementById('tab-chats')
    .dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  check('returning to the picker no longer asks', !document.querySelector('.modalback'));
  check('and lands on the picker', document.getElementById('tab-chats')?.classList.contains('active'));
  await enterBot(document);
  await settle(900);
  check('봇 편집 with a dirty chat does not ask either', !document.querySelector('.modalback'));
  check('and the bot tabs open', document.getElementById('tab-meta')?.classList.contains('active'));

  await settle(1200);
  const applyChip = document.querySelector('header .commitchip.apply');
  check('the title-row 반영 lights up for the dirty chat',
        !!applyChip && applyChip.classList.contains('hot') && Number(applyChip.querySelector('.commitn')?.textContent) > 0,
        applyChip?.outerHTML?.slice(0, 200));
  applyChip?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  check('its popover names the chat to write', /챗 — 변경 \d+건/.test(document.querySelector('.commitpop')?.textContent || ''),
        (document.querySelector('.commitpop')?.textContent || '(no popover)').slice(0, 160));
  clickButton(document.querySelector('.commitpop'), '모두 반영');
  await settle(2500);
  check('모두 반영 wrote the chat to the host from the bot screen',
        host.liveChar.chats[0].message.some((m) => m.data.includes('페데리꼬')));
  check('and says what it wrote', /반영하고 저장을 확인했습니다/.test(document.querySelector('.commitpop')?.textContent || ''),
        (document.querySelector('.commitpop')?.textContent || '').slice(0, 200));
  await settle(1200);
  check('the 반영 chip goes quiet afterwards', !document.querySelector('header .commitchip.apply')?.classList.contains('hot'));
  check('and the bot screen is still where the user is', document.getElementById('tab-meta')?.classList.contains('active'));
  pressEscape(document);
  await settle(200);
  const approveChip = document.querySelector('header .commitchip.approve');
  check('the title-row 승인 sits next to it', !!approveChip && approveChip.nextElementSibling === applyChip);
  approveChip?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  check('승인 opens from the bot screen and reads both queues',
        /승인을 기다리는 제안이 없습니다|승인 대기 \d+건/.test(document.querySelector('.pendingpop')?.textContent || ''),
        (document.querySelector('.pendingpop')?.textContent || '(no popover)').slice(0, 160));
  pressEscape(document);
  await settle(200);

  // Back to the picker for the chat row below.
  document.getElementById('tab-chats')
    .dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);

  // Leave the suite where the next scenario expects it: in the editor.
  await openLanding(document, 'chat');
  (document.querySelector('.chatitem.current') || document.querySelector('.chatlist .chatitem'))
    .dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  check('back in the editor for the next test',
        document.getElementById('tab-editor')?.classList.contains('active'));
}

console.log('\ntest_version_list_shows_saves_and_folds_backups');
{
  // The version list is what the user saved by name; what the code saved for
  // itself (반영 직전, reset 직전...) folds behind "자동 백업 N개 보기".
  // By this point the suite has pressed 반영 and 버리기 several times, so
  // automatic backups exist.
  // linkedom has no input.select(); the popover calls it on focus.
  if (window.HTMLInputElement && !window.HTMLInputElement.prototype.select) {
    window.HTMLInputElement.prototype.select = function () {};
  }
  clickTool(document, 'snapshot');
  await settle(300);
  const nameInput = document.querySelector('.popover input');
  check('the snapshot popover asks for a name', !!nameInput);
  nameInput.value = '연습 저장';
  clickButton(document.querySelector('.popover'), '저장');
  await settle(900);

  clickTool(document, 'versions');
  await settle(600);
  const pop = () => document.querySelector('.popover');
  check('the saved snapshot is listed by its name', /연습 저장/.test(pop()?.textContent || ''));
  check('no automatic label is in the default list',
        !/반영 직전|reset 직전/.test(pop()?.textContent || ''),
        pop()?.textContent?.slice(0, 200));
  const toggle = [...pop().querySelectorAll('button')]
    .find((b) => /자동 백업 \d+개 보기/.test(b.textContent || ''));
  check('the backups fold behind one line', !!toggle);
  toggle.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('unfolding shows the automatic labels', /반영 직전|reset 직전/.test(pop()?.textContent || ''));
  check('and warns that a backup can be behind RisuAI',
        /과거일 수 있습니다/.test(pop()?.textContent || ''));
  check('the cleanup row counts the saved ones only',
        /저장한 스냅샷 \d+개/.test(pop()?.textContent || ''));
  clickTool(document, 'versions');  // close the popover
  await settle(200);
}

console.log('\ntest_truncate_with_preview');
{
  check('cut tool activates', clickTool(document, 'cut'));
  await settle(300);
  const from = optionInput(document, '시작 턴');
  const to = optionInput(document, '끝 턴');
  check('cut inputs present', !!from && !!to);
  from.value = '0';
  to.value = '2';
  clickButton(document, '미리보기');
  await settle(500);
  check('doomed turns are marked in the list',
        document.querySelectorAll('.turn.doomed').length > 0,
        String(document.querySelectorAll('.turn.doomed').length));
  check('nothing deleted by a preview', host.liveChar.chats[0].message.length === 10,
        String(host.liveChar.chats[0].message.length));

  // Destructive controls are two-click by design; one click only arms them.
  clickButton(document, '적용');
  await settle(200);
  check('first click only arms', host.liveChar.chats[0].message.length === 10);
  clickButton(document, '정말 삭제할까요?');
  await settle(1000);

  clickTool(document, 'apply');
  await settle(300);
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1200);
  check('structural write shortened the host chat',
        host.liveChar.chats[0].message.length === 7,
        String(host.liveChar.chats[0].message.length));
}

console.log('\ntest_workspace_files');
{
  // Seed the kind of thing the agent leaves behind, in the global space:
  // deliverables in the bot's project out/ (§1-33) and a script in its
  // internal hina/ area. Written straight to disk - the agent's write tool
  // is the only writer.
  const hinaDir = join(backend.data, 'space', 'hina', '스모크');
  const outDir = join(backend.data, 'space', 'projects', 'Parma Knights', 'out');
  mkdirSync(join(hinaDir, 'scratch'), { recursive: true });
  mkdirSync(join(hinaDir, 'scripts'), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'draft-summary.md'), '# 초안' + String.fromCharCode(10) + '본문');
  writeFileSync(join(outDir, 'numbers.txt'), '1 2 3');
  writeFileSync(join(hinaDir, 'scripts', 'helper.py'), 'print(1)');

  // No pinned download card in the agent panel any more - a file shows up as
  // one line in the log, and the files tab is where files are listed.
  check('the agent panel has no pinned output card',
        !/만들어진 파일/.test(document.querySelector('.agentpanel')?.textContent || ''));

  clickById(document, 'tab-files');
  await settle(1100);
  check('the file view has its own three panes', !!document.querySelector('.panel.active .split'));
  check('the left pane is a folder tree', !!document.querySelector('.panel.active .tree.filetree'));
  check('workspace offers 임시파일 정리 (§1-62: one cleanup verb)', document.querySelector('.panel.active .tree.filetree')?.textContent.includes('임시파일 정리'));
  check('the agent came along', !!document.querySelector('.panel.active .agentpanel'));

  const tree = document.querySelector('.panel.active .tree');
  check('upload is offered', !!findByTitle(tree, '올리기'));
  check('a whole folder can be uploaded', !!findByTitle(tree, '폴더 올리기'));
  check('the per-bot 이 봇 정리 and the quarantine button are gone (§1-62)',
        !findButton(tree, '이 봇 정리') && !findButton(tree, 'AI temp/숨김 정리') && !!findButton(tree, '임시파일 정리'));

  // The space's three areas are the tree roots; the machine area (.hina)
  // stays behind the toggle.
  const branches = () => [...document.querySelectorAll('.panel.active .tree .treebranch')];
  check('the user areas are the tree roots',
        /스튜디오/.test(tree?.textContent || '') && /프로젝트/.test(tree?.textContent || ''),
        (tree?.textContent || '').slice(0, 200));
  // The agent's hina/ is internal now (§1-33): behind the 숨김 toggle.
  check('the AI internal area is hidden by default', !/AI 내부/.test(tree?.textContent || ''),
        (tree?.textContent || '').slice(0, 200));
  check('the per-bot filter is offered (default on: the button offers 전체 보기)', !!findButton(tree, '전체 보기') || !!findButton(tree, '이 봇만'));
  check('the machine area is hidden by default',
        !branches().some((b) => (b.title || '').startsWith('.hina') || /^📁?내부/.test(b.textContent || '')),
        (tree?.textContent || '').slice(0, 200));
  check('and the toggle says how many are hidden',
        /숨김 파일 표시 [(]\d+[)]/.test(tree?.textContent || ''),
        (tree?.textContent || '').slice(-120));
  // Deliverables live in the bot's project folder: projects/<봇>/out. The
  // old 임시 문서 virtual folder is gone with hina/ hidden.
  check('no virtual 임시 문서 folder any more', !/임시 문서/.test(tree?.textContent || ''),
        (tree?.textContent || '').slice(0, 300));
  const botBranch = branches().find((b) => (b.title || '') === 'projects/Parma Knights');
  check("the bot's project folder is in the tree", !!botBranch, (tree?.textContent || '').slice(0, 300));
  botBranch?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);
  const centre = () => document.querySelector('.panel.active .left');
  const outRow = [...document.querySelectorAll('.panel.active .filelist .frow:not(.head)')]
    .find((r) => /out/.test(r.textContent || ''));
  check('and lists its out/ folder', !!outRow, (centre()?.textContent || '').slice(0, 300));
  outRow?.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
  await settle(300);
  check('the centre lists the deliverables',
        /draft-summary\.md/.test(centre()?.textContent || '') && /numbers\.txt/.test(centre()?.textContent || ''),
        (centre()?.textContent || '').slice(0, 300));
  check('the script stays out of it', !/helper\.py/.test(centre()?.textContent || ''));
  const navigation = () => document.querySelector('.panel.active .folder-navigation');
  check('central panel offers folder creation and upload', !!findButton(navigation(), '새 폴더') && !!findButton(navigation(), '파일 업로드'));
  clickButton(navigation(), '상위 폴더');
  await settle(200);
  check('up navigates to the actual parent folder', document.querySelector('.panel.active .filecrumb')?.textContent === 'projects/Parma Knights/');
  const backToOut = [...document.querySelectorAll('.panel.active .filelist .frow:not(.head)')].find(r => /out/.test(r.textContent || ''));
  backToOut?.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
  await settle(200);
  check('rows carry a checkbox for multi-select',
        document.querySelectorAll('.panel.active .filelist .frow input[type=checkbox]').length >= 2);
  check('the files tab button carries a badge slot', !!document.querySelector('#tab-files .tabbadge'));

  // Open one surfaced document: the preview is the same middle pane.
  const rows = [...document.querySelectorAll('.panel.active .filelist .frow:not(.head)')];
  rows[0]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('a row can be selected', !!document.querySelector('.panel.active .filelist .frow.sel'));
  const dlBtn = findButton(document.querySelector('.panel.active .filebar'), '내려받기');
  check('and can be downloaded', !!dlBtn && !dlBtn.disabled);

  // 삭제 is an icon with the shared two-step confirm: first click arms (the
  // icon becomes the red confirm text), the second fires. Arm and let it
  // lapse rather than deleting the fixture.
  const delBar = [...document.querySelectorAll('.panel.active .filebar button')]
    .find((b) => /^삭제/.test(b.getAttribute('title') || ''));
  check('the delete button is on the bar (icon + title)', !!delBar && !delBar.disabled);
  delBar?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  check('the first click arms it, not deletes', /정말/.test(delBar?.textContent || ''),
        delBar?.textContent);
  // Escape clears the selection (and the redraw disarms the button).
  const esc = new window.Event('keydown', { bubbles: true });
  esc.key = 'Escape';
  document.querySelector('.panel.active .filelist')?.dispatchEvent(esc);
  await settle(150);

  // The folder filter is a fold-out icon on the filebar now (item 14) - the
  // input is in the DOM whether or not it is unfolded.
  const fileSearch = document.querySelector('.panel.active .filebar .fsearch input');
  check('the files tab has a fold-out filter on the filebar', !!fileSearch);
  if (fileSearch) {
    fileSearch.value = 'draft';
    fileSearch.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle(200);
    check('filtering narrows the folder listing',
          document.querySelectorAll('.panel.active .filelist .frow:not(.head)').length === 1,
          String(document.querySelectorAll('.panel.active .filelist .frow:not(.head)').length));
    fileSearch.value = '';
    fileSearch.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle(200);
  }
  const rows2 = [...document.querySelectorAll('.panel.active .filelist .frow:not(.head)')];
  rows2[0]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(150);

  // The markdown preview renders (not a <pre>), and can open as the card.
  rows2[0]?.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
  await settle(900);
  check('a markdown preview renders as markdown',
        !!document.querySelector('.panel.active .filepreview .md-h, .panel.active .filepreview .md-p'),
        (document.querySelector('.panel.active .left')?.textContent || '').slice(0, 120));
  clickButton(document.querySelector('.panel.active .left'), '카드로 크게 보기');
  await settle(700);
  const av = document.querySelector('.modalback .artifactview');
  check('카드로 크게 보기 opens the artifact modal', !!av);
  check('the viewer names the file', /draft-summary\.md/.test(av?.textContent || ''),
        (av?.textContent || '').slice(0, 120));
  // The viewer follows the active tab's centre.
  clickById(document, 'tab-lore');
  await settle(700);
  check('the artifact modal stays over a tab switch',
        !!document.querySelector('.modalback .artifactview'));
  document.querySelector('.modalback .modalhead .iconbtn')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('닫기 removes the viewer', !document.querySelector('.artifactview'));
  clickById(document, 'tab-files');
  await settle(500);
  clickButton(document.querySelector('.panel.active .left'), '목록으로');
  await settle(200);
  rows[0]?.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
  await settle(900);
  check('double-click opens the file in the middle pane',
        !!document.querySelector('.panel.active .left .filepreview'));
  clickButton(document.querySelector('.panel.active .left'), '목록으로');
  await settle(200);
  check('and the list comes back', !!document.querySelector('.panel.active .filelist'));

  clickButton(tree, '숨김 파일 표시');
  await settle(900);
  check('revealing shows the machine area',
        branches().some((b) => /내부/.test(b.textContent || '')),
        (document.querySelector('.panel.active .tree')?.textContent || '').slice(0, 200));
  clickButton(document.querySelector('.panel.active .tree'), '숨김 파일 표시 중');
  await settle(600);

  // Tree context menu + Ctrl multi-select (usability items 14-15).
  const projRow = branches().find((b) => /프로젝트/.test(b.textContent || ''));
  projRow?.dispatchEvent(new window.Event('contextmenu', { bubbles: true, cancelable: true }));
  await settle(200);
  check('right-click on a tree folder opens the folder verbs',
        !!document.querySelector('.ctxmenu') && /붙여넣기/.test(document.querySelector('.ctxmenu')?.textContent || ''),
        document.querySelector('.ctxmenu')?.textContent || 'no menu');
  pressEscape(document);
  await settle(200);
  const stuRow = branches().find((b) => /스튜디오/.test(b.textContent || ''));
  const ctrlClick = new window.Event('click', { bubbles: true });
  ctrlClick.ctrlKey = true;
  stuRow?.dispatchEvent(ctrlClick);
  await settle(200);
  check('Ctrl-click multi-selects tree folders',
        document.querySelectorAll('.panel.active .tree .treebranch.on').length >= 2,
        String(document.querySelectorAll('.panel.active .tree .treebranch.on').length));
  branches().find((b) => /프로젝트/.test(b.textContent || ''))
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);

  // The frozen originals moved out of this tab: the SYSTEM view is read-only
  // at the route itself, whatever any UI does.
  const auth2 = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  const ws2 = await (await fetch(backend.url + '/workspace', { headers: auth2 })).json();
  const ck2 = ws2.workspaces?.[0]?.charKey || '';
  const rd = await fetch(backend.url + '/files/delete', {
    method: 'POST', headers: auth2,
    body: JSON.stringify({ system: 1, charKey: ck2, path: 'original/whatever.md' }),
  });
  check('the SYSTEM view refuses deletes at the route', rd.status === 403, String(rd.status));
}

console.log('\ntest_lore_view');
{
  clickById(document, 'tab-lore');
  await settle(1000);
  check('the lorebook view has three panes', !!document.querySelector('.panel.active .split'));
  // Only the chat's own lore. The fixture character has a globalLore entry, so
  // this also proves the bot's lorebook is not being shown here.
  const loreTree = () => document.querySelector('.panel.active .tree')?.textContent || '';
  // Checked on the scope headers, not the whole column: the empty state
  // explains where bot-level lore went, and that sentence names it.
  check('the bot lorebook is not shown here',
        ![...document.querySelectorAll('.panel.active .treescope')]
          .some((h) => /봇 전체/.test(h.textContent || '')),
        [...document.querySelectorAll('.panel.active .treescope')]
          .map((h) => h.textContent).join(','));
  check('and it says where bot-level editing went',
        /봇 로어북/.test(loreTree()), loreTree().slice(0, 200));

  clickButton(document.querySelector('.panel.active .tree'), '새 항목');
  await settle(1100);
  check('a new entry opens for editing',
        !!document.querySelector('.panel.active .left textarea'));
  const centre = document.querySelector('.panel.active .left');
  check('it is scoped to this chat, not the whole bot',
        /이 챗의 로어북/.test(centre?.textContent || ''), centre?.textContent?.slice(0, 120));
  const inputs = [...centre.querySelectorAll('input')];
  inputs[0].value = '스모크 항목';
  centre.querySelector('textarea').value = '# 제목' + String.fromCharCode(10) + '본문입니다.';
  // The editor carries a folder select for 폴더 간 이동 (no preview pane -
  // removed by user decision 2026-08-24).
  check('a folder select is offered', !!centre.querySelector('select'));
  clickButton(centre, '저장');
  await settle(1100);
  check('the entry is listed by name',
        /스모크 항목/.test(document.querySelector('.panel.active .tree')?.textContent || ''),
        (document.querySelector('.panel.active .tree')?.textContent || '').slice(0, 200));
  // One entry, not two: the character's globalLore must not have joined it.
  check('only the chat entry is listed',
        document.querySelectorAll('.panel.active .tree button.treefile').length === 1,
        String(document.querySelectorAll('.panel.active .tree button.treefile').length));
  check('and marked as edited',
        /수정|추가/.test(document.querySelector('.panel.active .tree')?.textContent || ''));
  check('it does not claim another tab does the writing',
        !/챗 에딧 탭/.test(document.querySelector('.panel.active')?.textContent || ''));

  // The chat bar is on this tab as well, and it counts the lorebook.
  await settle(400);
  check('the chat bar is on the lorebook tab', !!document.querySelector('.toolslot .chatbar')
        && document.querySelector('.toolslot .chatbar')?.style.display !== 'none');
  check('it counts the new entry',
        /로어북 \+1/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);

  // And 반영 from here writes the lorebook into the live chat - the path that
  // did not exist before: entries were saved to a table nothing wrote back.
  const msgsBefore = JSON.stringify(host.liveChar.chats[0].message);
  clickTool(document, 'apply');
  await settle(300);
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1200);
  const lore = host.liveChar.chats[0].localLore || [];
  check('the lorebook entry reached the host', lore.some((e) => e.comment === '스모크 항목'),
        JSON.stringify(lore).slice(0, 200));
  check('the transcript was not disturbed by it',
        JSON.stringify(host.liveChar.chats[0].message) === msgsBefore);
  await settle(600);
  check('the entry is original after the write',
        !/수정|추가/.test(document.querySelector('.panel.active .tree')?.textContent || ''),
        (document.querySelector('.panel.active .tree')?.textContent || '').slice(0, 200));
}

console.log('\ntest_lore_folders');
{
  // §1-61: a folder is an entry with mode 'folder'. The tree can make one,
  // shows it even while empty, opens it as a folder (name + id, no body),
  // and an ordinary entry can be turned into one.
  clickById(document, 'tab-lore');
  await settle(600);
  const tree = () => document.querySelector('.panel.active .tree');
  check('the tree offers a new folder', !!findButton(tree(), '새 폴더'));
  clickButton(tree(), '새 폴더');
  await settle(1100);
  const pane = document.querySelector('.panel.active .left');
  check('a folder opens as a folder, not an entry',
        /폴더 id \(key\): folder-/.test(pane?.textContent || '') && !pane?.querySelector('textarea'),
        (pane?.textContent || '').slice(0, 160));
  check('an empty folder still has a row in the tree',
        /새 폴더/.test(tree()?.textContent || '') && !!tree()?.querySelector('.folderrow .folderedit'),
        (tree()?.textContent || '').slice(0, 200));
  const folderInput = pane.querySelector('input');
  folderInput.value = '스모크 폴더';
  clickButton(pane, '저장');
  await settle(1100);
  check('the folder is renamed in the tree', /스모크 폴더/.test(tree()?.textContent || ''));
  check('and the folder editor stays a folder editor after the save',
        /폴더 id \(key\): folder-/.test(document.querySelector('.panel.active .left')?.textContent || ''));
  // The ordinary entry from the previous test can become a folder too.
  const entryBtn = [...tree().querySelectorAll('button.treefile')].find((b) => /스모크 항목/.test(b.textContent || ''));
  check('the ordinary entry is still listed', !!entryBtn);
  if (entryBtn) {
    entryBtn.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(600);
    const editor = document.querySelector('.panel.active .left');
    check('an entry offers 폴더로 전환', !!findButton(editor, '폴더로 전환'));
    clickButton(editor, '폴더로 전환');
    await settle(1100);
    const after = document.querySelector('.panel.active .left');
    check('it reopens as a folder with its own id',
          /폴더 id \(key\): folder-/.test(after?.textContent || '') && !after?.querySelector('textarea'),
          (after?.textContent || '').slice(0, 160));
    // and back, so the next tests see the entry they expect
    clickButton(after, '일반 항목으로');
    await settle(1100);
    const back = document.querySelector('.panel.active .left');
    check('and back to an entry', !!back?.querySelector('textarea') && !!findButton(back, '폴더로 전환'));
  }
}

console.log('\ntest_memory_view');
{
  clickById(document, 'tab-memory');
  await settle(1100);
  check('the memory view has three panes', !!document.querySelector('.panel.active .split'));
  check('it has its own tool row', !!document.querySelector('.tabslot .toolrow'));
  check('it has no 반영 of its own', !findButton(document.querySelector('.tabslot'), '반영'));
  check('the chat bar offers 반영 here too', !!document.querySelector('.chatbar .tool[data-tool="apply"]'));

  // The fixture chat carries a hypaV3 summary, so it must have been taken
  // apart into rows rather than left as a JSON blob.
  const tree = document.querySelector('.panel.active .tree');
  check('the summary was ingested as an entry',
        /HypaV3/.test(tree?.textContent || ''), (tree?.textContent || '').slice(0, 200));

  const entry = tree?.querySelector('button.treefile');
  check('an entry can be opened', !!entry);
  entry?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(700);
  const centre = document.querySelector('.panel.active .left');
  check('its text is editable', !!centre?.querySelector('textarea'));
  check('it explains why this matters',
        /이후 답변이 계속 그 위에 쌓입니다/.test(centre?.textContent || ''));

  const box = centre.querySelector('textarea');
  box.value = '고친 요약입니다.';
  clickButton(centre, '저장');
  await settle(1100);
  check('the edit is marked in the list',
        /수정/.test(document.querySelector('.panel.active .tree')?.textContent || ''),
        (document.querySelector('.panel.active .tree')?.textContent || '').slice(0, 200));
  check('and the original is kept for comparison',
        /원본/.test(document.querySelector('.panel.active .left')?.textContent || ''));

  await settle(400);
  check('the chat bar counts the memory edit',
        /장기기억 1/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);

  // Writing back must touch only the memory fields, never the transcript.
  const before = host.liveChar.chats[0].message.length;
  clickTool(document, 'apply');
  await settle(300);
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1400);
  check('the transcript is untouched by a memory write',
        host.liveChar.chats[0].message.length === before, String(before));
  check('the summary reached the host',
        JSON.stringify(host.liveChar.chats[0].hypaV3Data || {}).includes('고친 요약'),
        JSON.stringify(host.liveChar.chats[0].hypaV3Data || {}).slice(0, 200));
}

console.log('\ntest_chat_variables_view');
{
  clickById(document, 'tab-vars');
  await settle(1100);
  check('the variables view exists', !!document.querySelector('.panel.active .vartable'),
        (document.querySelector('.panel.active')?.textContent || '').slice(0, 200));
  check('the chat bar is on it', document.querySelector('.toolslot .chatbar')?.style.display !== 'none');
  const rows = [...document.querySelectorAll('.panel.active .varrow')];
  check('each fixture variable is a row', rows.length === 4, String(rows.length));
  // The kit installs a search box on the menu line, even for a short list.
  const varSearch = document.querySelector('.tabslot .searchbox input');
  check('the variables view has a filter box on the menu line', !!varSearch);
  varSearch.value = '$affection';
  varSearch.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(200);
  check('filtering narrows the rows',
        document.querySelectorAll('.panel.active .varrow').length === 1,
        String(document.querySelectorAll('.panel.active .varrow').length));
  varSearch.value = '';
  varSearch.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(200);
  const aff = rows.find((r) => /\$affection/.test(r.textContent || ''));
  check('a $ key is listed with its type', !!aff && /숫자/.test(aff.textContent || ''), aff?.textContent);
  const input = aff?.querySelector('input');
  input.value = '9';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  clickButton(aff, '저장');
  await settle(1100);
  const aff2 = [...document.querySelectorAll('.panel.active .varrow')].find((r) => /\$affection/.test(r.textContent || ''));
  check('the edit is marked', /수정/.test(aff2?.textContent || ''), aff2?.textContent);
  await settle(400);
  check('the chat bar counts it as a variable, not a memory',
        /챗 변수 1/.test(document.querySelector('.chatbar .changesum')?.textContent || '')
        && !/장기기억/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);

  clickTool(document, 'apply');
  await settle(300);
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1400);
  const st = host.liveChar.chats[0].scriptstate || {};
  check('the variable reached the host as a number', st['$affection'] === 9, JSON.stringify(st));
  check('the other variables kept their types', st['$met'] === true && Array.isArray(st.tags), JSON.stringify(st));

  clickById(document, 'tab-memory');
  await settle(900);
  check('the memory tab does not list variables',
        !/\$affection/.test(document.querySelector('.panel.active .tree')?.textContent || ''));
}

console.log('\ntest_bot_tabs');
{
  // One picker, two modes: 봇 편집 on the picker swaps the bar's middle to
  // the bot tabs and lands on 메타.
  await enterBot(document);
  await settle(900);
  check('봇 편집 swaps to bot mode', document.getElementById('tab-meta')?.style.display !== 'none'
        && document.getElementById('tab-editor')?.style.display === 'none');
  check('and lands on 메타', document.getElementById('tab-meta')?.classList.contains('active'));
  check('the bot bar shows on bot tabs',
        document.querySelector('.toolslot .botbar')?.style.display !== 'none');
  // The asset importer finished earlier (test_asset_sync), so the gate on
  // 반영 is open: the apply verb is not dimmed and its title is the plain one.
  const applyTool = document.querySelector('.botbar .tool[data-tool="card-apply"]');
  check('the asset gate is open after the sync', !!applyTool && !applyTool.classList.contains('dimmed'),
        applyTool?.title);
  check('and the chat bar does not',
        document.querySelector('.toolslot .chatbar')?.style.display === 'none');
  const tree = () => document.querySelector('.panel.active .tree');
  check('card fields listed as rows', /설명 \(desc\)/.test(tree()?.textContent || '')
        && /대체 인사말 #1/.test(tree()?.textContent || ''), tree()?.textContent?.slice(0, 200));
  check('retired fields are gone', !/시나리오|성격/.test(tree()?.textContent || ''));
  check('§1-66 rows shown', /시스템 프롬프트/.test(tree()?.textContent || '') && /로어북 설정/.test(tree()?.textContent || '')
        && /저수준 접근/.test(tree()?.textContent || ''), tree()?.textContent?.slice(0, 300));
  check('greetings sit under the first message', (() => {
    const labels = [...tree()?.querySelectorAll('.treefile') ?? []].map((b) => b.textContent || '');
    const fm = labels.findIndex((t) => /퍼스트 메시지/.test(t));
    return fm >= 0 && /대체 인사말 #1/.test(labels[fm + 1] || '');
  })(), [...tree()?.querySelectorAll('.treefile') ?? []].map((b) => b.textContent).join(','));

  clickButton(tree(), '설명 (desc)');
  await settle(400);
  const centre = document.querySelector('.panel.active .left');
  const box = centre?.querySelector('textarea');
  check('the field opens for editing', !!box && box.value === '설명', box?.value);
  box.value = '스모크가 고친 설명';
  clickButton(centre, '저장');
  await settle(1100);
  check('the row wears a 수정 badge',
        /수정/.test([...tree().querySelectorAll('.treerow')]
          .find((r) => /설명 \(desc\)/.test(r.textContent || ''))?.textContent || ''));
  check('the bot bar counts the change',
        /메타 1/.test(document.querySelector('.botbar .changesum')?.textContent || ''),
        document.querySelector('.botbar .changesum')?.textContent);
  // The reopened field says what changed, not just that it did: a folded
  // diff card, and the box can be taken full-screen.
  {
    const c2 = document.querySelector('.panel.active .left');
    check('the editor offers 집중 편집', !!findButton(c2, '집중 편집'));
    const diffBtn = findButton(c2, '변경 내용 보기');
    check('an edited field offers its diff', !!diffBtn, c2?.textContent?.slice(0, 200));
    diffBtn?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(100);
    check('the diff marks the removed and the added line',
          !!c2?.querySelector('.diffview .diffline.del') && !!c2?.querySelector('.diffview .diffline.ins'),
          c2?.querySelector('.diffview')?.textContent?.slice(0, 120));
    clickButton(c2, '집중 편집');
    await settle(100);
    const big = document.querySelector('.modalbox.focusmodal textarea');
    check('집중 편집 opens the box full-screen with the same text', !!big && big.value === '스모크가 고친 설명', big?.value);
    pressEscape(document);
    await settle(100);
    check('and closes without a trace', !document.querySelector('.modalbox.focusmodal'));
  }

  // 에셋: the store's manifest, grouped by field, with the sync state per row.
  clickById(document, 'tab-assets');
  await settle(900);
  check('the assets tab is a bot tab', document.getElementById('tab-assets')?.style.display !== 'none'
        && document.getElementById('tab-assets')?.classList.contains('active'));
  // A grid of thumbnails with the name under each; the portrait is a cell too.
  const grid = () => document.querySelector('.panel.active .assetgrid');
  check('assets are a grid', !!grid() && grid().querySelectorAll('.assetcell').length === 1,
        String(grid()?.querySelectorAll('.assetcell').length));
  check('the portrait cell carries its name and a thumbnail attempt',
        /프로필/.test(grid()?.querySelector('.assetname')?.textContent || '')
        && !!grid()?.querySelector('.assetpic img, .assetpic .assettype'));
  check('the side column totals the assets', /에셋 1개/.test(document.querySelector('.panel.active .tree')?.textContent || ''),
        document.querySelector('.panel.active .tree')?.textContent?.slice(0, 120));
  check('the find box sits on the menu line', !!document.querySelector('.tabslot .searchbox input'));
  check('the sync badge sits at the end of the tab row', /에셋 1\/1/.test(document.querySelector('.tabs .syncbadge')?.textContent || ''),
        document.querySelector('.tabs .syncbadge')?.textContent);
  check('bulk tools are offered once the sync is done', !!findButton(document.querySelector('.panel.active .tree'), '확장자 일괄 제거'));
  // charx lives on the bot bar, next to 반영, and is open because the sync finished.
  const charxTool = document.querySelector('.botbar .tool[data-tool="card-charx"]');
  check('charx is a bot bar verb', !!charxTool && !charxTool.classList.contains('dimmed'), charxTool?.title);
  check('it opens a popover', clickTool(document, 'card-charx'));
  await settle(300);
  clickButton(document.querySelector('.popover'), 'charx 만들기');
  // The build zips on the backend; wait for the shell notice rather than a fixed pause.
  for (let i = 0; i < 40 && !/out\//.test(document.querySelector('.shellnotice')?.textContent || ''); i++) await settle(250);
  check('charx built with the portrait in it', /에셋 1개/.test(document.querySelector('.shellnotice')?.textContent || '')
        && /out\//.test(document.querySelector('.shellnotice')?.textContent || ''),
        'notice=' + JSON.stringify(document.querySelector('.shellnotice')?.textContent) + ' popover=' + JSON.stringify(document.querySelector('.popover')?.textContent?.slice(0, 200)));
  pressEscape(document);
  await settle(200);
  clickById(document, 'tab-files');
  await settle(900);
  // The tree holds folders; the file is in the centre once 결과물 is picked.
  const outBranch = [...document.querySelectorAll('.panel.active .tree .treebranch')]
    .find((b) => /^projects\/[^/]+\/out$/.test(b.title || ''));
  check("the bot's out/ is a folder in the tree", !!outBranch, document.querySelector('.panel.active .tree')?.textContent?.slice(0, 200));
  outBranch?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);
  const charxRow = [...document.querySelectorAll('.panel.active .filelist .frow:not(.head)')].find((r) => /\.charx/.test(r.textContent || ''));
  check('the charx shows up under out/', !!charxRow, document.querySelector('.panel.active .left')?.textContent?.slice(0, 200));
  charxRow?.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
  await settle(500);
  check('a binary file offers 내 PC에 저장', !!findButton(document.querySelector('.panel.active'), '내 PC에 저장'));
  clickById(document, 'tab-meta');
  await settle(400);

  // Regex: the whole-entry write must keep fields the schema never modelled.
  clickById(document, 'tab-regex');
  await settle(900);
  clickButton(document.querySelector('.panel.active .tree'), '1. 치환');
  await settle(400);
  const rc = document.querySelector('.panel.active .left');
  const outBox = [...(rc?.querySelectorAll('textarea') ?? [])][1];
  check('the regex opens with its out text', outBox?.value === 'bar', outBox?.value);
  outBox.value = 'baz';
  clickButton(rc, '저장');
  await settle(1100);
  check('the bot bar counts regex too',
        /Regex ~1/.test(document.querySelector('.botbar .changesum')?.textContent || ''),
        document.querySelector('.botbar .changesum')?.textContent);
  check('the background pair is listed here',
        /백그라운드 HTML/.test(document.querySelector('.panel.active .tree')?.textContent || ''));
  check('reorder lives in the list, not the editor',
        !!document.querySelector('.panel.active .tree .movebtn') && !findButton(rc, '↑ 위로'));

  // Trigger: RisuAI's three modes. The card is in Lua mode, so the editor is
  // ONE text box with the code - no list, no event type, never JSON.
  clickById(document, 'tab-trigger');
  await settle(900);
  const tc = document.querySelector('.panel.active .left');
  const modes = document.querySelector('.panel.active .tree');
  check('mode switch shows V2 and Lua like RisuAI', !!findButton(modes, 'V2') && !!findButton(modes, 'Lua')
        && modes?.querySelector('.modebtn.on')?.textContent === 'Lua', modes?.textContent?.slice(0, 120));
  const codeBox = tc?.querySelector('textarea');
  check('the Lua script opens as one code box', codeBox?.value === 'local n = 1\nprint(n)',
        JSON.stringify(codeBox?.value));
  check('with no per-trigger event selector', !tc?.querySelector('select') && !/실행 시점/.test(tc?.textContent || ''));
  codeBox.value = 'local n = 2\nprint(n)';
  clickButton(tc, '저장');
  await settle(1100);
  check('the bot bar counts the trigger',
        /트리거 ~1/.test(document.querySelector('.botbar .changesum')?.textContent || ''),
        document.querySelector('.botbar .changesum')?.textContent);
}

console.log('\ntest_card_write_back');
{
  const chatsBefore = JSON.stringify(host.liveChar.chats);
  check('반영 opens from the bot bar', clickTool(document, 'card-apply'));
  await settle(300);
  check('the popover names what will be written',
        /메타 1/.test(document.querySelector('.popover')?.textContent || ''),
        document.querySelector('.popover')?.textContent?.slice(0, 160));
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1500);
  check('setCharacterToIndex was called', host.calls.includes('setCharacterToIndex'));
  check('the field landed in the host', host.liveChar.desc === '스모크가 고친 설명',
        host.liveChar.desc);
  check('the regex landed whole', host.liveChar.customscript?.[0]?.out === 'baz',
        JSON.stringify(host.liveChar.customscript ?? []));
  check('with its unmodelled field intact', host.liveChar.customscript?.[0]?.forkExtra === 7);
  check('the trigger code landed', host.liveChar.triggerscript?.[0]?.effect?.[0]?.code === 'local n = 2\nprint(n)',
        JSON.stringify(host.liveChar.triggerscript?.[0]?.effect ?? []));
  check('with lowLevelAccess intact', host.liveChar.triggerscript?.[0]?.lowLevelAccess === true);
  check('a card write never touches the chats',
        JSON.stringify(host.liveChar.chats) === chatsBefore);
  await settle(600);
  check('the bot bar is back to 변경 없음',
        /변경 없음/.test(document.querySelector('.botbar .changesum')?.textContent || ''),
        document.querySelector('.botbar .changesum')?.textContent);
}

console.log('\ntest_no_save_as_new_bot');
{
  // §1-102 (user): 새 봇으로 저장 is gone - every clone was one more bot of the
  // same name in RisuAI and in Hina. 반영 writes this bot, nothing else.
  clickById(document, 'tab-meta');
  await settle(600);
  clickButton(document.querySelector('.panel.active .tree'), '설명 (desc)');
  await settle(400);
  // §1-31: in bot-edit mode the compose box asks about the 봇.
  check('the compose box asks about the 봇 in bot mode',
        /^봇에서/.test(document.querySelector('.agentinput')?.getAttribute('placeholder') || ''),
        document.querySelector('.agentinput')?.getAttribute('placeholder'));
  const c = document.querySelector('.panel.active .left');
  c.querySelector('textarea').value = '반영 전에 고친 설명';
  clickButton(c, '저장');
  await settle(1000);

  clickTool(document, 'card-apply');
  await settle(300);
  const pop = document.querySelector('.popover');
  check('the 반영 popover offers no 새 봇으로 저장 / clone',
        !!findButton(pop, 'RisuAI에 반영') && !findButton(pop, '새 봇으로 저장') && !findButton(pop, '복제 봇 생성')
        && !/새 봇으로 저장/.test(pop?.textContent || ''), pop?.textContent?.slice(0, 200));
  const writes = host.dbWrites.length;
  clickButton(pop, 'RisuAI에 반영');
  await settle(2000);
  check('the live bot got the pending edit', host.liveChar.desc === '반영 전에 고친 설명', host.liveChar.desc);
  check('no character was appended to RisuAI', host.dbWrites.length === writes, String(host.dbWrites.length));
  pressEscape(document);
  await settle(600);
  check('the bot bar is back to 변경 없음 (the edit became the baseline)',
        /변경 없음/.test(document.querySelector('.botbar .changesum')?.textContent || ''),
        document.querySelector('.botbar .changesum')?.textContent);
}

console.log('\ntest_settings_tab');
// Settings is opened from the header now, not from a tab.
{
  // Opening and closing settings changes nothing: the agent panel must not
  // re-fetch its conversation, nor anything the whole file list (it was a
  // 3 MB listing on a real space), and the cards skip the space walk.
  const orig = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts) => { seen.push(new URL(String(url)).pathname + new URL(String(url)).search); return orig(url, opts); };
  try {
    document.getElementById('open-settings')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(900);
    document.getElementById('open-settings')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(900);
  } finally { globalThis.fetch = orig; }
  check('settings open + close re-reads neither the conversation nor the file list',
        !seen.some((p) => p.startsWith('/session') || /^\/files(\?|$)/.test(p)), seen.join(' '));
  check('the settings cards ask for the light diagnostic',
        seen.some((p) => p === '/diag?space=0') && !seen.includes('/diag'), seen.filter((p) => p.startsWith('/diag')).join(' '));
}
document.getElementById('open-settings')
  ?.dispatchEvent(new window.Event('click', { bubbles: true }));
await settle(900);
check('the gear shows as pressed', document.getElementById('open-settings')?.classList.contains('on'));
check('settings is split into sub-tabs', document.querySelectorAll('.subtab').length === 7
      && [...document.querySelectorAll('.subtab')].some((t) => t.textContent === '저장공간 정리'),
      [...document.querySelectorAll('.subtab')].map((t) => t.textContent).join(','));
check('connection card present', !!findButton(document, '저장하고 연결'));
check('diagnostic present', !!findButton(document, '연결 진단'));

// The agent lives on its own sub-tab now.
[...document.querySelectorAll('.subtab')].find((t) => t.textContent === '에이전트')
  ?.dispatchEvent(new window.Event('click', { bubbles: true }));
await settle(500);
check('agent credential card present', !!findButton(document, '연결 테스트'));
{
  // The web search tool is one card right under the general agent, with a
  // three-way choice at the top that swaps the fields under it. The old
  // "search agent" preset card is gone.
  await settle(600);
  const card = document.getElementById('websearch-card');
  check('the web search tool card follows the general agent card',
        !!card && /일반 에이전트/.test(card.previousElementSibling?.querySelector('h2')?.textContent || ''));
  check('no search agent card remains', ![...document.querySelectorAll('h2')].some((h) => /검색 에이전트/.test(h.textContent || '')));
  const modeSel = card?.querySelector('select');
  const modes = [...(modeSel?.options || [])].map((o) => o.value);
  check('three search options, in order', modes.join(',') === 'native,gemini,provider', modes.join(','));
  // §1-42: the vision tool card sits right after the web-search card.
  const vcard = document.getElementById('vision-card');
  check('the vision tool card follows the web search card', !!vcard && card?.nextElementSibling === vcard);
  const vmodes = [...(vcard?.querySelector('select')?.options || [])].map((o) => o.value);
  check('three vision options, in order', vmodes.join(',') === 'native,helper,off', vmodes.join(','));
  check('the helper pane has an address field', !![...(vcard?.querySelectorAll('input') || [])].some((i) => /baseUrl|11434|openai/.test(i.placeholder || '')));
  check('the vision card offers a test with an image path', !![...(vcard?.querySelectorAll('input') || [])].some((i) => /이미지 경로/.test(i.placeholder || '')));
  // §1-47: 고급 설정 (공통) at the bottom of the 에이전트 pane, folded, with the six knobs and the simulation.
  await settle(600);
  const adv = document.getElementById('agent-advanced-card');
  check('memory settings live inside advanced settings', !!adv?.textContent.includes('AI 메모리 · 자동 컨텍스트 압축'));
  check('the 고급 설정 card exists and starts folded', !!adv && adv.classList.contains('folded'));
  check('five advanced fields with recommended placeholders', (adv?.querySelectorAll('.advfield input').length || 0) === 5
        && [...(adv?.querySelectorAll('.advfield input') || [])].every((i) => /권장/.test(i.placeholder)));
  check('the simulation names a per-request estimate', /요청 1회/.test(adv?.querySelector('.advsim')?.textContent || ''));
  adv?.querySelector('.foldhead')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  check('the heading unfolds it', !adv?.classList.contains('folded') || adv?.querySelector('.foldbody')?.style.display === '');
  // §1-142: 캐시 기록 moved out of 고급 설정 to the top of 정보 · 로그.
  check('the advanced card no longer holds 캐시 기록', !adv?.querySelector('.cachelog'));
  // linkedom's <select> has no settable .value: the stamped `selected`
  // attribute is what setSelected wrote and what selectedValue falls back to.
  const chosen = () => modeSel?.querySelector('option[selected]')?.value;
  const choose = (v) => {
    for (const o of modeSel.options) o.removeAttribute('selected');
    [...modeSel.options].find((o) => o.value === v)?.setAttribute('selected', '');
    modeSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  check('provider mode is the default and its pane is the visible one',
        chosen() === 'provider' && [...card.querySelectorAll('.wsmode')].filter((p) => p.style.display !== 'none').length === 1,
        String(chosen()));
  // Picking a mode swaps the pane.
  choose('gemini');
  const shown = [...card.querySelectorAll('.wsmode')].filter((p) => p.style.display !== 'none');
  check('choosing the Gemini helper shows its fields (model, key, instructions)',
        shown.length === 1 && /Google AI Studio/.test(shown[0].textContent) && !!shown[0].querySelector('textarea'));
  choose('provider');
  check('a test button is on the card', !![...card.querySelectorAll('button')].find((b) => b.textContent.trim() === '테스트'));
}
{
  // The phone view switch: two segments at the top of every split, the lit
  // one being the current view. (A floating pill used to sit on the send button.)
  const bars = [...document.querySelectorAll('.split > .mbar')];
  check('every split starts with the mobile view bar', bars.length >= 1 && bars.every((b) => b.parentElement?.firstElementChild === b), String(bars.length));
  check('with an 편집 and an AI 챗 segment', bars.every((b) => /편집/.test(b.textContent) && /AI 챗/.test(b.textContent)));
}
{
  // §1-82: the ChatGPT plan through OpenAI's official Sign in with ChatGPT.
  // The key page offers it with the approved label; the old "not explicitly
  // allowed" caveat is gone, and the usage link is there.
  const codexCard = [...document.querySelectorAll('.card')].find((c) => /ChatGPT 요금제/.test(c.querySelector('h2')?.textContent || ''));
  check('the key page offers the ChatGPT plan login by default',
        !!codexCard && !!findButton(codexCard, 'Continue with ChatGPT'), (codexCard?.textContent || '').slice(0, 120));
  check('without the old unofficial-use caveat',
        !/개인의 책임하에|명시적으로 허용되지|챗챈/.test(codexCard?.textContent || ''));
  check('with the logging/training policy caveat',
        /로깅 및 학습에 관한 공개된 정책이 없습니다/.test(codexCard?.querySelector('.notice.warn')?.textContent || ''));
  check('with a link to ChatGPT usage settings',
        !![...(codexCard?.querySelectorAll('a') || [])].find((a) => /chatgpt\.com\/settings\/usage/.test(a.getAttribute('href') || '')));
  const pw = [...document.querySelectorAll('input')].filter((i) => i.getAttribute('type') === 'password');
  check('api key field is a password input', pw.length >= 1, String(pw.length));
  const body = document.body.innerHTML;
  // The backend token is config the user typed; it belongs in its password
  // field. The invariant that matters is the agent API key, which the backend
  // only ever reports as {set, length} and never sends back in full.
  check('agent api key is never sent to the client', !/vck_|sk-[A-Za-z0-9]{20}/.test(body));
}
clickButton(document, '연결 진단');
await settle(900);
check('diagnostic reported a route', /직접 연결 확인됨/.test(document.body.innerHTML));

console.log('\ntest_agent_presets_ui');
{
  // One current preset on the page; everything else is behind a button. The
  // page used to show a form AND a list of saved copies of that form, which
  // read as two sets of live settings.
  const current = document.querySelector('.presetnow');
  check('exactly one current preset is shown', !!current);
  check('it names the preset', /기본/.test(current?.textContent || ''), current?.textContent);
  check('the agent fields are not on the page',
        ![...document.querySelectorAll('input')]
          .some((i) => (i.getAttribute('placeholder') || '').includes('ai-gateway')));

  // --- the editor is a focused modal ---------------------------------------
  // The current row carries one chevron; 수정 lives in the list behind it.
  current?.querySelector('.chev')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(700);
  check('› opens the preset list', !!document.querySelector('.modalbox .pickrow'));
  [...document.querySelectorAll('.modalbox .pickrow.on button')].find((b) => b.textContent === '수정')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(700);
  const box = document.querySelector('.modalbox');
  check('수정 opens a modal', !!box);
  check('it has a backdrop', !!document.querySelector('.modalback'));
  check('base instructions are editable', !!box?.querySelector('textarea'));
  // Two selects: the credential (own / a key from the key page / the OpenAI
  // subscription), then reasoning.
  const selects = [...(box?.querySelectorAll('select') || [])];
  const credSel = selects.find((s) => /직접 입력/.test(s.textContent || ''));
  check('the API key can be borrowed from the key page', !!credSel);
  // The subscription is among them by default (§1-31; off only by a hand edit).
  check('and the ChatGPT plan is offered by default',
        /ChatGPT 요금제/.test(credSel?.textContent || ''), credSel?.textContent?.slice(0, 80));
  const reasoningSel = selects.find((s) => /high/.test(s.textContent || ''));
  check('reasoning level is settable', !!reasoningSel);
  const opts = [...(reasoningSel?.querySelectorAll('option') || [])]
    .map((o) => o.getAttribute('value'));
  check('off means sending nothing', opts.includes('') && opts.includes('high'), opts.join(','));
  check('prompt cache is offered', /프롬프트 캐시/.test(box?.textContent || ''));
  check('flex tier is offered', /Flex 티어/.test(box?.textContent || ''));
  check('the key field is a password input',
        box?.querySelector('input[type="password"]') !== null);
  check('base instructions say they cannot revoke the rules',
        /뒤집을 수 없습니다/.test(box?.textContent || ''));

  const fields = [...box.querySelectorAll('input')];
  const nameBox = fields.find((i) => (i.getAttribute('placeholder') || '').includes('프리셋 이름'));
  nameBox.value = '스모크 프리셋';
  [...box.querySelectorAll('textarea')].find((t) => (t.getAttribute('placeholder') || '').includes('지침')).value = '항상 존댓말로 답한다.';
  [...box.querySelectorAll('button')].find((b) => b.textContent === '저장')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1000);
  // Saving hands over to the picker (0.6.1): the next question is "which
  // one runs", so the list opens with the saved preset in it.
  check('saving opens the picker', /프리셋 선택/.test(document.querySelector('.modalbox')?.textContent || '')
        && /스모크 프리셋/.test(document.querySelector('.modalbox')?.textContent || ''));
  pressEscape(document);
  await settle(300);
  check('and escape closes it', !document.querySelector('.modalbox'));
  check('the rename shows in the current row',
        /스모크 프리셋/.test(document.querySelector('.presetnow')?.textContent || ''),
        document.querySelector('.presetnow')?.textContent);
  check('base instructions are summarised',
        /기본지침 있음/.test(document.querySelector('.presetnow')?.textContent || ''));

  // --- the picker ----------------------------------------------------------
  document.querySelector('.presetnow .chev')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  check('선택 opens the list', !!document.querySelector('.modalbox'));
  check('the list marks which one is in use',
        /사용 중/.test(document.querySelector('.modalbox')?.textContent || ''));
  check('the only preset offers no delete',
        [...document.querySelectorAll('.modalbox .pickrow')].length === 1
        && [...document.querySelectorAll('.modalbox .pickrow button')]
             .filter((b) => b.textContent === '삭제' && b.style.display !== 'none').length === 0);

  clickButton(document, '새 프리셋 추가');
  await settle(700);
  const box2 = document.querySelector('.modalbox');
  check('추가 reuses the same editor', !!box2?.querySelector('textarea'));
  [...box2.querySelectorAll('input')]
    .find((i) => (i.getAttribute('placeholder') || '').includes('프리셋 이름')).value = '두 번째';
  [...box2.querySelectorAll('button')].find((b) => b.textContent === '저장')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1000);
  check('the new preset is saved but not auto-selected',
        /스모크 프리셋/.test(document.querySelector('.presetnow')?.textContent || ''),
        document.querySelector('.presetnow')?.textContent);

  // Saving reopened the picker; escape closes a modal - the only other way
  // out besides the backdrop.
  check('the list now has two', document.querySelectorAll('.modalbox .pickrow').length === 2,
        String(document.querySelectorAll('.modalbox .pickrow').length));
  pressEscape(document);
  await settle(200);
  check('escape closes the modal', !document.querySelector('.modalbox'));
}

console.log('\ntest_skills_ui');
{
  [...document.querySelectorAll('.subtab')].find((t) => t.textContent === '스킬')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  check('skills card present', /스킬/.test(document.body.innerHTML));
  check('the budget names what it counts',
        /매 요청에 실리는 것은 이 목록/.test(document.body.innerHTML));
  check('it says bodies are loaded on demand', /load_skill/.test(document.body.innerHTML));
  const skillRows = () => [...document.querySelectorAll('.card')]
    .find((c) => /^스킬$/.test(c.querySelector('h2')?.textContent || ''))
    ?.querySelectorAll('.pickrow') || [];
  check('seeded skills are listed', skillRows().length >= 2, String(skillRows().length));
  check('each row has an enable toggle',
        [...skillRows()].every((r) => !!r.querySelector('input[type="checkbox"]')));
  check('each row shows its trigger description and folder',
        [...skillRows()].every((r) => /skills\//.test(r.textContent || '')),
        [...skillRows()].map((r) => r.textContent).join(' | ').slice(0, 200));

  clickButton(document, '스킬 추가');
  await settle(700);
  const box = document.querySelector('.modalbox');
  check('the editor is a modal', !!box);
  check('the description is its own field', /트리거/.test(box?.textContent || ''));
  check('always-on is an explicit opt-in', !!box?.querySelector('.checkrow input[type="checkbox"]'));

  box.querySelector('input').value = '스모크 스킬';
  const [descBox, bodyBox] = box.querySelectorAll('textarea');
  descBox.value = '스모크 테스트를 돌릴 때';
  bodyBox.value = '1. 확인한다.\n2. 제안한다.';
  bodyBox.dispatchEvent(new window.Event('input', { bubbles: true }));
  check('the length is counted against the cap',
        /\/\s*[\d,]+자/.test(box.textContent || ''), box.textContent?.slice(0, 200));
  [...box.querySelectorAll('button')].find((b) => b.textContent === '저장')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1000);
  check('the skill is saved', /스모크 스킬/.test(document.body.innerHTML));
  check('and listed with its trigger',
        [...skillRows()].some((r) => /스모크 테스트를 돌릴 때/.test(r.textContent || '')));

  clickButton(document, '보내는 내용 보기');
  await settle(800);
  const preview = document.querySelector('.modalbox .filepreview')?.textContent || '';
  check('the catalog is inspectable', /스모크 스킬/.test(preview), preview.slice(0, 120));
  check('it carries the trigger, not the body',
        /스모크 테스트를 돌릴 때/.test(preview) && !/확인한다/.test(preview), preview.slice(0, 300));
  check('and tells the model to load_skill', /load_skill/.test(preview));
  pressEscape(document);
  await settle(200);

  // Editing an existing skill shows its folder files.
  const row0 = [...skillRows()].find((r) => /스모크 스킬/.test(r.textContent || ''));
  clickButton(row0, '수정');
  await settle(900);
  const box2 = document.querySelector('.modalbox');
  check('the editor names the folder', /skills\//.test(box2?.querySelector('.modalhead')?.textContent || ''),
        box2?.querySelector('.modalhead')?.textContent);
  check('it has a files section', /폴더의 파일/.test(box2?.textContent || ''));
  check('it is pre-filled with the body', /확인한다/.test(box2?.querySelectorAll('textarea')[1]?.value || ''));
  pressEscape(document);
  await settle(200);

  // Disabling keeps the skill but takes it out of the catalog.
  const row = [...skillRows()].find((r) => /스모크 스킬/.test(r.textContent || ''));
  const boxToggle = row?.querySelector('input[type="checkbox"]');
  boxToggle.checked = false;
  boxToggle.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settle(900);
  clickButton(document, '보내는 내용 보기');
  await settle(800);
  check('a disabled skill leaves the catalog',
        !/스모크 스킬/.test(document.querySelector('.modalbox .filepreview')?.textContent || ''));
  check('but stays in the list',
        [...skillRows()].some((r) => /스모크 스킬/.test(r.textContent || '')));
  pressEscape(document);
  await settle(200);
}

console.log('\ntest_debug_panel');
{
  [...document.querySelectorAll('.subtab')].find((t) => /로그/.test(t.textContent || ''))
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  check('the bug-report panel exists', /문제 신고/.test(document.body.innerHTML));
  // §1-142: the cache chart and every chat's AI conversations lead the pane,
  // and read when the pane is shown.
  const infoPane = document.querySelector('.subpane.active');
  const infoCards = [...(infoPane?.children || [])].map((c) => c.id);
  check('정보 · 로그 starts with 캐시 기록 then AI 대화 목록', infoCards[0] === 'cache-card' && infoCards[1] === 'sessions-card', infoCards.join(','));
  const cacheText = document.querySelector('#cache-card .cachelog')?.textContent || '';
  check('showing the pane reads the cache history (rows, or none yet)',
        /전체 캐시율|아직 기록된 턴이 없습니다/.test(cacheText) && !/읽지 못했습니다/.test(cacheText), cacheText.slice(0, 160));
  const sessText = document.querySelector('#sessions-card')?.textContent || '';
  check('showing the pane lists the AI conversations (rows, or none yet)',
        /개 · 누르면|아직 AI 대화가 없습니다/.test(sessText) && !/읽지 못했습니다/.test(sessText), sessText.slice(0, 200));
  // Paged 50 at a time, and a row deletes on a second press without opening.
  {
    const auth = { Authorization: 'Bearer ' + backend.token, 'Content-Type': 'application/json' };
    const ws = await (await fetch(backend.url + '/workspace', { headers: auth })).json();
    const ck = ws.workspaces?.[0]?.chats?.[0]?.chatKey;
    const made = [];
    for (let i = 0; i < 52; i++) {
      const r = await (await fetch(backend.url + '/session', { method: 'POST', headers: auth,
        body: JSON.stringify({ chatKey: ck, title: '목록 스모크 ' + i }) })).json();
      made.push(r.sessionId);
    }
    const card = document.querySelector('#sessions-card');
    const rows = () => card?.querySelectorAll('.sessrow') || [];
    clickButton(card, '새로 읽기');
    await settle(800);
    const moreBtn = [...(card?.querySelectorAll('button') || [])].find((b) => /더 보기/.test(b.textContent || ''));
    check('the list shows one page of 50, with 더 보기', rows().length === 50 && !!moreBtn && moreBtn.style.display !== 'none',
          `${rows().length} rows`);
    moreBtn?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(800);
    check('더 보기 appends the next page', rows().length >= 52 && moreBtn?.style.display === 'none', `${rows().length} rows`);
    const n = rows().length;
    const del = rows()[0]?.querySelector('.sessdel');
    del?.dispatchEvent(new window.Event('click', { bubbles: true }));
    check('the first press only arms the delete', /정말 삭제/.test(del?.textContent || '') && rows().length === n);
    del?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(600);
    check('the second press deletes the row', rows().length === n - 1, `${rows().length} of ${n}`);
    check('and says so', /삭제했습니다/.test(card?.textContent || ''));
    check('settings stays open (deleting does not open the conversation)', !!document.querySelector('#sessions-card'));
    for (const id of made) {
      await fetch(backend.url + '/session/delete', { method: 'POST', headers: auth, body: JSON.stringify({ sessionId: id }) });
    }
  }
  check('it promises not to include secrets',
        /API 키나 토큰은 포함되지 않습니다/.test(document.body.innerHTML));

  clickButton(document, '진단 정보');
  await settle(1100);
  const report = document.querySelector('.subpane.active .filepreview')?.textContent || '';
  check('a diagnostic is produced', report.length > 50, report.slice(0, 120));
  check('it covers both sides', /"plugin"/.test(report) && /"server"/.test(report),
        report.slice(0, 200));
  // The one property that matters once users start pasting these.
  check('it carries no token', !/smoke-token|Bearer /.test(report), report.slice(0, 200));
  check('it reports the key as a flag, not a value', /"hasKey"/.test(report),
        report.slice(0, 300));
  check('copying is offered', !!findButton(document.querySelector('.subpane.active'), '복사'));

  clickButton(document, '서버 로그');
  await settle(1100);
  const logText = document.querySelector('.subpane.active .filepreview')?.textContent || '';
  check('the server log is shown', logText.length > 20, logText.slice(0, 120));
  check('and it too carries no token', !/smoke-token/.test(logText), logText.slice(0, 200));
}

console.log('\ntest_agent_panel');
{
  clickById(document, 'tab-editor');
  await settle(400);
  const agentTab = [...document.querySelectorAll('.rtab')]
    .find((b) => (b.textContent || '').includes('AI'));
  check('agent tab exists', !!agentTab);
  agentTab.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);

  check('agent panel rendered', !!document.querySelector('.agentpanel'));
  check('attaching a file is offered', !!document.querySelector('.attachbtn'));
  check('has a compose box', !!document.querySelector('.agentinput'));
  // §1-31: the prompt names the open half - 챗 here (chat-edit mode).
  check('the compose box asks about the 챗 in chat mode',
        /^챗에서/.test(document.querySelector('.agentinput')?.getAttribute('placeholder') || ''),
        document.querySelector('.agentinput')?.getAttribute('placeholder'));
  // §1-31: the fold icons are on the tab row for EVERY three-pane tab, not
  // just the studio, and they fold this tab's split.
  {
    const btns = [...document.querySelectorAll('.layoutslot .laybtn')];
    check('the fold icons sit on the tab row outside the studio', btns.length === 2, String(btns.length));
    const sp = document.querySelector('.panel.active .split');
    btns[1]?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(200);
    check('the agent panel folds on the editor tab', !!sp?.classList.contains('rcollapse'), sp?.className);
    btns[1]?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(200);
    check('and unfolds', !sp?.classList.contains('rcollapse'), sp?.className);
  }
  // The test backend has no agent credentials, so the panel must say so
  // rather than offering a send button that will always fail.
  check('missing credentials are reported',
        /자격증명이 아직 설정되지 않았습니다/.test(document.body.innerHTML));
  // The send button is a paper-plane icon, so it is addressed by class.
  const send = document.querySelector('.sendbtn');
  check('send button present', !!send);
  check('send is disabled without credentials', send && send.disabled);
  // Labelled, not icons: a "+" reads as "add" when the action is "start over".
  const heads = [...document.querySelectorAll('.agenthead button')].map((b) => b.textContent);
  check('new-conversation control is labelled', heads.includes('새 대화'), String(heads));
  check('history control is labelled', heads.includes('이전 대화'), String(heads));
  // 자동 승인 및 반영: a Manual/Auto toggle beside 실행 모드, Manual by default.
  check('approval mode toggle sits after the run-mode button, Manual first',
    heads.indexOf('Manual 승인') === heads.indexOf('실행 모드') + 1, String(heads));
  // The toggle has to toggle even where localStorage refuses writes (the 2026-11-16
  // report: the note appeared, the button stayed Manual).
  {
    const tog = document.querySelector('.agenthead .autotoggle');
    const realSet = window.localStorage?.setItem;
    try { if (window.localStorage) window.localStorage.setItem = () => { throw new Error('blocked'); }; } catch { /* linkedom */ }
    tog?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(100);
    check('approval toggle turns to "Auto 모드 On", marked on', tog?.textContent === 'Auto 모드 On' && tog.classList.contains('on'),
      String(tog?.textContent));
    check('turning Auto on writes the guidance into the conversation', /Auto 모드 On \(이 대화만\)/.test(document.querySelector('.agentlog')?.textContent || ''));
    tog?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(100);
    check('and back to Manual', tog?.textContent === 'Manual 승인' && !tog.classList.contains('on'), String(tog?.textContent));
    try { if (window.localStorage && realSet) window.localStorage.setItem = realSet; } catch { /* linkedom */ }
  }

  // A staged proposal must read as a proposal: preview in the turn list,
  // and the transcript untouched until approval.
  const auth = { Authorization: 'Bearer ' + backend.token };
  const chatKey = await (async () => {
    const r = await fetch(backend.url + '/workspace', { headers: auth });
    const j = await r.json();
    return j.workspaces?.[0]?.chats?.[0]?.chatKey;
  })();
  check('chat key resolved for staging', !!chatKey, String(chatKey));

  const turnsBefore = await (await fetch(
    backend.url + '/turns?chatKey=' + encodeURIComponent(chatKey), { headers: auth })).json();
  const target = turnsBefore.turns[1];
  await fetch(backend.url + '/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ chatKey }),
  });

  // Stage directly through the store the agent would use, so the panel is
  // tested without needing a model in the loop.
  const staged = await (await fetch(backend.url + '/staged?chatKey=' + encodeURIComponent(chatKey), { headers: auth })).json();
  check('nothing staged yet', (staged.staged || []).length === 0, JSON.stringify(staged).slice(0, 120));

  const turnsAfter = await (await fetch(
    backend.url + '/turns?chatKey=' + encodeURIComponent(chatKey), { headers: auth })).json();
  check('transcript unchanged by opening the agent panel',
        turnsAfter.turns[1].body === target.body);
}

console.log('\ntest_agent_interleaved_text');
{
  const originalFetch = globalThis.fetch;
  let finishMockChat = null;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/permits/decide')) {
      finishMockChat?.(); finishMockChat = null;
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).includes('/permits')) {
      return new Response(JSON.stringify({ pending: finishMockChat ? [{ id: 'batch-confirm', kind: 'studio_batch', summary: '25장', detail: '스타일: Test Style\n캐릭터: Test Character\n감정: happy, sad' }] : [] }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).endsWith('/chat')) {
      const events = [
        { type: 'text', text: '첫' }, { type: 'text', text: ' 문단 전체입니다.' },
        { type: 'context', beforeChars: 26000, afterChars: 11000 },
        { type: 'tool', name: 'list_files' }, { type: 'toolResult', result: 'ok' },
        { type: 'text', text: '둘' }, { type: 'text', text: '째 문단 전체입니다.' },
        { type: 'context', beforeChars: 14000, afterChars: 7920 },
        { type: 'context', method: 'preserved', summaryFailed: true, beforeChars: 7920, afterChars: 7920 },
        { type: 'tool', name: 'read_file' }, { type: 'toolResult', result: 'ok' },
        { type: 'text', text: '마지막 문단 전체입니다.' }, { type: 'done', usage: {}, staged: 0 },
      ];
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode(events.filter(e => e.type !== 'done').map(e => JSON.stringify(e)).join('\n') + '\n'));
        finishMockChat = () => { controller.enqueue(new TextEncoder().encode('{"type":"done","usage":{},"staged":0}\n')); controller.close(); };
      } }), { headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    return originalFetch(url, options);
  };
  try {
    const input = document.querySelector('.agentinput');
    input.value = '문단 보존 테스트';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    const send = document.querySelector('.sendbtn');
    send.disabled = false;
    send.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(1800);
    const batchPermit = document.querySelector('.bubble.assistant .permit');
    check('batch confirmation identifies its settings', batchPermit?.textContent.includes('Test Style'));
    check('batch confirmation has no always-allow option', !!batchPermit && !batchPermit.textContent.includes('이번 턴 항상 허용'));
    clickButton(batchPermit, '취소');
    await settle(300);
    const prose = [...document.querySelectorAll('.bubble.assistant .bubble-body')].map(n => n.textContent);
    check('first prose survives later tools and tokens', prose.includes('첫 문단 전체입니다.'), JSON.stringify(prose));
    check('second prose survives another tool', prose.includes('둘째 문단 전체입니다.'), JSON.stringify(prose));
    check('final prose remains complete', prose.includes('마지막 문단 전체입니다.'), JSON.stringify(prose));
    const contextNotices = [...document.querySelectorAll('.context-notice')];
    check('compression notices share one line inside the assistant answer',
      contextNotices.length === 1 && !!contextNotices[0].closest('.bubble.assistant'));
    check('failed summary is shown as preserved, not successful compression',
      contextNotices[0]?.textContent.includes('요약 미완료') && contextNotices[0]?.textContent.includes('기존 맥락 보존') && !contextNotices[0]?.textContent.includes('3회'));
    // Clear the mock conversation so the welcome-state test still begins empty.
    clickButton(document.querySelector('.agenthead'), '새 대화');
    await settle(400);
  } finally { finishMockChat?.(); globalThis.fetch = originalFetch; }
}

console.log('\ntest_agent_welcome');
{
  // Configure the agent through the preset editor, which is the real path, and
  // is also what makes the panel show its normal empty state instead of the
  // "credentials not set" notice.
  document.getElementById('open-settings')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(500);
  [...document.querySelectorAll('.subtab')].find((t) => t.textContent === '에이전트')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(500);
  document.querySelector('.presetnow .chev')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  [...document.querySelectorAll('.modalbox .pickrow.on button')].find((b) => b.textContent === '수정')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(700);
  const box = document.querySelector('.modalbox');
  const fields = [...box.querySelectorAll('input')];
  const byPlaceholder = (frag) =>
    fields.find((i) => (i.getAttribute('placeholder') || '').includes(frag));
  byPlaceholder('ai-gateway').value = 'https://gw.invalid/v1';
  byPlaceholder('gemini').value = 'test/model';
  box.querySelector('input[type="password"]').value = 'smoke-key-not-real';
  [...box.querySelectorAll('button')].find((b) => b.textContent === '저장')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);

  clickById(document, 'tab-editor');
  await settle(500);
  [...document.querySelectorAll('.rtab')].find((b) => (b.textContent || '').includes('AI'))
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);

  check('the panel is usable once configured',
        !/자격증명이 아직 설정되지 않았습니다/.test(
          document.querySelector('.agentpanel')?.textContent || ''),
        (document.querySelector('.agentpanel')?.textContent || '').slice(0, 120));
  // An empty conversation with a bare cursor asks "what can this do" and
  // answers nothing.
  check('an empty conversation suggests what to ask',
        document.querySelectorAll('.agentpanel .exbtn').length === 3,
        String(document.querySelectorAll('.agentpanel .exbtn').length));
  // The title follows the tab bar's mode (chat or bot); either is the job.
  check('it names the job', /조정(해야 )?할 항목을 상담하세요/.test(
        document.querySelector('.agentpanel')?.textContent || ''));
  check('and says the agent sees the whole bot and chat, not just the tab',
        /선택된 봇 및 챗의 전반적인 정보를 모두 알고 있습니다/.test(document.querySelector('.agentpanel')?.textContent || ''));

  const ex = document.querySelector('.agentpanel .exbtn');
  ex?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);
  // Clicking fills the box rather than sending: these are starting points to
  // edit, not commands.
  check('clicking an example fills the box, not sends it',
        (document.querySelector('.agentinput')?.value || '').length > 5,
        document.querySelector('.agentinput')?.value);
  check('and nothing was sent', !document.querySelector('.bubble.user'));
  document.querySelector('.agentinput').value = '';
}

console.log('\ntest_open_a_chat_risuai_does_not_have_open');
{
  // Reported: clicking a chat that was not loaded sent the user out to RisuAI
  // ("open that chat there and press 🔄"), while 이 봇의 모든 챗 불러오기 right
  // below loaded and edited exactly those chats. So the refusal was a detour.
  // Clicking loads the chat now - and the write-back has to land on THAT chat,
  // not on the one RisuAI has open (chatPage = 0, i.e. chatA, throughout).
  await openLanding(document, 'chat');
  await settle(300);
  if (!document.querySelector('.folderbody.open')) {
    document.querySelector('.folderhead')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(250);
  }
  const row = document.querySelector('.folderbody.open .chatitem');
  check('the folder lists the chat RisuAI does not have open', !!row);
  const liveBefore = JSON.stringify(host.liveChar.chats[0].message);
  check('clicking it starts the load', clickButton(row, '챗 편집'));
  await settle(2000);
  check('it does not send the user back to RisuAI',
        !/RisuAI에서 그 챗을/.test(document.body.innerHTML));
  check('the editor opened',
        document.getElementById('tab-editor')?.style.display !== 'none');
  // chatB is 4 turns, chatA is 10: the count is what tells them apart.
  check('and it is showing the clicked chat, not the open one',
        document.querySelectorAll('.turn').length === 4,
        String(document.querySelectorAll('.turn').length));

  document.querySelector('.turn button[title="이 턴 편집"]')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  const area = document.querySelector('.modalbox textarea.turnedit');
  check('a turn of it can be edited', !!area);
  area.value = '옆 챗에서 고친 본문입니다.';
  // Scoped to the turn modal: the settings modal from the preset test is still
  // in the tree, and it has a 저장 of its own.
  [...area.closest('.modalbox').querySelectorAll('button')].find((b) => b.textContent === '저장')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  check('the edit is pending on it', !!document.querySelector('.turn.changed'));

  clickTool(document, 'apply');
  await settle(400);
  clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
  await settle(1600);
  const written = host.liveChar.chats[1].message;
  check('the write-back landed on the clicked chat',
        written.some((m) => m.data.includes('옆 챗에서 고친 본문입니다')),
        written[0]?.data?.slice(0, 60));
  check('and left the chat RisuAI has open alone',
        JSON.stringify(host.liveChar.chats[0].message) === liveBefore);
  check('its chatIds survived', written.every((m, i) => m.chatId === `chatB-m${i}`));
  check('its turn count is unchanged', written.length === 4, String(written.length));
  check('the chat bar is back to 변경 없음',
        /변경 없음/.test(document.querySelector('.chatbar .changesum')?.textContent || ''),
        document.querySelector('.chatbar .changesum')?.textContent);
}

console.log('\ntest_studio_tab');
{
  // The library, not a bot: the left column is two tabs (프롬프트 · OUTPUT)
  // over the generation card, and Hina sits beside it.
  // §1-90 ("로컬인데도 왼쪽 패널이 한참 빈 채로"): the first entry draws a
  // skeleton at once, and the card lists + the active style's text arrive in
  // ONE /studio/library read beside the OUTPUT listing - no per-area
  // /studio/list, no follow-up read of the style file.
  const entrySeen = [];
  const entryFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { entrySeen.push(new URL(String(url)).pathname); return entryFetch(url, opts); };
  try {
    clickById(document, 'tab-studio');
    check('the first entry draws a loading skeleton at once, not an empty column',
          !!document.querySelector('.panel.active .filetree .studioskel .spin'),
          (document.querySelector('.panel.active .filetree')?.innerHTML || '(none)').slice(0, 120));
    await settle(900);
  } finally {
    globalThis.fetch = entryFetch;
  }
  check('the library arrives in one request beside the OUTPUT listing',
        entrySeen.filter((p) => p === '/studio/library').length === 1 && !entrySeen.includes('/studio/list')
        && !entrySeen.includes('/files/read') && entrySeen.includes('/files'),
        entrySeen.join(' '));
  check('and the skeleton is gone once it is in', !document.querySelector('.panel.active .filetree .studioskel'));
  const text = () => document.querySelector('.panel.active')?.textContent || '';
  check('the studio tab renders its left column', !!document.querySelector('.panel.active .filetree'));
  const tabsBar = () => document.querySelector('.panel.active .studiotabs');
  check('the left column is two tabs',
        /프롬프트/.test(tabsBar()?.textContent || '') && /OUTPUT/.test(tabsBar()?.textContent || ''),
        (tabsBar()?.textContent || '').slice(0, 80));
  check('it lists the library materials, not the workspace',
        /스타일 프롬프트/.test(text()) && !/업로드/.test(text()), text().slice(0, 200));
  check('and Hina is beside it', !!document.querySelector('.panel.active .right-inner'));

  // The generated side is the OUTPUT tab, drawn by the SAME tree component as
  // the file tab (the two trees used to be different shapes with different CSS).
  clickButton(tabsBar(), 'OUTPUT');
  const fixedRunControls = document.querySelector('.panel.active .studio-run-footer');
  check('generation controls remain outside switched left content', !!fixedRunControls && !fixedRunControls.closest('.filetree'));
  await settle(300);
  check('the output tree is behind the OUTPUT tab',
        [...document.querySelectorAll('.panel.active .explorer .treebranch')]
          .some((b) => /output/.test(b.textContent || '')),
        text().slice(0, 160));
  clickButton(tabsBar(), '프롬프트');
  await settle(300);

  // Both rails collapse to a slim strip; each panel carries its own toggle
  // (a compact one, so the two tabs keep their room).
  check('the left tab bar carries its two tabs',
        document.querySelectorAll('.panel.active .studiotabs .tab').length === 2);
  // §1-30: the panel toggles are VS Code-style icons on the SHELL tab row
  // (beside the 에셋 sync badge) - no rails, no button over the agent header.
  const layBtns = [...document.querySelectorAll('.layoutslot .laybtn')];
  check('the layout toggles sit on the tab row', layBtns.length === 2, String(layBtns.length));
  const split = document.querySelector('.panel.active .split');
  layBtns[0]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('the left panel folds from the header', !!split?.classList.contains('lcollapse'), split?.className);
  layBtns[0]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('and unfolds back', !split?.classList.contains('lcollapse'), split?.className);
  layBtns[1]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('the chat panel folds too', !!split?.classList.contains('rcollapse'), split?.className);
  layBtns[1]?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('and returns', !split?.classList.contains('rcollapse'), split?.className);

  // The centre is three tabs now (1장 · 배치 · 잡 히스토리); generation
  // controls live there. With no NovelAI token the 1장 tab must say so and
  // stay usable - sorting and adopting need no token at all.
  await settle(600);
  const centreTabs = document.querySelector('.panel.active .centretabs');
  check('the centre is three tabs; the history tab folded into the strip',
        /1장/.test(centreTabs?.textContent || '') && /배치/.test(centreTabs?.textContent || '')
        && /검수/.test(centreTabs?.textContent || '') && !/잡 히스토리/.test(centreTabs?.textContent || ''),
        (centreTabs?.textContent || '').slice(0, 80));
  check('the bottom strip is mounted under the centre',
        !!document.querySelector('.panel.active .genstrip'));
  const body = document.querySelector('.panel.active .centrebody');
  check('the 1장 tab has the big preview', !!body?.querySelector('.bigpreview'));
  check('a missing NovelAI token is explained, not an error',
        /토큰/.test(body?.textContent || ''), (body?.textContent || '').slice(0, 120));
  check('and it says the rest still works',
        /정리하고|반영할 수 있습니다/.test(body?.textContent || ''),
        (body?.textContent || '').slice(0, 200));
}

console.log('\ntest_studio_cards');
{
  // ONE style rides. The dropdown picks it (the agent-preset idiom: compact
  // current row, 선택 · 수정 · 삭제 · 추가 behind the ›), and the picked
  // style's 긍정/부정 unfold in the column and save as you type.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  await fetch(backend.url + '/files/upload', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '스모크스타일.md', dir: 'studio/styles',
      text: '---' + String.fromCharCode(10) + 'name: 스모크스타일' + String.fromCharCode(10)
        + '---' + String.fromCharCode(10) + '스타일본문' }),
  });
  // A style in a subfolder: the picker groups it under that folder.
  await fetch(backend.url + '/files/upload', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '폴더스타일.md', dir: 'studio/styles/스모크폴더',
      text: '---' + String.fromCharCode(10) + 'name: 폴더스타일' + String.fromCharCode(10)
        + '---' + String.fromCharCode(10) + '폴더본문' }),
  });
  clickById(document, 'tab-files');
  await settle(200);
  clickById(document, 'tab-studio');
  await settle(1100);

  const explorer = () => document.querySelector('.panel.active .explorer');
  const chev = explorer()?.querySelector('.presetnow .chev');
  check('the style dropdown is a compact row with a chevron', !!chev,
        (explorer()?.textContent || '').slice(0, 160));
  chev?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  const modalRow = () => [...document.querySelectorAll('.modalback .pickrow')]
    .find((r) => /스모크스타일/.test(r.textContent || ''));
  check('the list opens in a modal with the style', !!modalRow(),
        (document.querySelector('.modalback')?.textContent || '').slice(0, 200));
  {
    const kids = [...document.querySelectorAll('.modalback .pickfolder, .modalback .pickrow')];
    const head = kids.findIndex((n) => n.classList.contains('pickfolder') && /스모크폴더/.test(n.textContent || ''));
    const inFolder = kids.findIndex((n) => n.classList.contains('pickrow') && /폴더스타일/.test(n.textContent || ''));
    const top = kids.findIndex((n) => n.classList.contains('pickrow') && /스모크스타일/.test(n.textContent || ''));
    check('styles group by folder in the picker: top level first, then the folder and its style',
          head >= 0 && inFolder > head && top >= 0 && top < head, `${top} ${head} ${inFolder}`);
    check('each style row can move between folders',
          [...(modalRow()?.querySelectorAll('button') ?? [])].some((b) => b.textContent === '이동'));
    check('the picker offers ＋ 폴더',
          [...document.querySelectorAll('.modalback button')].some((b) => b.textContent === '＋ 폴더'));
  }
  const sel = [...(modalRow()?.querySelectorAll('button') ?? [])]
    .find((b) => (b.textContent || '') === '선택');
  sel?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  const read = await (await fetch(backend.url
    + '/files/read?path=' + encodeURIComponent('studio/styles/스모크스타일.md'), { headers: auth })).json();
  check('selecting writes the card front matter', /enabled: true/.test(read.content || ''),
        (read.content || '').slice(0, 80));
  check('and the 1장 tab counts it as active',
        /활성 카드: 스타일 1/.test(document.querySelector('.panel.active .centrebody')?.textContent || ''),
        (document.querySelector('.panel.active .centrebody')?.textContent || '').slice(0, 160));

  // §1-90 (user): the left column goes [style picker] -> ONE block of what the
  // style saves (긍정 · 부정 · 요청 설정 · 저장) -> the unsaved temporary
  // prompts -> the 캐릭터 / 조각 buttons. Nothing in the block autosaves.
  const L = () => document.querySelector('.panel.active .filetree');
  {
    const all = [...(L()?.querySelectorAll('*') ?? [])];
    const at = (n) => (n ? all.indexOf(n) : -1);
    const block = L()?.querySelector('.stylesaved');
    const picker = L()?.querySelector('.presetnow');
    const temp = L()?.querySelector('textarea[aria-label$="(저장되지 않음)"]');
    const tools = L()?.querySelector('.toolbtns');
    const paramsBtn = [...(block?.querySelectorAll('button') ?? [])].find((b) => /요청 설정/.test(b.textContent || ''));
    check('the style block holds 긍정 · 부정 · 요청 설정 and its 저장 together',
          block?.querySelectorAll('.promptfold').length === 2 && !!paramsBtn && !!block?.querySelector('.stylesavebar .stylesave'),
          (block?.textContent || '(no block)').slice(0, 200));
    check('order: picker, saved block, temporary prompts, then 캐릭터/조각',
          at(picker) >= 0 && at(picker) < at(block) && at(block) < at(temp) && at(temp) < at(tools)
          && !block?.contains(temp) && /캐릭터/.test(tools?.textContent || '') && /조각/.test(tools?.textContent || ''),
          `${at(picker)} ${at(block)} ${at(temp)} ${at(tools)}`);
  }
  const pos = explorer()?.querySelector('.styleedit textarea');
  check('the picked style unfolds 긍정/부정 in the column',
        explorer()?.querySelectorAll('.styleedit .promptfold textarea').length === 2,
        (explorer()?.textContent || '').slice(0, 200));
  // Both prompts start folded (user: "기본적으로 접어놓기"), each keeping its
  // first line as a preview; each unfolds on its own.
  const folds = () => [...(explorer()?.querySelectorAll('.styleedit .promptfold') ?? [])];
  check('both style prompts are folded by default, with a one-line preview',
        folds().length === 2 && folds().every((f) => f.children[1]?.style.display === 'none')
        && (folds()[0]?.querySelector('.promptpeek')?.textContent || '').includes('스타일본문'),
        folds().map((f) => `${f.children[1]?.style.display}|${f.querySelector('.promptpeek')?.textContent}`).join(' / '));
  const posFold = folds()[0];
  const foldBtn = posFold?.querySelector('.promptfoldhead button');
  foldBtn?.click();
  const posBody = posFold?.children[1];
  check('긍정 프롬프트 unfolds alone',
        posBody?.style.display === '' && folds()[1]?.children[1]?.style.display === 'none',
        `${posBody?.style.display}`);
  check('and the unfold is remembered', localStorage.getItem('hina.studioPromptOpen.pos') === '1');
  foldBtn?.click();
  check('and folds again', posBody?.style.display === 'none');
  const temporary = explorer()?.querySelectorAll('textarea[aria-label$="(저장되지 않음)"]');
  check('temporary positive and negative prompts have separate unsaved fields', temporary?.length === 2);
  if (temporary?.length === 2) {
    temporary[0].value = 'temporary-positive-test';
    temporary[1].value = 'temporary-negative-test';
    for (const input of temporary) input.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  const readStyle = async (name) => (await (await fetch(backend.url
    + '/files/read?path=' + encodeURIComponent('studio/styles/' + name), { headers: auth })).json()).content || '';
  const saveBtn = () => explorer()?.querySelector('.stylesavebar .stylesave');
  const dirtyShown = () => explorer()?.querySelector('.stylesavebar .stylebadge')?.style.display !== 'none';
  const pressSave = async () => {
    saveBtn()?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(700);
  };
  if (pos) {
    check('a clean style shows no 미저장 and 저장 is off', !dirtyShown() && saveBtn()?.disabled === true);
    pos.value = '스모크, 최고 화질';
    pos.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle(1700);
    let saved = await readStyle('스모크스타일.md');
    check('typing no longer saves the style', /스타일본문/.test(saved) && !/최고 화질/.test(saved), saved.slice(0, 160));
    check('the block says 미저장 and 저장 lights up', dirtyShown() && saveBtn()?.disabled === false);
    await pressSave();
    saved = await readStyle('스모크스타일.md');
    check('temporary prompts do not enter the saved style', !/temporary-(positive|negative)-test/.test(saved));
    check('저장 writes the style body (## positive)',
          /## positive[\s\S]*스모크, 최고 화질/.test(saved), saved.slice(0, 160));
    check('and keeps the front matter', /name: 스모크스타일/.test(saved), saved.slice(0, 160));
    check('after 저장 the block is clean again', !dirtyShown() && saveBtn()?.disabled === true);

    // 되돌리기 drops an edit without touching the file.
    pos.value = '버릴 수정';
    pos.dispatchEvent(new window.Event('input', { bubbles: true }));
    clickButton(explorer()?.querySelector('.stylesavebar'), '되돌리기');
    await settle(300);
    check('되돌리기 puts the saved prompt back and clears 미저장',
          /스모크, 최고 화질/.test(explorer()?.querySelector('.styleedit textarea')?.value || '') && !dirtyShown(),
          explorer()?.querySelector('.styleedit textarea')?.value);
    check('and wrote nothing', /스모크, 최고 화질/.test(await readStyle('스모크스타일.md')));

    // §1-77 (user): a style's 요청 설정 belong to it - loaded with the style,
    // and (§1-90) saved by the same 저장, not on every change.
    check('no separate 제작 설정 row under the prompts', !explorer()?.querySelector('.stylegen, .stylegenrow'));
    const openParams = async () => {
      pressEscape(document);
      await settle(200);
      clickButton(explorer(), '⚙ 요청 설정');
      await settle(500);
      return [...document.querySelectorAll('.modalbox')].find((m) => m.querySelector('.genform')) || null;
    };
    let dlg = await openParams();
    check('요청 설정 names the style it belongs to', /스모크스타일/.test(dlg?.querySelector('.genbind')?.textContent || '')
          && /저장/.test(dlg?.querySelector('.genbind')?.textContent || ''),
          (dlg?.querySelector('.genbind')?.textContent || '(no note)').slice(0, 160));
    const stepsInput = [...(dlg?.querySelectorAll('label.field') ?? [])]
      .find((l) => (l.querySelector('span')?.textContent || '') === '스텝')?.querySelector('input');
    if (stepsInput) {
      stepsInput.value = '33';
      stepsInput.dispatchEvent(new window.Event('change', { bubbles: true }));
    }
    const brownian = [...(dlg?.querySelectorAll('label.field') ?? [])]
      .find((l) => /Brownian/.test(l.querySelector('span')?.textContent || ''))?.querySelector('select');
    // linkedom's <select> has no settable .value: stamp the option instead.
    const chooseOpt = (sel, v) => {
      for (const o of sel.options) o.removeAttribute('selected');
      [...sel.options].find((o) => o.value === v)?.setAttribute('selected', '');
      sel.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    if (brownian) chooseOpt(brownian, 'true');
    await settle(1600);
    let content = await readStyle('스모크스타일.md');
    check('an edit in 요청 설정 is not written on its own', !/steps: 33/.test(content) && !/prefer_brownian/.test(content),
          content.slice(0, 300));
    check('it marks the style block 미저장', dirtyShown());
    pressEscape(document);
    await settle(200);
    await pressSave();
    content = await readStyle('스모크스타일.md');
    check('저장 writes 요청 설정 into the style', /steps: 33/.test(content) && /model: nai-diffusion/.test(content)
          && /sampler: /.test(content) && /prefer_brownian: true/.test(content), content.slice(0, 300));
    check('without touching the prompt or the name',
          /스모크, 최고 화질/.test(content) && /name: 스모크스타일/.test(content));
    dlg = await openParams();
    const brownian2 = [...(dlg?.querySelectorAll('label.field') ?? [])]
      .find((l) => /Brownian/.test(l.querySelector('span')?.textContent || ''))?.querySelector('select');
    if (brownian2) chooseOpt(brownian2, '');
    pressEscape(document);
    await settle(200);
    await pressSave();
    content = await readStyle('스모크스타일.md');
    check('기본 (보내지 않음) removes the flag from the style', !/prefer_brownian/.test(content), content.slice(0, 300));

    // Switching to another style loads ITS settings over whatever the dialog held.
    await fetch(backend.url + '/files/upload', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ name: '스모크둘.md', dir: 'studio/styles',
        text: '---' + String.fromCharCode(10) + 'name: 스모크둘' + String.fromCharCode(10) + 'steps: 17'
          + String.fromCharCode(10) + 'sampler: k_dpmpp_2m' + String.fromCharCode(10) + '---' + String.fromCharCode(10) + '둘' }),
    });
    clickById(document, 'tab-files');
    await settle(200);
    clickById(document, 'tab-studio');
    await settle(1100);
    const pick = async (re, answer = '') => {
      explorer()?.querySelector('.presetnow .chev')?.dispatchEvent(new window.Event('click', { bubbles: true }));
      await settle(800);
      [...([...document.querySelectorAll('.modalback .pickrow')].find((r) => re.test(r.textContent || ''))
        ?.querySelectorAll('button') ?? [])].find((b) => (b.textContent || '') === '선택')
        ?.dispatchEvent(new window.Event('click', { bubbles: true }));
      await settle(300);
      const ask = [...document.querySelectorAll('.modalbox')].find((m) => m.querySelector('.unsavedask'));
      if (answer && ask) clickButton(ask, answer);
      await settle(1500);
      pressEscape(document);
      await settle(200);
      return !!ask;
    };
    // Switching away from unsaved edits asks first (저장 / 버리기 / 취소).
    const p0 = explorer()?.querySelector('.styleedit textarea');
    if (p0) { p0.value = '스모크, 최고 화질, 미저장'; p0.dispatchEvent(new window.Event('input', { bubbles: true })); }
    const asked = await pick(/스모크둘/, '버리고 계속');
    check('switching style with unsaved edits asks first', asked);
    check('버리고 계속 switches without writing the edit',
          !/미저장/.test(await readStyle('스모크스타일.md')) && /스모크둘/.test(explorer()?.querySelector('.presetnow')?.textContent || ''),
          (explorer()?.querySelector('.presetnow')?.textContent || '').slice(0, 80));
    let cardGen = JSON.parse(localStorage.getItem('hina.studioGen') || '{}');
    check('picking a style loads its settings into 요청 설정',
          cardGen.steps === 17 && cardGen.sampler === 'k_dpmpp_2m', JSON.stringify(cardGen).slice(0, 200));
    dlg = await openParams();
    check('and the dialog now belongs to that style', /스모크둘/.test(dlg?.querySelector('.genbind')?.textContent || ''));
    pressEscape(document);
    await settle(200);

    // Back to 스모크스타일: its saved 33 steps replace the 17 on the card -
    // the manual value no longer overrides the style. Then leave it on the
    // defaults the later checks expect (its other saved values ARE defaults).
    await pick(/스모크스타일/);
    cardGen = JSON.parse(localStorage.getItem('hina.studioGen') || '{}');
    check('coming back loads the style\'s own settings over the card', cardGen.steps === 33 && cardGen.sampler === 'k_euler_ancestral',
          JSON.stringify(cardGen).slice(0, 200));
    await fetch(backend.url + '/files/upload', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ name: '스모크스타일.md', dir: 'studio/styles',
        text: (await readStyle('스모크스타일.md')).replace(/steps: \d+/, 'steps: 28') }),
    });
    await pick(/스모크둘/);
    await pick(/스모크스타일/);
  }

  // 수정 behind the chevron opens the full centre editor.
  explorer()?.querySelector('.presetnow .chev')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(500);
  const edit = [...(modalRow()?.querySelectorAll('button') ?? [])]
    .find((b) => (b.textContent || '') === '수정');
  edit?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  // §1-39: a style has no 수정 row - it is edited in place in the left column.
  check('the style list offers no separate 수정 (edited on the left)', !edit);
  // No stray style <select> anywhere - the dropdown row is the one picker.
  check('no style select pickers remain',
        ![...document.querySelectorAll('.panel.active select option')]
          .some((o) => /스모크스타일/.test(o.textContent || '')));
  clickButton(document.querySelector('.panel.active .left'), '← 목록');
  await settle(300);
}

console.log('\ntest_studio_named_cards');
{
  // Fragments are organized in the centre now: the 조각 button opens the
  // organizer (folders beside the editor). The name is still the identity: a
  // new card asks for its name first, the name is the filename, and renaming
  // a card in the editor renames the file with it.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  clickById(document, 'tab-studio');
  await settle(700);
  clickButton(document.querySelector('.panel.active .toolbtns'), '조각');
  await settle(400);
  const centre = () => document.querySelector('.panel.active .left');
  check('the 조각 button opens the organizer in the centre',
        /조각 프롬프트/.test(centre()?.textContent || '') && !!centre()?.querySelector('.fragcols'),
        (centre()?.textContent || '').slice(0, 160));
  // window.prompt is gone (it read as a browser security dialog): names come
  // from a small anchored popover.
  clickButton(centre(), '＋ 조각');
  await settle(200);
  const namePop = [...document.querySelectorAll('.applypop')].pop();
  const nameIn = namePop?.querySelector('input');
  check('＋ 조각 asks with a popover, not window.prompt', !!nameIn,
        (namePop?.textContent || '').slice(0, 80));
  if (nameIn) { nameIn.value = '스모크 조각'; }
  clickButton(namePop, '만들기');
  await settle(1300);
  const made = await (await fetch(backend.url
    + '/files/read?path=' + encodeURIComponent('studio/fragments/스모크 조각.md'), { headers: auth })).json();
  check('a new fragment file carries the typed name', /name: 스모크 조각/.test(made.content || ''),
        JSON.stringify(made).slice(0, 140));

  const nameBox = [...(centre()?.querySelectorAll('.fragedit input') ?? [])]
    .find((i) => i.value === '스모크 조각');
  check('the organizer opens the editor on the new card', !!nameBox,
        (centre()?.textContent || '').slice(0, 160));
  if (nameBox) {
    nameBox.value = '스모크 조각 II';
    clickButton(centre()?.querySelector('.fragedit'), '저장');
    await settle(1500);
    const moved = await (await fetch(backend.url
      + '/files/read?path=' + encodeURIComponent('studio/fragments/스모크 조각 II.md'), { headers: auth })).json();
    check('renaming the card renamed the file', /name: 스모크 조각 II/.test(moved.content || ''),
          JSON.stringify(moved).slice(0, 140));
  }

  // A grouping folder, and a move into it - the organizer's whole point.
  clickButton(centre(), '＋ 폴더');
  await settle(200);
  const folderPop = [...document.querySelectorAll('.applypop')].pop();
  const folderIn = folderPop?.querySelector('input');
  if (folderIn) { folderIn.value = '스모크그룹'; }
  clickButton(folderPop, '만들기');
  await settle(600);
  check('a folder can be made', /스모크그룹/.test(centre()?.textContent || ''),
        (centre()?.textContent || '').slice(0, 200));
  clickButton(centre(), '폴더 이동');
  await settle(300);
  const target = [...document.querySelectorAll('.applypop button')]
    .find((b) => (b.textContent || '') === '스모크그룹');
  target?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  const movedIn = await (await fetch(backend.url
    + '/files/read?path=' + encodeURIComponent('studio/fragments/스모크그룹/스모크 조각 II.md'), { headers: auth })).json();
  check('폴더 이동 moves the file under the folder', /name: 스모크 조각 II/.test(movedIn.content || ''),
        JSON.stringify(movedIn).slice(0, 140));
  clickButton(centre(), '← 돌아가기');
  await settle(300);
}

console.log('\ntest_studio_scene_editor');
{
  // A scene preset is a form now - name + scene rows - and the name renames
  // the file; the raw JSON stays one click away.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  await fetch(backend.url + '/files/upload', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '스모크씬.json', dir: 'studio/scenes',
      text: JSON.stringify({ version: 1, name: '스모크씬', scenes: [
        { name: 'happy', prompt: '웃음', negativePrompt: '', width: 0, height: 0 }] }) }),
  });
  clickById(document, 'tab-files');
  await settle(200);
  clickById(document, 'tab-studio');
  await settle(1100);
  // The preset is picked (and edited) from the 배치 tab's dropdown.
  // (Scope to the modal this click opens - an earlier test may have left one.)
  clickButton(document.querySelector('.panel.active .centretabs'), '배치');
  await settle(500);
  document.querySelector('.panel.active .centrebody .presetnow .chev')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(600);
  const sceneModal = [...document.querySelectorAll('.modalback')].pop();
  const row = [...(sceneModal?.querySelectorAll('.pickrow') ?? [])]
    .find((r) => /스모크씬/.test(r.textContent || ''));
  check('the scene preset is in the dropdown list', !!row,
        (sceneModal?.textContent || '').slice(0, 200));
  [...(row?.querySelectorAll('button') ?? [])].find((b) => (b.textContent || '') === '수정')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  const left = document.querySelector('.panel.active .left');
  const sceneName = left && [...left.querySelectorAll('input')].find((i) => i.value === 'happy');
  check('the preset opens as a form, not raw JSON', !!sceneName,
        (left?.textContent || '').slice(0, 160));
  const presetName = left && [...left.querySelectorAll('input')].find((i) => i.value === '스모크씬');
  if (presetName) {
    presetName.value = '스모크씬 개정';
    clickButton(left, '저장');
    await settle(1500);
    const moved = await (await fetch(backend.url
      + '/files/read?path=' + encodeURIComponent('studio/scenes/스모크씬 개정.json'), { headers: auth })).json();
    check('renaming the preset renamed the file', /스모크씬 개정/.test(moved.content || ''),
          JSON.stringify(moved).slice(0, 140));
  } else {
    check('renaming the preset renamed the file', false, 'preset name input not found');
  }
  clickButton(document.querySelector('.panel.active .left'), '원본 JSON');
  await settle(400);
  check('the raw JSON view is one click away',
        !!findButton(document.querySelector('.panel.active .left'), '폼 편집'),
        (document.querySelector('.panel.active .left')?.textContent || '').slice(0, 120));
  clickButton(document.querySelector('.panel.active .left'), '← 목록');
  await settle(300);
}

console.log('\ntest_studio_reference_tabs');
{
  // A character is handled in the LEFT column now: the 캐릭터 button swaps
  // the column to the character view, the row's switch is the selection, and
  // the row expands into the full editor - prompt, references (ONE choice:
  // charref and vibe are tabs, preset.json records refMode on save).
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  await fetch(backend.url + '/files/upload', { method: 'POST', headers: auth,
    body: JSON.stringify({ name: 'prompt.md', dir: 'studio/characters/스모크캐릭터',
      text: '---\nname: 스모크캐릭터\nenabled: true\n---\n## 프롬프트\n1girl' }) });
  await fetch(backend.url + '/files/upload', { method: 'POST', headers: auth,
    body: JSON.stringify({ name: 'preset.json', dir: 'studio/characters/스모크캐릭터',
      text: JSON.stringify({ version: 1,
        vibe: [{ file: 'v.png', strength: 0.5, enabled: true }], charref: [] }) }) });
  clickById(document, 'tab-files');
  await settle(200);
  clickById(document, 'tab-studio');
  await settle(1100);
  const explorer = () => document.querySelector('.panel.active .explorer');
  clickButton(explorer()?.querySelector('.toolbtns'), '캐릭터');
  await settle(500);
  const row = [...(explorer()?.querySelectorAll('.pickrow') ?? [])]
    .find((r) => /스모크캐릭터/.test(r.textContent || ''));
  check('the 캐릭터 button lists the cards in the left column', !!row,
        (explorer()?.textContent || '').slice(0, 200));
  // §1-31: dense rows, and the enable control is a slide toggle, not a checkbox.
  check('the cast rows are compact', !!row?.classList.contains('compact'), row?.className);
  check('with a slide toggle for enable', !!row?.querySelector('.switch input[type=checkbox]'));
  row?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  const inline = explorer()?.querySelector('.charinline');
  check('clicking the row opens the editor as the column (← 목록 to return)',
        !!inline && !!findButton(explorer(), '← 목록'),
        (explorer()?.textContent || '').slice(0, 160));
  // Sections [프롬프트 | 레퍼런스], and inside 레퍼런스 the [캐릭터 | 바이브] pair.
  clickButton(inline, '레퍼런스');
  await settle(200);
  const tabs = inline ? [...inline.querySelectorAll('button.tab')] : [];
  check('the editor is sectioned into tabs', tabs.length === 4, String(tabs.length));
  const vibeTab = tabs.find((b) => /바이브/.test(b.textContent || ''));
  check('a vibe-only legacy preset opens on the vibe tab',
        !!vibeTab?.classList.contains('on'), tabs.map((b) => b.className).join(','));
  check('the reference card shows no filename and no price',
        !/v\.png/.test(inline?.textContent || '') && !/Anlas/.test(inline?.textContent || ''),
        (inline?.textContent || '').slice(0, 200));
  check('strength rides a slider', !!inline?.querySelector('.refslider input[type=range]'));
  check('adding an image is a button, not an open form',
        !!findButton(inline, '＋ 이미지') && !inline?.querySelector('input[type=file]:not([style*="none"])'));
  check('the long reference explainers are gone',
        !/확정으로 나갑니다/.test(inline?.textContent || ''));
  clickButton(inline, '프롬프트');
  await settle(100);
  check('position folds under 고급', /고급/.test(inline?.textContent || ''));
  // §1-78: saving keeps the open editor (no rebuild, no re-read of its
  // images), refreshes only the character list data, and sends no
  // panel-wide change (the title-row counters stay quiet).
  const editorBefore = explorer()?.querySelector('.charinline');
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { seen.push(new URL(String(url)).pathname); return realFetch(url, opts); };
  // The title row's 8s poll skips hidden pages; holding it off keeps a poll
  // that happens to land in this window from reading as an emit (an emit's
  // refresh ignores visibility, so it would still show here).
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  try {
    clickButton(inline, '저장');
    await settle(2200);
  } finally {
    globalThis.fetch = realFetch;
    delete document.visibilityState;
  }
  check('saving a character keeps the same editor on screen',
        !!editorBefore && explorer()?.querySelector('.charinline') === editorBefore);
  check('and re-reads only the character list', seen.filter((p) => p === '/studio/list').length === 1,
        seen.join(' '));
  check('without setting off the title-row counters',
        !seen.includes('/workspace/dirty') && !seen.includes('/actions'), seen.join(' '));
  const preset = await (await fetch(backend.url + '/files/read?path='
    + encodeURIComponent('studio/characters/스모크캐릭터/preset.json'), { headers: auth })).json();
  check('preset.json records refMode', /"refMode":\s*"vibe"/.test(preset.content || ''),
        (preset.content || '').slice(0, 160));
  clickButton(explorer(), '← 목록');
  await settle(300);
  clickButton(explorer(), '← 프롬프트');
  await settle(300);
}

console.log('\ntest_studio_request_settings');
{
  // The sampling parameters live behind the ⚙ 요청 설정 modal and the whole
  // set rides spec.params - what you see is what the backend receives.
  clickById(document, 'tab-studio');
  await settle(400);
  clickButton(document.querySelector('.panel.active .explorer'), '⚙ 요청 설정'); // §1-35: the left column's tool row
  await settle(400);
  const dlg = [...document.querySelectorAll('.modalback')].pop();
  check('요청 설정 opens as a modal', /요청 설정/.test(dlg?.textContent || ''),
        (dlg?.textContent || '').slice(0, 200));
  check('sampler and UC preset are in the modal',
        [...(dlg?.querySelectorAll('select option') ?? [])].some((o) => o.value === 'k_euler_ancestral')
        && [...(dlg?.querySelectorAll('select option') ?? [])].some((o) => (o.textContent || '') === 'Heavy'));
  const orig = globalThis.fetch;
  let planBody = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).endsWith('/studio/plan') && opts?.body) planBody = JSON.parse(opts.body);
    return orig(url, opts);
  };
  try {
    clickButton(dlg, '계획 보기');
    await settle(900);
  } finally { globalThis.fetch = orig; }
  check('the request carries the full parameter set',
        planBody?.params?.cfg_rescale === 0.4
        && planBody?.params?.sampler === 'k_euler_ancestral'
        && planBody?.params?.noise_schedule === 'karras'
        && planBody?.params?.qualityToggle === false
        && planBody?.params?.ucPreset === 2
        && planBody?.params?.steps === 28,
        JSON.stringify(planBody?.params));
  pressEscape(document);
  await settle(200);

  // §1-90: unsaved style PROMPT edits are not what the backend reads, so a
  // run asks first; 취소 sends nothing, and 되돌리기 leaves no edit behind.
  const pos = document.querySelector('.panel.active .filetree .stylesaved textarea');
  if (pos) {
    const before = pos.value;
    pos.value = before + ', 미저장 런';
    pos.dispatchEvent(new window.Event('input', { bubbles: true }));
    let generated = 0;
    globalThis.fetch = async (url, opts) => {
      if (String(url).endsWith('/studio/generate')) generated += 1;
      return orig(url, opts);
    };
    try {
      document.querySelector('.panel.active .studio-run-footer button.primary')
        ?.dispatchEvent(new window.Event('click', { bubbles: true }));
      await settle(300);
      const ask = [...document.querySelectorAll('.modalbox')].find((m) => m.querySelector('.unsavedask'));
      check('a run with unsaved style prompt edits asks first', !!ask && /저장하고 생성/.test(ask?.textContent || ''),
            (ask?.textContent || '(no ask)').slice(0, 160));
      clickButton(ask, '취소');
      await settle(300);
      check('and 취소 starts nothing', generated === 0, String(generated));
    } finally { globalThis.fetch = orig; }
    clickButton(document.querySelector('.panel.active .stylesavebar'), '되돌리기');
    await settle(300);
    check('되돌리기 leaves the style clean', document.querySelector('.panel.active .filetree .stylesaved textarea')?.value === before);
  } else {
    check('the style block is on screen for the run guard', false);
  }
}

console.log('\ntest_studio_bottom_strip');
{
  // The 잡 히스토리 tab is gone: recent results ride a strip fixed under
  // every centre view, and the running job's fold-out (jobSection) belongs
  // to the batch tab's live box. A strip cell opens big in the 1장 tab.
  const job = {
    id: 'job_smoke1', kind: 'studio_generate', state: 'partial', error: null,
    created_at: Date.now() / 1000 - 60, updated_at: Date.now() / 1000,
    payload: {
      done: 1, total: 3,
      saved: ['studio/images/큐/하나-a-20260830-120000-1.png'],
      failed: [{ name: '하나-c-20260830-120000-1.png', error: '테스트 실패' }],
      items: [{ name: '하나-a-20260830-120000-1.png', scene: 'a' },
              { name: '하나-b-20260830-120000-1.png', scene: 'b' },
              { name: '하나-c-20260830-120000-1.png', scene: 'c' }],
      anlasBefore: null, anlasAfter: null,
    },
    result: { saved: 1, failed: 1, anlasSpent: 0 },
  };
  let mockJobs = [job];
  let cancelledId = '';
  clickById(document, 'tab-files');
  await settle(400);
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('/studio/job')) {
      const id = new URL(u).searchParams.get('id');
      let body = id ? mockJobs.find(j => j.id === id) : { jobs: mockJobs };
      if (u.includes('/cancel')) {
        cancelledId = JSON.parse(opts.body).id;
        const target = mockJobs.find(j => j.id === cancelledId);
        if (target) target.state = 'cancelled';
        body = { ok: true, job: target };
      } else if (u.includes('/preview')) body = {};
      return new Response(JSON.stringify(body), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    return orig(url, opts);
  };
  try {
    // COMING BACK re-reads the library and the job list into the strip.
    clickById(document, 'tab-studio');
    await settle(900);
    const centre = () => document.querySelector('.panel.active .centrebody');
    check('the history tab is gone from the centre tabs',
          !/잡 히스토리/.test(document.querySelector('.panel.active .centretabs')?.textContent || ''));
    const strip = document.querySelector('.panel.active .genstrip');
    check('the bottom strip is mounted under the centre', !!strip);
    check('the strip holds the saved image as a cell', !!strip?.querySelector('.stripcell'),
          (strip?.textContent || '').slice(0, 160));
    check('the strip head counts the recent saves', /최근 생성 1장/.test(strip?.textContent || ''),
          (strip?.textContent || '').slice(0, 120));
    strip?.querySelector('.stripcell')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(400);
    check('a strip cell opens in the shared original-image modal', !!document.querySelector('.artifactmodal'));
    check('original-size zoom is offered', !!findButton(document.querySelector('.artifactmodal'), '원본 크기로 확대'));
    clickButton(document.querySelector('.artifactmodal'), '원본 크기로 확대');
    check('zoom uses natural image dimensions', !!document.querySelector('.artifactbody.original-size'));
    pressEscape(document);
    // The batch tab shows the queue only - results moved out.
    clickButton(document.querySelector('.panel.active .centretabs'), '배치');
    await settle(500);
    check('the batch tab carries no result sections', !centre()?.querySelector('.jobsec'),
          (centre()?.textContent || '').slice(0, 160));
    mockJobs = [
      { ...job, id: 'job_ai_first', state: 'running', result: null },
      { ...job, id: 'job_ai_second', state: 'pending', result: null },
    ];
    clickById(document, 'tab-files');
    await settle(100);
    clickById(document, 'tab-studio');
    await settle(900);
    // The queue is one folded line (실행 n · 대기 n) over its rows (§1-101);
    // a row names the job by its content and keeps the id in its tooltip.
    const queueLine = document.querySelector('.studio-job-list .jobqueue > summary')?.textContent || '';
    check('the server queue is one line counting running and waiting', /실행 1 · 대기 1/.test(queueLine), queueLine);
    const jobRows = [...document.querySelectorAll('.studio-job-list .jobqueuelist .row')];
    check('all active AI jobs appear together in the batch view', jobRows.length === 2);
    const secondRow = jobRows.find(row => row.title === 'job_ai_second');
    secondRow?.querySelector('button')?.click();
    await settle(500);
    check('a job row cancels its own job, not the selected first job', cancelledId === 'job_ai_second');
    const ids = () => [...document.querySelectorAll('.studio-job-list .jobqueuelist .row')].map((r) => r.title);
    check('the remaining running job stays visible',
      ids().includes('job_ai_first') && !ids().includes('job_ai_second'), ids().join(','));
    mockJobs[0].state = 'done';
    mockJobs[0].result = job.result;
    await settle(1800);
  } finally { globalThis.fetch = orig; }
  clickButton(document.querySelector('.panel.active .centretabs'), '1장');
  await settle(300);
}

console.log('\ntest_studio_reservations');
{
  // The queue is a MAP: counts pile up per scene card (and per cast), a
  // preset switch never resets them, and 씬 생성 drains everything into ONE
  // job as explicit entries - each with its own count.
  clickById(document, 'tab-studio');
  await settle(600);
  clickButton(document.querySelector('.panel.active .centretabs'), '배치');
  await settle(500);
  const centre = () => document.querySelector('.panel.active .centrebody');
  // Pick the scene preset made earlier (스모크씬 개정).
  centre()?.querySelector('.presetnow .chev')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(500);
  const pickModal = [...document.querySelectorAll('.modalback')].pop();
  const presetRow = [...(pickModal?.querySelectorAll('.pickrow') ?? [])]
    .find((r) => /스모크씬 개정/.test(r.textContent || ''));
  [...(presetRow?.querySelectorAll('button') ?? [])].find((b) => (b.textContent || '') === '선택')
    ?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);

  const card = [...(centre()?.querySelectorAll('.scenecard') ?? [])]
    .find((c) => /happy/.test(c.textContent || ''));
  check('the preset unfolds into scene cards', !!card, (centre()?.textContent || '').slice(0, 200));
  clickButton(card, '＋');
  await settle(400);
  clickButton([...(document.querySelectorAll('.panel.active .scenecard') ?? [])]
    .find((c) => /happy/.test(c.textContent || '')), '＋');
  await settle(400);
  check('reservations pile up on the card and the submit counts them',
        !!findButton(centre(), '씬 생성 2장'), (centre()?.textContent || '').slice(0, 300));
  check('the queue summary lists the reservation', /예약 목록 — 총 2장/.test(centre()?.textContent || ''));

  // Submit: one job, explicit entries.
  const orig = globalThis.fetch;
  let genBody = null;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith('/studio/generate') && opts?.body) {
      genBody = JSON.parse(opts.body);
      return new Response(JSON.stringify({ jobId: 'job_resv1', total: 2,
        estimate: { images: 2, vibeEncodes: 0, anlasCertain: 0, note: '' } }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('/studio/job')) {
      return new Response(JSON.stringify({
        id: 'job_resv1', kind: 'studio_generate', state: 'done', error: null,
        created_at: Date.now() / 1000, updated_at: Date.now() / 1000,
        payload: { done: 2, total: 2, saved: [], failed: [], items: [], anlasBefore: null, anlasAfter: null },
        result: { saved: 2, failed: 0, anlasSpent: 0 }, jobs: [],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return orig(url, opts);
  };
  try {
    clickButton(centre(), '씬 생성 2장');
    await settle(1200);
  } finally { globalThis.fetch = orig; }
  check('the submit is ONE job of explicit entries',
        Array.isArray(genBody?.entries) && genBody.entries.length === 1
        && genBody.entries[0].scene === 'happy' && genBody.entries[0].count === 2
        && /스모크씬 개정\.json$/.test(String(genBody.entries[0].scenePreset)),
        JSON.stringify(genBody?.entries));
  check('the spec no longer carries a characterName form value',
        !('characterName' in (genBody || {})), JSON.stringify(Object.keys(genBody || {})));
  await settle(800);
  check('a drained queue reads zero',
        !!findButton(document.querySelector('.panel.active .centrebody'), '씬 생성 0장')
        || /씬 생성 0장/.test(document.querySelector('.panel.active .centrebody')?.textContent || ''),
        (document.querySelector('.panel.active .centrebody')?.textContent || '').slice(0, 160));
}

console.log('\ntest_studio_stays_scoped');
{
  // One switch = one meta write (+ the debounced dry plan). The old
  // behaviour was a full five-request library re-read per click.
  clickById(document, 'tab-studio');
  await settle(1200);
  const explorer = () => document.querySelector('.panel.active .explorer');
  clickButton(explorer()?.querySelector('.toolbtns'), '캐릭터');
  await settle(400);
  const row = [...(explorer()?.querySelectorAll('.pickrow') ?? [])]
    .find((r) => /스모크캐릭터/.test(r.textContent || ''));
  const toggle = row?.querySelector('input[type=checkbox]');
  check('the character row is on screen', !!toggle,
        (explorer()?.textContent || '').slice(0, 160));
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push(String(url).replace(backend.url, ''));
    return orig(url, opts);
  };
  try {
    toggle.checked = false;
    toggle?.dispatchEvent(new window.Event('change', { bubbles: true }));
    await settle(1500);
  } finally { globalThis.fetch = orig; }
  const listCalls = calls.filter((u) => u.includes('/studio/list')).length;
  const fileCalls = calls.filter((u) => u.includes('/files?') || u.endsWith('/files')).length;
  check('a toggle costs one meta write, not a library re-read',
        calls.some((u) => u.includes('/studio/meta')) && listCalls === 0 && fileCalls === 0,
        JSON.stringify(calls).slice(0, 240));
  clickButton(explorer(), '← 프롬프트');
  await settle(200);

  // The left tab choice is remembered.
  clickButton(document.querySelector('.panel.active .studiotabs'), 'OUTPUT');
  await settle(200);
  check('the left tab is remembered',
        localStorage.getItem('hina.studioLeftTab') === 'output',
        String(localStorage.getItem('hina.studioLeftTab')));
  clickButton(document.querySelector('.panel.active .studiotabs'), '프롬프트');
  await settle(200);
}

console.log('\ntest_studio_screen_mode');
{
  // The agent is told the truth about the third screen: while the studio tab
  // is open, /chat carries mode:'studio' instead of the stale edit half.
  clickById(document, 'tab-studio');
  await settle(300);
  const orig = globalThis.fetch;
  let chatBody = null;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith('/session') && opts?.body) {
      return new Response(JSON.stringify({ sessionId: 'smoke-mode' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.endsWith('/chat') && opts?.body) {
      chatBody = JSON.parse(opts.body);
      return new Response('{"type":"done"}\n', {
        status: 200, headers: { 'Content-Type': 'application/x-ndjson' },
      });
    }
    return orig(url, opts);
  };
  try {
    const input = document.querySelector('.panel.active .agentinput');
    input.value = '화면 확인';
    document.querySelector('.panel.active .sendbtn')
      ?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(800);
  } finally {
    globalThis.fetch = orig;
  }
  check('the studio tab reports mode studio to /chat', chatBody?.mode === 'studio',
        JSON.stringify(chatBody));
}

console.log('\ntest_staged_asset_writeback');
{
  const { stagedAssetSmoke } = await import('./staged_assets_smoke.mjs');
  await stagedAssetSmoke({ backend, host, document, window, settle, clickButton, check, root: ROOT });
}

console.log('\ntest_markdown_workspace_images');
{
  // A reply containing ![alt](space path) renders the image through the blob
  // pipeline; a scheme or an escape degrades to the alt text. The image file
  // is real (uploaded to the backend); only /chat is faked.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    .concat(Array(40).fill(0))).toString('base64');
  await fetch(backend.url + '/files/upload', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '마크그림.png', base64: png, dir: 'projects/그림들' }),
  });

  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith('/session') && opts?.body) {
      return new Response(JSON.stringify({ sessionId: 'smoke-md-img' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.endsWith('/chat') && opts?.body) {
      const lines = [
        JSON.stringify({ type: 'text', text: '결과: ![그림](projects/그림들/마크그림.png) 그리고 ![밖](https://example.com/x.png) 와 ![탈출](../../etc/passwd)' }),
        JSON.stringify({ type: 'done' }),
      ].join(String.fromCharCode(10)) + String.fromCharCode(10);
      return new Response(lines, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    return orig(url, opts);
  };
  try {
    const input = document.querySelector('.panel.active .agentinput');
    input.value = '이미지 렌더 확인';
    document.querySelector('.panel.active .sendbtn')
      ?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(1200);
  } finally {
    globalThis.fetch = orig;
  }
  const bubble = [...document.querySelectorAll('.panel.active .bubble.assistant')].pop();
  check('a space image renders as an <img>', !!bubble?.querySelector('.wsimg img'),
        (bubble?.textContent || '').slice(0, 160));
  check('an external URL degrades to its alt text',
        /\[이미지: 밖\]/.test(bubble?.textContent || ''), (bubble?.textContent || '').slice(0, 200));
  check('an escaping path degrades too',
        /\[이미지: 탈출\]/.test(bubble?.textContent || ''), (bubble?.textContent || '').slice(0, 200));
}

console.log('\ntest_artifact_and_images_events');
{
  // The two side events: an artifact opens the centre card mid-turn and
  // leaves a reopen chip; an images event renders a thumbnail strip. The
  // artifact file is real; only /chat is faked.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  await fetch(backend.url + '/files/upload', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ name: '보고서.md', dir: 'projects/그림들',
      text: '# 스모크 보고서' + String.fromCharCode(10) + '본문 한 줄' }),
  });
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.endsWith('/session') && opts?.body) {
      return new Response(JSON.stringify({ sessionId: 'smoke-artifact' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.endsWith('/chat') && opts?.body) {
      const lines = [
        JSON.stringify({ type: 'artifact', path: 'projects/그림들/보고서.md', title: '스모크 보고서', kind: 'markdown' }),
        JSON.stringify({ type: 'images', paths: ['projects/그림들/마크그림.png'], label: '배치 스모크' }),
        JSON.stringify({ type: 'done' }),
      ].join(String.fromCharCode(10)) + String.fromCharCode(10);
      return new Response(lines, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    return orig(url, opts);
  };
  try {
    const input = document.querySelector('.panel.active .agentinput');
    input.value = '아티팩트 확인';
    document.querySelector('.panel.active .sendbtn')
      ?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(1400);
  } finally {
    globalThis.fetch = orig;
  }
  const av = document.querySelector('.modalback .artifactview');
  check('an artifact event opens the artifact modal', !!av,
        (document.querySelector('.panel.active .left')?.textContent || '').slice(0, 120));
  check('with the title and the rendered body',
        /스모크 보고서/.test(av?.textContent || '') && !!av?.querySelector('.md-h, .md-p'),
        (av?.textContent || '').slice(0, 160));
  const chip = [...document.querySelectorAll('.panel.active .artifactchip')].pop();
  check('the log keeps a reopen chip', !!chip && /스모크 보고서/.test(chip.textContent || ''));
  check('an images event renders a thumbnail strip',
        !!document.querySelector('.panel.active .imgstrip .wsimg'),
        (document.querySelector('.panel.active .agentlog')?.textContent || '').slice(-200));
  document.querySelector('.modalback .modalhead .iconbtn')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  chip?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(700);
  check('the chip reopens the artifact', !!document.querySelector('.modalback .artifactview'));
  document.querySelector('.modalback .modalhead .iconbtn')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
}

console.log('\ntest_studio_selector');
{
  const reviewFetch = globalThis.fetch;
  const reviewDpr = window.devicePixelRatio;
  const reviewWidths = [];
  window.devicePixelRatio = 3;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('/files/thumb') && opts?.body) reviewWidths.push(JSON.parse(opts.body).w);
    return reviewFetch(url, opts);
  };
  // Put candidates in the library through the backend, then drive the
  // selector the way a person does: look at a group, pick one, check the
  // unreadable names are shown rather than hidden.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  // A real PNG signature plus padding: the length has to be a multiple of 4 or
  // the backend's base64 decode refuses it.
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    .concat(Array(40).fill(0))).toString('base64');
  // Two current-format names, one legacy three-token name (character-outfit-
  // emotion): the default parser must read the emotion out of both.
  for (const name of ['하나-happy-20260829-120000-1.png',
                      '하나-happy-20260829-120000-2.png',
                      '하나-교복-sad-20260829-120000-1.png',
                      '규칙에 안 맞는 이름.png']) {
    await fetch(backend.url + '/files/upload', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ name, base64: png, dir: 'studio/images/고르기' }),
    });
  }

  // The tab was opened earlier in this run, so its listing is stale: go away
  // and come back, which is what a person does too.
  clickById(document, 'tab-files');
  await settle(200);
  clickById(document, 'tab-studio');
  await settle(400);
  await settle(900);
  // The tree is behind the OUTPUT tab now; walk into the new folder there.
  clickButton(document.querySelector('.panel.active .studiotabs'), 'OUTPUT');
  await settle(300);
  const openFolder = (label) => [...document.querySelectorAll('.panel.active .explorer .treebranch')]
    .find((r) => (r.textContent || '').includes(label));
  if (!openFolder('고르기')) {
    openFolder('output')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(500);
  }
  openFolder('고르기')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1500);
  check('high-density review requests sharp thumbnails instead of 360px', reviewWidths.some(w => w >= 1024 && w <= 1536), JSON.stringify(reviewWidths));
  globalThis.fetch = reviewFetch;
  window.devicePixelRatio = reviewDpr;

  const text = () => document.querySelector('.panel.active')?.textContent || '';
  // A folder click lands on the 검수 tab (the selector); the tidy-up grid is
  // one button away (정리) and 검수하기 comes back.
  check('a folder click opens the 검수 tab',
        [...document.querySelectorAll('.panel.active .centretabs .tab')]
          .some((b) => b.classList.contains('on') && /검수/.test(b.textContent || '')),
        (document.querySelector('.panel.active .centretabs')?.textContent || ''));
  check('the left column is held on OUTPUT',
        [...document.querySelectorAll('.panel.active .studiotabs .tab')]
          .some((b) => b.classList.contains('on') && /OUTPUT/.test(b.textContent || '')));
  // §1-40: 검수 ⇄ 썸네일 is one switch on the head row.
  clickButton(document.querySelector('.panel.active .left'), '썸네일');
  await settle(500);
  check('썸네일 opens the tidy-up grid', !!document.querySelector('.panel.active .foldergrid'),
        text().slice(0, 160));
  clickButton(document.querySelector('.panel.active .left .segctl'), '검수'); // §1-40: the head switch
  await settle(1200);
  check('애셋 채택 is the export and 봇에 반영 waits for a selected/ folder',
        !!findButton(document.querySelector('.panel.active .left'), '애셋 채택')
        && !findButton(document.querySelector('.panel.active .left'), '봇에 반영'),
        text().slice(0, 200));
  check('the selector opens on the group cards',
        !!document.querySelector('.panel.active .groupcard'), text().slice(0, 160));
  // §1-62: the advanced verbs sit behind the ⋯ menu on the tools row.
  const seltools = document.querySelector('.panel.active .seltools');
  check('selection reset is gone and the ⋯ menu holds the advanced verbs',
        !!seltools && !findButton(seltools, '선택 해제') && !findButton(seltools, '에셋 규칙')
        && !!seltools.querySelector('button[aria-label="고급"]'),
        (seltools?.textContent || text()).slice(0, 200));
  seltools?.querySelector('button[aria-label="고급"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  check('the ⋯ menu lists rule · AI 재검수 · 에셋 규칙 · 부족분 · 폴더 정리',
        ['그룹 규칙 바꾸기', 'AI 재검수', '에셋 규칙', '캐릭터 부족분', '폴더 정리']
          .every((label) => !!findButton(document.querySelector('.ctxmenu') || document.body, label)),
        document.querySelector('.ctxmenu')?.textContent || '(no menu)');
  clickButton(document.querySelector('.ctxmenu') || document.body, '에셋 규칙');
  await settle(400);
  {
    const dialog = document.querySelector('.modalback');
    check('project rule editor loads', /명명 규칙/.test(dialog?.textContent || ''));
    clickButton(dialog, '규칙 추가');
    clickButton(dialog, '세트 추가');
    clickButton(dialog, '슬롯 추가');
    const emotion = [...(dialog?.querySelectorAll('label.field') || [])]
      .find(l => l.querySelector('span')?.textContent === 'emotion')?.querySelector('input');
    if (emotion) { emotion.value = 'happy'; emotion.dispatchEvent(new window.Event('input', { bubbles: true })); }
    clickButton(dialog, '규칙·세트 저장');
    await settle(400);
    const contract = await (await fetch(backend.url + '/studio/asset-rules?project=' + encodeURIComponent('고르기'), { headers: auth })).json();
    check('rule and set editor saves a validated contract through HTTP',
          contract.revision === 1 && contract.sets?.[0]?.slots?.[0]?.fields?.emotion === 'happy',
          (dialog?.textContent || '').slice(-300));
    dialog?.querySelector('.modalhead .iconbtn')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(100);
  }
  // 그룹별: one representative card per group, its count on it.
  const card = (key) => [...document.querySelectorAll('.panel.active .groupcard')]
    .find((c) => (c.textContent || '').includes(key));
  check('groups read as representative cards with counts',
        !!card('happy') && /2장/.test(card('happy')?.textContent || '') && !!card('sad'),
        text().slice(0, 200));
  // §1-52: a free-form name is a group of its own under the default rule -
  // shown as a card, never 못 읽음 (a custom regex that misses still reports).
  check('a free-form name is its own group card, not 못 읽음',
        !!card('규칙에 안 맞는 이름') && !/안 맞는 파일/.test(text()), text().slice(0, 300));

  // Click a card → the group unfolds; pick one; ← 그룹 goes back (15).
  card('happy')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(400);
  const cells = document.querySelectorAll('.panel.active .selcell');
  check('unfolding a group lists its candidates', cells.length === 2, String(cells.length));
  // §1-42: an AI suggestion seeded in the selection file shows on the cell.
  {
    const sel = await (await fetch(backend.url + '/studio/selection?folder=' + encodeURIComponent('studio/output/고르기'), { headers: auth })).json();
    const cur = (sel && sel.selections) || {};
    cur['하나-happy-20260829-120000-2.png'] = { use: false, inpaint: false, delete: false,
      suggest: { verdict: 'inpaint', reason: '손가락 수정', by: 'smoke', at: 'now' } };
    await fetch(backend.url + '/studio/selection', { method: 'POST', headers: auth,
      body: JSON.stringify({ folder: 'studio/output/고르기', selections: cur }) });
    // Re-entering the tab re-reads the library and forgets the cached groups.
    clickById(document, 'tab-files');
    await settle(300);
    clickById(document, 'tab-studio');
    await settle(1200);
    card('happy')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(400);
    const sug = document.querySelector('.panel.active .selcell .sugline.sug-inpaint');
    // §1-62: AI 재검수 moved into the ⋯ menu on the tools row.
    document.querySelector('.panel.active .seltools button[aria-label="고급"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(150);
    check('the 검수 ⋯ menu offers AI 재검수 (§1-46, §1-62)',
          !!findButton(document.querySelector('.ctxmenu') || document.body, 'AI 재검수'),
          document.querySelector('.ctxmenu')?.textContent || '(no menu)');
    document.body.dispatchEvent(new window.Event('mousedown', { bubbles: true }));
    document.body.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(150);
    check('a seeded AI suggestion shows on the candidate', !!sug && /AI 제안: 수정/.test(sug.textContent || ''),
          (document.querySelector('.panel.active .left')?.textContent || '').slice(0, 200));
    clickButton(sug, '적용');
    await settle(200);
    const cellOf = sug?.closest('.selcell');
    check('적용 turns the suggestion into the 수정 flag', !!cellOf && cellOf.classList.contains('fixing')
          && !cellOf.querySelector('.sugline.sug-inpaint'), cellOf?.className);
  }
  check('each offers the three flags (대표 retired, §1-39)',
        (cells[0]?.querySelectorAll('.selflags button') || []).length === 3);
  const useBtn = [...(cells[0]?.querySelectorAll('.selflags button') || [])]
    .find((b) => b.textContent === '채택');
  useBtn?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(400);
  check('choosing one marks it', !!document.querySelector('.panel.active .selcell.picked'));
  clickButton(document.querySelector('.panel.active .left'), '← 전체 그룹');
  await settle(300);
  check('back on the cards, the chosen group reads 선택 1',
        /선택 1/.test(card('happy')?.textContent || ''), (card('happy')?.textContent || ''));

  // 전체: one flat grid of every candidate.
  clickButton(document.querySelector('.panel.active .left'), '전체');
  await settle(300);
  check('전체 lists every candidate flat',
        document.querySelectorAll('.panel.active .selcell').length >= 3,
        String(document.querySelectorAll('.panel.active .selcell').length));
  clickButton(document.querySelector('.panel.active .left'), '그룹별');
  await settle(300);

  // Groups with nothing chosen surface as 부족분 - the export placeholders,
  // shown before the export, with a button that reserves them for the next
  // batch (the 분류 → 부족분 → 다음 배치 cycle).
  // §1-62: the names are links into their group; the reservation is in ⋯.
  check('groups with no 채택 surface as 채택 없는 그룹 with name links (§1-39, §1-62)',
        /채택 없는 그룹/.test(text()) && document.querySelectorAll('.panel.active .missinglist .linkbtn').length >= 1,
        text().slice(0, 300));

  // §1-30/§1-62: the rule editor opens from the ⋯ menu; tokens MULTI-select.
  const openRuleMenu = async () => {
    document.querySelector('.panel.active .seltools button[aria-label="고급"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(150);
    return findButton(document.querySelector('.ctxmenu') || document.body, '그룹 규칙 바꾸기');
  };
  const ruleBtn = await openRuleMenu();
  check('the rule editor is one menu entry that says what the rule produced', !!ruleBtn && /그룹 \d+/.test(ruleBtn.textContent || ''),
        document.querySelector('.ctxmenu')?.textContent || document.querySelector('.panel.active .left')?.textContent?.slice(0, 160) || '');
  ruleBtn?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);
  const rulePop = () => [...document.querySelectorAll('.popover')].pop();
  const chips = [...(rulePop()?.querySelectorAll('.tokenchip') ?? [])];
  check('the first filename is split into token chips', chips.length >= 2,
        chips.map((c) => c.textContent).join(' | '));
  // §1-33: a chip is [idx][token]; the index badge is its first span.
  const chipIdx = (c) => c.querySelector('.idx')?.textContent || (c.textContent || '').split('·')[0];
  const second = chips.find((c) => chipIdx(c) === '2');
  second?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1600);
  check('picking the 2nd token regroups by it (교복 becomes a group)',
        !!card('교복'), text().slice(0, 260));
  // Multi-select: token 1 JOINS token 2 - the key reads 하나-교복 (§1-30).
  const firstChip = [...(rulePop()?.querySelectorAll('.tokenchip') ?? [])]
    .find((c) => chipIdx(c) === '1');
  firstChip?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1600);
  check('a second token joins the key (multi-select)',
        !!card('하나-교복'), text().slice(0, 260));
  // 자동 restores the built-in stamp-anchored rule for later runs.
  clickButton(rulePop(), '자동');
  await settle(1000);
  check('자동 goes back to the built-in rule', !!card('happy') && !!card('sad'),
        text().slice(0, 200));
  pressEscape(document);
  await settle(200);
}

console.log('\ntest_files_copy_and_previews');
{
  // The path crumb gets a copy button, and 미리보기 works from any level:
  // the studio root's images all live in subfolders, which used to mean no
  // grid toggle and no thumbnails there at all.
  clickById(document, 'tab-files');
  await settle(900);
  // The selector test uploaded straight to the backend (no rev bump), so
  // refresh the listing the way a person would.
  clickByTitle(document.querySelector('.panel.active'), '새로고침');
  await settle(900);
  const row = [...document.querySelectorAll('.panel.active .treerow')]
    .find((r) => /스튜디오/.test(r.textContent || ''));
  check('the studio area is in the tree', !!row);
  row?.querySelector('.treebranch')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(500);
  const bar = document.querySelector('.panel.active .filebar');
  const copy = [...(bar?.querySelectorAll('button') ?? [])].find((b) => b.title === '경로 복사');
  check('the path has a copy button', !!copy, bar?.textContent || '');
  copy?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  check('copying acknowledges', copy?.textContent === '복사됨', copy?.textContent || '');
  const auth2 = { Authorization: 'Bearer plugin-smoke-token' };
  const ls = await (await fetch(backend.url + '/files?prefix=studio/images', { headers: auth2 })).json();
  // The view toggle is an icon; its title says which way it flips.
  const gridToggle = () => [...(bar?.querySelectorAll('button') ?? [])]
    .find((b) => /^미리보기|^목록 보기/.test(b.getAttribute('title') || ''));
  check('a folder whose images are all nested still offers the grid', !!gridToggle(),
        'bar=' + (bar?.textContent || '') + ' | backend files='
        + JSON.stringify((ls.areas?.[0]?.files ?? []).map((f) => f.path)).slice(0, 200));
  const gt = gridToggle();
  if (gt && /^미리보기/.test(gt.getAttribute('title') || '')) {
    gt.dispatchEvent(new window.Event('click', { bubbles: true }));
  }
  await settle(700);
  check('folder cells preview their first nested image',
        !!document.querySelector('.panel.active .fcell .foldertag'),
        (document.querySelector('.panel.active .filelist')?.textContent || '').slice(0, 160));
}

console.log('\ntest_bot_switch_resets_workspace_and_agent');
{
  // Earlier scenarios selected another chat in Hina; settle the host's live
  // chat first so the repeat-open assertion compares the same bot AND chat.
  await registered[0].cb();
  await settle(700);
  clickById(document, 'tab-files');
  await settle(500);
  const previousPanel = document.querySelector('.panel.active .agentpanel');
  previousPanel.querySelector('.agentlog').textContent = 'PREVIOUS BOT AI CONVERSATION';
  previousPanel.querySelector('.agentinput').value = 'previous bot unsent draft';
  // Reopening the SAME bot keeps the active conversation and draft.
  await registered[0].cb();
  await settle(700);
  check('same bot reopen retains the agent panel', document.querySelector('.panel.active .agentpanel') === previousPanel);
  check('same bot reopen retains the draft', previousPanel.querySelector('.agentinput').value === 'previous bot unsent draft');

  const project = 'New Switch Bot';
  mkdirSync(join(backend.data, 'space', 'projects', project), { recursive: true });
  writeFileSync(join(backend.data, 'space', 'projects', project, 'new-bot.md'), 'new bot project');
  // The same host slot is reused, just like selecting a newly created card.
  await host.api.setCharacterToIndex(0, { chaId: 'new-switch-bot', name: project, description: '',
    chats: [makeChat('new-switch-chat', 'New chat', 0)], chatPage: 0 });
  const sessionReads = [];
  let switchedWorkspace;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/session' && (!opts?.method || opts.method === 'GET')) sessionReads.push(parsed.searchParams.get('chatKey'));
    const response = await originalFetch(url, opts);
    if (parsed.pathname === '/workspace' && opts?.method === 'POST') switchedWorkspace = (await response.clone().json()).workspace;
    return response;
  };
  try { await registered[0].cb(); await settle(1300); }
  finally { globalThis.fetch = originalFetch; }
  const nextPanel = document.querySelector('.panel.active .agentpanel');
  check('changing bots replaces the shared agent panel', !!nextPanel && nextPanel !== previousPanel);
  check('previous bot AI messages are cleared', !nextPanel?.textContent.includes('PREVIOUS BOT AI CONVERSATION'));
  check('previous bot draft is cleared', nextPanel?.querySelector('.agentinput')?.value === '');
  // §1-100: the conversation last had on the previous bot is shown with a
  // "continue here?" banner; otherwise the new bot's own conversation loads.
  const ownKey = switchedWorkspace?.chats[0]?.chatKey;
  const carried = !!nextPanel?.querySelector('.carrybanner');
  check('new bot loads its own conversation context or offers to carry the last one',
    sessionReads.length > 0 && (carried || sessionReads.at(-1) === ownKey)
    && (carried ? /이어갈까요/.test(nextPanel.textContent) : true), JSON.stringify({ sessionReads, ownKey, carried }));
  check('workspace selects the new bot project', /New Switch Bot/.test(document.querySelector('.panel.active .filepad')?.textContent || ''));
  check('new bot project files are visible', /new-bot.md/.test(document.querySelector('.panel.active .filepad')?.textContent || ''));
}

console.log('\ntest_mcp_switch');
{
  const mcpStatus = async () => (await fetch(backend.url + '/mcp/status', {
    method: 'POST', headers: { Authorization: 'Bearer ' + backend.token, 'Content-Type': 'application/json' }, body: '{}',
  })).json();
  const click = async (node, ms = 400) => {
    node?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(ms);
  };
  const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  // Faked in the Phase 2 shape, so this machine's Tailscale does not decide the
  // result. The install is faked too: a click must never run a real pip.
  fetchHook = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/mcp/reach') {
      return reply({
        tailscale: { cli: true, running: true, dnsName: 'node.example.ts.net.', ips: ['100.64.0.1'], serve: { proxiesPort: true } },
        bind: { host: '127.0.0.1', port: backend.port }, docker: false,
        candidates: [`http://127.0.0.1:${backend.port}/mcp`],
      });
    }
    if (path === '/mcp/install') return reply({ started: false, reason: 'smoke: no install' });
    return null;
  };
  const modalBox = () => document.querySelector('.modalbox');
  const inModal = (text) => [...(modalBox()?.querySelectorAll('button') || [])].find((b) => (b.textContent || '').includes(text));
  const closeModal = () => click([...(modalBox()?.querySelectorAll('button') || [])].find((b) => b.title === '닫기'), 900);
  const openMcpTab = async () => {
    await click(document.getElementById('open-settings'), 300);
    await click([...document.querySelectorAll('.subtab')].find((b) => (b.textContent || '').trim() === 'MCP 연결'), 1500);
  };
  const closeSettings = () => click(document.getElementById('open-settings'), 300);
  try {
    clickById(document, 'tab-chats');
    await settle(900);
    const sw = document.querySelector('header .mcpswitch');
    const group = sw?.closest('.mcpgroup');
    const more = group?.querySelector('.mcpmore');
    const reloadBtn = group?.nextElementSibling;
    check('MCP switch sits in the title row, left of reload, before the setup too',
          !!sw && sw.style.display !== 'none' && /MCP/.test(sw.textContent || '')
          && !!reloadBtn && /다시 읽어/.test(reloadBtn.title || ''),
          (group?.outerHTML || '(none)').slice(0, 200));
    check('no MCP switch left on the picker', !document.querySelector('.botcard .mcpswitch'));
    check('no split ▾ before the setup is done', more?.style.display === 'none');
    await openMcpTab();
    const tabs = [...document.querySelectorAll('.subtab')].map((b) => (b.textContent || '').trim());
    check('MCP 연결 is the second settings tab', tabs[1] === 'MCP 연결' && !tabs.includes('고급 기능'), tabs.join(','));
    await closeSettings();

    await click(sw, 1500);
    check('before the setup, the switch opens the wizard', /MCP 연결 설정/.test(modalBox()?.textContent || ''),
          (modalBox()?.textContent || '(no modal)').slice(0, 160));
    if (!backend.mcpSeeded) {
      console.log('  (no cached add-on - run tests/test_mcp.py once to cover the switch)');
      await closeModal();
      check('the header switch is still shown', sw?.style.display !== 'none');
    } else {
      // Installed, no address yet: the wizard starts on the route step.
      check('the Phase 2 reach reply drives the suggested address',
            /https:\/\/node\.example\.ts\.net\/mcp/.test(modalBox()?.textContent || ''),
            (modalBox()?.textContent || '').slice(0, 300));
      check('an existing Tailscale Serve is said', /이미 이 백엔드로 연결돼/.test(modalBox()?.textContent || ''));
      await click(inModal('127.0.0.1 (이 PC)'));
      await click(inModal('다음: 클라이언트'));
      const snippet = () => modalBox()?.querySelector('.mcpcmd')?.textContent || '';
      check('wizard shows the claude mcp add command, token masked',
            /claude mcp add -s user --transport http risu-hina .*\/mcp/.test(snippet()) && !/hmcp_/.test(snippet()), snippet());
      await click(inModal('Codex'));
      check('wizard shows the codex mcp add command (token by env var)',
            /codex mcp add risu-hina --url .*\/mcp --bearer-token-env-var RISUHINA_MCP_TOKEN/.test(snippet())
              && !/hmcp_/.test(snippet()), snippet());
      await click(inModal('Antigravity'));
      let entry = null;
      try { entry = JSON.parse(snippet())?.mcpServers?.['risu-hina']; } catch { /* not JSON */ }
      check('wizard shows the Antigravity entry (serverUrl + Bearer header)',
            /\/mcp$/.test(entry?.serverUrl || '') && /^Bearer /.test(entry?.headers?.Authorization || '')
              && !/hmcp_/.test(snippet()), snippet().slice(0, 200));
      await click(inModal('Claude Code'));
      await closeModal();
      check('the chosen address is stored', host.storage.get('mcpUrl') === `${backend.url}/mcp`, String(host.storage.get('mcpUrl')));
      check('ready: a split button, off', /MCP 연결$/.test((sw?.textContent || '').trim())
            && more?.style.display !== 'none' && sw?.getAttribute('aria-pressed') === 'false',
            (group?.outerHTML || '').slice(0, 300));

      await click(more, 900);
      const pop = () => document.querySelector('.popover .mcppop');
      check('▾ opens the popover', !!pop() && !!findButton(pop(), '설정 복사') && !!findButton(pop(), '주소 복사'));
      await click(more, 900);
      check('▾ again closes it', !pop());

      await click(sw, 900);
      let st = await mcpStatus();
      check('the switch activates the bridge with this chat',
            st.bridge?.active === true && !!st.bridge?.context?.chatKey && st.bridge?.polling === true,
            JSON.stringify(st.bridge).slice(0, 300));
      check('the switch shows on while switched on',
            sw?.classList.contains('on') === true && sw?.getAttribute('aria-pressed') === 'true',
            (sw?.className || '') + ' ' + (sw?.textContent || ''));
      // A backend restart loses the switch; the panel that still has it on
      // switches it back on by itself instead of silently dropping out.
      await fetch(backend.url + '/mcp/bridge/deactivate', {
        method: 'POST', headers: { Authorization: 'Bearer ' + backend.token, 'Content-Type': 'application/json' }, body: '{}',
      });
      await settle(2500);
      st = await mcpStatus();
      check('after the backend loses the switch, the open panel turns it back on',
            st.bridge?.active === true && sw?.classList.contains('on') === true, JSON.stringify(st.bridge).slice(0, 200));
      // Visible from every tab, not just the picker.
      await openMcpTab();
      check('the on-switch stays visible on other tabs', sw?.isConnected && sw.style.display !== 'none');
      check('the card says a loopback address only works on the backend PC',
            /같은 PC 에 있을 때만/.test(document.body.textContent || ''));
      await closeSettings();
      clickById(document, 'tab-chats');
      await settle(400);
      await click(sw, 800);
      st = await mcpStatus();
      check('switching off ends the lease', st.bridge?.active === false, JSON.stringify(st.bridge).slice(0, 200));
      check('the switch shows off again', sw?.classList.contains('on') === false && sw?.getAttribute('aria-pressed') === 'false');
      // X hides the iframe but the script keeps running: closing must switch MCP off.
      await click(sw, 900);
      st = await mcpStatus();
      check('switched on again before closing', st.bridge?.active === true, JSON.stringify(st.bridge).slice(0, 160));
      const hideCalls = host.calls.filter((c) => c === 'hideContainer').length;
      await click([...document.querySelectorAll('header button')].find((b) => b.title === '닫기'), 1200);
      st = await mcpStatus();
      check('X (닫기) switches MCP off', st.bridge?.active === false && sw?.classList.contains('on') === false,
            JSON.stringify(st.bridge).slice(0, 160));
      check('and still closes the panel', host.calls.filter((c) => c === 'hideContainer').length > hideCalls,
            host.calls.slice(-5).join(','));
    }
  } finally {
    fetchHook = null;
  }
}

console.log('\ntest_writeback_locks_at_once');
{
  // GitHub #3: a 반영 locked the panel only after the save-clock read
  // (/risu/saved, up to 8s), so a long 반영 looked idle and clickable.
  await enterBot(document);
  await settle(600);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('/risu/saved')) await settle(1500);
    return realFetch(url, opts);
  };
  try {
    clickTool(document, 'card-apply');
    await settle(400);
    clickButton(document.querySelector('.popover'), 'RisuAI에 반영');
    await settle(300);
    check('the 반영 lock is up at once, before the save-clock read returns', !!document.querySelector('.write-progress'));
    await settle(3000);
  } finally { globalThis.fetch = realFetch; }
  check('and comes down when the 반영 is done', !document.querySelector('.write-progress'));
  pressEscape(document);
  await settle(200);
}

console.log('\ntest_persona_edit');
{
  // §1-89: personas work like the bot - a backend working copy, snapshots,
  // 반영 from the bar or the title row, and the AI pane on the right.
  const auth = { Authorization: 'Bearer plugin-smoke-token' };
  const api = async (path) => (await fetch(backend.url + path, { headers: auth })).json();
  await openLanding(document, 'persona');
  await settle(800);
  const rows = [...document.querySelectorAll('.personalist .chatitem')];
  check('the personas are listed', rows.length === 2, String(rows.length));
  check('the RisuAI-selected persona is marked', /RisuAI 선택됨/.test(rows[0]?.textContent || ''), rows[0]?.textContent);
  rows[1]?.querySelector('button')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  check('a persona opens the persona tab', document.getElementById('tab-persona')?.classList.contains('active'));
  check('only the persona tab is in the bar', document.getElementById('tab-persona')?.style.display !== 'none'
        && document.getElementById('tab-meta')?.style.display === 'none' && document.getElementById('tab-editor')?.style.display === 'none');
  check('the AI pane sits on the right', !!document.querySelector('.panel.active .split.personasplit .right .agentpanel'));
  check('every persona is listed on the left', document.querySelectorAll('.panel.active .personatree .chatitem').length === 2);
  const listing = await api('/files?prefix=' + encodeURIComponent('projects/페르소나'));
  const dirs = (listing.areas || []).flatMap((a) => a.dirs || []);
  check('its project folder is made under projects/페르소나', dirs.some((d) => /projects\/페르소나\/탐정$/.test(d)), dirs.join(','));
  const ta = document.querySelector('.personaedit textarea.personaprompt');
  check('the description is in the editor', ta?.value === '사립 탐정이다.', ta?.value);
  ta.value = '사립 탐정이다. 비 오는 밤을 좋아한다.';
  ta.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(1300);
  const key = (await api('/personas')).personas?.find((p) => p.id === 'p-det')?.key || '';
  let row = await api('/persona?key=' + encodeURIComponent(key));
  check('typing saves to the backend working copy', row.work?.prompt === '사립 탐정이다. 비 오는 밤을 좋아한다.' && row.dirty === true,
        JSON.stringify(row).slice(0, 200));
  check('RisuAI is untouched until 반영', host.personas[1].personaPrompt === '사립 탐정이다.');
  await settle(800);
  check('the title-row 반영 counts the persona',
        Number(document.querySelector('header .commitchip.apply .commitn')?.textContent) >= 1,
        document.querySelector('header .commitchip.apply')?.textContent);
  // 🔖 스냅샷
  document.querySelector('.tool[data-tool="persona-snapshot"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(200);
  clickButton(document.querySelector('.popover'), '저장');
  await settle(700);
  const cps = await api('/persona/checkpoints?key=' + encodeURIComponent(key));
  check('a persona snapshot is saved', (cps.checkpoints || []).some((c) => c.kind !== 'auto'), JSON.stringify(cps).slice(0, 160));
  // The title-row popover names it next to the bot and chats.
  document.querySelector('header .commitchip.apply')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  check('the title-row 반영 lists the persona', /'탐정' 페르소나/.test(document.querySelector('.commitpop')?.textContent || ''),
        (document.querySelector('.commitpop')?.textContent || '').slice(0, 200));
  pressEscape(document);
  await settle(200);
  // 반영 from the persona bar
  const writesBefore = host.dbWrites.length;
  document.querySelector('.tool[data-tool="persona-apply"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1500);
  check('반영 wrote the persona to RisuAI', host.dbWrites.length > writesBefore
        && host.personas[1].personaPrompt === '사립 탐정이다. 비 오는 밤을 좋아한다.', JSON.stringify(host.personas[1]));
  check('and left the selected one alone', host.personas[0].personaPrompt === '선택된 페르소나');
  row = await api('/persona?key=' + encodeURIComponent(key));
  check('the baseline moved: nothing pending', row.dirty === false, JSON.stringify(row).slice(0, 200));
  // RisuAI's selected persona, switched while the panel was shut: reopening
  // re-reads the selection, and 반영 saves the edit as a new persona (a copy).
  host.selectPersona(1);
  await registered[0].cb();
  await settle(1500);
  check('reopening the panel re-reads which persona is selected',
        /선택됨/.test(document.querySelector('.panel.active .personatree .chatitem.current')?.textContent || '')
        && /사본으로 반영/.test(document.querySelector('.tool[data-tool="persona-apply"]')?.textContent || ''),
        (document.querySelector('.panel.active .personatree')?.textContent || '').slice(0, 160));
  const ta2 = document.querySelector('.personaedit textarea.personaprompt');
  ta2.value = '또 고침';
  ta2.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(1300);
  const before2 = host.personas.length;
  document.querySelector('.tool[data-tool="persona-apply"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(2000);
  const copy = host.personas[host.personas.length - 1];
  check('반영 of the selected persona leaves it alone', host.personas[1].personaPrompt === '사립 탐정이다. 비 오는 밤을 좋아한다.',
        JSON.stringify(host.personas[1]));
  check('and saves the edit as a new persona (사본)', host.personas.length === before2 + 1
        && copy?.name === '탐정 (사본)' && copy?.personaPrompt === '또 고침' && !!copy?.id && copy.id !== 'p-det'
        && copy?.icon === host.personas[1].icon,
        JSON.stringify(copy));
  check('the notice says it went to a copy', /사본/.test(document.querySelector('.shellnotice')?.textContent || ''),
        (document.querySelector('.shellnotice')?.textContent || '').slice(0, 160));
  row = await api('/persona?key=' + encodeURIComponent(key));
  check('the original working copy is back to RisuAI', row.dirty === false && row.work?.prompt === '사립 탐정이다. 비 오는 밤을 좋아한다.',
        JSON.stringify(row).slice(0, 200));
  const copyRow = ((await api('/personas')).personas || []).find((p) => p.id === copy?.id);
  check('the copy is a clean working copy, opened in the editor', !!copyRow && !copyRow.dirty
        && document.querySelector('.personaedit input:not([type=file])')?.value === '탐정 (사본)',
        JSON.stringify(copyRow).slice(0, 200));
  host.selectPersona(0);
  await settle(300);

  // A NEW persona: ＋ 새 페르소나 → name → it opens; 반영 appends it to RisuAI.
  clickButton(document.querySelector('.panel.active .personatree')?.parentElement, '새 페르소나');
  await settle(200);
  const nameBox = document.querySelector('.modalbox input');
  check('＋ 새 페르소나 asks for a name', !!nameBox);
  nameBox.value = '조수';
  clickButton(document.querySelector('.modalbox'), '만들기');
  await settle(900);
  const nameField = document.querySelector('.personaedit input:not([type=file])');
  check('the new persona opens in the editor', nameField?.value === '조수', nameField?.value);
  check('and is marked new in the list', /새로 만듦/.test(document.querySelector('.panel.active .personatree')?.textContent || ''));
  const ta3 = document.querySelector('.personaedit textarea.personaprompt');
  ta3.value = '탐정의 조수.';
  ta3.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(1300);
  const before3 = host.personas.length;
  document.querySelector('.tool[data-tool="persona-apply"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1800);
  const made = host.personas[host.personas.length - 1];
  check('반영 appends the new persona to RisuAI', host.personas.length === before3 + 1
        && made?.name === '조수' && made?.personaPrompt === '탐정의 조수.' && !!made?.id, JSON.stringify(made));
  const rows3 = (await api('/personas')).personas || [];
  const mine = rows3.find((p) => p.id === made?.id);
  check('the working copy is now that RisuAI persona', !!mine && !mine.isNew && !mine.dirty, JSON.stringify(mine).slice(0, 200));
  clickById(document, 'tab-chats');
  await settle(400);
  check('선택 from the persona tab lands on the folded dashboard',
        document.getElementById('tab-chats')?.classList.contains('active') && !document.querySelector('.modecard.open'));
}

console.log('\ntest_modules');
{
  // 모듈 편집 (§1-95): a RisuAI module is edited with the card tabs and
  // written back into db.modules; the bot remembers the modules opened with it.
  const auth = { Authorization: 'Bearer plugin-smoke-token' };
  // Earlier tests replace the character whole; RisuAI keeps its modules list.
  host.liveChar.modules = ['mod-a'];
  await openLanding(document, 'module');
  await settle(800);
  const rows = [...document.querySelectorAll('.modlist .chatitem')];
  check('the modules are listed', rows.length === 2, String(rows.length));
  rows.find((r) => /상태창/.test(r.textContent || ''))?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1500);
  const tabs = () => [...document.querySelectorAll('.tabs .tab')].filter((b) => b.style.display !== 'none' && !b.closest('[style*="display: none"]')).map((b) => b.textContent).join('|');
  check('a module opens as a tab group with its own tabs', /◫ 상태창/.test(tabs()) && /정보\|로어북\|Regex\|트리거\|에셋/.test(tabs()), tabs());
  check('the card tabs show the module', /상태/.test(document.querySelector('.panel.active')?.textContent || ''));
  const mk = (await (await fetch(backend.url + '/modules', { headers: auth })).json()).modules?.find((m) => m.id === 'mod-b')?.key || '';
  const fields = (await (await fetch(backend.url + '/card?charKey=' + mk, { headers: auth })).json()).fields || [];
  const tog = fields.find((f) => f.field === 'customModuleToggle');
  check('module rows are the module scalars', !!tog && !fields.some((f) => f.field === 'desc'), fields.map((f) => f.field).join(','));
  await fetch(backend.url + '/card/field', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ charKey: mk, id: tog.id, body: 'hud=HUD 표시' }) });
  document.querySelector('.tool[data-tool="card-apply"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1000);
  const go = [...document.querySelectorAll('.applypop button')].find((b) => b.textContent === 'RisuAI 모듈에 반영');
  check('the bar offers 반영 to the module', !!go);
  go?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1800);
  check('반영 wrote the module into db.modules', host.modules[1].customModuleToggle === 'hud=HUD 표시'
        && host.modules[1].lorebook.length === 1, JSON.stringify(host.modules[1]).slice(0, 200));
  // Opened next to the bot: + in 봇 편집, remembered for the bot.
  await enterBot(document);
  await settle(1200);
  check('봇 편집 starts on the bot', document.getElementById('tab-meta')?.classList.contains('active') && !/◫/.test(tabs()), tabs());
  document.querySelector('.modadd')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  const prow = [...document.querySelectorAll('.modrow')].find((r) => /에셋 모듈/.test(r.textContent || ''));
  check('the picker says RisuAI turns the module on for the bot', /RisuAI: 이 봇에 켜짐/.test(prow?.textContent || '')
        && !/패널에 열림/.test(prow?.textContent || ''), prow?.textContent);
  // §1-97: one click opens; no tick-and-confirm.
  prow?.querySelector('button.primary')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1500);
  check('the module joins the bot tabs', /◫ 에셋 모듈/.test(tabs()), tabs());
  const prow2 = [...document.querySelectorAll('.modrow')].find((r) => /에셋 모듈/.test(r.textContent || ''));
  check('the picker stays and marks it opened', /✓ 패널에 열림/.test(prow2?.textContent || ''), prow2?.textContent);
  document.body.dispatchEvent(new window.Event('mousedown', { bubbles: true }));
  clickById(document, 'tab-meta');
  await settle(400);
  check('the bot tab points the card tabs back at the bot', !/◫/.test(document.querySelector('.status')?.textContent || ''),
        document.querySelector('.status')?.textContent);
  await openLanding(document, 'persona');
  await settle(300);
  await enterBot(document);
  await settle(1500);
  check('the bot reopens with its modules', /◫ 에셋 모듈/.test(tabs()), tabs());
  // §1-96: the bot's charx popover saves its modules as files too.
  clickById(document, 'tab-meta');
  await settle(300);
  document.querySelector('.tool[data-tool="card-charx"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  const pop = document.querySelector('.applypop');
  check('the bot charx popover lists its modules', /이 봇의 모듈도 파일로 저장/.test(pop?.textContent || '') && /에셋 모듈/.test(pop?.textContent || ''),
        (pop?.textContent || '').slice(0, 200));
  [...(pop?.querySelectorAll('button') || [])].find((b) => b.textContent === '.risum')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1800);
  check('a module is saved as a file from there', /✔ projects\/.+\.risum/.test(pop?.textContent || ''), (pop?.textContent || '').slice(0, 300));
  check('the bot meta lists its toggles', [...document.querySelectorAll('.panel.active .treefile')].some((b) => /^토글/.test(b.textContent || '')));
}

console.log('\ntest_landing_filter_pages');
{
  // §1-101: a long 모듈/페르소나/챗 list carries its own filter box and pages
  // of 30 (the menu-line box was hidden on a phone and missing for personas).
  const extra = Array.from({ length: 45 }, (_, i) => ({ id: 'mod-page' + i, name: '페이지 모듈 ' + i,
    description: '설명', lorebook: [], regex: [], trigger: [] }));
  host.modules.push(...extra);
  await openLanding(document, 'module');
  findButton(document.querySelector('.modebody'), '다시 읽기')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  const box = document.querySelector('.modebody input[data-landfilter="module"]');
  check('the module list has its own filter box', !!box);
  check('one page shows 30 modules', document.querySelectorAll('.modlist .chatitem').length === 30,
        String(document.querySelectorAll('.modlist .chatitem').length));
  const nav = () => document.querySelector('.modlist .pagenav')?.textContent || '';
  check('the page line counts the whole list', /1–30 \/ \d+/.test(nav()), nav());
  findButton(document.querySelector('.modlist .pagenav'), '다음 ›')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  check('다음 shows the next page', /^‹ 이전31–/.test(nav()), nav());
  box.value = '페이지 모듈 4';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(100);
  const shown = [...document.querySelectorAll('.modlist .chatitem')].map((r) => r.textContent || '');
  check('the filter narrows the rows and starts again on page 1',
        shown.length === 6 && shown.every((t) => /페이지 모듈 4/.test(t)) && !document.querySelector('.modlist .pagenav'),
        String(shown.length));
  check('typing redraws the rows, not the box', document.querySelector('.modebody input[data-landfilter="module"]') === box);
  box.value = '';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  host.modules.splice(host.modules.length - extra.length, extra.length);
  clickById(document, 'tab-chats');
  await settle(200);
}

console.log('\ntest_bot_cleanup');
{
  // §1-102: a bot Hina holds that RisuAI no longer has (deleted, trashed, or
  // imported again as a new bot) is listed after 'RisuAI와 대조' and can be
  // forgotten; the bot RisuAI has is never offered.
  const auth = { Authorization: 'Bearer plugin-smoke-token', 'Content-Type': 'application/json' };
  await fetch(backend.url + '/workspace', { method: 'POST', headers: auth, body: JSON.stringify({
    charId: 'cha-gone-smoke', characterIndex: 7, card: { name: '사라진 봇', chaId: 'cha-gone-smoke' }, chats: [] }) });
  // §1-107: a chat of the open (live) bot that RisuAI no longer has.
  await fetch(backend.url + '/workspace', { method: 'POST', headers: auth, body: JSON.stringify({
    charId: host.liveChar.chaId, characterIndex: 0, card: structuredClone(host.liveChar),
    chats: [{ chat: { id: 'ghost-chat-smoke', name: '지운 챗', message: [{ role: 'user', data: '유령', time: 1, chatId: 'g1' }] }, chatIndex: 9 }] }) });
  document.getElementById('open-settings')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(900);
  const card = () => [...document.querySelectorAll('.card')].find((c) => c.querySelector('h2')?.textContent === 'Hina에만 남은 봇 · 챗 · 모듈');
  check('settings carry the leftover-bot card', !!card());
  const sections = [...document.querySelectorAll('.storenav [data-section]')].map((b) => b.textContent);
  check('저장공간 정리 has four sections', sections.join(',') === '봇 · 챗 · 모듈,스냅샷,이미지,임시파일', sections.join(','));
  document.querySelector('.storenav [data-section="orphans"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  const hidesBefore = host.calls.filter((c) => c === 'hideContainer').length;
  findButton(card(), 'RisuAI와 대조')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1500);
  check('a quick RisuAI read does not hide the panel', host.calls.filter((c) => c === 'hideContainer').length === hidesBefore);
  const rows = () => [...(card()?.querySelectorAll('.botcleanrow') ?? [])];
  // Earlier tests left other bots behind (characters replaced whole); only
  // the open one is RisuAI's.
  const gone = () => rows().find((r) => /사라진 봇/.test(r.textContent || ''));
  const openName = String(host.liveChar.name || '');
  check('the bot RisuAI does not have is listed, the open one is not',
        !!gone() && /RisuAI에 없음/.test(gone()?.textContent || '')
        && !rows().some((r) => (r.querySelector('.grow > div')?.textContent || '') === openName),
        (card()?.textContent || '').slice(0, 300));
  const del = [...(gone()?.querySelectorAll('button') ?? [])].find((b) => /삭제/.test(b.textContent || ''));
  del?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  del?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  const left = (await (await fetch(backend.url + '/bots', { headers: auth })).json()).bots || [];
  check('삭제 forgets it in Hina', !left.some((b) => b.name === '사라진 봇') && !gone(),
        left.map((b) => b.name + ':' + b.state).join(', '));
  check('the open bot stays, marked live', left.some((b) => b.state === 'live'), JSON.stringify(left).slice(0, 200));
  // §1-106: the same comparison judged the open bot's chats by id - none of
  // them is an orphan, and the chip row counts chats and modules too.
  const orphanChats = (await (await fetch(backend.url + '/chats/orphans', { headers: auth })).json()).chats || [];
  check('only the chat RisuAI no longer has is an orphan', orphanChats.map((c) => c.name).join(',') === '지운 챗',
        JSON.stringify(orphanChats).slice(0, 200));
  document.querySelector('[data-orphan-kind="chat"]')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  const ghost = () => [...(card()?.querySelectorAll('.botcleanrow') ?? [])].find((r) => /지운 챗/.test(r.textContent || ''));
  const blobs = [];
  const origUrl = globalThis.URL.createObjectURL;
  globalThis.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:stub'; };
  findButton(ghost(), 'JSON으로 저장')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(800);
  globalThis.URL.createObjectURL = origUrl;
  const saved = blobs.length ? JSON.parse(await blobs[0].text()) : {};
  check('an orphan chat saves as a risuChat JSON', saved.type === 'risuChat' && saved.data?.message?.[0]?.data === '유령',
        JSON.stringify(saved).slice(0, 200));
  const gdel = [...(ghost()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === '삭제');
  gdel?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(100);
  gdel?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1200);
  check('삭제 forgets the orphan chat', !ghost()
        && !((await (await fetch(backend.url + '/chats/orphans', { headers: auth })).json()).chats || []).length);
  check('kind chips for bots, chats, modules',
        [...document.querySelectorAll('[data-orphan-kind]')].map((b) => b.getAttribute('data-orphan-kind')).join(',') === 'bot,chat,module');
  const section = (id) => document.querySelector(`.storenav [data-section="${id}"]`)?.dispatchEvent(new window.Event('click', { bubbles: true }));
  section('snapshots');
  await settle(1200);
  const snapCard = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h2')?.textContent === '스냅샷');
  check('the snapshot section loads its list on open', !!snapCard && /스냅샷 \d+개/.test(snapCard.textContent || ''), (snapCard?.textContent || '').slice(0, 200));
  section('temp');
  await settle(2500);
  const kinds = [...document.querySelectorAll('.tempkind')].map((k) => k.getAttribute('data-kind'));
  check('the temp section lists the kinds', kinds.includes('scratch') && kinds.includes('thumbs') && kinds.includes('system'), kinds.join(','));
  section('orphans');
  await settle(100);
  document.getElementById('open-settings')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(300);
}

console.log('\ntest_no_character_selected');
host.selectNone();
clickById(document, 'tab-chats');
await settle(200);
try {
  await registered[0].cb();
} catch (e) {
  errors.push('reopen with no selection threw: ' + e.stack);
}
await settle(1200);
check('no-selection is reported, not thrown',
      /캐릭터가 선택되어 있지 않습니다/.test(document.body.innerHTML));
check('with no bot, persona editing stays available',
      document.querySelector('.modecard[data-mode="persona"]')?.disabled === false
      && document.querySelector('.modecard[data-mode="bot"]')?.disabled === true);
{
  // The studio is not about a bot, so it must still work with none selected -
  // that is the state a person is in when they open RisuAI to sort images.
  clickById(document, 'tab-studio');
  await settle(900);
  check('the studio still opens with no bot selected',
        !!document.querySelector('.panel.active .filetree'),
        (document.querySelector('.panel.active')?.textContent || '').slice(0, 120));
  check('and does not ask for one',
        !/캐릭터가 선택되어 있지 않습니다|챗을 골라/.test(
          document.querySelector('.panel.active')?.textContent || ''));
  // The agent panel never surfaces the backend's raw validation string: with
  // no chat it says the useful sentence instead (agent.ts render guard).
  check('the agent panel never says chatKey is required',
        !/chatKey is required/.test(document.querySelector('.panel.active .right')?.textContent || ''),
        (document.querySelector('.panel.active .right')?.textContent || '').slice(0, 140));
}

console.log('\ntest_bug_report');
{
  // §1-113: reports stalled on "where is the log?", so every red notice grows
  // an [오류 제보] button and the report is one block for a community comment.
  check('the title row has a 오류 제보 button', !!findByTitle(document, '오류 제보'));
  const n = document.createElement('div');
  n.className = 'notice err';
  n.textContent = '반영 실패: C:\\Users\\홍길동\\Risu Hina\\pyserver\\server.log 를 보세요 (me@example.com)';
  (document.querySelector('.panel.active') || document.body).appendChild(n);
  await settle(50);
  const b = n.querySelector('.bugbtn');
  check('a red notice grows a 오류 제보 button', !!b, n.outerHTML.slice(0, 200));
  b?.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(1500);
  const text = document.querySelector('.bugreport .bugtext')?.value || '';
  check('the report names both versions and the error clicked',
        text.startsWith('[Risu Hina 오류 제보]') && /플러그인 v\d/.test(text) && /백엔드 v\d/.test(text)
        && /누른 오류: 반영 실패/.test(text), text.slice(0, 300));
  check('the report masks the home folder, paths and e-mail',
        !/홍길동|example\.com|Risu Hina\\pyserver/.test(text) && /server\.log/.test(text), text.slice(0, 400));
  check('the report fits a comment', text.length <= 3600, String(text.length));
  check('the report never carries the token', !text.includes(backend.token || '\u0000'));
  const what = document.querySelector('.bugreport .bugwhat');
  if (what) {
    what.value = '로어북 반영을 누르면 실패';
    what.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  check('what the user typed leads the report',
        (document.querySelector('.bugreport .bugtext')?.value || '').startsWith('상황: 로어북 반영을 누르면 실패'));
  document.querySelector('.modalback .modalhead .iconbtn')?.dispatchEvent(new window.Event('click', { bubbles: true }));
  n.remove();
  await settle(50);
}

console.log('\ntest_token_claim');
{
  const realToken = host.storage.get('backend').token;
  const claims = [];
  let claimable = true;
  fetchHook = async (url, opts) => {
    const path = new URL(url).pathname;
    if (path === '/auth/claim') {
      claims.push(opts.headers?.Authorization || '');
      return new Response(JSON.stringify({ token: realToken }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (path === '/health') {
      const r = await fetch(url, { method: opts.method || 'GET', headers: opts.headers, body: opts.body });
      const b = await r.json();
      b.tokenRequired = true; b.auth = { claimable };
      return new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return null;
  };
  const saveWith = async (tok) => {
    const input = document.getElementById('backend-token');
    input.value = tok;
    const save = [...document.querySelectorAll('button')].find((b) => b.textContent === '저장하고 연결');
    save?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(1200);
  };
  try {
    if (!document.getElementById('backend-token')) {
      document.getElementById('open-settings')?.dispatchEvent(new window.Event('click', { bubbles: true }));
      await settle(900);
    }
    check('the token field says it is always needed',
          /항상 필요합니다/.test(document.getElementById('backend-token')?.closest('.card')?.textContent || ''));
    await saveWith('');
    check('claimed once, without sending a token', claims.length === 1 && claims[0] === '', JSON.stringify(claims));
    check('the claimed token is stored under backend', host.storage.get('backend')?.token === realToken);
    check('the claim is announced',
          /이 PC 연결용 토큰을 자동으로 저장했습니다/.test(document.querySelector('.toastwrap')?.textContent || ''));
    check('no token-needed state after the claim', !document.querySelector('header .tokenneeded'));

    claimable = false;
    await saveWith('');
    const st = document.querySelector('header .tokenneeded');
    check('not claimable: the title row says 🔒 토큰 필요', /🔒 토큰 필요/.test(st?.textContent || ''));
    check('no second claim attempted', claims.length === 1);
    const go = [...(st?.querySelectorAll('button') || [])].find((b) => b.textContent === '토큰 넣기');
    go?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await settle(300);
    check('[토큰 넣기] focuses the token field', document.activeElement?.id === 'backend-token');
  } finally {
    fetchHook = null;
    await saveWith(realToken);
  }
  check('restored: connected with the token, no lock', host.storage.get('backend')?.token === realToken
        && !document.querySelector('header .tokenneeded'));
}

console.log('\ntest_unload');
try { await unload?.(); } catch (e) { errors.push('unload threw: ' + e.stack); }
check('unregistered its UI parts', host.calls.filter((c) => c === 'unregisterUIPart').length >= 1);

// --- verdict ----------------------------------------------------------------

backend.proc.kill();
await new Promise((r) => { backend.proc.once('exit', r); setTimeout(r, 5000); });
try {
  rmSync(backend.data, { recursive: true, force: true });
} catch {
  // Windows keeps the SQLite handles briefly after exit. A leftover temp dir
  // is not a test failure.
}

console.log();
if (errors.length) {
  console.log('runtime errors:');
  for (const e of errors) console.log('  - ' + e);
}
if (failures.length || errors.length) {
  console.log(`FAIL - ${failures.length} check(s), ${errors.length} error(s)`);
  process.exit(1);
}
console.log('PASS - plugin loads, renders, edits, and writes back');
// The plugin leaves timers behind (sync polling, thumbnail LRU); the verdict
// is printed, so exit explicitly instead of waiting on handles that never close.
process.exit(0);
