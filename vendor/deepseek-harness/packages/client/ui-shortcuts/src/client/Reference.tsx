/** Searchable editable shortcut reference and its General Settings row. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconCloseOutlineRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular, Input,
  Modal, ShortcutKeys, Tooltip, Toast, focusWithoutRing, isBehindModal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot, PropsStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutCatalogEntry, ShortcutPlatform, Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import { ShortcutEditor } from './Editor.tsx'
import { ShortcutIcon } from './Icons.tsx'
import { shortcutFailure, shortcutReadFailure } from './feedback.ts'
import type { createShortcutsStore } from './store.ts'
import css from './Reference.module.css'

/** Catalog and device labels delivered through renderer-bound hooks. */
export interface ReferenceInjected {
  platform: ShortcutPlatform
  runtime: Shortcuts['runtime']
  edit: Shortcuts['edit']
  recording: Shortcuts['recording']
  describeBinding: Shortcuts['describeBinding']
  hooks: { catalog: ObservableSnapshot<readonly ShortcutCatalogEntry[]>; config: Shortcuts['config']; fixedCatalog: Shortcuts['fixedCatalog'] }
}
type Store = PropsStore<ReturnType<typeof createShortcutsStore>>
type Locale = PropsLocale<'shortcuts'>

/** Core reference positions are independent of labels and plugin registration order. */
const coreActionOrder = new Map<string, number>([
  'shortcuts.open',
  'session.new',
  'sidebar.left.toggle',
  'session.search',
  'workspace.add',
  'session.rename',
  'session.fork',
  'session.archive',
  'settings.open',
  'fontSize.increase',
  'fontSize.decrease',
  'workspace.openLocal',
  'sidebar.right.toggle',
  'workspace.files',
  'browser.new',
  'terminal.new',
  'pane.split',
  'pane.fullscreen.toggle',
  'page.refresh',
  'page.close',
].map((id, index) => [id, index]))

/**
 * Render the General Settings action that opens the shortcut reference.
 * @param props - shared dialog action and localized labels.
 * @returns the settings row.
 */
export function ShortcutsRow({ actions, t, useCatalog }: PropsRuntime<'settings.general.item'> & Store & Locale & InjectFace<ReferenceInjected>) {
  const shortcut = useCatalog(rows => rows.find(row => row.id === 'shortcuts.open'))
  return <div className={css.setting}>
    <div className={css.settingText}>
      <div className={css.settingTitle}>{t('settings')}</div>
      <p className={css.settingDescription}>{t('description')}</p>
    </div>
    <Tooltip disabled={!shortcut?.keys.length} label={t('global-hint')} shortcutKeys={shortcut?.keys}>
      <Button className={css.button} variant="outline" shape="pill" type="button" aria-label={t('view')} aria-keyshortcuts={shortcut?.aria}
        onClick={() => { actions.open() }}>{t('view')}</Button>
    </Tooltip>
  </div>
}

/**
 * Render core actions in product order, then other commands by ID within each group. Search relevance takes precedence.
 * @param props - root store, effective catalog, and localized copy.
 * @returns the single reference dialog when open.
 */
export function ShortcutReference({
  useStore, actions, useCatalog, useConfig, useFixedCatalog, platform, runtime, edit, recording, describeBinding, t,
}:
  PropsRuntime<'shell.overlay'> & Store & Locale & InjectFace<ReferenceInjected>) {
  const { open, query, focusRequest } = useStore(state => state)
  const catalog = useCatalog(value => value)
  const config = useConfig(value => value)
  const fixedCatalog = useFixedCatalog(value => value)
  const [target, setTarget] = useState<ShortcutCatalogEntry | null>(null)
  const [resetRevision, setResetRevision] = useState<typeof config.revision | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; error: boolean; seq: number } | null>(null)
  const mounted = useRef(true)
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const dismissToast = useCallback(() => { setToast(null) }, [])
  const notify = useCallback((text: string, error = false): void => {
    setToast((previous) => {
      if (error && previous?.error && previous.text === text) return previous
      return { text, error, seq: (previous?.seq ?? 0) + 1 }
    })
  }, [])
  useEffect(() => {
    if (open && config.status === 'unreadable') notify(shortcutReadFailure(config, runtime, t), true)
  }, [open, config, runtime, notify, t])
  const closeEditor = (): void => {
    setTarget(null)
    const dialog = search.current?.closest<HTMLElement>('[role="dialog"]')
    /* v8 ignore next -- Editor callbacks run while its reference dialog and search input are mounted. */
    if (dialog != null) focusWithoutRing(dialog, { preventScroll: true })
  }
  const closeReference = (): void => {
    if (busy) return
    /* v8 ignore next -- The confirmation modal blocks the reference's close control. */
    if (resetRevision !== null) setResetRevision(null)
    else if (target !== null) closeEditor()
    else actions.close()
  }
  useEffect(() => { if (!open) setResetRevision(null) }, [open])
  const persist: typeof edit = async (...args) => {
    setBusy(true)
    const result = await edit(...args)
    if (mounted.current) setBusy(false)
    return result
  }
  const resetAll = async (): Promise<void> => {
    /* v8 ignore next -- The reset control is accessible only while its confirmation is open. */
    if (resetRevision === null) return
    const result = await persist({ type: 'reset-all' }, resetRevision)
    if (!mounted.current) return
    if (result.status === 'saved' || result.status === 'stale') setResetRevision(null)
    notify(result.status === 'saved' ? t('reset-saved')
      : result.status === 'write-failed' ? t('reset-failed') : shortcutFailure(result, catalog, t, runtime), result.status !== 'saved')
  }
  const editorProps = { useCatalog, useConfig, useFixedCatalog, platform, runtime, edit: persist, recording, describeBinding, t,
    onClose: closeEditor,
    onSaved: () => { notify(t('saved')); closeEditor() },
    onError: (message: string) => { notify(message, true) },
  }
  useLayoutEffect(() => {
    const input = search.current
    if (open && input !== null && !isBehindModal(input)) focusWithoutRing(input)
  }, [open, focusRequest])
  // Stop stays after the other fixed input actions.
  const entryIndex = useMemo(() => new TextSearchIndex([
    ...catalog.map(row => ({
      ...row,
      names: [...row.aliases, row.keys.filter(key => key !== '+').join('+'), row.keys.filter(key => key !== '+').join(''), row.aria ?? '', row.aria?.replace('Meta', 'Cmd') ?? ''],
      group: 'application' as const,
    })),
    ...fixedCatalog.map(row => ({ ...row, names: [row.id, row.keys.join(' ')] })),
  ].sort((left, right) => Number(left.id === 'response.stop') - Number(right.id === 'response.stop')
    || (coreActionOrder.get(left.id) ?? coreActionOrder.size) - (coreActionOrder.get(right.id) ?? coreActionOrder.size)
    || Number(left.id > right.id) - Number(left.id < right.id)), row => ({ fuzzy: [row.label, ...row.names] })), [catalog, fixedCatalog])
  const matches = entryIndex.search(query)
  const modifiedCount = Object.keys(config.document.profiles[`${runtime}:${platform}`] ?? {}).length
  useLayoutEffect(() => {
    const input = search.current
    if (open && resetRevision === null && modifiedCount === 0 && document.activeElement === document.body && input !== null) {
      focusWithoutRing(input)
    }
  }, [open, resetRevision, modifiedCount])
  return <><Modal open={open} onClose={closeReference} title={t('title')} headless
    shortcutModal="shortcuts" className={css.dialog as string}>
    <div className={css.contents} onPointerDownCapture={(event) => {
      if (event.target instanceof Element && event.target.closest('[data-dsh-toast]') !== null) return
      if (target === null || busy || !(event.target instanceof Element) || event.target.closest('button, input, a, [contenteditable="true"], [role="group"]') !== null) return
      event.preventDefault()
      closeEditor()
    }}>
      <div className={css.headerArea} data-dsh-modal-header="">
      <header className={css.header}>
        <h2 className={css.title}>{t('title')}</h2>
        <button type="button" className={css.close} aria-label={t('close')} disabled={busy} onClick={closeReference}>
          <IconCloseOutlineRegular size={14} />
        </button>
      </header>
      <div className={css.searchRow}>
        <div className={css.searchWrap} role="search" aria-label={t('search')}>
          <Input
            ref={search}
            variant="form"
            className={clsx(css.searchField, query !== '' && css.searchFieldClearable)}
            icon={<IconSearchOutlineRegular size={14} />}
            data-modal-autofocus
            type="search"
            aria-label={t('search')}
            placeholder={t('search')}
            value={query}
            onChange={(event) => { actions.search(event.target.value) }}
          />
          {query !== '' && <button type="button" className={css.clearSearch} aria-label={t('clear-search')}
            onClick={() => { actions.search(''); search.current?.focus() }}><IconCloseOutlineRegular size={10} /></button>}
        </div>
      </div>
      </div>
      <div className={css.list} aria-busy={config.status === 'loading'}>
        {(['application', 'input', 'menus', 'approval'] as const).map((group) => {
          const rows = matches.filter(row => row.group === group)
          if (rows.length === 0) return null
          return <section key={group} aria-label={t(group)}>
            {group !== 'application' && <h3 className={css.group}>{t(group)}</h3>}
            <ul className={css.rows}>{rows.map(row => <li key={row.id} className={css.row}>
              {'modified' in row && target?.id !== row.id && <button type="button" className={css.rowButton}
                aria-label={t('edit-label', { command: row.label })} disabled={busy || config.status !== 'ready'}
                onClick={() => { setTarget(row) }} />}
              <span className={css.commandLabel}>{row.label}</span>
              <span className={css.binding}>
                {'modified' in row
                  ? target?.id === row.id
                    ? <ShortcutEditor key={row.id} target={row} {...editorProps} />
                    : <>
                      <span className={css.rowActions}><ShortcutIcon kind="edit" /></span>
                      {row.keys.length === 0 ? <span className={css.unbound}>{t('unbound')}</span> : <ShortcutKeys keys={row.keys} className={css.keyBadge} />}
                    </>
                  : <ShortcutKeys keys={row.keys} className={css.fixedKeyBadge} />}
              </span>
            </li>)}</ul>
          </section>
        })}
        {matches.length === 0 && <p className={css.hint} role="status">{t('empty')}</p>}
      </div>
      <footer className={css.footer} data-dsh-modal-footer="">
        <Button type="button" variant="ghost" size="sm" shape="pill" className={css.resetAll}
          icon={<IconRefreshOutlineRegular size={12} />}
          disabled={busy || config.status !== 'ready' || modifiedCount === 0}
          onClick={(event) => { event.currentTarget.focus(); setTarget(null); setResetRevision(config.revision) }}>
          {t('reset-all')}
        </Button>
        {modifiedCount > 0 && <span className={css.modifiedCount}>{t('modified-count', { count: modifiedCount })}</span>}
      </footer>
    </div>
  </Modal>
  <Modal open={open && resetRevision !== null} title={t('reset-title')} description={t('reset-description')}
    closeLabel={t('close-confirmation')} onClose={() => { if (!busy) setResetRevision(null) }}
    footer={<>
      <Button variant="outline" shape="pill" data-modal-autofocus disabled={busy} onClick={() => { setResetRevision(null) }}>{t('cancel')}</Button>
      <Button variant="primary" shape="pill" disabled={busy || config.status !== 'ready'} loading={busy} onClick={() => { void resetAll() }}>{t('reset')}</Button>
    </>} />
  {toast !== null && <Toast key={toast.seq} tone={toast.error ? 'error' : 'success'} text={toast.text} onDone={dismissToast} />}
  </>
}
