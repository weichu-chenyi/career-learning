/** 草稿仅属于当前页面会话；从未用于资格、备份或作品集计算。 */
export function createEditingGuard({ document, saveDialog, saveDeliverable, message }) {
  const drafts = new Map(), bindings = new WeakMap();
  const dialogIds = new Set(['task-dialog', 'phase-assessment-dialog', 'node-editor-dialog', 'settings-dialog', 'diagnostic-dialog']);
  const fields = () => [...document.querySelectorAll('dialog textarea, dialog input, dialog select, [data-draft-key]')]
    .filter(field => field.dataset.draftKey || dialogIds.has(field.closest('dialog')?.id))
    .filter(field => field.type !== 'hidden' && field.type !== 'file' && !(field.type === 'checkbox' && field.closest('#task-dialog')));
  const value = field => field.type === 'checkbox' || field.type === 'radio' ? field.checked : field.value;
  const assign = (field, saved) => { if (field.type === 'checkbox' || field.type === 'radio') field.checked = saved; else field.value = saved; };
  function scope(field) {
    if (field.dataset.draftKey) return field.dataset.draftKey;
    const dialog = field.closest('dialog');
    const identity = dialog.id === 'task-dialog' ? dialog.dataset.taskId
      : dialog.id === 'phase-assessment-dialog' ? dialog.dataset.draftIdentity
      : dialog.id === 'node-editor-dialog' ? document.querySelector('#edit-node-id').value || 'new' : '';
    return dialog.id + ':' + (identity || '');
  }
  function capture() {
    for (const field of fields()) {
      const binding = bindings.get(field);
      if (!binding) continue;
      const current = value(field);
      if (current !== binding.baseline) drafts.set(binding.key, { scope: binding.scope, value: current });
      else drafts.delete(binding.key);
    }
  }
  function restore(prefix) {
    for (const field of fields()) {
      if (prefix && !scope(field).startsWith(prefix)) continue;
      const fieldScope = scope(field), key = fieldScope + ':' + (field.id || field.name + ':' + field.value);
      const baseline = value(field), draft = drafts.get(key);
      if (draft && draft.value === baseline) drafts.delete(key);
      else if (draft) assign(field, draft.value);
      bindings.set(field, { key, scope: fieldScope, baseline });
      field.dataset.unsaved = String(drafts.has(key));
    }
    const dirty = [...drafts.values()].length;
    let hint = document.querySelector('#draft-status');
    if (!hint) { hint = document.createElement('span'); hint.id = 'draft-status'; hint.className = 'draft-status';
      hint.setAttribute('role', 'status'); document.querySelector('.top-actions').append(hint); }
    hint.textContent = dirty ? `有 ${dirty} 项未保存输入（仅保留本次会话）` : '';
  }
  function hasDirty() { capture(); return drafts.size > 0; }
  function forgetScope(prefix) { for (const [key, draft] of drafts) if (draft.scope.startsWith(prefix)) drafts.delete(key); }
  async function saveAll() {
    capture();
    for (const id of dialogIds) {
      if ([...drafts.values()].some(draft => draft.scope.startsWith(id + ':'))) {
        const dialog = document.getElementById(id);
        if (id === 'task-dialog' && [...drafts.values()].some(draft => draft.scope.startsWith(id+':') && !draft.scope.startsWith(id+':'+dialog.dataset.taskId+':') && draft.scope !== id+':'+dialog.dataset.taskId)) {
          message('请先重新打开有草稿的任务，再保存它的输入'); return false;
        }
        const ok = await saveDialog(id);
        if (!ok) return false;
      }
    }
    for (const draft of [...drafts.values()]) if (draft.scope.startsWith('deliverable:')) {
      const key = draft.scope.split(':');
      if (!await saveDeliverable(key[1], key[2], draft.value)) return false;
      forgetScope(draft.scope);
    }
    return !hasDirty();
  }
  function choose({ close, updating = false, prefix }) {
    capture();
    const dirty = prefix ? [...drafts.values()].some(item => item.scope.startsWith(prefix)) : drafts.size;
    if (!dirty) { close(); return; }
    let dialog = document.querySelector('#draft-decision-dialog');
    if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'draft-decision-dialog';
      dialog.innerHTML = '<div class="dialog-head"><h2>处理未保存输入</h2></div><div class="dialog-body"><p>草稿尚未写入本机记录。刷新后会失去仅在本次会话保留的输入。</p><div class="inline-actions"><button class="btn primary" data-draft-action="save">保存后继续</button><button class="btn" data-draft-action="keep">保留会话草稿并关闭</button><button class="btn link-danger" data-draft-action="discard">放弃草稿并继续</button><button class="btn" data-draft-action="cancel">继续编辑</button></div></div>';
      document.body.append(dialog); }
    dialog.querySelector('[data-draft-action="keep"]').hidden = updating;
    dialog.querySelector('[data-draft-action="save"]').onclick = async () => { if (await saveAll()) { dialog.close(); close(); } else message('仍有未保存输入，请检查并重新保存'); };
    dialog.querySelector('[data-draft-action="keep"]').onclick = () => { dialog.close(); close(); };
    dialog.querySelector('[data-draft-action="discard"]').onclick = () => { if (prefix) forgetScope(prefix); else drafts.clear(); dialog.close(); close(); restore(); };
    dialog.querySelector('[data-draft-action="cancel"]').onclick = () => dialog.close();
    if (!dialog.open) dialog.showModal();
  }
  document.addEventListener('input', () => { capture(); const hint = document.querySelector('#draft-status');
    if (hint) hint.textContent = drafts.size ? `有 ${drafts.size} 项未保存输入（仅保留本次会话）` : ''; });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-close], [data-diagnostic-close], [data-assessment-close]');
    const dialog = button?.closest('dialog');
    if (!dialog || !dialogIds.has(dialog.id)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    choose({ close: () => dialog.close(), prefix: dialog.id + ':' });
  }, true);
  document.addEventListener('cancel', event => { if (!dialogIds.has(event.target.id)) return;
    event.preventDefault(); choose({ close: () => event.target.close(), prefix: event.target.id + ':' }); }, true);
  document.addEventListener('click', event => {
    if (event.target.tagName !== 'DIALOG' || !dialogIds.has(event.target.id)) return;
    event.stopImmediatePropagation(); choose({ close: () => event.target.close(), prefix: event.target.id + ':' });
  }, true);
  document.defaultView.addEventListener('beforeunload', event => { if (hasDirty()) { event.preventDefault(); event.returnValue = ''; } });
  return { capture, restore, hasDirty, forgetScope, saveAll,
    requestReload: callback => choose({ close: callback, updating: true }) };
}
