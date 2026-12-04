import {
  h,
  Input,
  MenuSurface,
  StateDot,
  IconCloseFillRegular,
  IconCheckOutlineRegular,
  IconSettingsOutline16,
  StarIcon,
} from './primitives.js';
import { MEASURE_STYLE, isMacPlatform, parseModelDisplay, shortEffortLabel, shouldShowModelSubId } from './utils.js';

function buildModelSelection(catId, model, selected, current) {
  const defaultEffort = model.reasoning?.defaultEffort;
  if (defaultEffort === undefined) return { provider: catId, model: model.id };
  const reasoningEffort = selected ? current?.reasoningEffort ?? defaultEffort : defaultEffort;
  return { provider: catId, model: model.id, reasoningEffort };
}

function renderInlineEffortPills({
  cat,
  model,
  selected,
  current,
  rowEfforts,
  busy,
  parsedTitle,
  chooseModelWithEffort,
  t,
}) {
  if (rowEfforts.length === 0) return null;
  const activeEffort = selected
    ? current?.reasoningEffort ?? model.reasoning?.defaultEffort
    : model.reasoning?.defaultEffort;

  return h(
    'div',
    {
      className: 'dsh-acp-ms-inline-efforts',
      role: 'group',
      'aria-label': t('menu.effort'),
    },
    rowEfforts.map((choice) => {
      const isActive = activeEffort === choice.effort;
      const shortLabel = shortEffortLabel(choice, t('effort.shortDefault'), rowEfforts.length);
      return h(
        'button',
        {
          key: choice.key,
          type: 'button',
          tabIndex: -1,
          disabled: busy,
          'data-active': isActive ? 'true' : undefined,
          className: 'dsh-acp-ms-ef-pill',
          title: `${parsedTitle} · ${choice.label}`,
          'aria-label': `${parsedTitle} ${choice.label}`,
          onClick: (event) => {
            event.stopPropagation();
            void chooseModelWithEffort(cat, model, choice.effort);
          },
        },
        shortLabel,
      );
    }),
  );
}

function resolveRowCheckNode(selectingThis, selected) {
  if (selectingThis) return h(StateDot, { state: 'ongoing', size: 14 });
  if (selected) return h(IconCheckOutlineRegular);
  return null;
}

function resolveCurrentEffortLabel(selected, rowEfforts, current, model) {
  if (!selected || rowEfforts.length === 0) return null;
  const activeEffort = current?.reasoningEffort ?? model.reasoning?.defaultEffort;
  return rowEfforts.find((choice) => choice.effort === activeEffort)?.label ?? activeEffort;
}

function renderRowRouteBadge(parsed, model) {
  if (parsed.route) return h('span', { className: 'dsh-acp-ms-route-pill' }, parsed.route);
  if (shouldShowModelSubId(parsed.title, model.id)) {
    return h('span', { className: 'dsh-acp-ms-option-sub' }, model.id);
  }
  return null;
}

function renderRowIdleMeta(currentEffortLabel, idx, shortcutPrefix, checkNode) {
  let metaNode = null;
  if (currentEffortLabel) {
    metaNode = h('span', { className: 'dsh-acp-ms-row-effort dsh-acp-ms-row-idle-meta' }, currentEffortLabel);
  } else if (idx < 9) {
    metaNode = h('kbd', { className: 'dsh-acp-ms-kbd dsh-acp-ms-row-idle-meta', 'aria-hidden': true }, `${shortcutPrefix}${idx + 1}`);
  }
  return h(
    'span',
    { className: 'dsh-acp-ms-row-idle' },
    metaNode,
    h('span', { className: 'dsh-acp-ms-check', 'aria-hidden': true }, checkNode),
  );
}

function renderPickerModelRow({
  cat,
  model,
  idx,
  id,
  current,
  pending,
  activeModelIndex,
  busy,
  itemRefs,
  setHighlightedIndex,
  chooseModel,
  chooseModelWithEffort,
  computeEffortChoices,
  shortcutPrefix,
  t,
}) {
  const selected = current?.provider === cat.id && current?.model === model.id;
  const selectingThis = pending?.provider === cat.id && pending?.model === model.id;
  const selection = buildModelSelection(cat.id, model, selected, current);
  const parsed = parseModelDisplay(model.name, model.id);
  const rowEfforts = computeEffortChoices(model.reasoning, t);
  const checkNode = resolveRowCheckNode(selectingThis, selected);
  const currentEffortLabel = resolveCurrentEffortLabel(selected, rowEfforts, current, model);
  const routeBadge = renderRowRouteBadge(parsed, model);

  return h(
    'div',
    {
      key: `${cat.id}/${model.id}`,
      className: 'dsh-acp-ms-option',
      'data-active': idx === activeModelIndex ? 'true' : undefined,
      'data-selected': selected ? 'true' : undefined,
      onMouseMove: busy || idx === activeModelIndex ? undefined : () => setHighlightedIndex(idx),
    },
    h(
      'button',
      {
        ref: (node) => {
          itemRefs.current[idx] = node;
        },
        id: `${id}-model-${idx}`,
        type: 'button',
        role: 'menuitemradio',
        'aria-checked': selected,
        tabIndex: -1,
        disabled: busy,
        className: 'dsh-acp-ms-option-main',
        title: shouldShowModelSubId(parsed.full, model.id) ? `${parsed.full} (${model.id})` : parsed.full,
        onFocus: () => setHighlightedIndex(idx),
        onClick: () => void chooseModel(selection, cat),
      },
      h(
        'span',
        { className: 'dsh-acp-ms-option-copy' },
        model.favorite
          ? h('span', { className: 'dsh-acp-ms-fav-star', 'aria-hidden': true }, h(StarIcon, { filled: true, size: 12 }))
          : null,
        h('span', { className: 'dsh-acp-ms-option-name' }, parsed.title),
        routeBadge,
      ),
      renderRowIdleMeta(currentEffortLabel, idx, shortcutPrefix, checkNode),
    ),
    renderInlineEffortPills({
      cat,
      model,
      selected,
      current,
      rowEfforts,
      busy,
      parsedTitle: parsed.title,
      chooseModelWithEffort,
      t,
    }),
  );
}

function renderPickerCategoryGroup({
  cat,
  startIdx,
  groupIndex,
  id,
  state,
  activeModelIndex,
  busy,
  itemRefs,
  setHighlightedIndex,
  chooseModel,
  chooseModelWithEffort,
  computeEffortChoices,
  shortcutPrefix,
  t,
}) {
  return h(
    'div',
    {
      key: cat.id,
      className: 'dsh-acp-ms-cat',
      'data-external': cat.isExternal ? 'true' : undefined,
    },
    h(
      'div',
      { className: 'dsh-acp-ms-cat-header' },
      h(
        'div',
        { className: 'dsh-acp-ms-cat-left' },
        h(
          'span',
          { className: 'dsh-acp-ms-cat-kind', 'data-acp': cat.isExternal ? 'true' : undefined },
          cat.isExternal ? 'ACP' : 'API',
        ),
        h('span', { className: 'dsh-acp-ms-cat-title' }, cat.name),
        cat.vendor ? h('span', { className: 'dsh-acp-ms-cat-vendor' }, `· ${cat.vendor}`) : null,
      ),
      h(
        'div',
        { className: 'dsh-acp-ms-cat-right' },
        groupIndex === 0 ? h('span', { className: 'dsh-acp-ms-inline-hint' }, t('menu.inlineHint')) : null,
        h('span', { className: 'dsh-acp-ms-cat-count' }, String((cat.models || []).length)),
      ),
    ),
    (cat.models || []).map((model, offset) =>
      renderPickerModelRow({
        cat,
        model,
        idx: startIdx + offset,
        id,
        current: state?.current,
        pending: state?.pending,
        activeModelIndex,
        busy,
        itemRefs,
        setHighlightedIndex,
        chooseModel,
        chooseModelWithEffort,
        computeEffortChoices,
        shortcutPrefix,
        t,
      }),
    ),
  );
}

function renderModelOptionsStrip({
  editableOptions,
  optionSelections,
  optionsReady,
  previewIsCurrent,
  sessionId,
  busy,
  savingOption,
  chooseOption,
  t,
}) {
  if (editableOptions.length === 0) return null;
  const controlDisabled = !sessionId || busy || savingOption !== null || !previewIsCurrent || !optionsReady;
  return h(
    'div',
    { className: 'dsh-acp-ms-model-options dsh-acp-ms-session-options' },
    !sessionId ? h('div', { className: 'dsh-acp-ms-option-note' }, t('options.needsSession')) : null,
    sessionId && !previewIsCurrent
      ? h('div', { className: 'dsh-acp-ms-option-note' }, t('options.selectModelFirst'))
      : null,
    editableOptions.map((option) => {
      const value = optionSelections.find((entry) => entry.id === option.id)?.value ?? option.currentValue;
      const cls = `dsh-acp-ms-option-field${option.type === 'boolean' ? ' dsh-acp-ms-boolean-option' : ''}`;
      return h(
        'label',
        { key: option.id, className: cls, title: option.description || '' },
        h('span', { className: 'dsh-acp-ms-option-label' }, option.name || option.label || option.id),
        option.type === 'boolean'
          ? h('input', {
              type: 'checkbox',
              checked: value === true,
              disabled: controlDisabled,
              onChange: (event) => void chooseOption(option, event.target.checked),
            })
          : h(
              'select',
              {
                className: 'dsh-acp-settings-select',
                value: value ?? '',
                disabled: controlDisabled,
                onChange: (event) => void chooseOption(option, event.target.value),
              },
              value === undefined ? h('option', { value: '', disabled: true }, t('effort.providerDefault')) : null,
              (option.options || []).map((choice) =>
                h('option', { key: choice.id, value: choice.id }, choice.name || choice.label || choice.id),
              ),
            ),
      );
    }),
  );
}

function renderPickerDetailPane({ detailPane, locked, busy, close, triggerRef, reportHostOptionFailure, renderHostPane, exitDetail, t }) {
  return h(
    'div',
    { className: 'dsh-acp-ms-detail' },
    h(
      'div',
      { className: 'dsh-acp-ms-detail-head' },
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-acp-ms-back-btn',
          onClick: exitDetail,
        },
        `← ${t('action.back')}`,
      ),
      h('span', { className: 'dsh-acp-ms-detail-title' }, detailPane.title || detailPane.key),
    ),
    h(
      'div',
      { className: 'dsh-acp-ms-detail-body scrollable' },
      renderHostPane?.(detailPane.key, {
        locked: locked || busy,
        dismiss: () => {
          close();
          triggerRef.current?.focus();
        },
        reportFailure: reportHostOptionFailure,
      }),
    ),
  );
}

export function renderPickerPopoverMenu(props) {
  const {
    menuRef,
    id,
    menuPos,
    state,
    busy,
    motionState,
    open,
    filterTabs,
    effectiveActiveTab,
    setActiveTab,
    setHighlightedIndex,
    searchRef,
    query,
    setQuery,
    activeModelIndex,
    groupsRef,
    filteredCategories,
    allChoices,
    locked,
    close,
    triggerRef,
    renderHostOptions,
    onManageAgents,
    reportHostOptionFailure,
    detailPane,
    setDetailPane,
    t,
  } = props;

  const shortcutPrefix = isMacPlatform() ? '⌘' : 'Ctrl+';
  let nextIdx = 0;
  const groupsWithOffsets = filteredCategories.map((cat) => {
    const startIdx = nextIdx;
    nextIdx += (cat.models || []).length;
    return { cat, startIdx };
  });

  return h(
    MenuSurface,
    {
      ref: menuRef,
      id: `${id}-menu`,
      className: 'dsh-acp-ms-menu',
      style: menuPos ?? MEASURE_STYLE,
      role: 'dialog',
      'aria-label': t('menu.aria'),
      'aria-busy': state?.status === 'loading' || busy,
      'data-dsh-motion': 'popover',
      'data-state': motionState,
      'aria-hidden': open ? undefined : true,
    },
    detailPane
      ? renderPickerDetailPane(props)
      : [
          filterTabs.length > 1
            ? h(
                'div',
                { key: 'tabs', className: 'dsh-acp-ms-tabs', role: 'tablist', 'aria-label': t('menu.agent') },
                filterTabs.map((tab) =>
                  h(
                    'button',
                    {
                      key: tab.id,
                      type: 'button',
                      role: 'tab',
                      'aria-selected': effectiveActiveTab === tab.id,
                      'aria-label': tab.label,
                      title: tab.label,
                      'data-active': effectiveActiveTab === tab.id ? 'true' : undefined,
                      className: 'dsh-acp-ms-tab',
                      onClick: () => {
                        setActiveTab(tab.id);
                        setHighlightedIndex(0);
                      },
                    },
                    tab.isExternal ? h('span', { className: 'dsh-acp-ms-tab-dot', 'data-enabled': 'true' }) : null,
                    h(
                      'span',
                      { className: 'dsh-acp-ms-tab-label' },
                      tab.id === 'builtin' ? t('agent.builtinShort') : tab.label,
                    ),
                  ),
                ),
              )
            : null,
          h(
            'div',
            { key: 'search', className: 'dsh-acp-ms-search-row' },
            h(Input, {
              ref: searchRef,
              className: `dsh-acp-ms-search${query !== '' ? ' dsh-acp-ms-search-with-query' : ''}`,
              type: 'text',
              role: 'searchbox',
              'aria-label': t('search.placeholder'),
              'aria-controls': `${id}-models`,
              'aria-activedescendant': activeModelIndex < 0 ? undefined : `${id}-model-${activeModelIndex}`,
              placeholder: t('search.placeholder'),
              value: query,
              readOnly: busy,
              onChange: (e) => {
                setQuery(e.target.value);
                setHighlightedIndex(0);
              },
            }),
            query !== ''
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-acp-ms-search-clear',
                    'aria-label': t('search.clear'),
                    disabled: busy,
                    onClick: () => {
                      setQuery('');
                      setHighlightedIndex(0);
                      searchRef.current?.focus();
                    },
                  },
                  h(IconCloseFillRegular),
                )
              : null,
          ),
          h(
            'div',
            {
              key: 'groups',
              ref: groupsRef,
              id: `${id}-models`,
              className: 'dsh-acp-ms-groups scrollable',
              role: 'menu',
              'aria-label': t('menu.model'),
              hidden: filteredCategories.length === 0,
            },
            groupsWithOffsets.map(({ cat, startIdx }, groupIndex) =>
              renderPickerCategoryGroup({ ...props, cat, startIdx, groupIndex, shortcutPrefix }),
            ),
          ),
          filteredCategories.length === 0
            ? h(
                'div',
                { key: 'empty', className: 'dsh-acp-ms-empty', role: 'status' },
                t(allChoices.length === 0 ? 'empty.models' : 'search.empty'),
              )
            : null,
          renderModelOptionsStrip(props),
          h(
            'div',
            { key: 'footer', className: 'dsh-acp-ms-footer' },
            h(
              'div',
              { className: 'dsh-acp-ms-session-options' },
              renderHostOptions({
                locked: locked || busy,
                dismiss: () => {
                  close();
                  triggerRef.current?.focus();
                },
                openPane: (pane) => setDetailPane(pane),
                reportFailure: reportHostOptionFailure,
              }),
            ),
            h(
              'button',
              { type: 'button', className: 'dsh-acp-ms-manage-btn', disabled: locked, onClick: onManageAgents },
              h(IconSettingsOutline16, { size: 13 }),
              h('span', null, t('menu.manageAgents')),
            ),
          ),
        ],
  );
}
