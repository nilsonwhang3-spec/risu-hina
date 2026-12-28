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
let applied = null, listings = 0, cardRefreshes = 0, allCurrent = false;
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
  async skillBundle(source) { listings++; return allCurrent ? listing({ source, items: listing().items.map(i => ({ ...i, status: 'current' })) }) : listing({ source }); },
  async applySkillBundle(source, tag, items) { applied = { source, tag, items }; allCurrent = true; return { tag, applied: items.map(i => i.name), updated: 1, created: 1 }; },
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
await tick(); await tick();
const open = card.querySelector('button.skillupdate');
assert.ok(open, 'the card has a 스킬 업데이트 button');
assert.doesNotMatch(card.textContent, /고급 · 스킬 동기화/, 'the old overwrite-all sync is gone (the modal covers it)');
assert.equal(listings, 1, 'the card checks for updates once on mount');
assert.ok(open.classList.contains('hasupdate'), 'the button glows when updates exist');
assert.equal(open.querySelector('.updcount').textContent, '2', 'new + clean update are counted, edited ones not');
assert.match(open.title, /A new, B upd/);
open.click(); await tick(); await tick();
const box = document.querySelector('.modalbox');
assert.ok(box, 'opens a modal');
assert.equal(listings, 2);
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
await tick(); await tick();
assert.equal(listings, 4, 'after applying: the card re-checks and the modal re-reads');
assert.match(card.textContent, /v9\.9\.9 스킬 3개를 받았습니다/);
assert.equal(open.classList.contains('hasupdate'), false, 'the glow goes out once nothing is pending');
assert.equal(open.querySelector('.updcount'), null);
allCurrent = false;
globalThis.__skillState.applySkillBundle = async () => { throw new Error('그사이 릴리스가 바뀌었습니다'); };
[...document.querySelectorAll('.modalbox button')].find(b => b.textContent === '다시 확인').click();
await tick(); await tick();
const again = [...document.querySelectorAll('.modalbox button')].find(b => b.classList.contains('primary'));
again.click(); await tick(); await tick();
assert.match(document.querySelector('.modalbox').textContent, /릴리스가 바뀌었습니다/);
// A release without a skill list (or offline GitHub) falls back to this server's bundle.
document.body.innerHTML = '';
listings = 0;
globalThis.__skillState.skillBundle = async (source) => {
  listings++;
  if (source === 'release') throw new Error('v0.15.62 릴리스에는 스킬 목록(manifest.json)이 없습니다');
  return listing({ source, tag: 'v0.15.62', newerThanBackend: false });
};
const card2 = buildSkillsCard(); document.body.appendChild(card2);
await tick(); await tick(); await tick();
const btn2 = card2.querySelector('button.skillupdate');
assert.equal(listings, 2, 'release tried, then the server bundle');
assert.ok(btn2.classList.contains('hasupdate'));
assert.match(btn2.title, /이 서버 v0\.15\.62/);
btn2.click(); await tick(); await tick();
const opt = document.querySelector('.modalbox select option[value="server"]');
assert.ok(opt.selected || opt.hasAttribute('selected'), 'the modal opens on the source that had updates');
// 가져오기: several files in one go, asking before an installed skill is replaced.
document.body.innerHTML = '';
const uploads = [];
let reads = 0;
globalThis.__skillState.skills = async () => { reads++; return { skills: [], catalogChars: 0, catalogLimit: 6000 }; };
globalThis.__skillState.uploadSkill = async (file, opts) => {
  uploads.push([file.name, !!opts?.overwrite]);
  if (file.name === 'bad.zip') throw new Error('zip 파일이 아닙니다');
  const id = file.name.replace(/\.\w+$/, '');
  if (id.startsWith('dup') && !opts?.overwrite) {
    throw Object.assign(new Error('이미 있습니다'), { status: 409, body: { conflict: { id, name: 'Skill ' + id } } });
  }
  return { skill: { id, name: 'Skill ' + id }, updated: !!opts?.overwrite };
};
const card3 = buildSkillsCard(); document.body.appendChild(card3);
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
await settle();
const input = card3.querySelector('input[type="file"]');
const importBtn = [...card3.querySelectorAll('button')].find(b => /가져오기/.test(b.textContent));
assert.ok(input.multiple || input.hasAttribute('multiple'), 'several files can be picked');
assert.match(importBtn.title, /여러 개/);
const pick = async (...names) => {
  uploads.length = 0; reads = 0;
  Object.defineProperty(input, 'files', { configurable: true, value: names.map(name => ({ name })) });
  input.dispatchEvent(new window.Event('change'));
  await settle();
};
const answer = async (label) => {
  [...document.querySelectorAll('.modalbox button')].find(b => b.textContent === label).click();
  await settle();
};
const outcome = () => card3.querySelector('.outbox').textContent;

await pick('new.zip');
assert.match(outcome(), /“Skill new” 스킬을 만들었습니다 \(skills\/new\)/);
await pick('dup.zip');
assert.match(document.querySelector('.modalbox').textContent, /Skill dup/);
assert.match(document.querySelector('.modalbox').textContent, /이전 버전\(첨부 파일 포함\)은 변경 기록에서 되돌릴 수 있습니다\./);
await answer('덮어쓰기 (업데이트)');
assert.equal(document.querySelector('.modalbox'), null);
assert.deepEqual(uploads, [['dup.zip', false], ['dup.zip', true]]);
assert.equal(outcome(), '“Skill dup” 스킬을 새 버전으로 업데이트했습니다 (skills/dup).');

await pick('bad.zip', 'dup1.zip', 'dup2.zip', 'new.md');
assert.equal(importBtn.disabled, true, 'no second import while one is waiting for an answer');
assert.deepEqual(uploads, [['bad.zip', false], ['dup1.zip', false]], 'one at a time, past the failure');
await answer('건너뛰기');
await answer('덮어쓰기 (업데이트)');
assert.deepEqual(uploads.slice(2), [['dup2.zip', false], ['dup2.zip', true], ['new.md', false]]);
assert.match(outcome(), /추가 1 · 업데이트 1 · 건너뜀 1 · 실패 1 — bad\.zip: zip 파일이 아닙니다/);
assert.equal(reads, 1, 'the list is re-read once, at the end');
assert.equal(importBtn.disabled, false);

await pick('dup.zip');
document.querySelector('.modalbox .iconbtn').click(); await settle();
assert.deepEqual(uploads, [['dup.zip', false]], 'closing the question does not overwrite');
assert.match(outcome(), /건너뛰었습니다/);
console.log('skills update UI: glow and count, defaults, edited-skill confirm, apply round trip, fallback and failure, multi-file import and overwrite confirm passed');void cardRefreshes;
