/**
 * The agent's skills - folders it loads when a job calls for them.
 *
 * A skill is `data/skills/<id>/SKILL.md` plus whatever files the procedure
 * needs (references, scripts). Only its name and description go into the
 * prompt; that description is the trigger, and the agent calls `load_skill`
 * when a request matches it. So the panel has to make three things plain:
 *
 *   - **The description is what the agent decides by.** It is edited as a
 *     field of its own, not buried in the body, and the catalog preview shows
 *     exactly the line the model reads.
 *   - **Enabled is not the same as stored.** Disabling keeps the folder.
 *   - **What loading returns.** "왜 스킬대로 안 하지" is answered by seeing the
 *     catalog the model saw and the text `load_skill` would hand it.
 */
import { el, clear, armed, modal } from './dom';
import { state, type Skill, type SkillBundleItem, type SkillBundleListing } from '../state';
import { transport } from '../transport';

export function buildSkillsCard(opts: { onMount?: (refresh: () => Promise<void>) => void } = {}): HTMLElement {
  const listMount = el('div');
  const out = el('div', { class: 'outbox' });
  const budget = el('div', { class: 'hint' });
  let maxBody = 40000;
  let maxDesc = 400;

  const say = (text: string, kind: 'ok' | 'err' | '' = '') => {
    clear(out);
    out.appendChild(el('div', { class: 'notice ' + kind, text }));
  };

  const refresh = async (): Promise<void> => {
    clear(listMount);
    listMount.appendChild(el('div', { class: 'hint', text: '읽는 중입니다…' }));
    try {
      const r = await state.skills();
      maxBody = r.maxBodyChars || maxBody;
      maxDesc = r.maxDescriptionChars || maxDesc;
      budget.textContent =
        `매 요청에 실리는 것은 이 목록(이름·설명)뿐입니다: ${r.catalogChars.toLocaleString()}자 / 한도 ${r.catalogLimit.toLocaleString()}자. `
        + '본문은 에이전트가 맞는 작업을 만나면 load_skill 로 그때 불러옵니다.';
      clear(listMount);
      if (!r.skills.length) {
        listMount.appendChild(el('div', { class: 'hint', text: '등록된 스킬이 없습니다.' }));
        return;
      }
      for (const s of r.skills) listMount.appendChild(row(s));
    } catch (e) {
      clear(listMount);
      listMount.appendChild(el('div', { class: 'notice err', text: msg(e) }));
    }
  };

  const row = (s: Skill): HTMLElement => {
    const toggle = el('input', { type: 'checkbox', checked: s.enabled, title: '켜면 목록에 실려 에이전트가 불러올 수 있습니다' });
    toggle.addEventListener('change', async () => {
      try {
        await state.toggleSkill(s.id, toggle.checked);
        await refresh();
      } catch (e) {
        toggle.checked = !toggle.checked;
        say(msg(e), 'err');
      }
    });

    const editBtn = el('button', { class: 'ghost tiny', text: '수정' });
    editBtn.addEventListener('click', () => void openEditor(s.id, refresh, say, { maxBody, maxDesc }));

    const del = el('button', { class: 'ghost tiny' });
    armed(del, '삭제', '폴더째 지웁니다', async () => {
      try {
        await state.deleteSkill(s.id);
        await refresh();
      } catch (e) {
        say(msg(e), 'err');
      }
    });

    const files = s.files?.length ? ` · 파일 ${s.files.length}` : '';
    return el('div', { class: 'pickrow' + (s.enabled ? '' : ' off') }, [
      toggle,
      el('div', { class: 'grow' }, [
        el('div', { class: 'pickname' }, [
          el('span', { text: s.name }),
          s.always ? el('span', { class: 'badge warn', text: '항상' }) : null,
          s.files?.some((f) => f.path.startsWith('scripts/')) ? el('span', { class: 'badge', text: 'PY' }) : null,
          s.enabled ? null : el('span', { class: 'badge', text: '꺼짐' }),
        ]),
        el('div', { class: 'hint', text: s.description || '(설명 없음)' }),
        el('div', { class: 'hint dim', text: `skills/${s.id} · 본문 ${s.bodyChars.toLocaleString()}자${files}` }),
      ]),
      editBtn, del,
    ]);
  };

  const addBtn = el('button', { class: 'primary', text: '스킬 추가' });
  addBtn.addEventListener('click', () => void openEditor(null, refresh, say, { maxBody, maxDesc }));

  // Upload a file (one skill from one .md/.py) or a whole folder as .zip.
  // Several files are taken one after another; one that fails does not stop the rest.
  const picker = el('input', { type: 'file', accept: '.md,.txt,.py,.zip', multiple: true, style: { display: 'none' } });
  picker.addEventListener('change', async () => {
    const files = [...(picker.files ?? [])];
    if (!files.length) return;
    uploadBtn.disabled = true;
    let added = 0;
    let updated = 0;
    let skipped = 0;
    const failed: string[] = [];
    let last = '';  // what happened to the file, for a single-file import
    try {
      for (const [i, file] of files.entries()) {
        say(files.length > 1 ? `가져오는 중… (${i + 1}/${files.length}) ${file.name}` : '가져오는 중…');
        try {
          const r = await uploadOne(file);
          if (!r) {
            skipped++;
            last = `${file.name} 을(를) 건너뛰었습니다. 기존 스킬은 그대로입니다.`;
          } else if (r.updated) {
            updated++;
            last = `“${r.skill.name}” 스킬을 새 버전으로 업데이트했습니다 (skills/${r.skill.id}).`;
          } else {
            added++;
            last = `“${r.skill.name}” 스킬을 만들었습니다 (skills/${r.skill.id}). 설명을 다듬어 두면 에이전트가 더 정확히 고릅니다.`;
          }
        } catch (e) {
          failed.push(`${file.name}: ${msg(e)}`);
          last = '업로드에 실패했습니다: ' + msg(e);
        }
      }
      await refresh();
      const kind = failed.length ? 'err' : added + updated ? 'ok' : '';
      say(files.length === 1 ? last
        : `파일 ${files.length}개를 처리했습니다: 추가 ${added} · 업데이트 ${updated} · 건너뜀 ${skipped} · 실패 ${failed.length}`
          + (failed.length ? ` — ${failed.join(' / ')}` : ''), kind);
    } finally {
      picker.value = '';
      uploadBtn.disabled = false;
    }
  });
  const uploadBtn = el('button', { class: 'ghost', text: '가져오기 (.md · .py · .zip)',
    title: '스킬 파일(.md · .py)이나 개별 스킬 폴더 .zip을 하나 또는 여러 개 선택해 가져옵니다' });
  uploadBtn.addEventListener('click', () => picker.click());

  const previewBtn = el('button', { class: 'ghost', text: '보내는 내용 보기' });
  previewBtn.addEventListener('click', async () => {
    previewBtn.disabled = true;
    try {
      const r = await state.skillPrompt();
      modal(`실제로 붙는 내용 · ${r.chars.toLocaleString()}자`, el('div', {}, [
        el('div', { class: 'hint', style: { marginBottom: '8px' },
          text: '이 블록이 매 요청의 지침 끝에 붙습니다. 본문은 에이전트가 load_skill 을 부를 때 따로 전달됩니다.' }),
        el('pre', { class: 'mono filepreview', text: r.prompt || '(켜 둔 스킬이 없습니다)' }),
      ]), { wide: true });
    } catch (e) {
      say(msg(e), 'err');
    } finally {
      previewBtn.disabled = false;
    }
  });

  const updateBtn = el('button', { class: 'ghost skillupdate', text: '스킬 업데이트',
    title: '중앙 저장소 최신 릴리스의 기본 스킬과 비교해 고른 것만 받습니다' }) as HTMLButtonElement;
  // Where the last check found updates: the modal opens on that source.
  let updateSource: 'release' | 'server' = 'release';
  /** Quietly ask whether bundled skills can be updated and make the button say
   * so - a glow and a count. The latest release first; a release without a
   * skill list (older ones) or an offline GitHub falls back to this server's
   * own bundle, which differs after a backend update. Never an error toast:
   * this is a hint, the modal is where errors are shown. */
  const checkUpdates = async (): Promise<void> => {
    let found: SkillBundleListing | null = null;
    for (const source of ['release', 'server'] as const) {
      try {
        const listing = await state.skillBundle(source);
        if (listing.items.some((i) => i.status === 'new' || i.status === 'update')) { found = listing; break; }
        if (source === 'release') break;  // the release answered and nothing is pending
      } catch { /* try the next source */ }
    }
    const pending = found ? found.items.filter((i) => i.status === 'new' || i.status === 'update') : [];
    updateBtn.classList.toggle('hasupdate', pending.length > 0);
    clear(updateBtn);
    updateBtn.appendChild(document.createTextNode('스킬 업데이트'));
    if (found && pending.length) {
      updateSource = found.source;
      updateBtn.appendChild(el('span', { class: 'updcount', text: String(pending.length) }));
      updateBtn.title = `${found.source === 'release' ? '최신 릴리스' : '이 서버'} ${found.tag} 에 받을 스킬 ${pending.length}개: `
        + pending.map((i) => i.name).join(', ');
    } else {
      updateSource = 'release';
      updateBtn.title = '중앙 저장소 최신 릴리스의 기본 스킬과 비교해 고른 것만 받습니다';
    }
  };
  updateBtn.addEventListener('click', () => openSkillUpdate(async () => { await refresh(); void checkUpdates(); },
    say, updateSource));
  void checkUpdates();

  void refresh();
  // Re-read once the connection is proven direct: opened before the probe
  // finished, the list held the transport's "token not sent" refusal under a
  // header that already said connected.
  opts.onMount?.(refresh);

  return el('div', { class: 'card' }, [
    el('h2', { text: '스킬' }),
    el('div', { class: 'hint', style: { marginBottom: '8px' } }, [
      '자주 시키는 작업의 절차를 폴더로 둡니다. 이름과 “언제 쓰는지” 한 줄만 프롬프트에 실리고, '
      + '에이전트는 맞는 작업이 오면 load_skill 로 본문을 불러옵니다 — 대화창에 툴 호출로 보입니다.',
    ]),
    listMount,
    el('div', { class: 'row', style: { marginTop: '10px' } }, [addBtn, uploadBtn, previewBtn, updateBtn]),
    picker,
    budget,
    out,
  ]);
}

/** Import one file, asking before it replaces an installed skill. Null when the user skips it. */
async function uploadOne(file: File): Promise<{ skill: Skill; updated?: boolean } | null> {
  try {
    return await state.uploadSkill(file);
  } catch (e) {
    const { status, body } = e as { status?: number; body?: { conflict?: { id: string; name: string } } };
    if (status !== 409 || !body?.conflict) throw e;
    if (!await confirmOverwrite(file.name, body.conflict)) return null;
    return await state.uploadSkill(file, { overwrite: true });
  }
}

/** Closing the modal any other way counts as 건너뛰기. */
function confirmOverwrite(filename: string, existing: { id: string; name: string }): Promise<boolean> {
  return new Promise((resolve) => {
    let yes = false;
    const overwrite = el('button', { class: 'primary', text: '덮어쓰기 (업데이트)' });
    const skip = el('button', { class: 'ghost', text: '건너뛰기' });
    const close = modal('이미 있는 스킬입니다', el('div', {}, [
      el('p', { text: `이미 “${existing.name}” 스킬이 있습니다 (skills/${existing.id}). ${filename} 의 내용으로 덮어써서 새 버전으로 업데이트할까요?` }),
      el('div', { class: 'hint', text: '이전 버전(첨부 파일 포함)은 변경 기록에서 되돌릴 수 있습니다.' }),
      el('div', { class: 'row', style: { marginTop: '10px' } }, [overwrite, skip]),
    ]), { sticky: true, onClose: () => resolve(yes) });
    overwrite.addEventListener('click', () => { yes = true; close(); });
    skip.addEventListener('click', close);
  });
}

const BUNDLE_STATUS: Record<SkillBundleItem['status'], { text: string; cls: string; title: string }> = {
  new: { text: '새 스킬', cls: 'ok', title: '설치되어 있지 않습니다 — 받으면 새로 추가됩니다' },
  current: { text: '최신', cls: '', title: '설치된 내용이 이 버전과 같습니다' },
  update: { text: '업데이트 있음', cls: 'ok', title: '이 버전과 다르고, 직접 고친 흔적은 없습니다' },
  modified: { text: '직접 수정됨', cls: 'warn',
    title: '설치된 스킬을 직접 고쳤습니다 — 업데이트하면 본문·설명·기본 파일이 이 버전으로 바뀝니다' },
};

/**
 * 스킬 업데이트 (§1-134): the latest release's bundled skills (or this
 * server's), one row each with what updating it would do. Nothing is chosen
 * for the user except the safe default - new and cleanly updatable skills;
 * a skill the user edited is shown but left unticked.
 */
export function openSkillUpdate(refreshCard: () => Promise<void>,
                                sayCard: (t: string, k?: 'ok' | 'err' | '') => void,
                                initialSource: 'release' | 'server' = 'release'): void {
  let source: 'release' | 'server' = initialSource;
  let listing: SkillBundleListing | null = null;
  const picked = new Set<string>();

  const sourceSel = el('select') as HTMLSelectElement;
  sourceSel.appendChild(el('option', { value: 'release', text: '중앙 저장소 최신 릴리스', selected: source === 'release' }));
  sourceSel.appendChild(el('option', { value: 'server', text: '이 서버에 포함된 버전', selected: source === 'server' }));
  const reload = el('button', { class: 'ghost tiny', text: '다시 확인' }) as HTMLButtonElement;
  const head = el('div', { class: 'hint', style: { margin: '6px 0' } });
  const list = el('div');
  const note = el('div');
  const applyBtn = el('button', { class: 'primary', text: '선택한 스킬 업데이트' }) as HTMLButtonElement;
  const allBtn = el('button', { class: 'ghost tiny', text: '업데이트 가능 모두 선택' }) as HTMLButtonElement;

  const tell = (text: string, kind: 'ok' | 'err' | 'warn' | '' = '') => {
    clear(note);
    if (text) note.appendChild(el('div', { class: 'notice ' + kind, text }));
  };

  const syncApply = () => {
    const n = picked.size;
    applyBtn.disabled = n === 0;
    const risky = listing?.items.some((i) => picked.has(i.name) && i.status === 'modified');
    applyBtn.textContent = n === 0 ? '선택한 스킬 업데이트'
      : risky ? `${n}개 업데이트 (직접 고친 내용 덮어씀)` : `${n}개 업데이트`;
    applyBtn.classList.toggle('danger', !!risky);
  };

  const draw = () => {
    clear(list);
    if (!listing) return;
    const L = listing;
    head.textContent = `${L.source === 'release' ? '최신 릴리스' : '이 서버'} ${L.tag} · 백엔드 v${L.backendVersion}`;
    if (L.newerThanBackend) {
      tell('이 릴리스는 지금 백엔드보다 새 버전입니다. 새 스킬이 아직 없는 도구를 안내할 수 있으니 백엔드 업데이트도 권합니다.', 'warn');
    }
    for (const it of L.items) {
      const st = BUNDLE_STATUS[it.status];
      const box = el('input', { type: 'checkbox' }) as HTMLInputElement;
      box.checked = picked.has(it.name);
      box.disabled = it.status === 'current';
      box.addEventListener('change', () => {
        if (box.checked) picked.add(it.name); else picked.delete(it.name);
        syncApply();
      });
      list.appendChild(el('label', { class: 'row', style: { alignItems: 'flex-start', gap: '8px', margin: '6px 0' } }, [
        box,
        el('div', { class: 'grow' }, [
          el('div', {}, [
            el('b', { text: it.name }), ' ',
            el('span', { class: 'badge ' + st.cls, text: st.text, title: st.title }),
            it.slug && !it.enabled ? el('span', { class: 'badge', text: '꺼짐', title: '꺼 둔 스킬은 받아도 꺼진 채로 있습니다' }) : '',
          ]),
          el('div', { class: 'hint dim', text: it.description }),
        ]),
      ]));
    }
    syncApply();
  };

  const load = async (refresh = false) => {
    reload.disabled = true;
    applyBtn.disabled = true;
    clear(list);
    tell('');
    list.appendChild(el('div', { class: 'hint', text: source === 'release' ? '최신 릴리스를 확인하는 중…' : '읽는 중…' }));
    try {
      listing = await state.skillBundle(source, refresh);
      picked.clear();
      for (const it of listing.items) if (it.status === 'new' || it.status === 'update') picked.add(it.name);
      draw();
      const todo = listing.items.filter((i) => i.status !== 'current').length;
      if (!todo) tell('모든 기본 스킬이 이 버전과 같습니다.', 'ok');
    } catch (e) {
      listing = null;
      clear(list);
      tell(msg(e), 'err');
    } finally {
      reload.disabled = false;
    }
  };

  sourceSel.addEventListener('change', () => { source = sourceSel.value as typeof source; void load(); });
  reload.addEventListener('click', () => void load(true));
  allBtn.addEventListener('click', () => {
    for (const it of listing?.items ?? []) if (it.status === 'new' || it.status === 'update') picked.add(it.name);
    draw();
  });

  let confirmRisky = false;
  applyBtn.addEventListener('click', async () => {
    if (!listing || !picked.size) return;
    const chosen = listing.items.filter((i) => picked.has(i.name));
    if (chosen.some((i) => i.status === 'modified') && !confirmRisky) {
      confirmRisky = true;
      applyBtn.textContent = '한 번 더 누르면 직접 고친 내용을 덮어씁니다';
      setTimeout(() => { confirmRisky = false; syncApply(); }, 4000);
      return;
    }
    confirmRisky = false;
    applyBtn.disabled = true;
    applyBtn.textContent = '업데이트 중…';
    try {
      const r = await state.applySkillBundle(listing.source, listing.tag,
        chosen.map((i) => ({ name: i.name, hash: i.hash })));
      const text = `${r.tag} 스킬 ${r.applied.length}개를 받았습니다 (갱신 ${r.updated} · 추가 ${r.created}). 다음 에이전트 실행부터 적용됩니다.`;
      await refreshCard();
      sayCard(text, 'ok');
      await load();
      tell(text, 'ok');
    } catch (e) {
      tell('업데이트하지 못했습니다: ' + msg(e), 'err');
      syncApply();
    }
  });

  modal('스킬 업데이트', el('div', {}, [
    el('p', { class: 'hint', text: '기본 스킬을 중앙 저장소 릴리스의 버전과 비교합니다. 고른 스킬만 받고, '
      + '켜기/끄기·상시 적용·순서와 직접 추가한 스킬은 그대로 둡니다. 서버 프로그램은 바뀌지 않습니다.' }),
    el('div', { class: 'row' }, [sourceSel, reload, allBtn]),
    head,
    note,
    list,
    el('div', { class: 'row', style: { marginTop: '10px' } }, [applyBtn]),
  ]), { wide: true });
  void load();
}

/** One form for both 추가 and 수정. For an existing skill, its files too. */
async function openEditor(
  id: string | null,
  refresh: () => Promise<void>,
  say: (t: string, k?: 'ok' | 'err' | '') => void,
  caps: { maxBody: number; maxDesc: number },
): Promise<void> {
  let skill: Skill | null = null;
  if (id) {
    try {
      skill = await state.skill(id);
    } catch (e) {
      say(msg(e), 'err');
      return;
    }
  }

  const name = el('input', { placeholder: '스킬 이름', value: skill?.name ?? '' });
  const description = el('textarea', {
    value: skill?.description ?? '',
    placeholder: '언제 쓰는 스킬인지 한두 문장. 예: "한 인물의 말투를 챗 전체에서 맞출 때. 말투 통일·반말로 바꿔 같은 요청."',
    style: { minHeight: '56px' },
  });
  const descCount = el('div', { class: 'hint' });
  const always = el('input', { type: 'checkbox', checked: !!skill?.always });
  const body = el('textarea', {
    value: skill?.body ?? '',
    placeholder: '이 작업을 할 때 어떤 순서로 해야 하는지. 에이전트가 load_skill 로 불러 읽습니다.',
    style: { minHeight: '220px' },
  });
  const bodyCount = el('div', { class: 'hint' });
  const out = el('div', { class: 'outbox' });

  const sync = () => {
    descCount.textContent = `${description.value.length} / ${caps.maxDesc}자 — 이 줄이 매 요청에 실리고, 에이전트가 스킬을 고르는 근거입니다`;
    bodyCount.textContent = `${body.value.length.toLocaleString()} / ${caps.maxBody.toLocaleString()}자`
      + (always.checked ? ' — “항상 적용”이라 매 요청에 실립니다' : ' — 불러올 때만 전달됩니다');
  };
  description.addEventListener('input', sync);
  body.addEventListener('input', sync);
  always.addEventListener('change', sync);
  sync();

  const save = el('button', { class: 'primary', text: '저장' });
  const cancel = el('button', { class: 'ghost', text: '취소' });

  const form = el('div', {}, [
    el('label', { class: 'field' }, [el('span', { text: '이름' }), name]),
    el('label', { class: 'field' }, [el('span', { text: '설명 — 언제 쓰는지 (트리거)' }), description, descCount]),
    el('label', { class: 'checkrow' }, [always, el('span', { text: '항상 적용 — 본문을 매 요청에 함께 보냅니다 (모든 대화에 적용될 규칙에만)' })]),
    el('label', { class: 'field' }, [el('span', { text: '본문 — 절차' }), body, bodyCount]),
  ]);
  if (skill) {
    form.appendChild(buildFiles(skill, say));
    const history = el('button', { class: 'ghost', text: '변경 기록 / 되돌리기' });
    const versions = el('div');
    history.addEventListener('click', async () => {
      try {
        const data = await transport.get<{ revisions: { revision: string; body: string; updatedAt: number; meta?: Record<string, string> }[] }>(
          '/skills/revisions', { id: skill!.id });
        clear(versions);
        for (const rev of data.revisions) {
          const restore = el('button', { class: 'ghost', text: '이 버전으로 되돌리기' });
          restore.addEventListener('click', async () => {
            restore.disabled = true;
            try {
              await transport.post('/skills/restore', { id: skill!.id, revision: rev.revision });
              close(); await refresh(); say('이전 버전으로 되돌렸습니다.', 'ok');
            } catch (e) { out.textContent = msg(e); restore.disabled = false; }
          });
          versions.appendChild(el('details', {}, [
            el('summary', { text: new Date(rev.updatedAt * 1000).toLocaleString() + ' · ' + (rev.meta?.learned_evidence || '이전 본문') }),
            el('pre', { text: rev.body, style: { whiteSpace: 'pre-wrap' } }), restore,
          ]));
        }
        if (!data.revisions.length) versions.textContent = '아직 변경 기록이 없습니다.';
      } catch (e) { out.textContent = msg(e); }
    });
    form.appendChild(el('div', {}, [history, versions]));
  }
  form.appendChild(out);
  form.appendChild(el('div', { class: 'row' }, [save, cancel]));

  const close = modal(skill ? `스킬 수정 · skills/${skill.id}` : '새 스킬', form, { wide: true });
  cancel.addEventListener('click', close);

  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      await state.saveSkill({
        id: skill?.id,
        name: name.value,
        description: description.value,
        body: body.value,
        always: always.checked,
      });
      close();
      await refresh();
      say('저장했습니다.', 'ok');
    } catch (e) {
      clear(out);
      out.appendChild(el('div', { class: 'notice err', text: msg(e) }));
    } finally {
      save.disabled = false;
    }
  });
}

/** The files in the skill folder: list, add, remove. Saved as they happen. */
function buildFiles(skill: Skill, say: (t: string, k?: 'ok' | 'err' | '') => void): HTMLElement {
  const list = el('div', { class: 'skillfiles' });
  const out = el('div', { class: 'outbox' });
  let files = skill.files ?? [];

  const draw = () => {
    clear(list);
    if (!files.length) {
      list.appendChild(el('div', { class: 'hint', text: '파일이 없습니다. 자료(.md)나 스크립트(.py)를 넣으면 본문에서 가리킬 수 있습니다.' }));
      return;
    }
    for (const f of files) {
      const del = el('button', { class: 'ghost tiny' });
      armed(del, '×', '지울까요?', async () => {
        try {
          await state.deleteSkillFile(skill.id, f.path);
          files = files.filter((x) => x.path !== f.path);
          draw();
        } catch (e) {
          clear(out);
          out.appendChild(el('div', { class: 'notice err', text: msg(e) }));
        }
      });
      list.appendChild(el('div', { class: 'pickrow' }, [
        el('span', { class: 'mono grow', text: `skills/${skill.id}/${f.path}` }),
        el('span', { class: 'hint', text: fmtSize(f.size) }),
        del,
      ]));
    }
  };
  draw();

  const picker = el('input', { type: 'file', style: { display: 'none' } });
  const sub = el('select');
  sub.appendChild(el('option', { value: 'references', text: 'references/ (자료)' }));
  sub.appendChild(el('option', { value: 'scripts', text: 'scripts/ (스크립트)' }));
  sub.appendChild(el('option', { value: '', text: '폴더 바로 아래' }));
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    if (!file) return;
    try {
      const folder = [...sub.querySelectorAll('option')].find((o) => o.selected)?.value ?? 'references';
      const r = await state.putSkillFile(skill.id, (folder ? folder + '/' : '') + file.name, file);
      files = [...files.filter((x) => x.path !== r.path), { path: r.path, size: r.size, textual: true }]
        .sort((a, b) => a.path.localeCompare(b.path));
      draw();
      say(`${r.path} 을(를) 넣었습니다. 본문에서 skills/${skill.id}/${r.path} 로 가리켜 주세요.`, 'ok');
    } catch (e) {
      clear(out);
      out.appendChild(el('div', { class: 'notice err', text: msg(e) }));
    } finally {
      picker.value = '';
    }
  });
  const addBtn = el('button', { class: 'ghost tiny', text: '파일 넣기' });
  addBtn.addEventListener('click', () => picker.click());

  return el('div', { class: 'field' }, [
    el('span', { text: '폴더의 파일' }),
    list,
    el('div', { class: 'row', style: { marginTop: '6px' } }, [sub, addBtn, picker]),
    out,
  ]);
}

function fmtSize(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
