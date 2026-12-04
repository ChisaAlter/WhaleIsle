/** Controlled native checkbox with a caller-owned visible and accessible label. */

import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconCheckOutlineRegular } from './icons/index.tsx'
import css from './Checkbox.module.css'

/**
 * Render a labeled checkbox with native keyboard and form semantics.
 * @param props.checked - current checked state.
 * @param props.onChange - receives the requested checked state.
 * @param props.label - localized visible and accessible label.
 * @param props.aria-label - optional accessible name for repeated choices.
 * @param props.disabled - whether the control refuses changes.
 * @param props.title - optional localized hover text.
 * @param props.className - extra class for the label's placement.
 * @param props.modalAutofocus - designate the input for the owning Modal's initial focus without React autoFocus.
 * @returns the label containing its checkbox.
 */
export function Checkbox({ checked, onChange, label, 'aria-label': ariaLabel, disabled = false, title, className, modalAutofocus = false }: {
  checked: boolean
  onChange: (next: boolean) => void
  label: ReactNode
  /** Accessible label when repeated choices need their group identity. */
  'aria-label'?: string
  disabled?: boolean
  title?: string | undefined
  className?: string | undefined
  modalAutofocus?: boolean
}) {
  return (
    <label className={clsx(css.checkbox, className)} title={title}>
      <span className={css.control}>
        <input type="checkbox" checked={checked} disabled={disabled} aria-label={ariaLabel}
          data-modal-autofocus={modalAutofocus || undefined}
          onChange={(event) => { onChange(event.target.checked) }} />
        <span className={css.mark} aria-hidden="true"><IconCheckOutlineRegular size={12} /></span>
      </span>
      <span>{label}</span>
    </label>
  )
}
