/**
 * One stylesheet, injected once.
 *
 * RisuAI's CSS custom properties cascade into the plugin iframe, so borrowing
 * them makes the panel follow the user's theme for free. Each has a fallback
 * because a fork or an older build may not define all of them.
 *
 * No images in the chrome, still: mainline RisuAI's plugin CSP allows
 * `img-src blob:` since 2026-08 (docs/06 §1-7), so blob-URL images work on
 * both hosts now - but the chrome keeps to inline SVG (markup, not a fetch)
 * and every <img> the panel draws degrades to text when a host refuses it.
 */
export const CSS = `
/* Design tokens. Surfaces and status colours are mixed from the host's own
   text and background, so they hold their contrast on light themes too. */
:root {
  --text: var(--textcolor, #d8dce4);
  --text-dim: var(--textcolor2, #79839a);
  --surface-0: var(--bgcolor, #12141a);
  --surface-1: var(--darkbg, #171b23);
  --surface-2: color-mix(in srgb, var(--text) 5%, transparent);
  --surface-3: color-mix(in srgb, var(--text) 11%, transparent);
  --line: var(--borderc, #2b323f);
  --line-soft: color-mix(in srgb, var(--text) 12%, transparent);
  --border: var(--line);
  --accent: #2563eb;
  --accent-soft: rgba(37, 99, 235, .14);
  --link: color-mix(in srgb, #38bdf8 60%, var(--text));
  --ok: color-mix(in srgb, #10b981 70%, var(--text));
  --ok-soft: rgba(16, 185, 129, .12);
  --warn: color-mix(in srgb, #f59e0b 70%, var(--text));
  --warn-soft: rgba(245, 158, 11, .12);
  --err: color-mix(in srgb, #ef4444 70%, var(--text));
  --err-soft: rgba(239, 68, 68, .12);
  --fs-xs: 11px; --fs-sm: 12px; --fs-md: 13px; --fs-lg: 15px;
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px;
  --r-sm: 4px; --r-md: 6px; --r-lg: 10px;
  --h-sm: 24px; --h-md: 32px;
  --mono: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  --shadow: 0 12px 32px rgba(0, 0, 0, .35);
  --z-modal: 90; --z-pop: 200; --z-toast: 300;
}
.write-progress { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; padding: 16px; background: #0009; }
.write-progress-card { width: min(100%, 420px); display: grid; justify-items: center; gap: 12px; padding: 24px; border-radius: 12px; text-align: center; background: var(--bgcolor, #12141a); color: var(--textcolor, #d8dce4); border: 1px solid var(--borderc, #2b323f); }
.write-spinner { width: 32px; height: 32px; border: 3px solid #8885; border-top-color: #60a5fa; border-radius: 50%; animation: write-spin 1s linear infinite; }
@keyframes write-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .write-spinner { animation-duration: 3s; } }
:host, * { box-sizing: border-box; }
body {
  margin: 0;
  font: 13px/1.6 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Malgun Gothic', sans-serif;
  background: var(--bgcolor, #12141a);
  color: var(--textcolor, #d8dce4);
}
button, input, textarea, select { font: inherit; color: inherit; }
button {
  min-height: var(--h-md); padding: 4px 12px; border-radius: var(--r-md); cursor: pointer;
  border: 1px solid var(--line);
  background: var(--darkbutton, #1b202a);
  /* A label never breaks mid-word ("진단 정/보"): the row wraps instead. */
  white-space: nowrap; flex-shrink: 0;
}
button:hover:not(:disabled) { filter: brightness(1.25); }
button:disabled { opacity: .45; cursor: default; }
button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
button.danger { background: #b91c1c; border-color: #b91c1c; color: #fff; }
button.ghost { background: transparent; }
input, textarea, select {
  background: var(--darkbg, #171b23);
  border: 1px solid var(--borderc, #2b323f);
  border-radius: var(--r-md); padding: 4px 9px; width: 100%; min-height: var(--h-md);
}
/* Buttons and inputs that are rows, glyphs or parts of a larger control keep
   their own height. :where() adds no specificity, so any class rule still wins. */
button:where(.iconbtn, .tool, .chip, .caret, .linkish, .linkbtn, .foldcaret, .foldbtn, .movebtn, .modclose, .chev,
  .treefile, .treebranch, .catrow, .folderhead, .expgroup, .tokenchip, .anlasmeter, .stripcell, .outline,
  .segctl *, .stepper *, .selflags *, .mseg *, .ctxmenu *, .suggestpop *) { min-height: 0; }
input:where([type=checkbox], [type=radio], [type=range], .countbox, .assetrename, .switch *, .fsearch *) { min-height: 0; }
textarea { resize: vertical; line-height: 1.6; padding: 6px 9px; }
a { color: var(--link); }
code { font-family: Consolas, monospace; font-size: 12px; }

/* Scrollbars: a light translucent thumb with no rail drawn across the panel.
   Firefox takes the standard property, Chromium the webkit one. */
* { scrollbar-width: thin; scrollbar-color: rgba(190, 200, 215, .28) transparent; }
::-webkit-scrollbar { width: 9px; height: 9px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: rgba(190, 200, 215, .22); border-radius: 6px;
  border: 2px solid transparent; background-clip: content-box;
}
::-webkit-scrollbar-thumb:hover { background: rgba(190, 200, 215, .42); background-clip: content-box; }
::-webkit-scrollbar-corner { background: transparent; }

.wrap { display: flex; flex-direction: column; height: 100vh; }
header {
  display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 4px 14px;
  border-bottom: 1px solid var(--line); flex-shrink: 0;
}
header h1 { margin: 0; font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 7px; }
.spacer { flex: 1; }
.dim { color: var(--textcolor2, #79839a); font-size: 12px; font-weight: 400; }

/* Backend health, inline in the title row. It is one dot and a version - it
   never justified a full row of its own above a panel whose job is showing a
   long transcript. */
.status {
  display: flex; align-items: center; gap: 6px; min-width: 0;
  font-size: 12px; padding: 2px 8px; border-radius: 20px;
  background: rgba(16, 185, 129, .10);
}
.status.bad { background: rgba(239, 68, 68, .14); }
.status.warn { background: rgba(245, 158, 11, .13); }
.status .chatname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.healthdot { width: 7px; height: 7px; border-radius: 50%; background: #10b981; flex-shrink: 0; }
.status.bad .healthdot { background: #ef4444; }
.status.warn .healthdot { background: #f59e0b; }

/* The active tab's tool row, full width under the tabs. */
.toolslot {
  flex-shrink: 0; display: flex; align-items: center; flex-wrap: wrap;
  border-bottom: 1px solid var(--borderc, #2b323f);
}
.toolslot .toolrow { border-bottom: none; }
.toolslot .chatbar { flex: 0 0 auto; padding-right: 4px; }
.toolslot .chatbar + .tabslot:not([style*="none"])::before {
  content: ''; display: inline-block; width: 1px; height: 18px;
  background: var(--borderc, #2b323f); margin: 0 4px; vertical-align: middle;
}
.toolslot .tabslot { flex: 1 1 auto; display: flex; align-items: center; min-width: 0; }
.toolslot .tabslot > .toolrow { flex: 1 1 auto; }
.chatbar .changesum { font-size: 11px; margin-left: 4px; white-space: nowrap; }
.chatbar .applybadge { margin-left: 2px; }
.shellnotice:empty { display: none; }
.tab .tabbadge { margin-left: 5px; font-size: 10px; padding: 0 5px; }
.tchip.skill { background: rgba(37,99,235,.16); border-color: rgba(37,99,235,.35); }
.skillfiles .pickrow { padding: 3px 6px; font-size: 12px; }
.hint.dim { opacity: .7; }
.tabsep { width: 1px; align-self: stretch; margin: 6px 6px; background: var(--borderc, #2b323f); }
.vartable { display: flex; flex-direction: column; gap: 4px; }
.varrow {
  display: grid; grid-template-columns: minmax(90px, 1.2fr) 60px minmax(120px, 2fr) auto;
  gap: 8px; align-items: center; padding: 4px 6px; border-radius: 5px;
}
.varrow.changed { background: rgba(245,158,11,.08); }
.varrow:hover { background: rgba(128,128,128,.08); }
.varkey { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.vartype { font-size: 11px; }
.varvalue input { width: 100%; }
.varops { display: flex; gap: 4px; align-items: center; }
.varadd input { flex: 1; min-width: 90px; }
@media (max-width: 720px) {
  .varrow { grid-template-columns: 1fr 1fr; }
  .varrow .varvalue { grid-column: 1 / -1; }
  .varrow .varops { grid-column: 1 / -1; justify-content: flex-end; }
}
button.outline {
  display: flex; align-items: center; gap: 6px; width: 100%; text-align: left;
  margin: 4px 0; padding: 6px 8px; font-size: 12px;
  background: rgba(37,99,235,.10); border-color: rgba(37,99,235,.25);
}
button.outline:hover { background: rgba(37,99,235,.18); }
.shellnotice .notice { margin: 6px 10px 0; }
.applypop .row { margin-top: 6px; }
.applypop .row button { width: 100%; }

/* Eleven tabs now; on a narrow panel the bar scrolls rather than wrapping. */
.tabs { display: flex; gap: 2px; padding: 0 10px; border-bottom: 1px solid var(--borderc, #2b323f); flex-shrink: 0; overflow-x: auto; overflow-y: hidden; }
/* A scrolling tab row shows no scrollbar: the bar under the tabs on a phone
   read as a broken control (§1-33). setTab scrolls the lit tab into view. */
.tabs, .tabstrip { scrollbar-width: none; }
.tabs::-webkit-scrollbar, .tabstrip::-webkit-scrollbar { display: none; }
.tabs .tab { white-space: nowrap; }

/* Regex patterns, HTML payloads, trigger JSON - text where columns matter. */
.codearea { font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: 12px; }

/* The apply verb when a gate (bot not selected, assets importing) blocks it. */
.tool.dimmed { opacity: 0.45; }

/* The shared list filter, and the list rows that carry reorder buttons. */
.searchbox { padding: 4px 8px; }
.searchbox input { width: 100%; }
.treerow.lorecard {
  border: 1px solid var(--borderc, #2b323f); border-radius: 6px;
  padding: 3px 6px 3px 3px; margin: 3px 6px;
}
.movebtn { padding: 1px 6px; min-width: 0; }
/* Trigger mode switch, drawn like RisuAI's own V2 / Lua buttons. */
.modebtn { padding: 3px 10px; font-size: 12px; border: 1px solid transparent; }
.modebtn.on { border-color: #2563eb; color: var(--textcolor, #d8dce4); font-weight: 700; }
.tab {
  min-height: 36px; padding: 6px 14px; border: none; background: none; border-radius: 0;
  color: var(--textcolor2, #79839a); border-bottom: 2px solid transparent; margin-bottom: -1px;
}
.tab.active { color: var(--textcolor, #d8dce4); border-bottom-color: #2563eb; font-weight: 700; }
/* RisuAI modules on the tab row (§1-95): one group per open module - its chip,
   and while it is the target its own 정보 · 로어북 · Regex · 트리거 · 에셋 - then ＋. */
.modtabs { display: inline-flex; align-items: stretch; gap: 2px; flex-shrink: 0; }
.modgroup { display: inline-flex; align-items: stretch; border-left: 1px solid var(--borderc, #2b323f); padding-left: 2px; }
.modgroup.on { background: rgba(124,92,255,.08); border-radius: 6px 6px 0 0; }
.modchip { padding: 8px 10px; color: #a58bff; }
.modchip.on { font-weight: 700; }
.modchip .tabbadge { margin-left: 4px; }
.modsub { padding: 8px 9px; font-size: 12px; }
.modclose { align-self: center; padding: 1px 6px; min-width: 0; opacity: .6; }
.modclose:hover { opacity: 1; }
.modadd { padding: 8px 10px; color: #a58bff; }
.modpicker { min-width: 300px; max-width: 460px; }
/* The landing's list grows with the page (the .pad scrolls); in the ＋ picker
   the list scrolls between the pinned header and actions. .chatlist is
   overflow:hidden further down, hence the doubled class. */
.chatlist.modlist { max-height: none; overflow: visible; }
.modpicker .chatlist.modlist { max-height: min(52vh, 460px); overflow-y: auto; }
.modrow .modstate { white-space: nowrap; }
.modrow { cursor: pointer; gap: 8px; }
.modrow input[type=checkbox] { flex-shrink: 0; }
.chatitem.dim { opacity: .55; }
/* The asset importer's progress at the end of the tab row. */
/* The panel fold toggles (every three-pane tab), on the tab row before the sync badge. */
.layoutslot { margin-left: auto; align-items: center; gap: 2px; }
.layoutslot .laybtn.on { background: rgba(37,99,235,.18); }
.layoutslot + .syncbadge { margin-left: 8px; }
.syncbadge {
  margin-left: auto; align-self: center; padding: 2px 8px; border-radius: 4px; font-size: 11px;
  color: var(--textcolor2, #79839a); border: 1px solid var(--borderc, #2b323f); white-space: nowrap;
}
.syncbadge.busy { color: #f59e0b; border-color: rgba(245,158,11,.5); }
.syncbadge.err { color: #ef4444; border-color: rgba(239,68,68,.5); }

main { flex: 1; min-height: 0; display: flex; }
.panel { display: none; flex: 1; min-height: 0; }
.panel.active { display: flex; }
.pad { padding: 14px; overflow-y: auto; flex: 1; }

/* Flat sections rather than accented rounded cards. A coloured left rail on
   every block turns the panel into stripes and communicates nothing, because
   everything has one; emphasis is kept for blocks that need it. */
.card {
  border: 1px solid var(--borderc, #2b323f); border-radius: 6px;
  padding: 11px; margin-bottom: 10px; background: transparent;
}
/* One frame is enough: a card inside a card, modal or popover drops its own. */
.card .card, .modalbody .card, .popover .card { border: 0; padding: 0; }
.sec + .sec { margin-top: var(--sp-3); padding-top: var(--sp-3); border-top: 1px solid var(--line); }
.card h2 {
  margin: 0 0 9px; font-size: 11px; font-weight: 700; letter-spacing: .04em;
  text-transform: uppercase; color: var(--textcolor2, #79839a);
}
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
/* A result box under a button row: spaced from the row only when it has something. */
.outbox:not(:empty) { margin-top: 10px; }
.card > .notice, .card > div > .notice { margin-top: 8px; }
.row + .row { margin-top: 8px; }
.grow { flex: 1; min-width: 0; }
label.field { display: block; margin-bottom: 10px; }
label.field > span { display: block; margin-bottom: 4px; color: var(--textcolor2, #79839a); font-size: 12px; }
label.field.row { display: flex; align-items: center; gap: 6px; }
label.field.row > span { display: inline; margin: 0; color: inherit; font-size: inherit; }

.notice {
  padding: 8px 10px; border-radius: var(--r-md); margin-bottom: 10px; font-size: var(--fs-sm);
  background: var(--warn-soft); color: var(--text); overflow-wrap: anywhere;
}
.notice.err { background: var(--err-soft); }
.notice.ok { background: var(--ok-soft); }
.notice.info { background: var(--accent-soft); }
/* 오류 제보 (§1-113): the button every red notice grows, and the report. */
.notice.err .bugbtn { margin-left: 8px; vertical-align: baseline; }
.bugreport textarea { width: 100%; box-sizing: border-box; margin-top: 8px; }
.bugreport .bugtext { font-size: 11.5px; white-space: pre; overflow: auto; }

/* The lorebook entry's insertorder, beside its name. */
.ordertag {
  flex-shrink: 0; padding: 0 5px; border-radius: 3px; font-size: 10.5px;
  font-family: Consolas, monospace; font-variant-numeric: tabular-nums;
  background: rgba(128,128,128,.14);
}
.badge {
  display: inline-block; padding: 1px 7px; border-radius: 4px; font-size: 11px;
  border: 1px solid var(--borderc, #2b323f);
}
.badge.ok { color: #10b981; border-color: rgba(16,185,129,.5); }
.badge.warn { color: #f59e0b; border-color: rgba(245,158,11,.5); }
.badge.err { color: #ef4444; border-color: rgba(239,68,68,.5); }
/* 스킬 업데이트: glows with a count while bundled skills can be updated (§1-134). */
.skillupdate.hasupdate { color: #10b981; border-color: #10b981; font-weight: 700;
  animation: skillupd-glow 2.4s ease-in-out infinite; }
.skillupdate .updcount { display: inline-block; min-width: 18px; margin-left: 6px; padding: 0 5px; border-radius: 9px;
  background: #10b981; color: #04150f; font-size: 11px; line-height: 18px; text-align: center; }
@keyframes skillupd-glow { 0%, 100% { box-shadow: 0 0 0 0 #10b98100; } 50% { box-shadow: 0 0 0 5px #10b98155, 0 0 12px #10b98166; } }
@media (prefers-reduced-motion: reduce) { .skillupdate.hasupdate { animation: none; box-shadow: 0 0 0 2px #10b98155; } }

.empty { padding: 36px 20px; text-align: center; color: var(--textcolor2, #79839a); }
pre.mono {
  font-family: Consolas, monospace; font-size: 11px; white-space: pre-wrap;
  word-break: break-all; max-height: 200px; overflow: auto;
  background: rgba(128,128,128,.08); border-radius: 5px; padding: 8px; margin: 6px 0 0;
}
.hint { color: var(--textcolor2, #79839a); font-size: 12px; }
.hint.schemewarn, .hint.warn { color: var(--warn); }
.hint.schemewarn:empty { display: none; }
.sectionline { height: 1px; background: var(--borderc, #2b323f); margin: 16px 0 12px; }
.sectiontitle {
  font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
  color: var(--textcolor2, #79839a); margin-bottom: 8px;
}

/* --- chat selection ------------------------------------------------------ */

.botcard { display: flex; gap: 12px; align-items: flex-start; }
.botportrait, .botinitials {
  width: 72px; height: 72px; border-radius: 8px; flex-shrink: 0;
  background: rgba(128,128,128,.12);
}
.botportrait { object-fit: cover; }
.botinitials {
  display: flex; align-items: center; justify-content: center;
  font-size: 24px; font-weight: 700; color: var(--textcolor2, #79839a);
}
.botname { font-size: 15px; font-weight: 700; }
/* The background asset importer, under the bot's name on the picker. */
.assetsync { margin-top: 4px; }
/* The assets tab: a grid of thumbnails with the name under each, like RisuAI's. */
.assetgrid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; margin-bottom: 14px;
}
.assetcell {
  border: 1px solid var(--borderc, #2b323f); border-radius: 6px; padding: 6px; min-width: 0;
  display: flex; flex-direction: column; gap: 4px;
}
.assetcell.changed { border-color: rgba(245,158,11,.6); }
.assetcell.failed { border-color: rgba(239,68,68,.5); }
.assetpic {
  aspect-ratio: 1 / 1; border-radius: 4px; overflow: hidden; display: flex; align-items: center;
  justify-content: center; background: rgba(128,128,128,.08);
}
.assetpic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.assetname {
  font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.assetname.editable { cursor: text; }
.assetname.editable:hover { text-decoration: underline dotted; }
.assetrename { width: 100%; font-size: 12px; padding: 2px 4px; }
.assetmeta { display: flex; align-items: center; gap: 4px; font-size: 10px; color: var(--textcolor2, #79839a); }
.assetmeta .tiny { margin-left: auto; padding: 0 5px; }
.assettype {
  display: inline-block; padding: 14px 18px; border-radius: 6px; font-size: 12px;
  color: var(--textcolor2, #79839a); background: rgba(128,128,128,.10);
}
/* The chevron that opens a preset list; the settings sections in the tab row. */
.chev { font-size: 20px; line-height: 1; padding: 2px 12px; }
.tabs .subtabs { display: flex; gap: 2px; align-items: center; }
.tabs .subtabs .subtab { padding: 8px 14px; }
.steps { margin: 6px 0 0 18px; padding: 0; }
.steps li { margin: 2px 0; }
.thinking .stopbtn { margin-left: 8px; }
/* A shell / pip request waiting on the user, inside the assistant bubble. */
.permit {
  border: 1px solid rgba(245,158,11,.6); border-radius: 6px; padding: 8px 10px; margin: 6px 0;
  background: rgba(245,158,11,.07);
}
.permit.allowed { border-color: rgba(16,185,129,.5); background: rgba(16,185,129,.06); }
.permit.denied { border-color: rgba(239,68,68,.5); background: rgba(239,68,68,.06); }
.permit-title { font-weight: 700; font-size: 12px; margin-bottom: 4px; }
.permit pre.mono { max-height: 140px; }
.settingsclose { margin-left: auto; }
.snaplist .verrow { padding: 4px 0; }
/* Folders in the files tree: a label row, files indented under it. */
.folderrow .folderlabel { cursor: default; color: var(--textcolor2, #79839a); }
.folderkids { margin-left: 14px; border-left: 1px solid rgba(128,128,128,.18); padding-left: 4px; }
/* API key form rows and the model catalog picker. */
.keyform { border: 1px dashed var(--borderc, #2b323f); border-radius: 6px; padding: 8px; margin: 6px 0; }
.keyform .row input { flex: 1; min-width: 120px; }
.catalogpop { width: min(520px, calc(100vw - 32px)); max-width: none; box-sizing: border-box; }
.catalogpop input { width: 100%; min-width: 0; box-sizing: border-box; }
.catalogpop .row { min-width: 0; }
.cataloglist { max-height: 320px; overflow-y: auto; margin-top: 6px; }
.catrow {
  display: flex; gap: 8px; width: 100%; text-align: left; padding: 5px 6px; border: none;
  background: transparent; border-radius: 4px; font-size: 12px;
}
.catrow:hover { background: rgba(128,128,128,.12); }
.assetline { gap: 8px; }
.assetline.err .hint { color: #ef4444; }
.assetline.warn .hint { color: #f59e0b; }
.assetbar {
  height: 3px; margin-top: 4px; border-radius: 2px; overflow: hidden;
  background: rgba(128,128,128,.18); max-width: 360px;
}
.assetfill { height: 100%; width: 0; background: #2563eb; transition: width .3s; }
.assetbar.indeterminate .assetfill {
  width: 30%; animation: assetslide 1.2s ease-in-out infinite alternate;
}
@keyframes assetslide { from { margin-left: 0; } to { margin-left: 70%; } }

.folder { margin-bottom: 4px; }
.folderhead {
  display: flex; align-items: center; gap: 7px; width: 100%; text-align: left;
  padding: 6px 8px; border: none; background: transparent; border-radius: 5px;
  color: var(--textcolor2, #79839a); font-size: 12px;
}
.folderhead:hover { background: rgba(128,128,128,.10); }
.folderdot { width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; background: #79839a; }
.folderbody { display: none; padding-left: 10px; }
.folderbody.open { display: block; }
/* On a desktop-width panel a borderless full-width row reads as prose, not a
   list: cap the width and rule every row so the chats read as chats. */
.chatlist, .folder {
  display: flex; flex-direction: column; max-width: 640px;
  border: 1px solid var(--borderc, #2b323f); border-radius: 6px; overflow: hidden;
}
.folder { display: block; margin-bottom: 6px; }
.chatlist { margin-bottom: 6px; }
.chatitem {
  display: flex; align-items: center; gap: 9px; padding: 8px 10px; cursor: pointer;
  border-bottom: 1px solid var(--borderc, #2b323f);
}
.chatlist .chatitem:last-child, .folderbody .chatitem:last-child { border-bottom: none; }
.chatitem:hover { background: rgba(128,128,128,.10); }
.chatitem.presetnow, .chatitem.current { background: rgba(37,99,235,.10); }
.chatitem .n { color: var(--textcolor2, #79839a); font-size: 11px; min-width: 40px; text-align: right; }

/* --- the first screen (§1-89): three modes, one unfolds ------------------ */
.landing { max-width: 760px; }
.landingfoot { margin-top: 12px; }
.spin {
  display: inline-block; width: 12px; height: 12px; flex-shrink: 0; vertical-align: -2px;
  border: 2px solid #8886; border-top-color: #60a5fa; border-radius: 50%;
  animation: write-spin .9s linear infinite;
}
.spin.big { width: 26px; height: 26px; border-width: 3px; }
@media (prefers-reduced-motion: reduce) { .spin { animation-duration: 3s; } }
.bootbox {
  display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; margin-bottom: 12px;
  border: 1px solid var(--borderc, #2b323f); border-radius: 8px; background: rgba(96,165,250,.06);
}
.bootbox.slim { flex-direction: row; align-items: center; gap: 8px; padding: 6px 10px; background: transparent; }
.boothead { display: flex; gap: 12px; align-items: center; margin-bottom: 4px; }
.bootstep { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--textcolor2, #79839a); }
.bootstep.run, .bootstep.done { color: inherit; }
.bootstep.err { color: #f87171; }
.bootmark { width: 12px; text-align: center; font-weight: 700; }
.bootstep.done .bootmark { color: #34d399; }
.modecards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 620px) { .modecards { grid-template-columns: 1fr; } }
.modecard {
  display: flex; align-items: flex-start; gap: 10px; text-align: left; padding: 12px;
  border: 1px solid var(--borderc, #2b323f); border-radius: 8px; background: rgba(128,128,128,.05);
  color: inherit; cursor: pointer; min-width: 0; overflow: hidden;
  /* A card is a <button>, and buttons are nowrap: its description ran out of
     the card instead of wrapping. */
  white-space: normal;
}
.modecard:hover:not(:disabled) { background: rgba(128,128,128,.12); }
.modecard.open { border-color: #2563eb; background: rgba(37,99,235,.10); }
.modecard:disabled { opacity: .5; cursor: default; }
.modeicon { font-size: 22px; line-height: 1; }
.modetext { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
.modetitle { font-weight: 700; font-size: 14px; }
.modesub { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modesub.why { white-space: normal; }
.modetext > span { overflow-wrap: anywhere; }
.modecaret { color: var(--textcolor2, #79839a); }
.modebody { margin-top: 14px; }
/* §1-101: each landing list's own filter box and its page line. */
.landfilter { margin: 0 0 8px; max-width: 640px; }
.landfilter input { width: 100%; box-sizing: border-box; }
.pagenav { gap: 6px; align-items: center; padding: 6px 8px; border-top: 1px solid var(--borderc, #2b323f); }
/* 설정 → 저장공간 정리 (§1-102). */
.botcleanchips { gap: 4px; flex-wrap: wrap; margin: 4px 0 6px; }
.botcleanchips .chip.on { background: rgba(37, 99, 235, .18); border-color: #2563eb; }
.botcleantools { gap: 8px; align-items: center; max-width: 640px; margin-bottom: 6px; }
.botcleanrow { flex-wrap: wrap; }
.botcleanrow input[type=checkbox] { width: auto; flex-shrink: 0; }
/* §1-106: the section row and the temp-file kinds. */
.storenav { margin: 0 0 10px; }
.storenav .chip { padding: 5px 12px; font-size: 12px; }
.tempkinds { margin-top: 8px; max-width: 760px; }
.tempkind { padding: 8px 6px; border-bottom: 1px solid var(--borderc, #2b323f); }
.tempkind.dim { opacity: .55; }
.tempkindhead { gap: 8px; align-items: flex-start; }
.tempkind input[type=checkbox] { width: auto; flex-shrink: 0; margin-top: 3px; }
.tempkind .n { color: var(--textcolor2, #79839a); font-size: 11px; white-space: nowrap; }
.tempkind details { margin: 4px 0 0 24px; }
.tempgroup { gap: 8px; align-items: center; padding: 2px 0; }
.templargest { max-height: 180px; overflow: auto; white-space: pre-wrap; font-size: 11px; margin: 2px 0 0; }
.loadingrow { cursor: default; }
.foldrow { cursor: pointer; }
.chatitem.busy { opacity: .6; }
.chatitem.locked { cursor: default; opacity: .7; }
.clip1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 460px; }
.personaavatar {
  width: 32px; height: 32px; border-radius: 6px; flex-shrink: 0; object-fit: cover;
  background: rgba(128,128,128,.12);
}
.personaavatar.initials, .personabig.initials {
  display: flex; align-items: center; justify-content: center; font-weight: 700;
  color: var(--textcolor2, #79839a);
}
/* --- persona editor ---------------------------------------------------- */
.personagrid { display: flex; gap: 18px; align-items: flex-start; flex-wrap: wrap; max-width: 980px; }
.personaleft { width: 220px; flex-shrink: 0; }
.personaright { flex: 1; min-width: 260px; display: flex; flex-direction: column; }
.personabig {
  width: 220px; height: 220px; border-radius: 10px; object-fit: cover; display: block;
  background: rgba(128,128,128,.12); font-size: 48px;
}
.personaprompt { width: 100%; min-height: 220px; resize: vertical; }
.personapick { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; max-height: 200px; overflow: auto; }
.shellprompt .row { flex-wrap: wrap; }
@media (max-width: 620px) { .personaleft { width: 100%; } .personabig { width: 160px; height: 160px; } }

/* --- editor: explorer | turns | tools ------------------------------------ */

.split { display: flex; flex: 1; min-height: 0; min-width: 0; width: 100%; }
/* Phone-only view switch (panes.ts); the mobile block below shows it. */
.mbar { display: none; }

/* A folded section inside a card: a summary line, the rest on demand. */
details.fold { border-top: 1px solid var(--line-soft); margin-top: var(--sp-2); }
details.fold > summary {
  cursor: pointer; font-size: var(--fs-sm); color: var(--text-dim); padding: 8px 0; list-style: none;
}
details.fold > summary::-webkit-details-marker { display: none; }
details.fold > summary:hover { color: var(--text); }
details.fold > summary::before { content: '▸ '; }
details.fold[open] > summary::before { content: '▾ '; }
details.fold > .foldbody { padding: 4px 0 8px; }
.explorer {
  width: 118px; flex-shrink: 0; overflow-y: auto; padding: 6px 4px;
  border-right: 1px solid var(--borderc, #2b323f);
}
.expgroup {
  display: block; width: 100%; text-align: left; padding: 5px 8px; margin-bottom: 2px;
  border: none; background: transparent; border-radius: 5px; font-size: 12px;
  color: var(--textcolor2, #79839a); font-variant-numeric: tabular-nums;
}
.expgroup:hover { background: rgba(128,128,128,.12); }
.expgroup.on { background: rgba(37,99,235,.18); color: var(--textcolor, #d8dce4); }
.expmark { font-size: 10px; margin-left: 5px; }

.left {
  flex: 1; min-width: 260px; display: flex; flex-direction: column; position: relative;
  /* Lifted off the surrounding panels: the transcript is the subject, the
     explorer and tools are chrome around it. */
  background: var(--surface-2);
}
/* The agent takes half the width by default: the conversation is where the
   work happens and 380px wrapped every sentence of it. */
.right { flex: 0 0 50%; min-width: 250px; display: flex; flex-direction: column; }
/* touch-action: none is what makes the drag work on a phone - without it the
   browser claims the touch for scrolling and fires pointercancel at once. */
.gutter { flex: 0 0 5px; cursor: col-resize; background: var(--borderc, #2b323f); opacity: .45; touch-action: none; }
.gutter.leftside { flex-basis: 4px; }
.gutter:hover, .gutter.dragging { opacity: 1; background: #2563eb; }
/* A 5px line is honest to look at and mean to grab: an invisible 4px apron on
   both sides catches the pointer for it (§1-30 - the studio's right panel). */
.gutter { position: relative; }
.gutter::after { content: ''; position: absolute; top: 0; bottom: 0; left: -4px; right: -4px; }

.toolrow {
  display: flex; align-items: center; gap: 3px; padding: 6px 8px; flex-wrap: wrap;
  border-bottom: 1px solid var(--borderc, #2b323f); flex-shrink: 0;
}
.toolrow .sep { width: 1px; height: 18px; background: var(--borderc, #2b323f); margin: 0 4px; }
button.tool {
  display: flex; align-items: center; gap: 5px; padding: 4px 8px;
  background: transparent; border-color: transparent;
}
button.tool:hover:not(:disabled) { background: rgba(128,128,128,.12); }
button.tool.on { background: rgba(37,99,235,.18); }
button.tool .glyph { font-size: 14px; line-height: 1; }
button.tool .tool-label { font-size: 12px; }
button.iconbtn { padding: 4px 8px; background: transparent; border-color: transparent; font-size: 14px; }
button.iconbtn:hover:not(:disabled) { background: rgba(128,128,128,.14); }
button.iconbtn.on { background: rgba(37,99,235,.18); }
/* An armed icon verb (삭제 → 정말?) must be SEEN: the transparent icon rule
   above outranked .danger by order, so the confirm label was grey on nothing
   (§1-45 field report). */
button.iconbtn.danger { background: #b91c1c; border-color: #b91c1c; color: #fff; border-radius: 5px; font-size: 11px; white-space: nowrap; padding: 3px 8px; }
/* The review rule popover (§1-30): compact editor behind one summary button. */
.rulepop { min-width: 260px; max-width: 380px; }
.rulepop .advbox { margin-top: 6px; }
/* The sample filename as a strip of toggle chips joined by the delimiter
   glyph - it reads as the name it came from (§1-33). */
.rulepop .samplenav { margin-top: 8px; gap: 4px; }
.rulepop .samplenav .hint:first-child { margin-right: 4px; }
.tokstrip { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin: 4px 0 2px; }
.tokstrip .delimglyph { color: var(--textcolor2, #79839a); font-family: var(--mono, monospace); font-size: 11px; }
.tokstrip .tokenchip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; font-size: 11.5px;
  border: 1px solid var(--borderc, #2b323f); border-radius: 5px; background: transparent;
  color: var(--textcolor2, #79839a); cursor: pointer;
}
.tokstrip .tokenchip .idx {
  font-size: 9.5px; padding: 0 4px; border-radius: 3px; background: rgba(128,128,128,.18);
  color: var(--textcolor2, #79839a); font-family: var(--mono, monospace);
}
.tokstrip .tokenchip.on { border-color: #2563eb; background: rgba(37, 99, 235, .22); color: var(--textcolor, #d8dce4); }
.tokstrip .tokenchip.on .idx { background: #2563eb; color: #fff; }
.ruleresult { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 8px; font-size: 12px; }
/* The 검수 head: the path is a path, not a shouted heading. */
.sectiontitle.path {
  text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 600;
  margin-bottom: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;
}
.selhead, .seltools { flex-wrap: wrap; }
.review-nav { position: sticky; top: 0; z-index: 5; padding: 6px 0; margin-bottom: 8px; background: var(--bgcolor, #141923); flex-wrap: wrap; }
.review-nav .review-back { min-height: 40px; font-weight: 700; flex-shrink: 0; }
.seltools .spacer { flex: 1 1 0; }
.selhead .badge.warn { cursor: pointer; }
.extrahead { padding: 10px 8px 4px; }
/* The 썸네일 view's big pick: the clicked image above the grid (§1-40). */
/* The artifact viewer is a modal (§1-43): wide, the picture as large as the
   screen allows, text scrolls inside. */
.modalbox.artifactmodal { max-width: min(94vw, 1600px); width: auto; max-height: 94vh; display: flex; flex-direction: column; }
.artifactmodal .modalbody { overflow: auto; min-height: 0; }
/* The picture fills the height the modal has (§1-85): 72vh showed a 1216px
 * portrait at ~700px on a 1080p PC, which read as low resolution. */
.artifactmodal .artifactview img { max-width: 100%; max-height: calc(94vh - 120px); width: auto; display: block; margin: 0 auto; }
.artifactmodal .artifactbody { overflow: auto; }
.artifactmodal .artifactbody.original-size img { max-width: none; max-height: none; width: auto; touch-action: pan-x pan-y pinch-zoom; }
.artifactmodal .artifactbody.original-size .wsimg { display: block; max-width: none; }
.artifactmodal .artifacthead { margin-bottom: 6px; }
.quickreply { gap: 6px; margin-top: 6px; }
.agentloading { padding: 12px; }
.anlasmeter { cursor: pointer; font-size: 11.5px; padding: 2px 8px; }
.anlasmeter.warn { background: rgba(251,191,36,.18); color: var(--warn, #fbbf24); }
.seltools .selicon { font-size: 13px; padding: 2px 7px; }
/* 고급 설정 (§1-47). */
.advfield { margin-bottom: 10px; }
.advfield input { max-width: 180px; }
.advsim { margin-top: 10px; padding: 8px 10px; border: 1px solid var(--borderc, #2b323f); border-radius: 6px; font-size: 12px; line-height: 1.6; }
/* Foldable settings cards (§1-43). */
.card.foldable .foldhead { cursor: pointer; display: flex; align-items: center; gap: 6px; user-select: none; }
.card.foldable.folded { padding-bottom: 8px; }
.foldcaret { font-size: 12px; color: var(--textcolor2, #79839a); }
/* The assets tab's 크게 보기 button on a cell. */
.assetcell .bigbtn { position: absolute; top: 4px; right: 4px; font-size: 11px; padding: 1px 6px; opacity: .8; }
.assetcell { position: relative; }
/* AI review suggestions in the 검수 cells (§1-42). */
.sugline { display: flex; align-items: center; gap: 4px; margin-top: 4px; padding: 3px 4px; border-radius: 5px;
  background: rgba(128,128,128,.08); border-left: 3px solid var(--textcolor2, #79839a); font-size: 11px; }
.sugline.sug-use { border-left-color: #22c55e; }
.sugline.sug-delete { border-left-color: #ef4444; }
.sugline.sug-inpaint { border-left-color: #f59e0b; }
.sugline .sugreason { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.badge.sug { background: rgba(99, 102, 241, .22); }
/* What the agent looked at: a smaller strip than fresh results. */
.imgstrip.viewed .wsimg img { max-height: 56px; opacity: .92; }
.bigpick { margin: 0 0 10px; text-align: center; }
.bigpick img { max-width: 100%; max-height: 42vh; border-radius: 6px; display: inline-block; }
.extrahead .sectiontitle { margin-bottom: 0; }

.scroller { flex: 1; overflow-y: auto; position: relative; }
.spacerTop, .spacerBottom { width: 100%; }

.turn { padding: 8px 12px; border-bottom: 1px solid rgba(128,128,128,.10); }
.turn.changed { background: rgba(37, 99, 235, .06); }
.turn.isnew { background: rgba(16, 185, 129, .06); }
.turn.preview { background: rgba(245, 158, 11, .07); }
.turn.doomed { background: rgba(239, 68, 68, .09); opacity: .7; }
.turn.doomed .turn-body { text-decoration: line-through; }
.turn-head {
  display: flex; gap: 8px; align-items: center; color: var(--textcolor2, #79839a);
  font-size: 11px; margin-bottom: 3px;
}
.turn-head .spacer { flex: 1; }
.turn-no {
  /* Tabular figures and a fixed min-width so the numbers form a column: a
     ragged left edge makes a 394-turn list much harder to scan. */
  min-width: 30px; padding: 1px 5px; border-radius: 4px; text-align: right;
  font-family: Consolas, monospace; font-variant-numeric: tabular-nums;
  font-size: 11px; font-weight: 700;
  background: rgba(128,128,128,.16); color: var(--textcolor, #d7dce6);
}
.turn.changed .turn-no { background: rgba(37, 99, 235, .32); }
.turn.isnew .turn-no { background: rgba(16, 185, 129, .30); }
.turn.doomed .turn-no { background: rgba(239, 68, 68, .30); }
.turn-role { font-weight: 700; }
.turn-role.user { color: #7dd3fc; }
.turn-role.char { color: #fbbf24; }
.turn-body { white-space: pre-wrap; word-break: break-word; }
/* Speech and inner thought, the two the logs actually mark. The card's own
   regexes do this on the chat screen; the stored text is flat without it. */
.speech { color: #f0a04b; }
.thought { color: #7dd3fc; }
.turn-body.raw { font-family: Consolas, monospace; font-size: 12px; color: var(--textcolor2, #9aa4b8); }
.turn-body img.turn-img { max-width: 100%; max-height: 320px; border-radius: 5px; margin: 4px 0; }
/* The folder picker tree (검수할 폴더): a folder with no pictures of its own is only a way down. */
.pickertree { max-height: 60vh; overflow: auto; }
.pickertree .treebranch.dim { opacity: .6; }
/* Space images in markdown (agent bubbles, viewers). */
.wsimg img { max-width: 100%; border-radius: 5px; margin: 4px 0; }
.wsimg.thumb img { max-height: 180px; }
/* Reserved-aspect placeholder: the cell keeps the image's shape before the
   bytes arrive - no zero-height blanks, no layout jump. */
.wsimg.phbox {
  display: block; width: 100%; overflow: hidden; border-radius: 6px;
  background: rgba(128,128,136,.08);
}
.wsimg.phbox img { width: 100%; height: 100%; object-fit: contain; margin: 0; max-height: none; }
.wsimg.phbox > .hint { display: flex; align-items: center; justify-content: center; height: 100%; padding: 4px; }

/* The artifact viewer: an overlay over the CENTRE pane only - the left
   column and the agent stay usable while it is open. */
.split > .left { position: relative; }
.artifactview {
  position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column;
  background: var(--darkbg, #171717); border-left: 1px solid var(--borderc, #444);
}
.artifacthead {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px;
  border-bottom: 1px solid var(--borderc, #444);
}
.artifacttitle { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.artifactbody { flex: 1; overflow: auto; padding: 12px 16px; }
.artifactbody img { max-width: 100%; }
.artifactchip { text-align: left; }

/* A strip of fresh images in the agent log. */
.imgstrip { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0; }
.imgstrip .wsimg img { max-height: 72px; border-radius: 6px; margin: 0; }
.turn textarea { min-height: 90px; }
.diff-del { background: rgba(239, 68, 68, .22); text-decoration: line-through; }
.diff-ins { background: rgba(16, 185, 129, .22); }
.before-label { color: var(--textcolor2, #79839a); font-size: 11px; margin-top: 4px; }
button.tiny { min-height: var(--h-sm); padding: 1px 8px; font-size: var(--fs-xs); border-radius: var(--r-sm); }
button.iconbtn.tiny { padding: 2px 4px; display: inline-flex; align-items: center; }

/* The turn editor. Tall on purpose - a turn is often a screen of prose, and
   the whole reason this left the row is that a few lines were not enough. */
.turneditwrap { display: flex; flex-direction: column; }
textarea.turnedit {
  min-height: 46vh; max-height: 62vh; line-height: 1.7; font-size: 13px;
  resize: vertical;
}

.filterbar {
  display: flex; align-items: center; gap: 8px; flex-shrink: 0;
  padding: 5px 12px; font-size: 11.5px;
  background: rgba(245, 158, 11, .12);
  border-bottom: 1px solid rgba(245, 158, 11, .3);
  color: var(--textcolor, #d7dce6);
}
.filterbar .spacer { flex: 1; }
.rangerow { display: flex; align-items: center; gap: 6px; margin-bottom: 7px; }
.rangerow input { width: 74px; text-align: center; }

/* --- files · presets · skills --------------------------------------------- */
.filerow {
  display: flex; align-items: center; gap: 8px; padding: 3px 0;
  border-bottom: 1px solid rgba(128,128,128,.08);
}
.filerow:last-child { border-bottom: none; }
button.linkish {
  flex: 1; min-width: 0; padding: 2px 0; border: none; background: none;
  text-align: left; color: var(--textcolor, #d7dce6); font-size: 12px;
  font-family: Consolas, monospace; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; border-radius: 0;
}
button.linkish:hover { color: #7dd3fc; text-decoration: underline; }
.filepreview {
  max-height: 320px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  font-size: 11.5px; line-height: 1.5;
}
.presetrow, .skillrow {
  padding: 7px 0; border-bottom: 1px solid rgba(128,128,128,.10);
  display: flex; align-items: center; gap: 6px;
}
.skillrow { display: block; }
.presetrow:last-child, .skillrow:last-child { border-bottom: none; }
.presetrow .grow { flex: 1; min-width: 0; }
.skillbody {
  margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* --- settings sub-tabs ---------------------------------------------------- */
.settingswrap { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.subtabs {
  display: flex; gap: 2px; padding: 0 12px; flex-shrink: 0; flex-wrap: wrap;
  border-bottom: 1px solid var(--borderc, #2b323f);
}
.subtab {
  padding: 7px 13px; border: none; background: none; border-radius: 0; font-size: 12px;
  color: var(--textcolor2, #79839a); border-bottom: 2px solid transparent; margin-bottom: -1px;
}
.subtab.active { color: var(--textcolor, #d8dce4); border-bottom-color: #2563eb; font-weight: 700; }
.subpane { display: none; }
.subpane.active { display: block; }

/* --- tree (files · lorebook · memory) ------------------------------------- */
.tree { display: flex; flex-direction: column; gap: 1px; padding: 4px; min-width: 0; }
.treehead, .treefoot {
  display: flex; align-items: center; gap: 5px; flex-wrap: wrap;
  padding: 5px 4px; border-bottom: 1px solid var(--borderc, #2b323f);
}
.treefoot { border-bottom: none; border-top: 1px solid var(--borderc, #2b323f); margin-top: 6px; }
.treescope {
  padding: 7px 5px 3px; font-size: 10.5px; font-weight: 700; letter-spacing: .04em;
  text-transform: uppercase; color: var(--textcolor2, #79839a);
}
.treebranch {
  display: flex; align-items: center; gap: 5px; width: 100%;
  padding: 4px 6px; border: none; background: transparent; border-radius: 5px;
  font-size: 12px; color: var(--textcolor, #d8dce4); text-align: left;
}
.treebranch:hover { background: rgba(128,128,128,.12); }
.treekids { padding-left: 9px; }
.treerow { display: flex; align-items: center; gap: 3px; }
button.treefile {
  flex: 1; min-width: 0; padding: 3px 6px; border: none; background: transparent;
  border-radius: 5px; text-align: left; font-size: 12px;
  color: var(--textcolor2, #9aa4b8);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
button.treefile:hover { background: rgba(128,128,128,.12); color: var(--textcolor, #d8dce4); }
button.treefile.on { background: rgba(37, 99, 235, .22); color: var(--textcolor, #d8dce4); }

/* The tree column is wider than the turn explorer: file and entry names are
   words, not two-digit ranges. */
.explorer:has(.tree) { width: 210px; }
/* Reserve the scrollbar lane whether or not the tree overflows: without this
   the 9px scrollbar eats the count pill's right inset the moment studio/
   unfolds, and the pill sits flush against the panel border. */
.explorer:has(.filetree) { scrollbar-gutter: stable; }
/* The studio's left column carries the generation card under the tree, so it
   needs room for labelled fields rather than just folder names. */
.explorer:has(.studiotabs) { width: 300px; }
.scenerow { display: flex; flex-direction: column; gap: 4px; padding: 8px 0;
            border-bottom: 1px solid rgba(128,128,128,.12); }
.advbox { margin: 10px 0; }
.advbox summary { cursor: pointer; font-size: 12px; opacity: .7; margin-bottom: 6px; }
.assetpic { position: relative; }
.foldertag { position: absolute; right: 4px; bottom: 4px; font-size: 14px;
             filter: drop-shadow(0 0 2px rgba(0,0,0,.6)); }
.scenerow .row input[type=number] { width: 74px; flex: none; }
textarea.promptedit { width: 100%; box-sizing: border-box; min-height: 42vh; font-family: var(--mono, monospace); }

/* --- the comparison selector ---------------------------------------------- */
/* Column count is set inline (2..6) because it is the user's control, not a
   breakpoint: how many candidates fit side by side is a judgement about the
   pictures, not about the window. */
.selgrid { display: grid; gap: 8px; }
.selcell { border: 2px solid transparent; border-radius: 6px; padding: 4px; }
/* The three states have to be readable at a glance across a wall of thumbnails,
   so they are borders and not badges. */
.selcell.picked   { border-color: var(--ok, #34d399); }
.selcell.fixing   { border-color: var(--warn, #fbbf24); }
.selcell.dropping { border-color: var(--err, #f87171); opacity: .45; }
.selflags { gap: 4px; justify-content: center; margin-top: 4px; }
.selflags button.on { background: var(--accent, #6366f1); color: #fff; }
.selcell .assetpic { cursor: pointer; }

/* --- modal ---------------------------------------------------------------- */
.modalback {
  position: fixed; inset: 0; z-index: var(--z-modal); display: flex;
  align-items: center; justify-content: center; padding: 24px;
  background: rgba(0, 0, 0, .55);
}
.modalbox {
  display: flex; flex-direction: column; width: 100%; max-width: 460px;
  max-height: 100%; border-radius: var(--r-lg); overflow: hidden;
  background: var(--surface-0);
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
}
.modalbox.wide { max-width: 620px; }
.modalhead {
  display: flex; align-items: center; gap: 8px; flex-shrink: 0;
  padding: 11px 14px; border-bottom: 1px solid var(--borderc, #2b323f);
}
.modalhead h2 {
  margin: 0; font-size: 12px; font-weight: 700; letter-spacing: .04em;
  text-transform: uppercase; color: var(--textcolor2, #79839a);
}
.modalbody { padding: 14px; overflow-y: auto; flex: 1 1 auto; min-height: 0; }
.modalbody .card { margin-bottom: 0; }
/* Pinned under the scrolling body: the main verbs never scroll away. */
.modalfoot {
  display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: var(--sp-2);
  flex-shrink: 0; margin: 0; padding: 10px 14px;
  border-top: 1px solid var(--line); background: var(--surface-0);
}

/* One row per preset or skill inside a picker. */
.pickrow {
  display: flex; align-items: center; gap: 8px; padding: 8px 4px;
  border-bottom: 1px solid rgba(128,128,128,.10);
}
.pickrow:last-child { border-bottom: none; }
.pickrow.on { background: rgba(37, 99, 235, .12); border-radius: 5px; }
/* A disabled skill is still stored - dimmed, not hidden. */
.pickrow.off .pickname { opacity: .55; }
.pickrow input[type=checkbox] { width: auto; flex-shrink: 0; }
.pickrow .grow { flex: 1; min-width: 0; cursor: pointer; }
.pickname { display: flex; align-items: center; gap: 6px; }
/* Dense variant (the studio's cast list): half the air, smaller hint. */
.pickrow.compact { padding: 3px 6px; gap: 6px; align-items: center; }
.pickrow.compact .hint { font-size: 11px; line-height: 1.3; }
.pickrow.compact .pickname { font-size: 12.5px; }
/* A slide toggle over a hidden checkbox; the checked knob paints it blue. */
.switch { position: relative; display: inline-flex; flex: none; width: 28px; height: 16px; cursor: pointer; margin: 0; }
.switch input { position: absolute; opacity: 0; width: 0; height: 0; margin: 0; }
.switch .knob { position: absolute; inset: 0; border-radius: 8px; background: rgba(128,128,128,.35); transition: background .15s; }
.switch .knob::after { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
  background: #fff; transition: transform .15s; }
.switch input:checked + .knob { background: #2563eb; }
.switch input:checked + .knob::after { transform: translateX(12px); }
.switch input:focus-visible + .knob { outline: 2px solid rgba(37,99,235,.6); outline-offset: 1px; }

/* The one preset the agent is actually using. */
.presetnow {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 11px; border-radius: 6px; margin-bottom: 9px;
  background: rgba(37, 99, 235, .10);
  border: 1px solid rgba(37, 99, 235, .30);
}
.presetnow .grow { min-width: 0; }
.presetnow-name { font-weight: 700; }

.field select {
  width: 100%; padding: 6px 8px; border-radius: 5px; font-size: 12px;
  background: var(--bgcolor, #1a1f27); color: var(--textcolor, #d7dce6);
  border: 1px solid var(--borderc, #2b323f);
}

/* --- right panel --------------------------------------------------------- */

.right-inner { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.rtabs { display: flex; gap: 2px; padding: 0 8px; border-bottom: 1px solid var(--borderc, #2b323f); flex-shrink: 0; }
.rtab {
  padding: 7px 13px; border: none; background: none; border-radius: 0; font-size: 12px;
  color: var(--textcolor2, #79839a); border-bottom: 2px solid transparent; margin-bottom: -1px;
}
.rtab.active { color: var(--textcolor, #d8dce4); border-bottom-color: #2563eb; font-weight: 700; }
.rpanel { display: none; min-height: 0; }
.rpanel.active { display: block; overflow-y: auto; }
.rpanel.agentwrap.active { display: flex; flex-direction: column; flex: 1; overflow: hidden; }

button.modebtn {
  display: block; width: 100%; text-align: left; margin-bottom: 5px;
  background: transparent; border-color: var(--borderc, #2b323f);
}
button.modebtn.on { border-color: #2563eb; background: rgba(37, 99, 235, .12); }
button.modebtn.todo { opacity: .55; }
label.checkrow { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; font-size: 12px; }
label.checkrow input { width: auto; }

.popover {
  position: fixed; z-index: var(--z-pop); min-width: 280px; max-width: 380px;
  max-height: 340px; overflow-y: auto; padding: var(--sp-2);
  background: var(--surface-1); border: 1px solid var(--line);
  border-radius: var(--r-md); box-shadow: var(--shadow);
}
.verrow, .sessrow { display: flex; align-items: center; gap: 8px; padding: 6px 4px; }
.verrow + .verrow, .sessrow + .sessrow { border-top: 1px solid rgba(128,128,128,.12); }
.sessrow { cursor: pointer; }
.sessrow:hover { background: rgba(128,128,128,.10); }

/* --- agent ---------------------------------------------------------------
 *
 * The agent column sits on a slightly lifted ground of its own. The three
 * panels were all the same dark, so the boundary between "the transcript" and
 * "the conversation about the transcript" had to be inferred from the content.
 * --darkbg is PocketRisu's own second surface, so this follows the host theme
 * rather than inventing a colour that only suits one of them.
 */
.agentwrap { flex: 1; min-height: 0; }
.agentpanel {
  display: flex; flex-direction: column; height: 100%; padding: 8px 10px; gap: 7px;
  background: var(--surface-1);
}
.right { background: var(--surface-1); }
.agenthead { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.agenthead .autotoggle.on { color: var(--ok, #34d399); border-color: var(--ok, #34d399); font-weight: 700; }
.agentlog { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; }
/* The log is the one thing that must never be squeezed out: the plan and the
   proposal tray above and below it shrink and scroll first. */
.agentlog { min-height: min(120px, 30%); }
.bubble { border-radius: 6px; padding: 7px 10px; }
.bubble.user { background: rgba(37, 99, 235, .12); }
.bubble.assistant { background: var(--surface-2); }
.bubble.note { background: transparent; border: 1px dashed var(--line); font-size: 12px; opacity: .85; }
.bubble.note.ok { border-color: rgba(34, 197, 94, .5); }
.bubble.note.err { border-color: rgba(239, 68, 68, .5); }
.bubble-body { white-space: pre-wrap; word-break: break-word; }
.costline { margin-top: 5px; font-size: 11px; color: var(--textcolor2, #79839a); }
.trace { margin-bottom: 5px; display: flex; flex-wrap: wrap; gap: 4px; }
.tchip {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px;
  border-radius: 4px; font-size: 11px; background: rgba(128,128,128,.14);
  color: var(--textcolor2, #79839a);
}
.tchip .tx { color: #7dd3fc; font-weight: 700; }
.agentcompose { display: flex; gap: 6px; align-items: flex-end; flex-shrink: 0; }
/* One line taller than it was: two lines of Korean plus room to see a third
   coming, which is about the length of a real instruction here. The box is
   the flexible part and may shrink below its content: with width:100% and no
   min-width it kept its size when the panel was dragged narrow and pushed
   the send button out of the visible column. */
.agentinput {
  flex: 1 1 auto; min-width: 0; width: auto; max-width: 100%; min-height: 82px; max-height: min(220px, 40vh);
  background: var(--bgcolor, #12141a);
  /* Height only. The default handle also drags the width, and a box pulled
     wider than its column pushed the attach and send buttons off the panel. */
  resize: vertical;
}
.agentinput.dropping { border-color: #7dd3fc; background: rgba(125, 211, 252, .08); }
/* The whole agent panel is a drop target for reference chips. */
.agentpanel.dropping { outline: 2px dashed #7dd3fc; outline-offset: -3px; }
.agentpanel.dropping .agentinput { border-color: #7dd3fc; background: rgba(125,211,252,.08); }
button.sendbtn { padding: 9px 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
/* Attach above send, in a column beside the box. */
.agentbtns { display: flex; flex-direction: column; gap: 4px; flex-shrink: 0; justify-content: flex-end; }
.agentbtns button { width: 42px; justify-content: center; }
/* --- merge conflicts -------------------------------------------------------
   Red rather than the ordinary amber "수정": an edit badge says "this will be
   written", a conflict badge says "this cannot be written until you choose". */
.badge.conflict { background: rgba(239, 68, 68, .18); border-color: rgba(239, 68, 68, .55); color: #fca5a5; }
.tabbadge.conflict { background: rgba(239, 68, 68, .22); border-color: rgba(239, 68, 68, .6); }
.conflictbox {
  border: 1px solid rgba(239, 68, 68, .45); border-radius: 7px; padding: 8px 10px; margin: 8px 0;
  background: rgba(239, 68, 68, .06);
}
.conflicthead { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
.conflictrow { border-top: 1px solid var(--borderc, #2b323f); padding-top: 8px; margin-top: 8px; }
.conflictname { font-size: 12.5px; color: var(--textcolor2, #79839a); margin-bottom: 4px; }

/* A snapshot row whose delete is on its way to the backend. */
.verrow.deleting, .chatitem.deleting { opacity: .4; }

/* --- 집중 편집: one text box, the whole screen ------------------------------ */
.modalbox.focusmodal { max-width: none; width: calc(100vw - 48px); height: calc(100vh - 48px); }
.modalbox.focusmodal .modalbody { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.focusbody { display: flex; flex-direction: column; flex: 1; min-height: 0; gap: 8px; }
/* Code mode wraps the box in .hlwrap for the syntax mirror; without these the
   wrapper is a plain block and the textarea fell to two rows (§1-63: "집중
   편집 창이 너무 작게 접혀서"). */
.focusbody > .hlwrap { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.focusbody > .hlwrap > textarea.focusarea { flex: 1; min-height: 0; height: auto; }
textarea.focusarea { flex: 1; min-height: 0; resize: none; font-size: 14px; line-height: 1.7; }
textarea.focusarea.codearea { font-size: 12.5px; line-height: 1.55; }
.focusfoot { flex-shrink: 0; }
.card h2 .focusbtn { text-transform: none; letter-spacing: 0; font-weight: 400; }
.card h2 { display: flex; align-items: center; gap: 8px; }

/* --- line diff: an IDE's margin, on the material the panel edits ------------- */
.diffcard { margin: 2px 0 10px; }
.diffbody { margin-top: 6px; }
.diffview {
  border: 1px solid var(--borderc, #2b323f); border-radius: 5px; overflow: auto;
  max-height: 440px; font-size: 12px;
}
.diffview.code { font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: 11.5px; }
.diffsum {
  display: flex; gap: 6px; align-items: center; padding: 4px 8px; font-size: 11px;
  border-bottom: 1px solid var(--borderc, #2b323f); position: sticky; top: 0;
  background: var(--bgcolor, #12141a);
}
.diff-ins-n { color: #10b981; font-weight: 700; }
.diff-del-n { color: #ef4444; font-weight: 700; }
.diffline { display: flex; line-height: 1.55; border-left: 3px solid transparent; }
.diffline.ins { background: rgba(16, 185, 129, .13); border-left-color: #10b981; }
.diffline.del { background: rgba(239, 68, 68, .13); border-left-color: #ef4444; }
.diffmark {
  width: 20px; flex-shrink: 0; text-align: center; user-select: none;
  color: var(--textcolor2, #79839a); font-family: Consolas, monospace;
}
.diffline.ins .diffmark { color: #10b981; }
.diffline.del .diffmark { color: #ef4444; }
.difftext { white-space: pre-wrap; word-break: break-word; flex: 1; padding-right: 8px; }
.diffskip {
  padding: 2px 8px; font-size: 11px; text-align: center;
  color: var(--textcolor2, #79839a); background: rgba(128,128,128,.08);
}
.diffmeta { margin: -4px 0 8px; }

/* --- workspace files: tree | list · grid ------------------------------------ */
.filetree .treerow { gap: 0; }
.filetree .treebranch { padding: 3px 6px; gap: 4px; }
.filetree .treebranch.on { background: rgba(37, 99, 235, .22); color: var(--textcolor, #d8dce4); }
.filetree .treebranch.dropping { outline: 2px dashed #7dd3fc; outline-offset: -2px; }
/* The whole left column is a drop target (falls back to the current folder);
   a folder branch under the pointer still wins via its own handler. */
.filedrop.dropping { outline: 2px dashed #7dd3fc; outline-offset: -3px; background: rgba(125,211,252,.05); }
.filetree .treekids { padding-left: 12px; }
.filetree .caret {
  width: 16px; flex-shrink: 0; padding: 0; border: none; background: transparent;
  color: var(--textcolor2, #79839a); font-size: 10px; text-align: center;
}
.filetree .treebranch { overflow: hidden; }
.filetree .treebranch .n {
  flex-shrink: 0; margin-left: auto; margin-right: 2px; padding: 0 6px; border-radius: 9px;
  font-size: 11px; font-variant-numeric: tabular-nums; line-height: 16px;
  color: var(--textcolor, #d8dce4); background: rgba(128,128,128,.22);
}
.filetree .treebranch.on .n { background: rgba(37, 99, 235, .45); }
/* Segmented control: a bordered pill so grouped small buttons read as ONE
   control (column picker, view-mode toggle). */
.segctl {
  display: inline-flex; align-items: stretch; border: 1px solid var(--borderc, #2b323f);
  border-radius: 7px; overflow: hidden;
}
.segctl .seglabel {
  display: flex; align-items: center; padding: 0 6px; font-size: 11px;
  color: var(--textcolor2, #79839a); border-right: 1px solid var(--borderc, #2b323f);
}
.segctl button { border: none; border-radius: 0; background: transparent; padding: 3px 9px; font-size: 11.5px; }
.segctl button + button { border-left: 1px solid var(--borderc, #2b323f); }
.segctl button.on { background: rgba(37, 99, 235, .28); color: var(--textcolor, #d8dce4); }

/* Tree-head verbs are icon-only; keep the rules scoped - .treehead itself is
   shared by five other tabs that stay text buttons. */
.filetree .treehead { gap: 2px; }
.filetree .treehead .iconbtn { padding: 4px 7px; }
.frow .ftag {
  display: inline-block; min-width: 34px; margin-right: 7px; padding: 0 4px; border-radius: 3px;
  font-family: Consolas, monospace; font-size: 10px; text-align: center; line-height: 15px;
  color: var(--textcolor2, #79839a); background: rgba(128,128,128,.16);
}
.filebar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.filecrumb { font-weight: 700; font-family: Consolas, monospace; font-size: 12.5px; }
.filehint { font-size: 11px; color: var(--textcolor2, #79839a); margin-bottom: 6px; }
.filelist { outline: none; border: 1px solid var(--borderc, #2b323f); border-radius: 6px; min-height: 220px; }
.filelist:focus-within { border-color: rgba(37, 99, 235, .55); }
.filelist.dropping, .pad.dropping .filelist { outline: 2px dashed #7dd3fc; outline-offset: -2px; background: rgba(125, 211, 252, .06); }
/* The rubber-band overlay: fixed = viewport coords, no host math. */
.marquee { position: fixed; z-index: 230; border: 1px dashed #7dd3fc; background: rgba(125,211,252,.12); pointer-events: none; }
.frow {
  display: grid; grid-template-columns: 22px 1fr 76px 118px; gap: 8px; align-items: center;
  padding: 5px 8px; border-bottom: 1px solid rgba(128,128,128,.08); font-size: 12px; user-select: none;
}
.frow:last-child { border-bottom: none; }
.frow:hover { background: rgba(128,128,128,.08); }
.frow.sel { background: rgba(37, 99, 235, .18); }
.frow.head {
  font-size: 10.5px; color: var(--textcolor2, #79839a); font-weight: 700;
  text-transform: uppercase; letter-spacing: .04em; background: rgba(128,128,128,.05);
}
.frow .fname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.frow .fname .ficon { margin-right: 5px; }
.frow .fsize { text-align: right; font-variant-numeric: tabular-nums; color: var(--textcolor2, #79839a); }
.frow .ftime { color: var(--textcolor2, #79839a); font-variant-numeric: tabular-nums; font-size: 11px; }
.frow input[type=checkbox] { width: auto; margin: 0; }
.fgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; padding: 10px; }
.fcell {
  border: 1px solid var(--borderc, #2b323f); border-radius: 6px; padding: 6px;
  display: flex; flex-direction: column; gap: 4px; user-select: none; min-width: 0;
}
.fcell:hover { background: rgba(128,128,128,.06); }
.fcell.sel { border-color: #2563eb; background: rgba(37, 99, 235, .12); }
.fcell .fname { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fcell .fsize { font-size: 10px; color: var(--textcolor2, #79839a); }
.confirmbar {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 6px 10px;
  border-radius: 5px; background: rgba(239, 68, 68, .12); margin-bottom: 8px; font-size: 12px;
}
.uploadprog { font-size: 12px; margin-bottom: 8px; color: var(--textcolor2, #79839a); }
.zipask {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 6px 10px;
  border-radius: 5px; background: rgba(125, 211, 252, .1); margin-bottom: 8px; font-size: 12px;
}
.fpreview img { max-width: 100%; max-height: 70vh; border-radius: 5px; display: block; }
.fempty { padding: 28px 16px; text-align: center; color: var(--textcolor2, #79839a); font-size: 12px; }
@media (max-width: 760px) {
  .frow { grid-template-columns: 22px 1fr 70px; }
  .frow .ftime { display: none; }
  .modalbox.focusmodal { width: 100%; height: 100%; }
}
button.attachbtn { padding: 8px 9px; display: flex; align-items: center; flex-shrink: 0; }

.attachbar { display: flex; flex-wrap: wrap; gap: 5px; flex-shrink: 0; }
.chatgptplan { display: flex; gap: 8px; align-items: center; flex-shrink: 0; font-size: 11px; opacity: .8; }
.copilotusage { flex-wrap: nowrap; min-width: 0; white-space: nowrap; }
.copilotusage .cpusage { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.copilotusage a { flex-shrink: 0; }
.attachchip {
  display: inline-flex; align-items: center; gap: 5px; max-width: 100%;
  padding: 2px 4px 2px 8px; border-radius: 5px; font-size: 11.5px;
  background: rgba(125, 211, 252, .14); border: 1px solid rgba(125, 211, 252, .3);
}
.attachchip > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attachchip.bad { background: rgba(239, 68, 68, .14); border-color: rgba(239, 68, 68, .35); }
.proposal-fold > summary { cursor: pointer; padding: 7px 2px; font-weight: 600; overflow-wrap: anywhere; }
.proposal-fold > summary { display: flex; align-items: center; gap: 6px; }
.proposal-fold > summary .trayclose { flex: none; padding: 0 6px; font-weight: 400; }
.carrybanner { border: 1px solid var(--accent, #6b8afd); border-radius: 8px; padding: 8px 10px; margin: 4px 0 8px; display: flex; flex-direction: column; gap: 6px; }
.carrybanner .row { display: flex; gap: 6px; flex-wrap: wrap; }
.proposal-body { padding-top: 6px; }
/* The plan / Todo strip (§1-62, user: "폰트가 크고 투박하고 자리를 많이
   차지함"): one 11.5px line when folded, a quiet 12px card when open. */
.agentplan { flex: 0 1 auto; min-height: 20px; max-height: 30%; overflow-y: auto; font-size: 12px; line-height: 1.5; }
.agentplan:empty { display: none; }
.agentplan summary {
  cursor: pointer; padding: 2px 6px; font-size: 11.5px; font-weight: 500; overflow-wrap: anywhere;
  color: var(--textcolor2, #79839a); border-radius: 4px; list-style-position: inside;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.agentplan summary:hover { background: rgba(128,128,128,.10); color: var(--textcolor, #d8dce4); }
.agentplan details[open] > summary { white-space: normal; color: var(--textcolor, #d8dce4); }
.agentplan summary::marker, .agentplan summary::-webkit-details-marker { font-size: 9px; }
.plan-body { padding: 4px 8px 8px; }
.plan-body > .hint { font-size: 11px; margin-bottom: 4px; }
.plan-body h1, .plan-body h2, .plan-body h3, .plan-body h4 { font-size: 12px; font-weight: 700; margin: 6px 0 2px; }
.plan-body p, .plan-body ul, .plan-body ol { margin: 2px 0; }
.plan-body li { margin: 0; }
.plan-task { margin-top: 3px; overflow-wrap: anywhere; display: flex; flex-wrap: wrap; gap: 0 6px; align-items: baseline; }
.plan-task .badge { font-size: 10px; padding: 0 5px; }
.plan-task > .hint { flex-basis: 100%; font-size: 11px; padding-left: 4px; }
.agenthead { flex-wrap: wrap; }
.stagedbox { flex-shrink: 0; }
/* Both proposal cards in one tray that scrolls as a whole (agent.ts
   proposalTray). Each card used to hold 42% and refuse to shrink, and two
   open ones left the log at 0px - the chat vanished on an iPad. The tray
   shrinks before the log does, down to about one summary line; the grip
   above it drags its limit (inline max-height) and a tap folds the cards. */
.agenttray {
  flex: 0 1 auto; max-height: 45%; min-height: 0; overflow-y: auto;
  display: flex; flex-direction: column; gap: 7px;
}
.agenttray:has(.proposal-fold) { min-height: min(46px, 100%); }
.agenttray:not(:has(.proposal-fold)) { display: none; }
.traygrip {
  display: none; flex: 0 0 12px; margin: -4px 0; cursor: row-resize; touch-action: none;
  background-image: linear-gradient(to right, transparent 40%,
    rgba(190,200,215,.35) 40%, rgba(190,200,215,.35) 60%, transparent 60%);
  background-size: 100% 3px; background-position: center; background-repeat: no-repeat;
  border-radius: 3px;
}
.agentpanel:has(.agenttray .proposal-fold) > .traygrip { display: block; }
.traygrip:hover, .traygrip.dragging {
  background-image: linear-gradient(to right, transparent 30%, #2563eb 30%, #2563eb 70%, transparent 70%);
}
/* A finger needs a taller target than a mouse. */
@media (pointer: coarse) { .traygrip { flex-basis: 22px; margin: -8px 0; } }
.card.staged { border-color: rgba(245,158,11,.45); background: rgba(245,158,11,.06); }
.stagedrow { display: flex; gap: 8px; align-items: center; padding: 3px 0; flex-wrap: wrap; }
.stagedrow .grow { flex: 1; min-width: 120px; }

/* An empty conversation, saying what to ask for. */
.welcome { display: flex; flex-direction: column; gap: 6px; padding: 4px 2px; }
.welcome-title { font-weight: 700; font-size: 13px; }
.welcome-foot { margin-top: 4px; }
button.exbtn {
  display: flex; align-items: flex-start; gap: 7px; width: 100%; text-align: left;
  padding: 8px 10px; font-size: 12px; line-height: 1.5;
  background: var(--surface-2);
  border: 1px solid var(--borderc, #2b323f);
}
button.exbtn:hover:not(:disabled) { border-color: #2563eb; filter: none; background: rgba(37, 99, 235, .12); }
.exmark { color: #7dd3fc; flex-shrink: 0; }

/* --- markdown in agent replies ------------------------------------------- */
.md-p { margin: 0 0 6px; }
.md-p:last-child { margin-bottom: 0; }
.md-tablewrap { overflow-x: auto; margin: 4px 0 8px; }
/* 정보·로그 cards (§1-142): cache chart, every chat's AI conversations. */
.cachehead { font-weight: 600; margin: 6px 0 2px; }
.cachechartwrap { margin: 4px 0 8px; }
.cachechart { display: block; width: 100%; height: auto; max-height: 220px; }
.cachechart .cc-grid { stroke: rgba(128,128,128,.18); stroke-width: 1; }
.cachechart .cc-base { stroke: rgba(128,128,128,.45); stroke-width: 1; }
.cachechart .cc-axis { fill: currentColor; opacity: .6; font-size: 10px; }
.cachechart .cc-bar { fill: #60a5fa; }
.cachechart .cc-zero { fill: rgba(128,128,128,.55); }
.cachechart .cc-hit { fill: transparent; }
.cachechart .cc-col:hover .cc-hit { fill: rgba(128,128,128,.12); }
.cachechart .cc-col:hover .cc-bar { fill: #93c5fd; }
.cachechart .cc-avg { stroke: currentColor; opacity: .55; stroke-width: 1; stroke-dasharray: 4 3; }
.cachechart .cc-avglab { fill: currentColor; opacity: .75; font-size: 10px; }
.sesslist { max-height: 420px; overflow-y: auto; margin-top: 6px; }
.sessrow.here { background: rgba(37,99,235,.08); }
.sesshere { margin-left: 6px; font-size: 11px; padding: 0 5px; border-radius: 6px; border: 1px solid rgba(96,165,250,.5); color: #93c5fd; }
#sessions-card input[type=search] { flex: 1; min-width: 0; }
.cachehistory > summary { cursor: pointer; font-weight: 600; }
.cachetable td { white-space: nowrap; }
.cachetable td:nth-child(3) { max-width: 14em; overflow: hidden; text-overflow: ellipsis; }
.cachetable tr.nocache td { opacity: .6; }
.md-table { border-collapse: collapse; font-size: 12px; min-width: 50%; }
.md-table th, .md-table td { border: 1px solid rgba(128,128,128,.3); padding: 3px 7px; text-align: left; vertical-align: top; }
.md-table th { background: var(--surface-3); font-weight: 600; }
.md-table td.num, .md-table th.num { text-align: right; }
.md-table td.mid, .md-table th.mid { text-align: center; }
.snaplist { margin: 6px 0 4px; }
.verrow .badge.modechip { background: var(--accent, #7c5cff); color: #fff; opacity: .85; }
.badge.now { background: rgba(37, 99, 235, .25); }
.md-h { font-weight: 700; margin: 8px 0 4px; }
.md-h1 { font-size: 15px; }
.md-h2 { font-size: 14px; }
.md-h3, .md-h4 { font-size: 13px; color: var(--textcolor2, #9aa4b8); }
.md-list { margin: 4px 0 6px; padding-left: 20px; }
.md-list li { margin-bottom: 2px; }
.md-quote {
  margin: 4px 0 6px; padding: 2px 0 2px 10px;
  border-left: 2px solid rgba(128,128,128,.4); color: var(--textcolor2, #9aa4b8);
}
.md-code {
  margin: 5px 0; padding: 8px; border-radius: 5px; overflow-x: auto;
  background: var(--surface-3); font-family: var(--mono); font-size: 11.5px;
}
.md-code code { white-space: pre; }
.md-inline-code {
  padding: 1px 4px; border-radius: 3px; background: rgba(128,128,128,.2);
  font-family: Consolas, monospace; font-size: 12px;
}
.md-hr { border: none; border-top: 1px solid var(--borderc, #2b323f); margin: 8px 0; }

/* --- thinking indicator --------------------------------------------------- */
.thinking { display: flex; align-items: center; gap: 7px; margin-bottom: 5px; }
.elapsed {
  font-family: Consolas, monospace; font-variant-numeric: tabular-nums;
  font-size: 11px; color: var(--textcolor2, #79839a);
  padding: 0 5px; border-radius: 4px; background: rgba(128,128,128,.14);
}
.elapsed.done { background: transparent; padding: 0; }
.dots.stopped i { animation: none; opacity: .2; }
.thinkingtext { font-size: 11px; color: var(--textcolor2, #79839a); }
.dots { display: inline-flex; gap: 3px; }
.dots i {
  width: 5px; height: 5px; border-radius: 50%; background: #7dd3fc;
  animation: blink 1.1s infinite ease-in-out;
}
.dots i:nth-child(2) { animation-delay: .18s; }
.dots i:nth-child(3) { animation-delay: .36s; }
@keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }

/* --- narrow screens -------------------------------------------------------
 *
 * Pocket RisuAI on a phone gets the same panel, and two things broke there:
 * the agent column sat off the right edge because the split is horizontal, and
 * wide fields in the settings pushed the page sideways.
 *
 * The split stacks instead of shrinking. That ordering is deliberate - on a
 * phone the agent is the thing being used and the transcript is the thing being
 * checked, so the transcript takes what is left rather than the other way
 * round. The same gutter still resizes, just vertically (see splitter.ts).
 */
.mtoggle { display: none; }
/* iOS Safari zooms the whole page into any focused field smaller than 16px,
   and the send button leaves the screen (§1-62). 16px on a touch screen
   keeps the page still; the zoom is not ours to undo from inside an iframe. */
@media (max-width: 760px), (pointer: coarse) and (max-width: 1024px) {
  textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]) { font-size: 16px; }
  .agentinput { font-size: 16px; line-height: 1.45; min-height: 64px; }
}
@media (max-width: 760px) {
  .split { flex-direction: column; position: relative; }
  .toolslot .searchbox { display: none !important; }
  .toolslot .tabslot:has(> .searchbox:only-child) { display: none !important; }
  .toolslot .toolrow .spacer { display: none; }

  /* One view at a time (panes.ts): the agent, or the explorer + editor.
     Drags set flex-basis inline, so the shown side must win with !important. */
  .split .gutter { display: none; }
  .split.m-agent > .explorer, .split.m-agent > .left { display: none; }
  .split.m-centre > .right { display: none; }
  .split.m-agent > .right { flex: 1 1 auto !important; min-height: 0; }
  .split.m-agent.rcollapse > .right { display: flex !important; }
  /* The agent pane must never be wider than the phone (§1-54: "오른쪽이 화면
     밖으로 나간다, 축소해도 안 줄어듦"): a code block, a long path, a tool
     card or a wide table used to push the pane past the viewport, and the
     stacked layout let it. Everything inside wraps or scrolls in place. */
  .split > .right, .agentpanel, .agentlog { min-width: 0; max-width: 100vw; overflow-x: hidden; }
  .agentlog > * { max-width: 100%; min-width: 0; }
  .bubble, .bubble-body, .toolcard, .stagedcard, .artifactchip, .thinking { max-width: 100%; min-width: 0; box-sizing: border-box; }
  .bubble-body, .bubble-body * { overflow-wrap: anywhere; }
  .agentlog pre, .bubble pre, .agentlog code, .agentlog table { max-width: 100%; overflow-x: auto; white-space: pre-wrap; word-break: break-all; display: block; box-sizing: border-box; }
  .agentcompose { min-width: 0; }
  .agentcompose .agentinput { min-width: 0; width: 100%; }
  .imgstrip img, .wsimg img { max-width: 100%; }
  .split.m-centre > .left { flex: 1 1 auto !important; }

  /* The view switch is a bar across the top of the split, not a floating
     pill: the pill sat on the attach and send buttons in the agent view and
     its label named the *other* view, which read as the current one. Two
     segments, the lit one is where you are. */
  .mbar {
    display: flex; align-items: center; gap: 6px; padding: 5px 8px; flex-shrink: 0;
    border-bottom: 1px solid var(--borderc, #2b323f); background: var(--surface-2);
  }
  .mbar .mseg { display: flex; border: 1px solid var(--borderc, #2b323f); border-radius: 6px; overflow: hidden; }
  .mbar .mseg button {
    border: none; border-radius: 0; padding: 5px 13px; font-size: 12px; background: transparent;
    color: var(--textcolor2, #79839a);
  }
  .mbar .mseg button.on { background: rgba(37, 99, 235, .28); color: var(--textcolor, #d8dce4); font-weight: 700; }
  .mbar .mlist { margin-left: auto; font-size: 12px; padding: 4px 10px; }
  .split.m-agent .mbar .mlist { display: none; }
  .mbar .mspacer { flex: 1 1 auto; }
  .mbar .mtop { font-size: 12px; padding: 4px 10px; flex-shrink: 0; }
  /* 위 접기 (panes.ts): only while the active tab has the bar that undoes it. */
  .wrap.topfold:has(> main > .panel.active .mbar) > header,
  .wrap.topfold:has(> main > .panel.active .mbar) > .tabs,
  .wrap.topfold:has(> main > .panel.active .mbar) > .toolslot { display: none; }

  /* The explorer becomes a scrolling strip of jump targets across the top
     rather than a column eating a third of a 390px screen. */
  .explorer {
    /* The base rule is a block column; a strip has to say it is a flex row. */
    display: flex; flex-direction: row; align-items: center;
    width: auto; max-width: none; flex-shrink: 0;
    overflow-x: auto; overflow-y: hidden;
    border-right: none; border-bottom: 1px solid var(--borderc, #2b323f);
    padding: 5px 8px; gap: 5px;
  }
  .tree { padding: 2px; }
  /* A tree (lorebook, meta fields, regex...) is a list, not a strip: it
     scrolls vertically, starts short so the entry below it gets the screen,
     and the bar's 목록 button opens it to most of the height. It was pinned
     at 190px with overflow hidden - the fifth item on was unreachable. */
  .explorer:has(.tree) { display: block; width: auto; max-height: 150px; overflow-y: auto; overflow-x: hidden; }
  .split.m-list > .explorer:has(.tree) { max-height: 62%; }
  .explorer:has(.tree) .tree { width: 100%; }

  /* One line of status. The pill wrapped to three lines on a phone and took
     80px of a screen that has none to spare. */
  header .status { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; }
  header .status > * { white-space: nowrap; }
  .status .botname { display: none; }
  .explorer .expgroup {
    flex-shrink: 0; width: auto; min-width: 72px; margin-bottom: 0;
    white-space: nowrap;
  }

  .left { min-width: 0; min-height: 120px; }
  /* flex-basis is set inline by the drag, so height must not be pinned here -
     these only decide who yields when there is not enough room. */
  .right { min-width: 0; flex-basis: 55%; min-height: 180px; }

  .gutter {
    width: auto; height: 7px; cursor: row-resize;
    background-image: linear-gradient(to right, transparent 42%,
      rgba(190,200,215,.35) 42%, rgba(190,200,215,.35) 58%, transparent 58%);
  }

  /* The tool row wraps instead of scrolling off the edge. */
  .toolrow { flex-wrap: wrap; row-gap: 4px; }
  .toolrow .spacer { flex-basis: 100%; height: 0; }
  .tool-label { display: none; }

  header { padding: 7px 10px; gap: 6px; }
  header h1 span { display: none; }
  /* The X must stay on screen (§1-118): it is the only way back to RisuAI
     after 반영. On an iPhone held upright the row ran out of width and the X
     went off the right edge. The buttons keep their size, only the status
     yields, and the version and the bug button (still reachable from every
     red notice and ⚙ 정보) go. Basis 0 on the stretchy parts, so if the buttons
     alone still do not fit, the row wraps and the X lands on a second line
     instead of past the edge. */
  header { flex-wrap: wrap; row-gap: 4px; }
  header > * { flex-shrink: 0; }
  header > .status { flex: 1 1 0; }
  header > .spacer { flex: 1 1 0; }
  header > .dim, header .hdrbug { display: none; }
  header > button:last-child { margin-left: auto; }
  .status .chatname { display: none; }
  .tab { padding: 8px 11px; }
  .pad { padding: 10px; }

  /* Nothing may push the page sideways. Rows become columns and every control
     is allowed to shrink below its content width - a fixed-width input in a
     flex row is what put the settings fields past the right edge. */
  .row { flex-wrap: wrap; }
  .row > * { min-width: 0; }
  .rangerow input { width: 64px; }
  .field select, .field input, .field textarea { max-width: 100%; }
  .modalback { padding: 0; }
  .modalbox, .modalbox.wide { max-width: none; height: 100%; border-radius: 0; }
  .filepreview { font-size: 11px; }
  .pickrow { flex-wrap: wrap; row-gap: 4px; }
  .pickrow .grow { flex-basis: 100%; }
}

/* Belt and braces: whatever the width, the panel itself never scrolls
   sideways. A single over-wide child used to take the whole page with it. */
.wrap { overflow-x: hidden; }
.pad { overflow-x: hidden; }

/* Checkboxes, once, at the end so it wins the width:100% + padding that the
   generic input rule (and .genform input) hand every <input>. A checkbox
   the size of a text field floating mid-row was the complaint. */
input[type=checkbox] {
  width: auto; min-width: 0; padding: 0; margin: 0;
  flex: none; accent-color: #2563eb;
}
label.row { align-items: center; gap: 6px; }
.pickrow { align-items: flex-start; }
.pickrow input[type=checkbox] { margin-top: 3px; }

/* --- the studio's left tabs, collapse rails, and inline editors ------------------ */
/* Tabs LOOK like tabs: a flat horizontal strip on a baseline rule, the active
   one underlined in accent - not bordered boxes a form or a button would
   wear. The strip never wraps into a column. */
.tabstrip {
  display: flex; flex-direction: row; flex-wrap: nowrap; align-items: flex-end;
  gap: 2px; border-bottom: 1px solid var(--borderc, #2b323f); min-width: 0;
}
.tabstrip .tab {
  flex: 0 1 auto; min-width: 0; width: auto; padding: 5px 12px;
  border: none; background: transparent; border-radius: 6px 6px 0 0;
  border-bottom: 2px solid transparent; margin-bottom: -1px;
  color: var(--textcolor2, #79839a); font-size: 13px; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; cursor: pointer;
}
.tabstrip .tab:hover { color: var(--textcolor, #d8dce4); background: rgba(128, 128, 128, .08); }
.tabstrip .tab.on {
  color: var(--textcolor, #d8dce4); font-weight: 700;
  border-bottom-color: #2563eb;
}
.tabstrip .grow { flex: 1 1 0; min-width: 0; }
.studiotabs { padding: 6px 6px 0; }
.centretabs { margin-bottom: 10px; }

/* Collapsed rails: the pane and its gutter vanish, a slim strip stays so the
   panel can be found again. */
.split.lcollapse > .explorer, .split.lcollapse > .gutter.leftside { display: none; }
.split.rcollapse > .right, .split.rcollapse > .gutter:not(.leftside) { display: none; }

/* The 배치 tab in three regions - preset, scenes, 예약·생성 - and the
   server queue as one folded line above them (§1-101). */
.batchsec { padding: 10px 0; border-top: 1px solid var(--border, #2b323f); }
.batchsec.first { border-top: none; padding-top: 2px; }
.studio-job-list { margin-bottom: 8px; }
.jobqueue { border: 1px solid var(--border, #2b323f); border-radius: 6px; padding: 4px 8px; }
.jobqueue > summary { cursor: pointer; display: flex; gap: 8px; align-items: baseline; list-style: none; }
.jobqueue > summary::before { content: '▸'; font-size: 10px; color: var(--textcolor2, #79839a); }
.jobqueue[open] > summary::before { content: '▾'; }
.jobqueuelist { max-height: 30vh; overflow-y: auto; margin-top: 4px; }
.jobqueuelist > .row { gap: 6px; align-items: center; padding: 2px 0; min-width: 0; }
/* The 프롬프트 column's sections (§1-101): one header each, a rule between
   them, no frame inside a frame. */
.studiosec { padding: 10px 8px 12px; border-top: 1px solid var(--border, #2b323f); }
.studiosec:first-child { border-top: none; padding-top: 8px; }
.studiosechead { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; min-width: 0; }
.studiosectitle { font-size: 12px; font-weight: 700; letter-spacing: .02em; white-space: nowrap; }
.studiosecnote { font-size: 11px; color: var(--textcolor2, #79839a); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* The tool buttons of the material section (캐릭터 · 조각). */
.toolbtns { display: flex; gap: 6px; }
.toolbtns .toolbtn { flex: 1; padding: 7px 6px; display: flex; align-items: center; justify-content: center; gap: 6px; }
.toolcount { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--textcolor2, #79839a); }
.toolcount.on { color: #4ade80; font-weight: 600; }
.toolcount.err { color: var(--err, #f87171); }
/* Fold toggles are a caret, not a boxed +/-. */
button.foldcaret { border: none; background: none; padding: 0 2px; min-width: 14px; font-size: 11px; color: var(--textcolor2, #79839a); }
.temporary { margin-bottom: 4px; }
.temporary .promptfoldhead { cursor: pointer; }
.temporary .tempbody { margin: 4px 0 6px; }
.temporary textarea { width: 100%; box-sizing: border-box; }
.temporary textarea.promptedit { min-height: 60px; resize: vertical; }
.badge.tempon { font-size: 10px; padding: 0 6px; }
/* The run footer: 장수 as one stepper, every part the same height. */
.runctl { gap: 8px; align-items: center; }
.stepper { display: inline-flex; align-items: stretch; height: 28px; border: 1px solid var(--border, #2b323f); border-radius: 6px; overflow: hidden; }
.stepper > button { height: 100%; min-width: 28px; padding: 0 8px; border: none; border-radius: 0; background: transparent; line-height: 1; }
.stepper > input.countbox { height: 100%; width: 44px; padding: 0 2px; margin: 0; border: none; border-left: 1px solid var(--border, #2b323f);
  border-right: 1px solid var(--border, #2b323f); border-radius: 0; background: transparent; box-sizing: border-box; -moz-appearance: textfield; }
.stepper > input.countbox::-webkit-outer-spin-button, .stepper > input.countbox::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.runctl > button.primary { height: 28px; padding: 0 14px; }

/* The selected style, edited in place in the left column. */
.styleedit { padding: 4px 0 0; }
.styleedit textarea { width: 100%; box-sizing: border-box; resize: vertical; }
.styleedit .field { display: block; margin-bottom: 6px; }
.styleedit .field > span { display: block; font-size: 11px; opacity: .7; margin-bottom: 2px; }
/* §1-90: what the style saves sits in one framed block (prompts, 요청 설정,
   저장); the temporary prompts and the material buttons follow it. */
.styleedit.stylesaved { margin: 8px 0 0; padding: 0; }
.stylesaved .genrow { gap: 6px; align-items: center; margin: 2px 0 4px; min-width: 0; }
.stylesaved .genpeek { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.stylesavebar { gap: 6px; align-items: center; padding-top: 6px; margin-top: 4px; border-top: 1px dashed var(--border, #2b323f); min-width: 0; }
.stylesavebar .savestatus { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.stylesavebar .stylesave:disabled, .stylesavebar button:disabled { opacity: .45; }
/* The left column before its data lands: a spinner and placeholder rows. */
.studioskel { padding: 10px 8px; display: flex; flex-direction: column; gap: 8px; }
.studioskel .skelhead { gap: 6px; align-items: center; }
.studioskel .skelrow { height: 26px; border-radius: 6px; background: #8882; animation: skelpulse 1.2s ease-in-out infinite; }
@keyframes skelpulse { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .studioskel .skelrow { animation: none; } }
/* Each style prompt folds on its own; folded, its first line stays as a preview. */
.promptfoldhead { gap: 6px; align-items: center; margin-bottom: 2px; cursor: default; min-width: 0; }
.promptfoldhead .promptfoldlabel { font-size: 11px; opacity: .7; white-space: nowrap; }
.promptfoldhead .promptpeek { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
div.field > span:first-child { display: block; font-size: 11px; opacity: .7; margin-bottom: 2px; }
div.field { min-width: 0; }

/* The character editor hosted inside the left column. */
.charinline { margin: 0 4px 8px 4px; padding: 0 4px; }
.charinline textarea, .charinline input, .charinline select { width: 100%; box-sizing: border-box; }
.charinline input[type=checkbox], .charinline input[type=file], .charinline input[type=range] { width: auto; }
/* Left-column editors must be able to SHRINK: promptedit's 42vh floor is for
   the centre's full-page editors, and it made the column a scroll hunt. */
textarea.promptedit.compact, .styleedit textarea.promptedit { min-height: 60px; resize: vertical; }

/* Reference cards: the picture is the name, ✕ sits ON it, sliders below. */
.refgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.refcard { border: 1px solid var(--borderc, #2b323f); border-radius: 8px; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.refcard.off { opacity: .55; }
.refcard.bad { border-color: #ef4444; }
.refpic { position: relative; min-height: 60px; border-radius: 6px; overflow: hidden; background: var(--darkbg, #171a21); }
.refpic img { width: 100%; height: auto; display: block; }
.refx { position: absolute; top: 4px; right: 4px; padding: 0 6px; background: rgba(0, 0, 0, .6); }
.refslider { display: flex; align-items: center; gap: 6px; }
.refslider input[type=range] { flex: 1; min-width: 0; margin: 0; }
.refslider .hint { flex: 0 0 auto; }
.refval { min-width: 30px; text-align: right; font-family: var(--mono, monospace); }

/* Notices are toasts in the corner - never a bar that shoves the centre. */
.toastwrap { position: fixed; top: 12px; right: 12px; z-index: var(--z-toast); display: flex; flex-direction: column; gap: 6px; max-width: min(420px, 80vw); pointer-events: none; }
.toast { pointer-events: auto; cursor: pointer; padding: 8px 12px; border-radius: 8px; font-size: 12px;
         background: var(--darkbg, #171a21); border: 1px solid var(--borderc, #2b323f);
         box-shadow: 0 6px 20px rgba(0, 0, 0, .35); color: var(--textcolor, #d8dce4); }
.toast.ok { border-color: rgba(16, 185, 129, .6); }
.toast.err { border-color: rgba(239, 68, 68, .7); }

/* The fragment organizer in the centre. */
/* The editor needs room: in a narrow centre it goes UNDER the list instead of
   being squeezed to a column of single characters (§1-101). */
.filepad:has(> .fragview) { overflow: hidden; display: flex; flex-direction: column; }
.fragview { flex: 1; min-height: 0; display: flex; flex-direction: column; container-type: inline-size; }
.fragcols { flex: 1; min-height: 0; display: flex; gap: 14px; align-items: stretch; width: 100%; }
.fragcols > .fraglist { flex: 0 0 240px; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.fraglist > .fraglistbody { flex: 1; min-height: 0; overflow-y: auto; }
.fragcols > .fragedit { flex: 1 1 auto; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; }
.fragedit > .cardedit { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.fragedit .cardbodyfield { flex: 1; min-height: 220px; display: flex; flex-direction: column; margin-bottom: 0; }
.fragedit .cardbodyfield > .hlwrap { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.fragedit .cardbodyfield textarea.promptedit { flex: 1; min-height: 0; height: auto; resize: none; }
/* A narrow centre: the list on top (a third of the height), the editor under it. */
@container (max-width: 560px) {
  .fragcols { flex-direction: column; }
  .fragcols > .fraglist { flex: 0 0 auto; max-height: 40%; }
  .fragcols > .fragedit { flex: 1 1 auto; min-height: 0; }
}
.fraghead { gap: 8px; align-items: baseline; margin-bottom: 10px; flex-wrap: wrap; }
.fraghelp { font-size: 11px; }
.fraghelp summary { cursor: pointer; color: var(--textcolor2, #79839a); }
.fraghelp[open] { flex-basis: 100%; order: 9; }
.fragtools { display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
.fragtools .row { gap: 6px; }
.fragtools .row > button { flex: 1; }
.fraglist .secthead .addhere { visibility: hidden; }
.fraglist .secthead:hover .addhere, .fraglist .secthead .addhere:focus { visibility: visible; }
@media (hover: none) { .fraglist .secthead .addhere { visibility: visible; } }
.fraglist input { width: 100%; box-sizing: border-box; }

/* The centre tabs (1장 · 배치 · 잡 히스토리) style via .tabstrip above. */

/* 1장: one big picture, then the controls, then the batch strip. */
.bigpreview {
  min-height: 58vh; display: flex; flex-direction: column; align-items: center;
  justify-content: center; border: 1px solid var(--borderc, #2b323f);
  border-radius: 8px; background: var(--darkbg, #171a21); overflow: hidden;
}
.bigpreview img { max-width: 100%; max-height: 72vh; object-fit: contain; display: block; }
.bigpreview .previewname { padding: 4px 8px; }
/* 마무리 중 / 완성본 불러오는 중 / an error with 다시, over the held frame (§1-101). */
.bigpreview { position: relative; }
.bigpreview .previewstate { position: absolute; top: 10px; left: 50%; transform: translateX(-50%); max-width: calc(100% - 24px);
  display: flex; gap: 8px; align-items: center; padding: 5px 12px; border-radius: 999px; font-size: 12px;
  background: rgba(15, 17, 23, .82); color: #e5e7eb; border: 1px solid var(--borderc, #2b323f); }
.bigpreview .previewstate.err { border-color: var(--err, #f87171); color: #fecaca; }
.countbox { width: 56px; text-align: center; }
.striprow { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; }
/* --- the bottom generation strip (replaces the old history tab) ------------- */
/* min-width 0 on the strip and the split: a long row of cells is a scroll
   container, and its intrinsic width used to size the split's min-content, so
   the centre grew past the screen and pushed the agent pane off it (§1-32). */
.genstrip { flex: 0 0 auto; min-width: 0; max-width: 100%; border-top: 1px solid var(--borderc, #2b323f); padding: 4px 10px 6px; }
/* §1-34: min-width:0 was not enough - a strip of 38 cells still handed its
   2254px intrinsic width up through .left and .panel (both stretched, and
   the agent pane could not be dragged wider). Size containment makes the
   strip contribute nothing to its ancestors' intrinsic size. */
.genstrip { contain: inline-size; }
/* §1-35: and the centre column itself - a wide grid, a long job history or
   an unbreakable path in any tab used to hand its intrinsic width up the
   chain, and the centre could not be dragged below that. The centre's floor
   is its min-width (260px) and nothing else; its content clips/scrolls. */
.split > .left { contain: inline-size; }
/* §1-72: the agent column needs the same. Its basis is 50%, and a
   percentage basis means nothing while the page works out how wide the tab
   is - so the agent's content counted at its max-content, one long reply
   laid out on a single line. One bot's conversation made the tab ~3000px
   wide: the agent started off the right edge (iPad, and a 1920px desktop
   too) and folding it brought the centre back. The panel is also allowed
   to be narrower than its content, so nothing else can do the same. */
.split > .right { contain: inline-size; }
.panel { min-width: 0; }
/* Tree rows on the clipboard: cut rows dim, copied rows carry a dashed edge. */
/* New (unseen) files and the folders holding them (§1-36). */
.newdot {
  display: inline-block; width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto;
  background: #ef4444; margin: 0 2px 0 5px; vertical-align: middle;
}
.treebranch.clipcut, .frow.clipcut, .fcell.clipcut { opacity: .5; }
.treebranch.clipcopy, .frow.clipcopy, .fcell.clipcopy { outline: 1px dashed var(--textcolor2, #79839a); outline-offset: -1px; }
.striprow { min-width: 0; }
.genstrip .striphead { margin-bottom: 2px; }
.genstrip.folded .striprow { display: none; }
.genstrip .stripcell { position: relative; }
.genstrip .stripcell.live { outline: 2px solid #f59e0b; }
.genstrip .stripbadge { position: absolute; top: 2px; left: 2px; font-size: 10px; }
.stripcell { flex: 0 0 auto; height: 72px; aspect-ratio: 832 / 1216; padding: 0; overflow: hidden; border-radius: 6px; }
.stripcell img { width: 100%; height: 100%; object-fit: contain; display: block; }
.stripcell.on { outline: 2px solid #2563eb; }

/* 배치: the scene cards (the reservation queue's face). */
.scenegrid { display: grid; gap: 8px; margin-bottom: 8px; }
.scenecard { border: 1px solid var(--borderc, #2b323f); border-radius: 8px; padding: 6px; }
.scenecard.reserved { border-color: #2563eb; }
/* Batch progress rides the cards (usability item 13): the scene being drawn
   gets a ring and a step bar; the bar above the submit is one segment per
   image (green saved · red failed · amber current, part-filled by step). */
.scenecard.working { border-color: #f59e0b; box-shadow: 0 0 0 1px rgba(245,158,11,.4); }
.sceneprog { margin-top: 4px; }
.sceneprog-track { height: 4px; border-radius: 2px; background: rgba(128,128,136,.25); overflow: hidden; }
.sceneprog-fill { height: 100%; width: 0; background: #f59e0b; transition: width .3s; }
.sceneprog-label { display: block; margin-top: 2px; font-size: 10.5px; }
.batchbar { margin: 6px 0 2px; }
.batchsegs { display: flex; gap: 2px; height: 8px; margin-bottom: 3px; }
.batchseg { flex: 1 1 0; min-width: 3px; border-radius: 2px; background: rgba(128,128,136,.22); overflow: hidden; position: relative; }
.batchseg.ok { background: #10b981; }
.batchseg.fail { background: #ef4444; }
.batchseg.cur { background: rgba(245,158,11,.25); }
.batchseg-fill { height: 100%; width: 0; background: #f59e0b; }
.sceneface { min-height: 70px; display: flex; align-items: center; justify-content: center; }
.sceneface .jobpic { width: 100%; }
.scenefallback { font-size: 13px; opacity: .6; padding: 20px 4px; }
.reservenum { min-width: 30px; }

/* 배치: one section per JOB, newest first. */
.jobsec { margin-bottom: 14px; border: 1px solid var(--borderc, #2b323f); border-radius: 8px; padding: 8px; }
.jobsec.live { border-color: #2563eb; }
.jobhead { margin-bottom: 6px; }
.jobgrid { display: grid; gap: 8px; }
.jobpic { cursor: zoom-in; display: block; }
.jobpic img { width: 100%; height: auto; display: block; border-radius: 6px; }
.jobwait { display: flex; flex-direction: column; gap: 4px; align-items: center; justify-content: center;
           min-height: 90px; border: 1px dashed var(--borderc, #2b323f); border-radius: 6px; }
.liveframe { position: relative; }
.liveframe .badge { position: absolute; top: 6px; left: 6px; }
.jobcell .fname { margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* The selector shows pictures WHOLE (like the history grid), never cropped
   to a square: the choice is made on the picture, so all of it has to show. */
.folderrow { display: flex; align-items: center; }
.folderrow .treebranch { flex: 1; min-width: 0; }
.folderrow .folderedit { flex: 0 0 auto; margin-left: 2px; }
.folderrow.on .treebranch { font-weight: 600; }
.selgrid .assetpic { aspect-ratio: auto; min-height: 60px; }
.selgrid .assetpic img { height: auto; object-fit: contain; }
.tabsep { width: 1px; align-self: stretch; margin: 4px 6px; background: var(--borderc, #2b323f); }
.split > .right { position: relative; }

/* The selector's rule chips and group cards. */
.tokenchip { font-family: var(--mono, monospace); }
.groupcard { cursor: pointer; }
/* The images the chat's 검수 just brought here (§1-62). */
.selcell.fresh, .groupcard.fresh { box-shadow: 0 0 0 2px rgba(125, 211, 252, .85); }
.missinglist { display: inline-flex; flex-wrap: wrap; gap: 2px 4px; align-items: baseline; min-width: 0; }
button.linkbtn {
  padding: 0 3px; border: none; background: none; font-size: 12px; border-radius: 3px;
  color: #7dd3fc; text-decoration: underline dotted; text-underline-offset: 2px; white-space: nowrap;
}
button.linkbtn:hover { background: rgba(125, 211, 252, .12); filter: none; }
.missingrow { flex-wrap: wrap; }
.applyadv { margin-top: 10px; font-size: 12px; }
.applyadv > summary { cursor: pointer; color: var(--textcolor2, #79839a); font-size: 11.5px; }
.applyadv button.tiny, .applyadv button { font-size: 12px; padding: 4px 10px; }
.groupcard.picked { outline: 2px solid #2563eb; border-radius: 6px; }
.groupcard .fname { display: flex; gap: 4px; align-items: center; }
.groupcard .fname .grow { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* The folder grid (OUTPUT → a folder). */
.foldergrid { display: grid; gap: 8px; }
.foldergrid .foldcell { cursor: pointer; text-align: center; padding: 12px 6px; }
.foldergrid .foldface { font-size: 30px; }
.foldergrid .imgcell { cursor: pointer; }
.foldergrid .imgcell.picked { outline: 2px solid #2563eb; border-radius: 6px; }

/* The 요청 설정 modal form. */
.genform label.field { margin-bottom: 6px; }
.genform label.field > span { display: block; font-size: 11px; opacity: .7; margin-bottom: 2px; }
.genform input, .genform select { width: 100%; box-sizing: border-box; }
.genform input[type=checkbox] { width: auto; }
.genform .row { gap: 6px; align-items: flex-end; }

@media (max-width: 900px) {
  .layoutslot { display: none !important; }
}

/* --- context menu (file rows) -------------------------------------------------- */
.ctxmenu {
  position: fixed; z-index: 240; min-width: 168px; padding: 4px;
  background: var(--darkbg, #171b23); border: 1px solid var(--borderc, #2b323f);
  border-radius: 7px; box-shadow: 0 12px 32px rgba(0,0,0,.5);
}
.ctxmenu button {
  display: block; width: 100%; text-align: left; padding: 5px 10px;
  border: none; background: transparent; border-radius: 4px; font-size: 12px;
}
.ctxmenu button:hover:not(:disabled) { background: rgba(128,128,128,.14); }
.ctxmenu button.danger { color: #f87171; background: transparent; }
.ctxmenu button.danger:hover:not(:disabled) { background: rgba(239,68,68,.14); }
.ctxmenu .ctxsep { height: 1px; background: var(--borderc, #2b323f); margin: 4px 2px; }

/* --- the upload overlay: a fixed card no redraw can eat ------------------------- */
.uploadpanel {
  position: fixed; right: 14px; bottom: 14px; z-index: 85;
  width: min(340px, calc(100vw - 28px)); padding: 10px 12px;
  display: flex; flex-direction: column; gap: 6px; font-size: 12px;
  background: var(--darkbg, #171b23); border: 1px solid var(--borderc, #2b323f);
  border-radius: 9px; box-shadow: 0 12px 32px rgba(0,0,0,.5);
}
.uploadpanel .uphead { display: flex; align-items: center; gap: 6px; font-weight: 700; }
.uploadpanel .uphead .iconbtn { margin-left: auto; padding: 0 6px; }
.uploadpanel .upline {
  display: flex; gap: 8px; color: var(--textcolor2, #79839a);
  white-space: nowrap; overflow: hidden;
}
.uploadpanel .upline .grow { overflow: hidden; text-overflow: ellipsis; }
.uploadpanel .assetbar { max-width: none; height: 6px; margin-top: 0; }
.uploadpanel .uperr { color: #f87171; white-space: normal; }
.uploadpanel.done { border-color: rgba(16,185,129,.55); }
.dlpanel .assetbar { transition: none; }
.dlpanel button.primary { width: 100%; justify-content: center; min-height: 40px; }
.uploadpanel.failed { border-color: rgba(239,68,68,.6); }

/* --- filebar: icon verbs and the fold-out search -------------------------------- */
.filebar .iconbtn { padding: 3px 7px; display: inline-flex; align-items: center; }
.filebar .iconbtn.on { background: rgba(37,99,235,.18); border-radius: 5px; }
.fsearch { display: inline-flex; align-items: center; gap: 2px; }
.fsearch input {
  width: 0; min-width: 0; padding: 3px 0; border-color: transparent;
  background: transparent; transition: width .15s ease;
}
.fsearch.open input {
  width: 150px; padding: 3px 8px;
  border-color: var(--borderc, #2b323f); background: var(--darkbg, #171b23);
}

/* --- syntax tints: the mirror behind a textarea --------------------------------- */
.hlwrap { position: relative; display: block; }
.hlwrap > textarea.hl-on { position: relative; z-index: 1; background: transparent; box-sizing: border-box; }
.hlmirror {
  position: absolute; inset: 0; overflow: hidden; pointer-events: none;
  /* The wrap declarations are only the no-computed-style fallback: at runtime
     copyTypography() inlines the textarea's own computed values over them.
     Chromium textareas compute pre-wrap + normal + break-word. */
  color: transparent; white-space: pre-wrap; word-break: normal; overflow-wrap: break-word;
  background: var(--darkbg, #171b23); border-radius: 5px;
}
/* Inline backgrounds only paint the font's content area (~1.15em) while the
   editors run line-height 1.6: pad the band to fill the line box (0.22em is
   about half that leading - a visual tuning constant), and close wrapped
   fragments into their own rounded boxes. */
.hlmirror span {
  border-radius: 3px; padding-block: 0.22em;
  -webkit-box-decoration-break: clone; box-decoration-break: clone;
}

/* --- autocomplete popup ---------------------------------------------------------- */
.suggestpop {
  position: fixed; z-index: 260; min-width: 200px; max-width: 300px; overflow: hidden;
  background: var(--darkbg, #171b23); border: 1px solid var(--borderc, #2b323f);
  border-radius: 7px; box-shadow: 0 12px 32px rgba(0,0,0,.5);
}
.suggestpop button {
  display: flex; align-items: center; gap: 8px; width: 100%; text-align: left;
  border: none; border-radius: 0; background: transparent; padding: 4px 10px;
  font-family: ui-monospace, Consolas, monospace; font-size: 12px;
}
.suggestpop button.on { background: rgba(37,99,235,.2); }
.suggestpop .cnt { margin-left: auto; color: var(--textcolor2, #79839a); font-size: 10.5px; }
.suggestpop .frag { color: #5cbe7d; }
.suggestpop .fold { color: var(--textcolor2, #79839a); }

/* --- the tab bar's mode chip (봇 편집 / 챗 편집) --------------------------------- */
.tabs .modetab { align-self: center; margin: 0 4px 0 0; white-space: nowrap; }

/* File rows and grid cells as drop targets for internal drags. */
.frow.dropping, .fcell.dropping { outline: 2px dashed #7dd3fc; outline-offset: -2px; }

/* 요청 설정 names the style it saves into (§1-77). */
.genbind { margin-bottom: 8px; }

/* RisuAI did not save to its server after a write-back (§1-80): pinned, loud. */
.persistwarn { position: fixed; left: 50%; top: 8px; transform: translateX(-50%); z-index: 2147483600;
  width: min(92vw, 640px); display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px;
  border-radius: 8px; background: #7f1d1d; color: #fff; border: 1px solid #f87171;
  box-shadow: 0 6px 24px #0008; font-size: 13px; line-height: 1.5; }
.persistwarn > div { flex: 1; }
.persistwarn.ok { background: #14532d; border-color: #4ade80; }

/* --- 승인 / 반영 in the title row (§1-76) ---------------------------------------
   Always on screen; quiet when there is nothing, loud when there is. */
.commitctl { display: inline-flex; gap: 6px; align-items: center; }
.commitchip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; font-size: 12px;
  white-space: nowrap; border-radius: 999px; opacity: .7; }
.commitchip .commitn { min-width: 16px; padding: 0 5px; border-radius: 999px; background: #8883; font-weight: 700;
  font-size: 11px; line-height: 16px; text-align: center; }
.commitchip.hot { opacity: 1; font-weight: 700; }
.commitchip.approve.hot { background: #f59e0b; border-color: #f59e0b; color: #1a1300;
  animation: commit-pulse 2.2s ease-in-out infinite; }
.commitchip.approve.hot .commitn { background: #1a130033; }
.commitchip.apply.hot { background: #2563eb; border-color: #2563eb; color: #fff; }
.commitchip.apply.hot .commitn { background: #ffffff33; }
@keyframes commit-pulse { 0%, 100% { box-shadow: 0 0 0 0 #f59e0b00; } 50% { box-shadow: 0 0 0 5px #f59e0b55; } }
@media (prefers-reduced-motion: reduce) { .commitchip.approve.hot { animation: none; } }
@media (max-width: 640px) { .commitchip .commitlabel { display: none; } .commitchip { padding: 5px 8px; }
  .commitchip.approve::before { content: '✓'; } .commitchip.apply::before { content: '⇪'; } }
.commitpop { min-width: 280px; max-width: min(92vw, 460px); }

/* --- MCP switch in the title row (left of 🔄) -------------------------------------
   Always shown, by state: not set up = accent outline, installing / waiting =
   pulsing dot, on = solid accent, error = solid orange. White on either fill
   is 5:1 or better, so hovering must not brighten them. */
.mcpgroup { display: inline-flex; align-items: stretch; }
.mcpswitch { display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 28px; padding: 3px 10px; font-size: var(--fs-sm); white-space: nowrap; border-radius: 999px; }
.mcpswitch.split { border-radius: 999px 0 0 999px; }
.mcpswitch.mcpmore { border-radius: 0 999px 999px 0; padding: 3px 8px; margin-left: 1px; }
.mcpswitch .mcpsym { flex: none; line-height: 1; }
.mcpswitch.setup { border-color: var(--accent); }
.mcpswitch.installing .mcpsym, .mcpswitch.waiting .mcpsym { animation: mcp-dot 1.2s ease-in-out infinite; }
.mcpswitch.knock { border-color: var(--warn); }
.mcpswitch.knock:not(.on) .mcpsym { color: var(--warn); }
.mcpswitch.on { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 700; }
.mcpswitch.on.connected .mcpsym { color: #bbf7d0; }
.mcpswitch.err, .mcpswitch.on.err { background: #b45309; border-color: #b45309; color: #fff; }
.mcpswitch.on:hover:not(:disabled), .mcpswitch.err:hover:not(:disabled) { filter: brightness(.92); }
@keyframes mcp-dot { 0%, 100% { opacity: .45; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .mcpswitch.installing .mcpsym, .mcpswitch.waiting .mcpsym { animation: none; } }
@media (pointer: coarse) { .mcpswitch { min-height: 44px; min-width: 44px; } }
@media (max-width: 640px) { .mcpswitch .mcplabel { display: none; } .mcpswitch { padding: 5px 8px; } }
.mcppop { display: flex; flex-direction: column; gap: var(--sp-2); min-width: 240px; max-width: min(92vw, 360px); }
.mcppop .row + .row { margin-top: 0; }

/* --- commands, output and the MCP wizard ----------------------------------------- */
.codeblock { position: relative; margin: 6px 0; }
.mcpcmd, .mcpout {
  margin: 6px 0; padding: 8px 10px; border: 1px solid var(--line-soft); border-radius: var(--r-md);
  background: var(--surface-2); color: var(--text); font-family: var(--mono); font-size: var(--fs-sm);
  line-height: 1.5; white-space: pre-wrap; word-break: break-all; overflow: auto;
}
.mcpout { max-height: 180px; font-size: var(--fs-xs); }
.codeblock > .mcpcmd { margin: 0; min-height: 40px; padding-right: 76px; }
.codeblock > button { position: absolute; top: 7px; right: 7px; background: var(--surface-1); }

/* A choice as a row: the picked one is outlined and opens its .optbody. */
.opt {
  display: flex; align-items: flex-start; gap: var(--sp-2); width: 100%; margin: 0 0 6px; padding: 8px 10px;
  border: 1px solid var(--line); border-radius: var(--r-md); background: transparent;
  color: var(--text); text-align: left; white-space: normal; cursor: pointer;
}
.opt:hover:not(:disabled) { background: var(--surface-2); filter: none; }
.opt.on { border-color: var(--accent); background: var(--accent-soft); }
.opt input[type=radio] { width: auto; flex: none; margin: 4px 0 0; accent-color: var(--accent); }
.optbody { margin: 0 0 10px; padding: 4px 0 4px 12px; border-left: 2px solid var(--line); }

.wizpage { display: flex; flex-direction: column; gap: var(--sp-2); min-width: 0; }
.wizpage > * { margin-top: 0; margin-bottom: 0; }
.wizprog { display: block; width: 100%; height: 6px; accent-color: var(--accent); }
/* Not .stepper: that is the studio's number control. */
.stepper-nav {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 0 0 var(--sp-3); padding: 0;
  list-style: none; font-size: var(--fs-sm); color: var(--text-dim);
}
.stepper-nav .on { color: var(--text); font-weight: 700; }
.stepper-nav .done { color: var(--ok); }
.statusline { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; font-size: var(--fs-sm); overflow-wrap: anywhere; }
.statusline.ok { color: var(--ok); }
.statusline.warn { color: var(--warn); }
.statusline.err { color: var(--err); }
.checklist { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: var(--fs-sm); }
.checklist > * { display: flex; align-items: flex-start; gap: var(--sp-2); }
.checklist .ok { color: var(--ok); }
.checklist .warn { color: var(--warn); }
.checklist .err { color: var(--err); }
`;

export function injectStyles(): void {
  if (document.getElementById('risu-hina-style')) return;
  const style = document.createElement('style');
  style.id = 'risu-hina-style';
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);
}
