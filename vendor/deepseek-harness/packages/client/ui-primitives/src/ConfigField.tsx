/** Controlled configuration input shared by generated and custom forms. */
import { useId } from 'react'
import { SettingsSelect } from './SettingsSelect.tsx'
import { Tooltip } from './Tooltip.tsx'
import css from './ConfigField.module.css'

/** Field state and localized controls supplied by the owning form. */
export interface ConfigFieldProps {
  /** Display label from the owning plugin. */
  label: string
  /** Editable text; containers may use JSON. */
  value: string
  /** Hide the input text and disable browser password autofill. */
  secret: boolean
  /** Finite choices; an empty list uses a text control. */
  choices: readonly string[]
  /** Whether the field is currently read-only. */
  disabled: boolean
  /** Whether the field has a user override. */
  overridden: boolean
  /** Whether the draft fails validation. */
  invalid: boolean
  /** Localized reset, inherited-value choice, and validation text. */
  labels: { reset: string; inherited: string; invalid: string }
  /** Stage a new text value. */
  onChange: (value: string) => void
  /** Stage removal of the user override. */
  onReset: () => void
}

/** Render a field without owning its schema, draft, or persistence.
 * @param props Controlled field state and actions.
 * @returns A labelled input with reset and validation feedback.
 */
export function ConfigField(props: ConfigFieldProps) {
  const id = useId()
  return <div className={css.field}>
    <div className={css.head}>
      <label htmlFor={id}>{props.label}</label>
      {props.overridden ? <button type="button" disabled={props.disabled} onClick={props.onReset}>{props.labels.reset}</button> : null}
    </div>
    <Tooltip label={props.labels.invalid} disabled={!props.invalid} side="bottom" portal>
      {props.choices.length > 0
        ? <SettingsSelect
          id={id}
          variant="block"
          value={props.value}
          options={[
            { id: '', label: props.labels.inherited },
            ...props.choices.map(choice => ({ id: choice, label: choice })),
          ]}
          disabled={props.disabled}
          aria-label={props.label}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.invalid ? `${id}-invalid` : undefined}
          onChange={(next) => { if (next === '') props.onReset(); else props.onChange(next) }}
        />
        : props.secret
          ? <input id={id} type="password" autoComplete="new-password" value={props.value} disabled={props.disabled}
            aria-invalid={props.invalid} aria-describedby={props.invalid ? `${id}-invalid` : undefined}
            onChange={(event) => { props.onChange(event.target.value) }} />
          : <textarea id={id} value={props.value} disabled={props.disabled} aria-invalid={props.invalid}
            aria-describedby={props.invalid ? `${id}-invalid` : undefined}
            rows={Math.min(8, Math.max(1, props.value.split('\n').length))} onChange={(event) => { props.onChange(event.target.value) }} />}
    </Tooltip>
    {props.invalid ? <span id={`${id}-invalid`} className={css.visuallyHidden}>{props.labels.invalid}</span> : null}
  </div>
}
