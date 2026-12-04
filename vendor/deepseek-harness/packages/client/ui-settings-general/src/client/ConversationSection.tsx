/** The Conversation section: how sessions behave — permissions, sending, replies, instructions. */
import { SettingsPage, SettingsPageHeader } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type SettingsKey } from './locales.ts'
import css from './ConversationSection.module.css'

/** Full component props: section owner share plus item render share. */
export type ConversationSectionComponentProps =
  PropsRuntime<'settings.section'>
  & Partial<PropsLocale<'settings'>>
  & PropsRenderSlots<'settings.conversation.item'>

/**
 * Render the Conversation section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function ConversationSection({ renderSlot, t }: ConversationSectionComponentProps) {
  const translate = t ?? ((key: SettingsKey) => en[key])
  return (
    <SettingsPage className={css.page}>
      <SettingsPageHeader title={translate('conversation.nav')} description={translate('conversation.intro')} />
      <div className={css.card}>
        {renderSlot('settings.conversation.item', {})}
      </div>
    </SettingsPage>
  )
}
