/**
 * The studio's shared state and cross-module wiring - no DOM in here.
 *
 * The studio used to be one 1900-line module whose functions shared thirty
 * module-level variables. Split into files, that sharing has to be said out
 * loud: `S` is the mutable state every studio module reads and writes, and
 * `hub` is the set of redraw/refresh entry points the owning module registers
 * so that a save in one pane can redraw another without an import cycle.
 */
import { state, type FileListing, type StudioItem, type StudioJob, type StudioStatus,
         type WorkspaceFile } from '../../state';
import { transport, BackendError } from '../../transport';

// The card areas, in the order the work goes in. styles/characters carry the
// enable toggle; scenes (SD스튜디오 프리셋) are picked per run; fragments are
// spliced by <이름> and have no on/off - a reference either resolves or not.
export const CARD_AREAS: { area: string; label: string; toggle: boolean }[] = [
  { area: 'styles', label: '스타일 프롬프트', toggle: true },
  { area: 'characters', label: '캐릭터 프롬프트', toggle: true },
  { area: 'scenes', label: 'SD스튜디오 프리셋', toggle: false },
  { area: 'fragments', label: '조각 프롬프트', toggle: false },
];

export const OUTPUT_ROOT = 'studio/output';
/** The material tier (studio_v2): cards live under studio/config/<area>. */
export const CONFIG_ROOT = 'studio/config';
export const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

/** The flat-era studio paths, folded into the two-tier layout - persisted
 * state (gen.folder, reservation keys) predates the split. */
export function canonPath(p: string): string {
  const r = (p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const m = /^studio\/(styles|characters|fragments|scenes|\.studio)(\/.*)?$/.exec(r);
  if (m) return `studio/config/${m[1]}${m[2] ?? ''}`;
  const im = /^studio\/images(\/.*)?$/.exec(r);
  if (im) return `studio/output${im[1] ?? ''}`;
  return r;
}

/** The card area a config path belongs to ('styles', 'scenes', …), '' for
 * anything outside the material tier - what refreshArea and the editor
 * dispatch key on now that paths carry the config/ segment. */
export function areaOfPath(path: string): string {
  const m = /^studio\/config\/([^/]+)/.exec(canonPath(path));
  return m ? m[1] : '';
}

export interface Folder {
  path: string;
  name: string;
  children: Folder[];
  files: WorkspaceFile[];
}

/** The studio's mutable state. One object so every module sees one truth. */
export const S = {
  /** Mount points, owned by index.ts and set once per build. */
  leftMount: null as HTMLElement | null,
  viewMount: null as HTMLElement | null,
  noticeMount: null as HTMLElement | null,

  listing: null as FileListing | null,
  outputRoot: null as Folder | null,
  /** Folders outside studio/output pinned for 검수 (§1-33): a project's
   * image folder, an agent's scratch batch - anywhere in the space. */
  extraRoots: [] as Folder[],
  /** The card lists, one per area. */
  cards: {} as Record<string, StudioItem[]>,
  /** Whether the card lists / the OUTPUT listing have arrived at least once
   * (until then the left column draws its skeleton, not an empty list). */
  libraryLoaded: false,
  outputLoaded: false,
  /** Why the very first library read failed ('' = it did not). */
  libraryError: '',
  selected: OUTPUT_ROOT,
  /** A card picked in the list; the centre shows its editor instead of a folder. */
  selectedFile: '',
  open: new Set<string>([OUTPUT_ROOT]),
  /** Fragment references no fragment provides, from the last dry plan. */
  unresolvedRefs: [] as string[],

  /** The left column's tab (프롬프트 · OUTPUT) and, inside 프롬프트, whether
   * the character view has taken over the column. */
  leftTab: 'prompt' as 'prompt' | 'output',
  leftView: 'main' as 'main' | 'characters',
  /** The character card expanded in the left character view. */
  charOpen: '',

  /** The centre's tab (persisted), and the mode that can override it:
   * the fragment organizer, a folder grid, or the comparison selector
   * (both bound to S.selected). A picked file (S.selectedFile) overrides
   * everything - an editor is always reachable. */
  centreTab: 'single' as 'single' | 'batch' | 'inspect',
  /** 'folder' is the tidy-up grid, a sub-view of the 검수 tab; 'selector'
   * is legacy - the 검수 tab draws the selector itself. */
  centreMode: 'tab' as 'tab' | 'fragments' | 'folder' | 'selector',
  /** Batch/folder column count (2·3·4). */
  cols: 3,
  /** 검수 selector column count (2..6), 0 = 자동 (auto-fill by width). */
  selCols: 0,
  /** The single tab's pinned image ('' = follow the live run), and the list
   * ←/→ walks (the job the image came from). */
  viewPath: '',
  viewList: [] as string[],
  /** Recent jobs, cached for the batch/history tabs. */
  jobs: [] as StudioJob[],

  status: null as StudioStatus | null,
  jobId: '',
  queueJob: null as StudioJob | null,
};
try {
  const t = localStorage.getItem('hina.studioLeftTab');
  if (t === 'output') S.leftTab = 'output';
  const c = localStorage.getItem('hina.studioTab');
  // 'history' persisted by an older build falls through to the default.
  if (c === 'single' || c === 'batch' || c === 'inspect') S.centreTab = c;
  const n = Number(localStorage.getItem('hina.studioCols'));
  if (n === 2 || n === 3 || n === 4) S.cols = n;
  const sc = Number(localStorage.getItem('hina.studioSelCols'));
  // 0 = 자동 (auto-fill by width, §1-33) - the default on a fresh install.
  if (sc === 0 || (sc >= 2 && sc <= 6)) S.selCols = sc;
} catch { /* storage may be unavailable in the iframe */ }
export function persistLeftTab(): void {
  try { localStorage.setItem('hina.studioLeftTab', S.leftTab); } catch { /* fine */ }
}
export function persistCentreTab(): void {
  try { localStorage.setItem('hina.studioTab', S.centreTab); } catch { /* fine */ }
}
export function persistCols(): void {
  try { localStorage.setItem('hina.studioCols', String(S.cols)); } catch { /* fine */ }
}
export function persistSelCols(): void {
  try { localStorage.setItem('hina.studioSelCols', String(S.selCols)); } catch { /* fine */ }
}

/**
 * The cross-module entry points. index.ts registers the real functions at
 * build time; until then they are no-ops, which is also what a module calling
 * "redraw the cards" before the tab ever rendered should get.
 */
export const hub = {
  drawLeft: () => { /* registered by index */ },
  drawCentre: () => { /* registered by index */ },
  /** A live-job heartbeat: the visible tab patches its progress in place
   * (never a full centre rebuild - inputs keep their focus). */
  jobTick: () => { /* registered by the centre tabs */ },
  /** Whether the studio is the tab on screen - polls that only feed its
   * pictures skip their ticks otherwise (§1-55). */
  studioShowing: (): boolean => true,
  /** Patch count badges (활성 캐릭터, 미해결 조각) in place - called from
   * debounced checks so a keystroke in an editor never rebuilds the column
   * under the caret. */
  syncBadges: () => { /* registered by the left prompt view */ },
  notice: (_text: string, _kind: 'ok' | 'err' | '' = '') => { /* registered by index */ },
  refresh: async (_opts?: { visit?: boolean }) => { /* registered by index */ },
  refreshArea: async (_area: string, _opts: { keepEditor?: boolean } = {}) => { /* registered by index */ },
  loadStatus: async () => { /* registered by index */ },
  touchQuiet: (_paths: string[] = []) => { /* registered by index */ },
};

/** What the generation card is set to. Persisted, so a reload keeps the run
 * setup. Defaults: steps 28 / CFG 5 are the web client's v4.5 values, rescale
 * 0.4 and quality tags OFF are this studio's own (user, 2026-08-30).
 * References follow the CARDS now (no switch), and the filename's
 * {character} comes from the cast/card - the 캐릭터명 form is gone. */
const GEN_KEY = 'hina.studioGen';
/** Session-only tags: never included in localStorage or saved style documents. */
export const temporaryPrompt = { text: '', expanded: false, negativeText: '', negativeExpanded: false };
export const gen = {
  model: 'nai-diffusion-4-5-full',
  scenePreset: '',
  steps: 28, scale: 5, rescale: 0.4,
  sampler: 'k_euler_ancestral', schedule: 'karras',
  width: 832, height: 1216, count: 1, seed: '',
  // 2 = None: the default no longer slips `nsfw` and the Heavy block into
  // every negative (§1-87). 4 is NovelAI's web index for the same None.
  quality: false, ucPreset: 2,
  // null = not sent: NovelAI's own default applies (§1-77).
  eulerBug: null as boolean | null, brownian: null as boolean | null,
  folder: OUTPUT_ROOT,
  assetProject: '', assetSet: '', assetSlot: '', assetCharacter: '',
  // The selector's regex. Empty means the backend's default; it is edited on
  // screen because it is the thing most likely to need adjusting.
  pattern: '',
};
try {
  const savedGen = JSON.parse(localStorage.getItem(GEN_KEY) || 'null') as Partial<typeof gen> | null;
  if (savedGen && typeof savedGen === 'object') Object.assign(gen, savedGen);
  // Once: a card saved while Heavy was the default carries that default,
  // not a choice. 4 is the same None under the web client's index.
  const g = gen as typeof gen & { ucDefault2?: boolean };
  if (!g.ucDefault2) { if (gen.ucPreset === 0) gen.ucPreset = 2; g.ucDefault2 = true; }
  if (gen.ucPreset === 4) gen.ucPreset = 2;
  // A folder saved before the config/output split still points at images/.
  gen.folder = canonPath(gen.folder) || OUTPUT_ROOT;
} catch { /* storage may be unavailable in the iframe */ }
export function persistGen(): void {
  try { localStorage.setItem(GEN_KEY, JSON.stringify(gen)); } catch { /* fine */ }
}

/** Mirrors nai.py: v4.5 and v5 take a character reference, v5 only at
 * fidelity 1, and only v4.5 takes a vibe (docs/09 §7, §7d-2). */
export const supportsCharref = (model: string): boolean =>
  model.includes('diffusion-4-5') || model.includes('diffusion-5');
export const charrefFidelityLocked = (model: string): boolean => model.includes('diffusion-5');
export const supportsVibe = (model: string): boolean => model.includes('diffusion-4');

/**
 * The request settings belong to the active style (§1-77, user): the style is
 * loaded into them like its prompt is loaded into the prompt fields, and an
 * edit in 요청 설정 is saved back into it like a prompt edit. left-prompt
 * registers the two hooks; gen.ts calls `edited()` on every style-bound field.
 */
export const styleSync = {
  /** A style-bound field changed: the style block shows 미저장 (§1-90 - no
   * autosave; the block's 저장 writes prompts and settings together). */
  edited: () => { /* registered by left-prompt */ },
  /** The style the settings are saved into ('' = none selected). */
  boundName: (): string => '',
  /** The library read brought the active style's text: take it as the saved
   * version unless edits are pending. True = the editor should redraw. */
  prime: (_s: { path: string; content: string } | null): boolean => false,
  /** Unsaved edits in the style block (prompts or settings). */
  dirty: (): boolean => false,
  /** Before a run: unsaved PROMPT edits are not what the backend reads, so
   * ask. Resolves false to cancel the run. */
  beforeRun: async (): Promise<boolean> => true,
};

/** The library read (§1-90): the four card lists and the active style's text
 * in one request. A backend from before /studio/library answers 404; then
 * the four per-area reads run as before (in parallel). */
export interface LibraryReply {
  areas: Record<string, StudioItem[]>;
  errors?: Record<string, string>;
  activeStyle?: { path: string; content: string } | null;
}

export async function fetchLibrary(): Promise<LibraryReply> {
  try {
    return await transport.get<LibraryReply>('/studio/library');
  } catch (e) {
    if (!(e instanceof BackendError) || e.status !== 404) throw e;
  }
  const lists = await Promise.all(CARD_AREAS.map((a) =>
    state.studio.items(a.area).then((r) => r.items).catch(() => null)));
  const areas: Record<string, StudioItem[]> = {};
  CARD_AREAS.forEach((a, i) => { const l = lists[i]; if (l) areas[a.area] = l; });
  if (!Object.keys(areas).length) throw new Error('스튜디오 카드 목록을 읽지 못했습니다.');
  return { areas, activeStyle: null };
}

/** The active cards of one area, in (order, path) order - what a run sends. */
export function activeOf(area: string): string[] {
  return (S.cards[area] ?? [])
    .filter((i) => i.enabled)
    .sort((a, b) => ((a.order ?? 100) - (b.order ?? 100)) || a.path.localeCompare(b.path))
    .map((i) => i.path);
}

export function spec(): Record<string, unknown> {
  // What you see is what is sent: the panel names the active cards explicitly
  // rather than leaning on the backend default, so the request is inspectable.
  const out: Record<string, unknown> = {
    charKey: state.activeCharKey,
    model: gen.model,
    styles: activeOf('styles'),
    characters: activeOf('characters'),
    count: gen.count, folder: gen.folder,
    params: { steps: gen.steps, scale: gen.scale, cfg_rescale: gen.rescale,
              sampler: gen.sampler, noise_schedule: gen.schedule,
              width: gen.width, height: gen.height,
              qualityToggle: gen.quality, ucPreset: gen.ucPreset,
              ...(gen.eulerBug !== null ? { deliberate_euler_ancestral_bug: gen.eulerBug } : {}),
              ...(gen.brownian !== null ? { prefer_brownian: gen.brownian } : {}) },
  };
  if (gen.scenePreset) out.scenePreset = gen.scenePreset;
  if (gen.assetSet) out.asset = { project: gen.assetProject, setId: gen.assetSet, slotId: gen.assetSlot,
    fields: gen.assetCharacter ? { character: gen.assetCharacter } : {} };
  if (gen.seed.trim()) out.seed = Number(gen.seed.trim());
  if (temporaryPrompt.text.trim()) out.extra = temporaryPrompt.text.trim();
  if (temporaryPrompt.negativeText.trim()) out.negativeExtra = temporaryPrompt.negativeText.trim();
  return out;
}

// --- reservations: the queue the 배치 tab accumulates -------------------------------
//
// reserves[presetPath][sceneName] = count. THE map is the queue: not a
// multiplication formula but entries piled up scene by scene, each with its
// own count - and switching presets never resets it (the keys keep
// everything). WHO is drawn comes from the left column's checked character
// cards at submit time (the user: one place to pick characters, not two).
// 씬 생성 drains the WHOLE map into one job.

export type ReserveMap = Record<string, Record<string, number>>;
const RESERVE_KEY = 'hina.studioReserve';
export let reserves: ReserveMap = {};
try {
  const saved = JSON.parse(localStorage.getItem(RESERVE_KEY) || 'null') as
    Record<string, Record<string, number | Record<string, number>>> | null;
  if (saved && typeof saved === 'object') {
    // The map briefly had a per-cast third level; fold it back to counts.
    // Preset keys saved before the config/output split are canonicalised.
    for (const [preset, scenes] of Object.entries(saved)) {
      for (const [scene, v] of Object.entries(scenes || {})) {
        const n = typeof v === 'number' ? v
          : Object.values(v || {}).reduce((a, b) => a + (Number(b) || 0), 0);
        if (n > 0) ((reserves[canonPath(preset)] ??= {})[scene] = n);
      }
    }
  }
} catch { /* storage may be unavailable in the iframe */ }

export function persistReserves(): void {
  try { localStorage.setItem(RESERVE_KEY, JSON.stringify(reserves)); } catch { /* fine */ }
}

export function adjustReserve(preset: string, scene: string, delta: number): void {
  const p = (reserves[preset] ??= {});
  const next = Math.max(0, (p[scene] ?? 0) + delta);
  if (next) p[scene] = next; else delete p[scene];
  if (!Object.keys(p).length) delete reserves[preset];
  persistReserves();
}

export function setReserve(preset: string, scene: string, count: number): void {
  adjustReserve(preset, scene, count - reserveOf(preset, scene));
}

export function reserveOf(preset: string, scene: string): number {
  return reserves[preset]?.[scene] ?? 0;
}

/** Every reservation, across every preset - what 씬 생성 submits. */
export function reserveTotal(): number {
  let n = 0;
  for (const p of Object.values(reserves)) for (const c of Object.values(p)) n += c;
  return n;
}

export function clearReserves(preset?: string): void {
  if (preset) delete reserves[preset];
  else reserves = {};
  persistReserves();
}

/**
 * Unresolved fragment references, checked as they change.
 *
 * A `<이름>` no fragment provides would generate happily and wrongly, so the
 * dry plan (count clamped to 1, nothing spent) runs debounced after toggles
 * and edits, and its unresolved list becomes the 조각 section's badge.
 */
let unresolvedTimer: ReturnType<typeof setTimeout> | null = null;
export function checkUnresolved(): void {
  if (unresolvedTimer) clearTimeout(unresolvedTimer);
  unresolvedTimer = setTimeout(async () => {
    try {
      const r = await state.studio.plan({ ...spec(), count: 1 });
      S.unresolvedRefs = [...new Set(r.items.flatMap((i) => i.unresolved ?? []))];
    } catch {
      S.unresolvedRefs = [];
    }
    hub.syncBadges();
  }, 800);
}

/** A card name as a filename: the display name IS the identity, so the file
 * carries it (fragments are referenced as `<이름>`, which resolves by stem). */
/** Autocomplete keys for `<` completion: folder-qualified when the fragment
 * lives in a folder. The qualified form is the strongest backend key (exact
 * file hit) and self-disambiguates duplicate stems - a bare <name> resolves
 * top-level-first, then in sorted folder order (studio.py fragments()). */
export function fragKeys(): string[] {
  return (S.cards.fragments ?? []).map((it) => {
    const f = it.folder && it.folder !== '.' ? it.folder : '';
    return f ? `${f}/${it.name}` : it.name;
  });
}

export function cardStem(name: string): string {
  return name.replace(/[<>:"/\\|?*]/g, '').trim();
}

/** The first `stem`, `stem-2`, `stem-3` … not taken in this area's listing.
 * `folder` places the card under `studio/config/<area>/<folder>/`. */
export function freeCardPath(area: string, stem: string, suffix: string, folder = ''): string {
  const taken = new Set((S.cards[area] ?? []).map((i) => i.path));
  const base = `${CONFIG_ROOT}/${area}` + (folder ? `/${folder}` : '');
  for (let n = 1; ; n++) {
    const p = `${base}/${stem}${n > 1 ? `-${n}` : ''}${suffix}`;
    if (!taken.has(p)) return p;
  }
}

/** Create one card in `area` (optionally in a grouping folder) under the
 * given name - the name comes first: it is the reference key (fragments),
 * the list row, and the filename. Returns the new card's path, or '' when
 * nothing was made. The caller collects the name (kit.askName/namePopover -
 * never window.prompt, which looks like a browser security dialog). */
export async function newCard(area: string, folder: string, nm: string): Promise<string> {
  nm = (nm || '').trim();
  if (!nm) return '';
  const stem = cardStem(nm);
  if (!stem) { hub.notice('그 이름으로는 파일을 만들 수 없습니다.', 'err'); return ''; }
  try {
    let path: string;
    if (area === 'characters') {
      path = freeCardPath(area, stem, '', folder);
      await state.uploadFile('prompt.md', `---\nname: ${nm}\nenabled: false\n---\n## 프롬프트\n`,
        false, path);
    } else if (area === 'scenes') {
      path = freeCardPath(area, stem, '.json', folder);
      await state.uploadFile(path.split('/').pop()!, JSON.stringify(
        { version: 1, name: nm, scenes: [{ name: 'happy', prompt: '', negativePrompt: '', width: 0, height: 0 }] },
        null, 2), false, path.slice(0, path.lastIndexOf('/')));
    } else {
      path = freeCardPath(area, stem, '.md', folder);
      const front = area === 'styles'
        ? `---\nname: ${nm}\nenabled: false\n---\n`
        : `---\nname: ${nm}\n---\n`;
      await state.uploadFile(path.split('/').pop()!, front, false, path.slice(0, path.lastIndexOf('/')));
    }
    await hub.refreshArea(area);
    return path;
  } catch (e) {
    hub.notice('만들지 못했습니다: ' + msg(e), 'err');
    return '';
  }
}

/** Rename the file/folder behind a card when its name field changed.
 * Returns the (possibly new) path. A same-name collision keeps the old path
 * and reports, rather than half-renaming. */
export async function renameCardFile(path: string, newName: string): Promise<string> {
  const stem = cardStem(newName);
  if (!stem) return path;
  const isDir = !/\.[a-z0-9]+$/i.test(path);
  const dir = path.slice(0, path.lastIndexOf('/'));
  const old = path.slice(path.lastIndexOf('/') + 1);
  const suffix = isDir ? '' : old.slice(old.lastIndexOf('.'));
  if (old === stem + suffix) return path;
  const to = `${dir}/${stem}${suffix}`;
  const r = await state.moveFile(path, to);
  return r.to;
}

// --- the output tree model ---------------------------------------------------

/** The space listing's studio/output paths into one tree. */
export function buildOutput(): void {
  S.outputRoot = { path: OUTPUT_ROOT, name: 'output', children: [], files: [] };
  if (!S.listing) return;
  const lib = S.listing.areas.find((a) => a.area === 'studio');
  if (!lib) return;
  const byPath = new Map<string, Folder>([[OUTPUT_ROOT, S.outputRoot]]);
  const folder = (path: string): Folder | null => {
    const hit = byPath.get(path);
    if (hit) return hit;
    if (!path.startsWith(OUTPUT_ROOT + '/')) return null;
    const cut = path.lastIndexOf('/');
    const parent = folder(path.slice(0, cut));
    if (!parent) return null;
    const node: Folder = { path, name: path.slice(cut + 1), children: [], files: [] };
    byPath.set(path, node);
    parent.children.push(node);
    return node;
  };
  for (const d of lib.dirs ?? []) folder(d);
  for (const f of lib.files) {
    if (!f.path.startsWith(OUTPUT_ROOT + '/')) continue;
    const cut = f.path.lastIndexOf('/');
    folder(f.path.slice(0, cut))?.files.push(f);
  }
}

// --- folders outside OUTPUT, pinned for 검수 (§1-33) ---------------------------

const EXTRA_KEY = 'hina.studioExtraFolders';
/** The pinned space paths, persisted; their trees are S.extraRoots. */
export let extraPaths: string[] = [];
try {
  const saved = JSON.parse(localStorage.getItem(EXTRA_KEY) || '[]') as unknown;
  if (Array.isArray(saved)) extraPaths = saved.filter((x): x is string => typeof x === 'string' && !!x);
} catch { /* storage may be unavailable in the iframe */ }

function persistExtras(): void {
  try { localStorage.setItem(EXTRA_KEY, JSON.stringify(extraPaths)); } catch { /* fine */ }
}

export function isOutputPath(path: string): boolean {
  return path === OUTPUT_ROOT || path.startsWith(OUTPUT_ROOT + '/');
}

/** Pin a folder (idempotent). Returns whether it was new. */
export function addExtra(path: string): boolean {
  const p = canonPath(path);
  if (!p || isOutputPath(p) || extraPaths.includes(p)) return false;
  // A folder inside one already pinned is reachable through it.
  if (extraPaths.some((q) => p.startsWith(q + '/'))) return false;
  extraPaths = [...extraPaths, p];
  persistExtras();
  return true;
}

export function removeExtra(path: string): void {
  extraPaths = extraPaths.filter((q) => q !== path);
  S.extraRoots = S.extraRoots.filter((r) => r.path !== path);
  persistExtras();
}

/** One tree per pinned folder, each from its own prefix listing. A folder
 * whose listing failed (deleted meanwhile) still shows, empty, so the pin
 * can be removed. */
export function buildExtras(listings: Record<string, FileListing | null>): void {
  S.extraRoots = extraPaths.map((p) => {
    const root: Folder = { path: p, name: p.split('/').pop() || p, children: [], files: [] };
    const l = listings[p];
    if (!l) return root;
    const byPath = new Map<string, Folder>([[p, root]]);
    const folder = (path: string): Folder | null => {
      const hit = byPath.get(path);
      if (hit) return hit;
      if (!path.startsWith(p + '/')) return null;
      const cut = path.lastIndexOf('/');
      const parent = folder(path.slice(0, cut));
      if (!parent) return null;
      const node: Folder = { path, name: path.slice(cut + 1), children: [], files: [] };
      byPath.set(path, node);
      parent.children.push(node);
      return node;
    };
    for (const a of l.areas) {
      for (const d of a.dirs ?? []) folder(d);
      for (const f of a.files) {
        if (f.path !== p && !f.path.startsWith(p + '/')) continue;
        const cut = f.path.lastIndexOf('/');
        folder(f.path.slice(0, cut))?.files.push(f);
      }
    }
    return root;
  });
}

/** Find a folder by path - in the OUTPUT tree and the pinned trees when no
 * root is given, or under the given root. */
export function find(path: string, node?: Folder | null): Folder | null {
  if (node === undefined) {
    const hit = findIn(path, S.outputRoot);
    if (hit) return hit;
    for (const r of S.extraRoots) {
      const h = findIn(path, r);
      if (h) return h;
    }
    return null;
  }
  return findIn(path, node);
}

function findIn(path: string, node: Folder | null): Folder | null {
  if (!node) return null;
  if (node.path === path) return node;
  for (const c of node.children) {
    const hit = findIn(path, c);
    if (hit) return hit;
  }
  return null;
}

export function countFiles(n: Folder): number {
  return n.files.length + n.children.reduce((sum, c) => sum + countFiles(c), 0);
}

// --- small shared formatting ---------------------------------------------------

export function stateLabel(s: string): string {
  return ({ pending: '대기', running: '진행 중', done: '완료', partial: '일부 실패',
            error: '오류', cancelled: '중단됨' } as Record<string, string>)[s] ?? s;
}

export function fmtSize(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
