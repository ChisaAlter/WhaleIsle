/** Installed release version in General Settings for Web and Desktop. */
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './CurrentVersionRow.module.css'

/**
 * Render the version embedded by the client build; partial builds without metadata omit the row.
 * @param props - runtime share and localized copy.
 * @returns the current release row, or nothing when build metadata is absent.
 */
export function CurrentVersionRow({ t }: PropsRuntime<'settings.general.item'> & PropsLocale<'settings'>) {
  const version = process.env.DSH_CLIENT_VERSION
  if (version === undefined) return null
  const formatted = t('general.currentVersion', { version })
  const versionIndex = formatted.indexOf(version)
  const label = versionIndex === -1
    ? formatted
    : formatted.slice(0, versionIndex).replace(/[:：\s\u00a0]+$/u, '')
  return (
    <div className={css.row} aria-label={formatted}>
      <span className={css.title}>{label}</span>
      {versionIndex !== -1 && <Tag className={css.version}>{version}</Tag>}
    </div>
  )
}
