/** The General section: one card column rendering feature-owned item contributions. */
import { SettingsPage, SettingsPageHeader } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type SettingsKey } from './locales.ts'
import css from './GeneralSection.module.css'

/** Full component props: section owner share plus item render share. */
export type GeneralSectionComponentProps =
  PropsRuntime<'settings.section'>
  & Partial<PropsLocale<'settings'>>
  & PropsRenderSlots<'settings.general.item'>

/**
 * Render the General section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function GeneralSection({ renderSlot, t }: GeneralSectionComponentProps) {
  const translate = t ?? ((key: SettingsKey) => en[key])
  return (
    <SettingsPage className={css.page}>
      <SettingsPageHeader title={translate('general.nav')} description={translate('general.intro')} />
      <div className={css.card}>
        {renderSlot('settings.general.item', {})}
      </div>
    </SettingsPage>
  )
}
