import { redactDiagnostic } from '../../core';
import { symbol } from './symbol';
import {
  TASK_PRESET_GROUPS,
  TASK_PRESET_GROUP_LABELS,
  TASK_PRESET_MAX_CHARS,
  TASK_PRESET_MAX_FILE_BYTES,
  TASK_PRESET_WARN_CHARS,
  assembleImportedEntries,
  defaultTaskPrePrompt,
  normalizeTaskPrePrompt,
  parseStPresetJson,
  validateTaskPrePrompt,
  type ParsedPresetEntry,
  type TaskPrePromptSettings,
  type TaskPresetGroup,
} from './task-preset';
import { ensureFeedbackStyle } from './ui-feedback';

export interface TaskPresetDialogHost {
  read: () => TaskPrePromptSettings;
  write: (next: TaskPrePromptSettings) => void;
}

const DIALOG_ID = 'ce-task-preset';

let activeLeave: (() => void) | null = null;

function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setHidden(el: HTMLElement, hide: boolean): void {
  if (hide) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
  el.hidden = hide;
}

function setChecked(el: HTMLInputElement, checked: boolean): void {
  if (checked) el.setAttribute('checked', '');
  else el.removeAttribute('checked');
  el.checked = checked;
}

function formatCount(n: number): string {
  return Math.max(0, Math.floor(n)).toLocaleString('en-US');
}

async function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return await file.text();
  }
  if (typeof FileReader !== 'undefined') {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'));
      reader.readAsText(file);
    });
  }
  throw new Error('当前环境不支持读取本地文件。');
}

export function taskPresetSummary(
  settings?: TaskPrePromptSettings | null,
): { enabled: boolean; text: string } {
  const s = normalizeTaskPrePrompt(settings);
  if (!s.enabled || !s.text.trim()) {
    return { enabled: false, text: '已关闭（默认）' };
  }
  const scopeText = s.scope === 'all' ? '全部后台任务' : `${s.groups.length} 类任务`;
  return {
    enabled: true,
    text: `已开启 · ${s.text.length} 字 · ${scopeText}`,
  };
}

export function leaveTaskPreset(): void {
  const leave = activeLeave;
  activeLeave = null;
  if (leave) {
    leave();
    return;
  }
  if (typeof document !== 'undefined') {
    const existing = document.getElementById(DIALOG_ID) as HTMLDialogElement | null;
    if (existing) {
      try {
        if (existing.open && typeof existing.close === 'function') existing.close();
      } catch {
        /* ignore */
      }
      existing.open = false;
      existing.removeAttribute('open');
      existing.remove();
    }
  }
}

export function openTaskPresetDialog(host: TaskPresetDialogHost): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById(DIALOG_ID)) return;

  ensureFeedbackStyle();

  const initial = normalizeTaskPrePrompt(host.read());
  let scope: 'all' | 'selected' = initial.scope;
  let groups = new Set<TaskPresetGroup>(initial.groups);
  let sourceName = initial.sourceName ?? '';
  let pendingImport: {
    sourceName: string;
    entries: ParsedPresetEntry[];
    ignoredCount: number;
    ignoredSummary: string;
  } | null = null;
  let importReadSeq = 0;

  const groupsHtml = TASK_PRESET_GROUPS.map((g) => {
    const info = TASK_PRESET_GROUP_LABELS[g];
    return `<label class="tp-group-item">
      <input type="checkbox" data-tp-group="${esc(g)}"${groups.has(g) ? ' checked' : ''}>
      <span class="tp-group-text">
        <b>${esc(info.label)}</b>
        <small>${esc(info.hint)}</small>
      </span>
    </label>`;
  }).join('');

  const dialog = document.createElement('dialog');
  dialog.id = DIALOG_ID;
  dialog.className = 'ce-dialog ce-task-preset-dialog';
  dialog.setAttribute('aria-label', '后台分析前置预设');
  dialog.innerHTML = `<header class="tp-header">
    <strong>${symbol('prompts')} <span>后台分析前置预设</span></strong>
    <button type="button" class="tp-close" data-tp="close" aria-label="关闭" title="关闭">×</button>
  </header>
  <main class="tp-main">
    <section class="tp-card tp-master-card">
      <label class="tp-toggle">
        <input type="checkbox" id="tp-enabled"${initial.enabled ? ' checked' : ''}>
        <span>启用后台分析前置预设（可选）</span>
      </label>
      <p class="tp-subtext">仅在后台结构化分析（审核、意图、盘算、活世界、副驾等）前附加；绝不修改酒馆正文预设，也不写入存档或云同步。</p>
    </section>

    <section class="tp-card tp-scope-card">
      <div class="tp-card-head">
        <h3>生效范围</h3>
        <span class="tp-safety-badge">仅后台分析 · 不改正文 · JSON 协议与 SHAPE 约束始终置底优先</span>
      </div>
      <div class="tp-scope-options" role="radiogroup" aria-label="生效范围">
        <label class="tp-scope-opt">
          <input type="radio" name="tp-scope" id="tp-scope-all" value="all" data-tp-scope="all"${scope === 'all' ? ' checked' : ''}>
          <span>全部 24 类后台任务</span>
        </label>
        <label class="tp-scope-opt">
          <input type="radio" name="tp-scope" id="tp-scope-selected" value="selected" data-tp-scope="selected"${scope === 'selected' ? ' checked' : ''}>
          <span>按任务分组选择</span>
        </label>
      </div>
      <div class="tp-groups"${scope === 'selected' ? '' : ' hidden'}>${groupsHtml}</div>
    </section>

    <section class="tp-card tp-import-card">
      <input type="file" id="tp-file" accept=".json,application/json" hidden>
      <div class="tp-import-row">
        <button type="button" class="tp-btn" data-tp="import-json">导入酒馆预设（.json）</button>
        <span id="tp-source-badge" class="tp-source-badge"${sourceName ? '' : ' hidden'}>${sourceName ? esc(`来源：${sourceName}`) : ''}</span>
      </div>
      <small class="tp-helper">纯本地读取，自动忽略 extensions / 脚本 / 密钥与内置占位符，勾选确认后再填入下方。</small>
      <div id="tp-import-preview" class="tp-import-preview" hidden>
        <div class="tp-import-preview-head">
          <div id="tp-import-summary" class="tp-import-summary"></div>
          <div class="tp-import-quick">
            <button type="button" class="tp-btn tp-btn-sm" data-tp="select-safe">全选安全项</button>
            <button type="button" class="tp-btn tp-btn-sm" data-tp="select-none">全不选</button>
          </div>
        </div>
        <div class="tp-entry-list"></div>
        <div class="tp-import-actions">
          <button type="button" class="tp-btn tp-primary" data-tp="apply-import">应用勾选条目到文本框</button>
          <button type="button" class="tp-btn" data-tp="cancel-import">取消导入</button>
        </div>
      </div>
    </section>

    <section class="tp-card tp-editor-card">
      <div class="tp-editor-head">
        <label for="tp-text">前置提示词内容</label>
        <span id="tp-char-count" class="tp-char-count">0 / 12,000 字</span>
      </div>
      <textarea id="tp-text" rows="8" maxlength="${TASK_PRESET_MAX_CHARS}" placeholder="可手动填写简短的后台分析风格/防误拒前置说明，或点上方按钮从酒馆聊天补全预设（.json）筛选导入…"></textarea>
      <div id="tp-error" class="tp-error" role="alert" hidden></div>
    </section>

    <section class="tp-card tp-reset-card">
      <div class="tp-reset-row">
        <button type="button" class="tp-btn tp-danger" data-tp="clear-start">一键清空并恢复默认</button>
      </div>
      <div id="tp-clear-confirm" class="tp-confirm" role="alertdialog" aria-label="确认清空后台分析前置预设" hidden>
        <p>确定清空全部前置文本并关闭后台分析前置预设吗？</p>
        <div class="tp-confirm-actions">
          <button type="button" class="tp-btn tp-danger" data-tp="clear-confirm">确认清空</button>
          <button type="button" class="tp-btn" data-tp="clear-cancel">取消</button>
        </div>
      </div>
    </section>
  </main>
  <footer class="tp-footer">
    <span id="tp-status" class="tp-status" role="status" aria-live="polite"></span>
    <div class="tp-footer-actions">
      <button type="button" class="tp-btn" data-tp="close">取消</button>
      <button type="button" class="tp-btn tp-primary" data-tp="save">保存设置</button>
    </div>
  </footer>`;

  const enabledInput = dialog.querySelector<HTMLInputElement>('#tp-enabled')!;
  const scopeAllInput = dialog.querySelector<HTMLInputElement>('#tp-scope-all')!;
  const scopeSelectedInput = dialog.querySelector<HTMLInputElement>('#tp-scope-selected')!;
  const groupsBox = dialog.querySelector<HTMLElement>('.tp-groups')!;
  const fileInput = dialog.querySelector<HTMLInputElement>('#tp-file')!;
  const sourceBadgeEl = dialog.querySelector<HTMLElement>('#tp-source-badge')!;
  const importPreviewEl = dialog.querySelector<HTMLElement>('#tp-import-preview')!;
  const importSummaryEl = dialog.querySelector<HTMLElement>('#tp-import-summary')!;
  const entryListEl = dialog.querySelector<HTMLElement>('.tp-entry-list')!;
  const charCountEl = dialog.querySelector<HTMLElement>('#tp-char-count')!;
  const textInput = dialog.querySelector<HTMLTextAreaElement>('#tp-text')!;
  const errorEl = dialog.querySelector<HTMLElement>('#tp-error')!;
  const clearConfirmEl = dialog.querySelector<HTMLElement>('#tp-clear-confirm')!;
  const clearCancelBtn = dialog.querySelector<HTMLButtonElement>('[data-tp="clear-cancel"]')!;
  const statusEl = dialog.querySelector<HTMLElement>('#tp-status')!;

  const groupCheckboxes = (): HTMLInputElement[] =>
    Array.from(groupsBox.querySelectorAll<HTMLInputElement>('input[data-tp-group]'));

  const syncGroupInputs = () => {
    for (const box of groupCheckboxes()) {
      const g = box.dataset.tpGroup as TaskPresetGroup | undefined;
      setChecked(box, Boolean(g && groups.has(g)));
    }
  };

  const syncScopeInputs = () => {
    setChecked(scopeAllInput, scope === 'all');
    setChecked(scopeSelectedInput, scope === 'selected');
    setHidden(groupsBox, scope !== 'selected');
  };

  const renderSourceBadge = () => {
    if (sourceName) {
      sourceBadgeEl.textContent = `来源：${sourceName}`;
      setHidden(sourceBadgeEl, false);
    } else {
      sourceBadgeEl.textContent = '';
      setHidden(sourceBadgeEl, true);
    }
  };

  const updateCharCounter = () => {
    const len = String(textInput.value ?? '').length;
    charCountEl.textContent = `${formatCount(len)} / ${formatCount(TASK_PRESET_MAX_CHARS)} 字`;
    const isOver = len > TASK_PRESET_MAX_CHARS;
    const isWarn = !isOver && len > TASK_PRESET_WARN_CHARS;
    charCountEl.classList.toggle('is-warn', isWarn);
    charCountEl.classList.toggle('is-over', isOver);
  };

  const showError = (message: string, markTextField = false) => {
    const msg = String(message ?? '').trim();
    errorEl.textContent = msg;
    setHidden(errorEl, !msg);
    const invalid = Boolean(msg && markTextField);
    textInput.classList.toggle('ce-field-invalid', invalid);
    if (invalid) {
      textInput.setAttribute('aria-invalid', 'true');
      textInput.setAttribute('aria-describedby', 'tp-error');
    } else {
      textInput.removeAttribute('aria-invalid');
      if (textInput.getAttribute('aria-describedby') === 'tp-error') {
        textInput.removeAttribute('aria-describedby');
      }
    }
  };

  const setStatus = (message: string) => {
    statusEl.textContent = String(message ?? '').trim();
  };

  const cancelImportPreview = (notify = false) => {
    importReadSeq++;
    pendingImport = null;
    entryListEl.innerHTML = '';
    importSummaryEl.textContent = '';
    setHidden(importPreviewEl, true);
    if (notify) {
      showError('');
      setStatus('已取消预设导入。');
    }
  };

  const renderImportPreview = (parsed: {
    sourceName: string;
    entries: ParsedPresetEntry[];
    ignoredCount: number;
    ignoredSummary: string;
  }) => {
    pendingImport = parsed;
    const defaultSafeCount = parsed.entries.filter((e) => e.checkedByDefault).length;
    const summaryParts = [
      `文件：${parsed.sourceName}`,
      `可筛选 ${parsed.entries.length} 条（默认勾选 ${defaultSafeCount} 条安全项）`,
    ];
    if (parsed.ignoredCount > 0) {
      summaryParts.push(parsed.ignoredSummary || `已忽略 ${parsed.ignoredCount} 项`);
    }
    importSummaryEl.textContent = summaryParts.join(' · ');

    if (parsed.entries.length === 0) {
      entryListEl.innerHTML = '<div class="tp-entry-empty">未解析到可导入的提示词条目（内置占位符、空条目与脚本字段已自动忽略）。</div>';
    } else {
      entryListEl.innerHTML = parsed.entries
        .map((e) => {
          const riskyClass = e.risks.length ? ' is-risky' : '';
          const disabledPill = !e.presetEnabled
            ? '<span class="tp-pill tp-disabled-pill">预设未启用</span>'
            : '';
          const riskBadges = e.risks.length
            ? `<span class="tp-entry-risks">${e.risks.map((r) => `<span class="tp-risk-badge">${esc(r)}</span>`).join('')}</span>`
            : '';
          return `<label class="tp-entry-row${riskyClass}">
            <input type="checkbox" data-tp-entry="${esc(e.identifier)}"${e.checkedByDefault ? ' checked' : ''}>
            <span class="tp-entry-body">
              <span class="tp-entry-top">
                <strong class="tp-entry-name">${esc(e.name)}</strong>
                <span class="tp-pill tp-role-pill">${esc(e.role)}</span>
                <span class="tp-pill tp-chars-pill">${e.cleanedText.length} 字</span>
                ${disabledPill}
              </span>
              ${riskBadges}
            </span>
          </label>`;
        })
        .join('');

      // Sync checkbox properties explicitly for both MiniDOM and real DOM.
      const boxes = entryListEl.querySelectorAll<HTMLInputElement>('input[data-tp-entry]');
      boxes.forEach((box, idx) => {
        const entry = parsed.entries[idx];
        if (!entry) return;
        setChecked(box, entry.checkedByDefault);
      });
    }

    setHidden(importPreviewEl, false);
  };

  // Initial control property sync (keeps MiniDOM & real DOM identical).
  setChecked(enabledInput, initial.enabled);
  syncScopeInputs();
  syncGroupInputs();
  textInput.value = initial.text;
  renderSourceBadge();
  updateCharCounter();
  setHidden(importPreviewEl, true);
  setHidden(errorEl, true);
  setHidden(clearConfirmEl, true);

  let disposed = false;
  let escHandledThisTurn = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    importReadSeq++;
    if (activeLeave === leaveSelf) {
      activeLeave = null;
    }
    dialog.remove();
  };

  const closeDialog = () => {
    if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
      dispose();
    } else {
      dialog.open = false;
      dialog.removeAttribute('open');
      dispose();
    }
  };

  const leaveSelf = () => {
    closeDialog();
  };
  activeLeave = leaveSelf;

  const handleEscapeOrCancel = (ev?: { preventDefault?: () => void }) => {
    ev?.preventDefault?.();
    if (!clearConfirmEl.hidden) {
      setHidden(clearConfirmEl, true);
      return;
    }
    if (!importPreviewEl.hidden) {
      cancelImportPreview(true);
      return;
    }
    closeDialog();
  };

  // Scope radio handlers.
  scopeAllInput.addEventListener('change', () => {
    if (!scopeAllInput.checked) return;
    scope = 'all';
    syncScopeInputs();
  });
  scopeSelectedInput.addEventListener('change', () => {
    if (!scopeSelectedInput.checked) return;
    scope = 'selected';
    syncScopeInputs();
  });

  // Task group checkbox delegation.
  groupsBox.addEventListener('change', (ev) => {
    const target = ev.target as HTMLInputElement | null;
    const g = target?.dataset?.tpGroup as TaskPresetGroup | undefined;
    if (!target || !g) return;
    if (target.checked) groups.add(g);
    else groups.delete(g);
  });

  // Live textarea counter & error reset.
  const handleTextEdit = () => {
    updateCharCounter();
    if (!errorEl.hidden) {
      showError('');
    }
  };
  textInput.addEventListener('input', handleTextEdit);
  textInput.addEventListener('change', handleTextEdit);

  // Local .json file import handler.
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;

    const seq = ++importReadSeq;
    const fileName = file.name || 'preset.json';

    if (typeof file.size === 'number' && file.size > TASK_PRESET_MAX_FILE_BYTES) {
      showError('预设文件超过 2 MB 上限。');
      setStatus('');
      fileInput.value = '';
      return;
    }

    void (async () => {
      try {
        const rawText = await readFileText(file);
        if (disposed || !dialog.isConnected || seq !== importReadSeq) return;
        const parsed = parseStPresetJson(rawText, fileName);
        if (!parsed.ok) {
          showError(parsed.error);
          setStatus('');
          return;
        }
        showError('');
        renderImportPreview(parsed);
        setStatus(`已读取「${parsed.sourceName}」，请确认勾选后应用到文本框。`);
      } catch (err) {
        if (disposed || !dialog.isConnected || seq !== importReadSeq) return;
        const detail = redactDiagnostic(err instanceof Error ? err.message : String(err));
        showError(detail ? `读取预设文件失败：${detail}` : '读取预设文件失败，请重试。');
        setStatus('');
      } finally {
        if (!disposed) {
          fileInput.value = '';
        }
      }
    })();
  });

  // Dialog click dispatcher (backdrop close + all data-tp actions).
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) {
      closeDialog();
      return;
    }
    const target = ev.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('[data-tp]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.tp;

    if (act === 'close') {
      closeDialog();
      return;
    }

    if (act === 'import-json') {
      fileInput.value = '';
      fileInput.click();
      return;
    }

    if (act === 'select-safe') {
      if (!pendingImport) return;
      const boxes = entryListEl.querySelectorAll<HTMLInputElement>('input[data-tp-entry]');
      let selectedCount = 0;
      boxes.forEach((box, idx) => {
        const entry = pendingImport!.entries[idx];
        const next = Boolean(entry && entry.checkedByDefault);
        setChecked(box, next);
        if (next) selectedCount++;
      });
      setStatus(`已勾选 ${selectedCount} 条安全项。`);
      return;
    }

    if (act === 'select-none') {
      const boxes = entryListEl.querySelectorAll<HTMLInputElement>('input[data-tp-entry]');
      for (const box of boxes) {
        setChecked(box, false);
      }
      setStatus('已取消全部勾选。');
      return;
    }

    if (act === 'apply-import') {
      if (!pendingImport) return;
      const boxes = entryListEl.querySelectorAll<HTMLInputElement>('input[data-tp-entry]');
      const checkedIds = new Set<string>();
      boxes.forEach((box, idx) => {
        const entry = pendingImport!.entries[idx];
        if (box.checked && entry) {
          checkedIds.add(entry.identifier);
        }
      });
      if (checkedIds.size === 0) {
        showError('请至少勾选 1 条预设条目，或点击「取消导入」。');
        return;
      }
      const assembled = assembleImportedEntries(pendingImport.entries, checkedIds);
      const importedFrom = pendingImport.sourceName;
      textInput.value = assembled;
      sourceName = importedFrom;
      renderSourceBadge();
      updateCharCounter();
      showError('');
      pendingImport = null;
      entryListEl.innerHTML = '';
      importSummaryEl.textContent = '';
      setHidden(importPreviewEl, true);
      setStatus(`已从「${importedFrom}」填入 ${checkedIds.size} 条条目（${assembled.length} 字），请核对后点击「保存设置」。`);
      return;
    }

    if (act === 'cancel-import') {
      cancelImportPreview(true);
      return;
    }

    if (act === 'clear-start') {
      setHidden(clearConfirmEl, false);
      clearCancelBtn.focus?.();
      return;
    }

    if (act === 'clear-cancel') {
      setHidden(clearConfirmEl, true);
      return;
    }

    if (act === 'clear-confirm') {
      const def = defaultTaskPrePrompt();
      scope = def.scope;
      groups = new Set<TaskPresetGroup>(def.groups);
      sourceName = '';
      setChecked(enabledInput, def.enabled);
      syncScopeInputs();
      syncGroupInputs();
      textInput.value = def.text;
      renderSourceBadge();
      cancelImportPreview(false);
      showError('');
      updateCharCounter();
      setHidden(clearConfirmEl, true);
      host.write(defaultTaskPrePrompt());
      setStatus('已清空并恢复默认关闭');
      return;
    }

    if (act === 'save') {
      const currentGroups: TaskPresetGroup[] = [];
      for (const box of groupCheckboxes()) {
        const g = box.dataset.tpGroup as TaskPresetGroup | undefined;
        if (box.checked && g && TASK_PRESET_GROUPS.includes(g)) {
          currentGroups.push(g);
        }
      }
      groups = new Set(currentGroups);
      const rawText = String(textInput.value ?? '');
      const candidate: TaskPrePromptSettings = {
        enabled: Boolean(enabledInput.checked),
        text: rawText,
        scope: scopeSelectedInput.checked ? 'selected' : 'all',
        groups: TASK_PRESET_GROUPS.filter((g) => groups.has(g)),
        ...(sourceName && rawText.trim() ? { sourceName } : {}),
      };
      const res = validateTaskPrePrompt(candidate);
      if (!res.ok) {
        showError(res.error, true);
        textInput.focus?.();
        return;
      }
      showError('');
      host.write(res.value);
      setStatus(
        res.warning ? `已保存设置（提示：${res.warning}）` : '已保存后台分析前置预设。',
      );
      closeDialog();
      return;
    }
  });

  dialog.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      escHandledThisTurn = true;
      queueMicrotask(() => {
        escHandledThisTurn = false;
      });
      handleEscapeOrCancel(ev);
    }
  });

  dialog.oncancel = (ev) => {
    if (escHandledThisTurn) {
      ev.preventDefault();
      return;
    }
    handleEscapeOrCancel(ev);
  };

  dialog.onclose = () => {
    dispose();
  };

  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.open = true;
    dialog.setAttribute('open', '');
  }
}
