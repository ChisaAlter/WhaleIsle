/** Write-only credential input with the same reveal behavior as masked conversation text. */
import { forwardRef, useState } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import { Button, IconEyeOffOutlineRegular, IconEyeOutlineRegular, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Input attributes and section copy for the current credential draft. */
interface ApiKeyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'type' | 'className' | 'autoComplete'> {
  /** Unsaved input; stored credentials are never read into this field. */
  readonly value: string
  /** Server-masked preview and actions; the full stored credential stays on the Host. */
  readonly saved?: {
    readonly masked: string
    readonly clear?: () => void
  }
  /** Section copy, including the same reveal labels as SecretText. */
  readonly t: (key: keyof typeof en) => string
}

/**
 * Reveal only a nonempty draft. Saved keys allow whole replacement or deletion.
 * @param props - current draft, input attributes, and translated control labels.
 * @returns a password input with an optional reveal button.
 */
export const ApiKeyInput = forwardRef<HTMLInputElement, ApiKeyInputProps>(function ApiKeyInput({ value, saved, t, ...props }, ref): ReactNode {
  const [revealedValue, setRevealedValue] = useState<string | undefined>()
  const canReveal = saved === undefined && value.length > 0 && props.disabled !== true
  const revealed = canReveal && revealedValue === value
  return (
    <div className={`${styles['keyInput']} ${saved === undefined ? '' : styles['savedKeyInput']}`}>
      <Input variant="form"
        {...props}
        ref={ref}
        className={`${styles['input']} ${canReveal ? styles['keyInputFilled'] : ''}`}
        type={revealed ? 'text' : 'password'}
        autoComplete="new-password"
        value={value}
        placeholder={saved === undefined ? props.placeholder : saved.masked}
        onCopy={(event) => { if (saved !== undefined) event.preventDefault() }}
        onCut={(event) => { if (saved !== undefined) event.preventDefault() }}
        onKeyDown={(event) => {
          if (saved !== undefined && (event.key === 'Backspace' || event.key === 'Delete')) {
            event.preventDefault()
            saved.clear?.()
          }
        }}
        onChange={(event) => {
          setRevealedValue(undefined)
          props.onChange?.(event)
        }}
      />
      {!canReveal ? null : <Button
        size="sm"
        variant="ghost"
        className={styles['keyToggle']}
        icon={revealed ? <IconEyeOffOutlineRegular size={16} /> : <IconEyeOutlineRegular size={16} />}
        aria-label={t(revealed ? 'keyHide' : 'keyReveal')}
        aria-pressed={revealed}
        onClick={() => { setRevealedValue(revealed ? undefined : value) }}
      />}
    </div>
  )
})
