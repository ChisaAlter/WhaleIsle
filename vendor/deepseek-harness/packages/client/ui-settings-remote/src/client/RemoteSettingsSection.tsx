/** Remote settings section: localized tabs around gateway + channels pages. */

import { useEffect, useId, useState, type ReactNode } from 'react'
import { SegmentedTabs, SettingsPage, SettingsPageHeader, type SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
import css from './RemoteSettingsSection.module.css'

/** One tab projected from a `settings.remote.tab` contribution. */
export interface RemoteSettingsTabEntry {
  id: string
  order: number
  label: string
}

/** Registration-side business face for the section. */
export interface RemoteSettingsSectionInjected {
  hooks: {
    /** Ordered, locale-aware projection of the Remote tab ledger. */
    tabs: HostObservable<readonly RemoteSettingsTabEntry[]>
  }
}

/** Props the renderer binds for the section. */
export type RemoteSettingsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.remote'>
  & PropsRenderSlots<'settings.remote.tab'>
  & InjectFace<RemoteSettingsSectionInjected>

function toSegmentedTab(tabsId: string, row: RemoteSettingsTabEntry): SegmentedTab {
  return {
    value: row.id,
    label: row.label,
    id: `${tabsId}-tab-${row.id}`,
    panelId: `${tabsId}-panel-${row.id}`,
  }
}

/** Render the Remote settings page whose contents arrive from feature-owned tabs. */
export function RemoteSettingsSection({ t, renderSlot, useTabs, close }: RemoteSettingsSectionProps): ReactNode {
  const tabsId = useId()
  const rows = useTabs(value => value)
  const [activeId, setActiveId] = useState<string>()
  const [visitedIds, setVisitedIds] = useState<ReadonlySet<string>>(() => new Set())
  const active = rows.find(row => row.id === activeId)?.id ?? rows[0]?.id

  useEffect(() => {
    if (active === undefined) return
    setVisitedIds((previous) => {
      if (previous.has(active)) return previous
      return new Set([...previous, active])
    })
  }, [active])

  const firstRow = rows[0]
  const tabItems: readonly [SegmentedTab, ...SegmentedTab[]] | null = firstRow
    ? [toSegmentedTab(tabsId, firstRow), ...rows.slice(1).map(row => toSegmentedTab(tabsId, row))]
    : null

  return (
    <div className={css.section} data-dsh-remote-settings="">
      <SettingsPage maxWidth="none" className={css.page}>
        <SettingsPageHeader title={t('title')} description={t('intro')} />
        {tabItems === null || active === undefined ? <p className={css.empty}>{t('empty')}</p> : (
          <>
            <SegmentedTabs
              size="sm"
              label={t('tabs')}
              items={tabItems}
              value={active}
              onChange={setActiveId}
              className={css.tabs}
            />
            {rows
              .filter(row => row.id === active || visitedIds.has(row.id))
              .map((row) => {
                const selected = row.id === active
                return (
                  <div
                    key={row.id}
                    id={`${tabsId}-panel-${row.id}`}
                    className={css.panel}
                    role="tabpanel"
                    aria-labelledby={`${tabsId}-tab-${row.id}`}
                    hidden={!selected}
                  >
                    {renderSlot('settings.remote.tab', { close }, { only: row.id })}
                  </div>
                )
              })}
          </>
        )}
      </SettingsPage>
    </div>
  )
}
