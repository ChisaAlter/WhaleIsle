import {
  h,
  Button,
  Input,
  Switch,
  SettingsSelect,
  IconPlusOutline16,
  IconRefreshOutline16,
  IconTrashOutline16,
  StarIcon,
} from './primitives.js';
import { createEnvRow } from './settings-actions.js';
import { joinArgsText, shouldShowModelSubId, unwrapSwitchChecked } from './utils.js';

const BUILTIN_PRESET_DESC_KEYS = {
  'claude-code': 'preset.desc.claude-code',
  codex: 'preset.desc.codex',
  antigravity: 'preset.desc.antigravity',
  devin: 'preset.desc.devin',
};

function resolveAgentDescription(selectedAgent, t) {
  const key = BUILTIN_PRESET_DESC_KEYS[selectedAgent?.baseAgentId || selectedAgent?.id];
  if (key) {
    const localized = t(key);
    if (localized && localized !== key) return localized;
  }
  return selectedAgent?.description || '';
}

function scrollEnvRowClearOfDirtyBar(node) {
  if (typeof requestAnimationFrame !== 'function' || !node?.scrollIntoView) return;
  requestAnimationFrame(() => node.scrollIntoView({ block: 'nearest' }));
}

function resolveAgentStatusBadge(selectedAgent, account, t) {
  if (!selectedAgent.binaryFound) return t('status.missing');
  if (account?.authenticated) return t('status.authenticated');
  return t('status.unauthenticated');
}

function renderSubagentToggleRow({ selectedAgent, busyAction, onToggleSubagent, t }) {
  const subagentEnabled = selectedAgent.enabled === true;
  const subagentAllowed = subagentEnabled && selectedAgent.allowAsSubagent === true;
  return h(
    'div',
    {
      className: 'dsh-acp-subagent-row',
      'data-disabled': subagentEnabled ? 'false' : 'true',
    },
    h(
      'div',
      { className: 'dsh-acp-subagent-copy' },
      h('span', { className: 'dsh-acp-subagent-label' }, t('subagent.label')),
      h(
        'span',
        { className: 'dsh-acp-subagent-desc' },
        subagentEnabled ? t('subagent.desc') : t('subagent.descDisabled'),
      ),
    ),
    h(Switch, {
      'aria-label': t('subagent.label'),
      checked: subagentAllowed,
      disabled: !subagentEnabled || busyAction === 'save',
      onChange: (val) => void onToggleSubagent?.(unwrapSwitchChecked(val, !selectedAgent.allowAsSubagent)),
    }),
  );
}

function formatCommandPreview(selectedAgent) {
  const joinedArgs = joinArgsText(selectedAgent.args);
  const rawCommand = String(selectedAgent.command || '').trim();
  const binaryPath = String(selectedAgent.binaryPath || '').trim();
  const cmdParts = [rawCommand, joinedArgs].filter(Boolean).join(' ');
  if (!cmdParts && !binaryPath) return null;
  const cmdLine = cmdParts ? `$ ${cmdParts}` : `$ ${binaryPath}`;
  return {
    title: binaryPath ? [binaryPath, joinedArgs].filter(Boolean).join(' ') : cmdLine,
    display: binaryPath && cmdParts ? `${cmdLine} \u00b7 ${binaryPath}` : cmdLine,
  };
}

export function renderOverviewHeaderCard({ selectedAgent, account, busyAction, onTestAndSync, onAddAccount, onOpenConfirmDelete, onToggleSubagent, t }) {
  const commandPreview = formatCommandPreview(selectedAgent);
  const statusBadge = resolveAgentStatusBadge(selectedAgent, account, t);

  return h(
    'div',
    { className: 'dsh-acp-card' },
    h(
      'div',
      { className: 'dsh-acp-card-header' },
      h(
        'div',
        { className: 'dsh-acp-card-header-copy' },
        h(
          'div',
          { className: 'dsh-acp-card-title-row' },
          h('h4', { className: 'dsh-acp-card-title' }, selectedAgent.name),
          h('span', { className: 'dsh-acp-badge' }, selectedAgent.badge || 'ACP'),
          selectedAgent.version ? h('span', { className: 'dsh-acp-badge' }, `v${selectedAgent.version}`) : null,
          h(
            'span',
            {
              className: 'dsh-acp-badge',
              'data-tone': selectedAgent.binaryFound && account?.authenticated ? 'success' : 'warning',
            },
            statusBadge,
          ),
          // CLI credential probes and ACP `authenticate` are separate trust paths.
          !account?.authenticated && selectedAgent.acpAuthedAt
            ? h('span', { className: 'dsh-acp-badge', 'data-tone': 'success' }, t('status.acpAuthed'))
            : null,
        ),
        h('p', { className: 'dsh-acp-card-desc' }, resolveAgentDescription(selectedAgent, t)),
      ),
    ),
    commandPreview ? h('div', { className: 'dsh-acp-cmd-bar', title: commandPreview.title }, commandPreview.display) : null,
    renderSubagentToggleRow({ selectedAgent, busyAction, onToggleSubagent, t }),
    h(
      'div',
      { className: 'dsh-acp-card-actions-bar' },
      h(
        'div',
        { className: 'dsh-acp-card-actions' },
        h(
          Button,
          {
            variant: 'outline',
            size: 'sm',
            shape: 'pill',
            loading: busyAction === `test:${selectedAgent.id}`,
            onClick: () => void onTestAndSync(selectedAgent),
          },
          busyAction === `test:${selectedAgent.id}` ? t('action.testing') : t('action.test'),
        ),
        selectedAgent.baseAgentId && selectedAgent.baseAgentId !== 'custom'
          ? h(
              Button,
              {
                variant: 'outline',
                size: 'sm',
                shape: 'pill',
                icon: h(IconPlusOutline16, { size: 14 }),
                onClick: onAddAccount,
              },
              t('action.addAccount'),
            )
          : null,
      ),
      h(
        'div',
        { className: 'dsh-acp-card-actions' },
        h(
          Button,
          {
            variant: 'outline',
            size: 'sm',
            shape: 'pill',
            icon: h(IconTrashOutline16, { size: 14 }),
            onClick: onOpenConfirmDelete,
          },
          selectedAgent.builtin ? t('action.reset') : t('action.delete'),
        ),
      ),
    ),
  );
}

function renderModelRow({ model, onToggleFavorite, onToggleVisible, t }) {
  return h(
    'div',
    {
      key: model.id,
      className: 'dsh-acp-model-row',
      'data-hidden': model.hidden ? 'true' : 'false',
    },
    h(
      'div',
      { className: 'dsh-acp-model-left' },
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-acp-star-btn',
          'data-fav': model.favorite ? 'true' : 'false',
          title: t('models.favorite'),
          'aria-label': `${t('models.favorite')}: ${model.name || model.id}`,
          'aria-pressed': Boolean(model.favorite),
          onClick: () => void onToggleFavorite(model.id),
        },
        h(StarIcon, { filled: Boolean(model.favorite), size: 14 }),
      ),
      h('span', { className: 'dsh-acp-model-name' }, model.name || model.id),
      shouldShowModelSubId(model.name, model.id) ? h('span', { className: 'dsh-acp-model-id' }, model.id) : null,
      model.discovered ? h('span', { className: 'dsh-acp-badge' }, t('models.discovered')) : null,
    ),
    h(
      'div',
      { className: 'dsh-acp-model-right' },
      h(Switch, {
        'aria-label': model.name || model.id,
        checked: !model.hidden,
        onChange: (val) => void onToggleVisible(model.id, unwrapSwitchChecked(val, Boolean(model.hidden))),
      }),
    ),
  );
}

export function renderModelsManagerCard({
  selectedAgent,
  allModels,
  filteredModels,
  enabledCount,
  modelQuery,
  setModelQuery,
  newModelInput,
  setNewModelInput,
  busyAction,
  onSetAllHidden,
  onTestAndSync,
  onAddCustomModel,
  onToggleFavorite,
  onToggleVisible,
  t,
}) {
  return h(
    'div',
    { className: 'dsh-acp-card' },
    h(
      'div',
      { className: 'dsh-acp-card-header' },
      h(
        'div',
        { className: 'dsh-acp-card-header-copy' },
        h(
          'div',
          { className: 'dsh-acp-card-title-row' },
          h('h4', { className: 'dsh-acp-card-title' }, t('section.models')),
          h('span', { className: 'dsh-acp-badge' }, t('models.count', { enabled: String(enabledCount), total: String(allModels.length) })),
        ),
        h('p', { className: 'dsh-acp-card-desc' }, t('section.modelsDesc')),
      ),
      h(
        'div',
        { className: 'dsh-acp-card-actions' },
        h(
          'span',
          {
            className: 'dsh-acp-actions-slot',
            style: { visibility: (selectedAgent.hiddenModels || []).length > 0 ? 'visible' : 'hidden' },
          },
          h(Button, { variant: 'outline', size: 'sm', shape: 'pill', onClick: () => void onSetAllHidden([]) }, t('models.showAll')),
        ),
        h(
          'span',
          { className: 'dsh-acp-actions-slot', style: { visibility: enabledCount > 0 ? 'visible' : 'hidden' } },
          h(Button, { variant: 'outline', size: 'sm', shape: 'pill', onClick: () => void onSetAllHidden(allModels.map((m) => m.id)) }, t('models.hideAll')),
        ),
        h(
          Button,
          {
            variant: 'outline',
            size: 'sm',
            shape: 'pill',
            icon: h(IconRefreshOutline16, { size: 14 }),
            loading: busyAction === `test:${selectedAgent.id}`,
            onClick: () => void onTestAndSync(selectedAgent),
          },
          t('models.syncBtn'),
        ),
      ),
    ),
    h(
      'div',
      { className: 'dsh-acp-models-toolbar' },
      h(
        'div',
        { className: 'dsh-acp-models-toolbar-input' },
        h(Input, {
          variant: 'form',
          value: modelQuery,
          placeholder: t('models.searchPh'),
          'aria-label': t('models.searchPh'),
          onChange: (e) => setModelQuery(e.target.value),
        }),
      ),
      h(
        'div',
        { className: 'dsh-acp-models-toolbar-input' },
        h(Input, {
          variant: 'form',
          value: newModelInput,
          placeholder: t('models.addPh'),
          'aria-label': t('models.addPh'),
          onChange: (e) => setNewModelInput(e.target.value),
          onKeyDown: (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void onAddCustomModel();
            }
          },
        }),
      ),
      h(
        Button,
        {
          variant: 'outline',
          size: 'sm',
          shape: 'pill',
          icon: h(IconPlusOutline16, { size: 14 }),
          disabled: !newModelInput.trim(),
          onClick: () => void onAddCustomModel(),
        },
        t('models.addBtn'),
      ),
    ),
    h(
      'div',
      { className: 'dsh-acp-models-list' },
      filteredModels.map((model) =>
        renderModelRow({ model, onToggleFavorite, onToggleVisible, t }),
      ),
    ),
  );
}

function renderEnvRowsEditor({ runtimeDraft, setRuntimeDraft, isDirty, onEnterSave, t }) {
  const updateRow = (idx, patch, target) => {
    const nextRows = [...runtimeDraft.envRows];
    nextRows[idx] = { ...nextRows[idx], ...patch };
    setRuntimeDraft({ ...runtimeDraft, envRows: nextRows });
    if (!isDirty) scrollEnvRowClearOfDirtyBar(target?.closest?.('.dsh-acp-env-row'));
  };
  return h(
    'div',
    { className: 'dsh-acp-field', style: { marginTop: '4px' } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
      h('span', { className: 'dsh-acp-field-label' }, t('section.env')),
      h(
        Button,
        {
          variant: 'outline',
          size: 'sm',
          shape: 'pill',
          icon: h(IconPlusOutline16, { size: 14 }),
          onClick: (e) => {
            const card = e?.currentTarget?.closest?.('.dsh-acp-card');
            setRuntimeDraft({ ...runtimeDraft, envRows: [...runtimeDraft.envRows, createEnvRow()] });
            if (typeof requestAnimationFrame === 'function' && card?.querySelectorAll) {
              requestAnimationFrame(() => {
                const rows = card.querySelectorAll('.dsh-acp-env-row');
                rows?.[rows.length - 1]?.scrollIntoView?.({ block: 'nearest' });
              });
            }
          },
        },
        t('env.addRow'),
      ),
    ),
    h('p', { className: 'dsh-acp-meta-line' }, t('section.envDesc')),
    runtimeDraft.envRows.length === 0
      ? h('div', { className: 'dsh-acp-meta-line' }, t('env.empty'))
      : h(
          'div',
          { className: 'dsh-acp-env-list' },
          runtimeDraft.envRows.map((row, idx) =>
            h(
              'div',
              { key: row._rowId ?? idx, className: 'dsh-acp-env-row' },
              h(Input, {
                variant: 'form',
                value: row.key,
                placeholder: t('env.keyPh'),
                'aria-label': t('env.keyPh'),
                onChange: (e) => updateRow(idx, { key: e.target.value }, e.currentTarget),
                onKeyDown: onEnterSave,
              }),
              h(Input, {
                variant: 'form',
                type: /KEY|TOKEN|SECRET|PASSWORD/i.test(row.key) ? 'password' : 'text',
                value: row.value,
                placeholder: t('env.valPh'),
                'aria-label': t('env.valPh'),
                onChange: (e) => updateRow(idx, { value: e.target.value }, e.currentTarget),
                onKeyDown: onEnterSave,
              }),
              h(
                Button,
                {
                  variant: 'outline',
                  size: 'sm',
                  shape: 'pill',
                  title: t('env.removeRow'),
                  'aria-label': t('env.removeRow'),
                  icon: h(IconTrashOutline16, { size: 14 }),
                  onClick: () => setRuntimeDraft({ ...runtimeDraft, envRows: runtimeDraft.envRows.filter((_, i) => i !== idx) }),
                },
              ),
            ),
          ),
        ),
  );
}

export function renderRuntimeEnvCard({
  selectedAgent,
  runtimeDraft,
  setRuntimeDraft,
  permissionOptions,
  idPrefix,
  isDirty,
  onSavePending,
  t,
}) {
  const nameId = `${idPrefix}-runtime-name`;
  const commandId = `${idPrefix}-runtime-command`;
  const badgeId = `${idPrefix}-runtime-badge`;
  const argsId = `${idPrefix}-runtime-args`;
  const profileDirId = `${idPrefix}-runtime-profile-dir`;
  const permissionId = `${idPrefix}-runtime-permission`;
  const onEnterSave = (e) => {
    if (e.key === 'Enter' && !e.nativeEvent?.isComposing && isDirty) {
      e.preventDefault();
      void onSavePending?.();
    }
  };

  return h(
    'div',
    { className: 'dsh-acp-card' },
    h(
      'div',
      { className: 'dsh-acp-card-header' },
      h(
        'div',
        { className: 'dsh-acp-card-header-copy' },
        h('h4', { className: 'dsh-acp-card-title' }, t('section.runtime')),
        h('p', { className: 'dsh-acp-card-desc' }, t('section.runtimeDesc')),
      ),
    ),
    h(
      'div',
      { className: 'dsh-acp-grid-2' },
      h(
        'div',
        { className: 'dsh-acp-field' },
        h('label', { className: 'dsh-acp-field-label', htmlFor: nameId }, t('field.name')),
        h(Input, {
          id: nameId,
          variant: 'form',
          value: runtimeDraft.name,
          onChange: (e) => setRuntimeDraft({ ...runtimeDraft, name: e.target.value }),
          onKeyDown: onEnterSave,
        }),
      ),
      h(
        'div',
        { className: 'dsh-acp-field' },
        h('label', { className: 'dsh-acp-field-label', htmlFor: commandId }, t('field.command')),
        h(Input, {
          id: commandId,
          variant: 'form',
          value: runtimeDraft.command ?? selectedAgent?.command ?? '',
          onChange: (e) => setRuntimeDraft({ ...runtimeDraft, command: e.target.value }),
          onKeyDown: onEnterSave,
        }),
      ),
      h(
        'div',
        { className: 'dsh-acp-field' },
        h('label', { className: 'dsh-acp-field-label', htmlFor: badgeId }, t('field.badge')),
        h(Input, {
          id: badgeId,
          variant: 'form',
          value: runtimeDraft.badge,
          onChange: (e) => setRuntimeDraft({ ...runtimeDraft, badge: e.target.value }),
          onKeyDown: onEnterSave,
        }),
      ),
      h(
        'div',
        { className: 'dsh-acp-field' },
        h('label', { className: 'dsh-acp-field-label', htmlFor: argsId }, t('field.args')),
        h(Input, {
          id: argsId,
          variant: 'form',
          value: runtimeDraft.argsText,
          onChange: (e) => setRuntimeDraft({ ...runtimeDraft, argsText: e.target.value }),
          onKeyDown: onEnterSave,
        }),
      ),
      h(
        'div',
        { className: 'dsh-acp-field dsh-acp-field-full' },
        h('label', { className: 'dsh-acp-field-label', htmlFor: profileDirId }, t('field.profileDir')),
        h(Input, {
          id: profileDirId,
          variant: 'form',
          value: runtimeDraft.profileDir,
          placeholder: t('field.profileDirPh'),
          onChange: (e) => setRuntimeDraft({ ...runtimeDraft, profileDir: e.target.value }),
          onKeyDown: onEnterSave,
        }),
      ),
    ),
    h(
      'div',
      { className: 'dsh-acp-field' },
      h('label', { className: 'dsh-acp-field-label', htmlFor: permissionId }, t('field.permission')),
      h(SettingsSelect, {
        id: permissionId,
        variant: 'block',
        'aria-label': t('field.permission'),
        value: runtimeDraft.permissionPolicy,
        options: permissionOptions,
        onChange: (val) => setRuntimeDraft({ ...runtimeDraft, permissionPolicy: val }),
      }),
    ),
    renderEnvRowsEditor({ runtimeDraft, setRuntimeDraft, isDirty, onEnterSave, t }),
  );
}
