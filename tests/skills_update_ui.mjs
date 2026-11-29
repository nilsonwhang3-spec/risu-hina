// 스킬 업데이트 (§1-134): default picks, the edited-skill double confirm,
// the stale-listing round trip, and the result refreshing the card.
import assert from 'node:assert/strict';
import { build } from '../plugin/node_modules/esbuild/lib/main.js';
import { parseHTML } from '../plugin/node_modules/linkedom/esm/index.js';
const { window, document } = parseHTML('<html><body></body></html>');
Object.assign(globalThis, { window, document, HTMLElement: window.HTMLElement, Event: window.Event,
  HTMLTextAreaElement: window.HTMLTextAreaElement, HTMLInputElement: window.HTMLInputElement,
  HTMLSelectElement: window.HTMLSelectElement, HTMLButtonElement: window.HTMLButtonElement,
  KeyboardEvent: window.Event });
let applied = null, listings = 0, cardRefreshes = 0;
const listing = (over = {}) => ({
  source: 'release', tag: 'v9.9.9', backendVersion: '0.15.62', newerThanBackend: true,
  items: [
    { name: 'A new', description: 'd', hash: 'h1', installedHash: '', kind: 'body', slug: '', enabled: true, status: 'new' },
    { name: 'B upd', description: 'd', hash: 'h2', installedHash: 'x', kind: 'file', slug: 'b', enabled: false, status: 'update' },
    { name: 'C mod', description: 'd', hash: 'h3', installedHash: 'x', kind: 'method', slug: 'c', enabled: true, status: 'modified' },
    { name: 'D cur', description: 'd', hash: 'h4', installedHash: 'h4', kind: 'method', slug: 'd', enabled: true, status: 'current' },
  ], ...over });
globalThis.__skillState = {
  async skills() { return { skills: [], catalogChars: 0, catalogLimit: 6000 }; },
  async skillBundle(source) { listings++; return listing({ source }); },
  async applySkillBundle(source, tag, items) { applied = { source, tag, items }; return { tag, applied: items.map(i => i.name), updated: 1, created: 1 }; },
};
const result = await build({ entryPoints: ['plugin/src/ui/skills.ts'], bundle: true, write: false, format: 'esm',
  plugins: [{ name: 'dependencies', setup(b) {
    const mocks = {
      '../state': 'export const state = globalThis.__skillState;',
      '../transport': 'export const transport = {};',
    };
    b.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: mocks[path] }));
  }}] });
const { buildSkillsCard } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
const card = buildSkillsCard(); document.body.appendChild(card);
const tick = () => new Promise(resolve => setImmediate(resolve));
await tick();
const open = [...card.querySelectorAll('button')].find(b => b.textContent === '스킬 업데이트');
assert.ok(open, 'the card has a 스킬 업데이트 button');
open.click(); await tick(); await tick();
const box = document.querySelector('.modalbox');
assert.ok(box, 'opens a modal');
assert.equal(listings, 1);
assert.match(box.textContent, /v9\.9\.9/);
assert.match(box.textContent, /백엔드보다 새 버전/);
const rows = [...box.querySelectorAll('label.row')];
const checks = Object.fromEntries(rows.map(r => [r.querySelector('b').textContent, r.querySelector('input')]));
assert.equal(checks['A new'].checked, true, 'new is picked by default');
assert.equal(checks['B upd'].checked, true, 'clean update is picked by default');
assert.equal(checks['C mod'].checked, false, 'an edited skill is not picked for the user');
assert.equal(checks['D cur'].disabled, true, 'current cannot be picked');
assert.match(box.textContent, /직접 수정됨/);
assert.match(box.textContent, /꺼짐/);
const applyBtn = [...box.querySelectorAll('button')].find(b => /업데이트/.test(b.textContent) && b.classList.contains('primary'));
assert.equal(applyBtn.textContent, '2개 업데이트');
checks['C mod'].checked = true; checks['C mod'].dispatchEvent(new window.Event('change'));
assert.match(applyBtn.textContent, /덮어씀/);
applyBtn.click(); await tick();
assert.equal(applied, null, 'an edited skill needs a second click');
assert.match(applyBtn.textContent, /한 번 더/);
applyBtn.click(); await tick(); await tick(); await tick();
assert.deepEqual(applied, { source: 'release', tag: 'v9.9.9',
  items: [{ name: 'A new', hash: 'h1' }, { name: 'B upd', hash: 'h2' }, { name: 'C mod', hash: 'h3' }] });
assert.equal(listings, 2, 'the listing is read again after applying');
assert.match(card.textContent, /v9\.9\.9 스킬 3개를 받았습니다/);
globalThis.__skillState.applySkillBundle = async () => { throw new Error('그사이 릴리스가 바뀌었습니다'); };
const again = [...document.querySelectorAll('.modalbox button')].find(b => b.classList.contains('primary'));
again.click(); await tick(); await tick();
assert.match(document.querySelector('.modalbox').textContent, /릴리스가 바뀌었습니다/);
console.log('skills update UI: defaults, edited-skill confirm, apply round trip and failure passed');
void cardRefreshes;
