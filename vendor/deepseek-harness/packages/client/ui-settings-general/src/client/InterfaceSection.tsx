/** The Interface section: one card column rendering feature-owned item contributions. */
import { SettingsPage, SettingsPageHeader } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type SettingsKey } from './locales.ts'
import css from './InterfaceSection.module.css'

/** Full component props: section owner share plus item render share. */
export type InterfaceSectionComponentProps =
  PropsRuntime<'settings.section'>
  & Partial<PropsLocale<'settings'>>
  & PropsRenderSlots<'settings.interface.item'>

/**
 * Render the Interface section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function InterfaceSection({ renderSlot, t }: InterfaceSectionComponentProps) {
  const translate = t ?? ((key: SettingsKey) => en[key])
  return (
    <SettingsPage className={css.page}>
      <SettingsPageHeader title={translate('interface.nav')} description={translate('interface.intro')} />
      <div className={css.card}>
        {renderSlot('settings.interface.item', {})}
      </div>
    </SettingsPage>
  )
}
