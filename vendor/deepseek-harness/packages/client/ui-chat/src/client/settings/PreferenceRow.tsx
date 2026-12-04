/** Localized two-column selector shared by Chat preference rows. */
import { useRef } from 'react'
import { SettingsSelect } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './PreferenceRow.module.css'

/**
 * Render a preference label and its selector; selection restores focus before publishing the new value.
 * @param props - localized copy, selected value, choices, and mutation callback.
 * @returns the settings row.
 */
export function PreferenceRow({ title, description, value, options, onSelect }: {
  title: string
  description: string
  value: string
  options: readonly { id: string; label: string }[]
  onSelect: (value: string) => void
}) {
  const selectorRef = useRef<HTMLButtonElement>(null)
  const selectMode = (id: string) => {
    selectorRef.current?.focus({ preventScroll: true })
    onSelect(id)
  }

  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{title}</div>
        <div className={css.desc}>{description}</div>
      </div>
      <SettingsSelect
        ref={selectorRef}
        align="end"
        aria-label={title}
        value={value}
        options={options}
        onChange={selectMode}
      />
    </div>
  )
}
