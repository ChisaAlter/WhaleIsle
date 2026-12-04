/** The Built-in features section: one switch per feature that ships with the desktop. */
import { SettingsPage, SettingsPageHeader } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type SettingsKey } from './locales.ts'
import css from './FeaturesSection.module.css'

/** Full component props: section owner share plus item render share. */
export type FeaturesSectionComponentProps =
  PropsRuntime<'settings.section'>
  & Partial<PropsLocale<'settings'>>
  & PropsRenderSlots<'settings.features.item'>

/**
 * Render the Built-in features section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function FeaturesSection({ renderSlot, t }: FeaturesSectionComponentProps) {
  const translate = t ?? ((key: SettingsKey) => en[key])
  return (
    <SettingsPage className={css.page}>
      <SettingsPageHeader title={translate('features.nav')} description={translate('features.intro')} />
      <div className={css.card}>
        {renderSlot('settings.features.item', {})}
      </div>
    </SettingsPage>
  )
}
