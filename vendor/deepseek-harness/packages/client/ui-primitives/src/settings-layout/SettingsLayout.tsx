import { forwardRef, type CSSProperties, type ReactElement, type ReactNode, type TextareaHTMLAttributes } from 'react'
import clsx from 'clsx'
import { Button } from '../Button.tsx'
import { StateDot } from '../StateDot.tsx'
import css from './SettingsLayout.module.css'

/** Props for {@link SettingsPage}. */
export interface SettingsPageProps {
  children: ReactNode
  maxWidth?: number | string | undefined
  className?: string | undefined
}

/**
 * Root column container for settings sections with a bounded 720px default width.
 * @param props - layout children and optional maxWidth/className overrides.
 * @returns settings page wrapper.
 */
export function SettingsPage({ children, maxWidth, className }: SettingsPageProps): ReactElement {
  const style: CSSProperties | undefined = maxWidth === undefined ? undefined : { maxWidth }
  return (
    <div className={clsx(css.page, className)} data-settings-page="" style={style}>
      {children}
    </div>
  )
}

/** Props for {@link SettingsPageHeader}. */
export interface SettingsPageHeaderProps {
  title: ReactNode
  description?: ReactNode | undefined
  badges?: ReactNode | undefined
  actions?: ReactNode | undefined
  className?: string | undefined
}

/**
 * Standard settings section header with 18/26 title, optional badges, description, and trailing actions.
 * @param props - title, description, badges, and actions.
 * @returns section header element.
 */
export function SettingsPageHeader({ title, description, badges, actions, className }: SettingsPageHeaderProps): ReactElement {
  return (
    <header className={clsx(css.pageHeader, className)}>
      <div className={css.pageHeaderMain}>
        <div className={css.pageHeaderTitleRow}>
          <h2 className={css.pageTitle}>{title}</h2>
          {badges != null && <div className={css.pageBadges}>{badges}</div>}
        </div>
        {description != null && <p className={css.pageDescription}>{description}</p>}
      </div>
      {actions != null && <div className={css.pageActions}>{actions}</div>}
    </header>
  )
}

/** Props for {@link SettingsGroup}. */
export interface SettingsGroupProps {
  title?: ReactNode | undefined
  action?: ReactNode | undefined
  description?: ReactNode | undefined
  'aria-labelledby'?: string | undefined
  children: ReactNode
  className?: string | undefined
}

/**
 * Grouped settings card with optional section heading, trailing header action, and hairline child dividers.
 * @param props - optional heading/action/description and grouped row children.
 * @returns grouped settings section.
 */
export function SettingsGroup({ title, action, description, 'aria-labelledby': ariaLabelledBy, children, className }: SettingsGroupProps): ReactElement {
  return (
    <section className={clsx(css.group, className)} aria-labelledby={ariaLabelledBy}>
      {(title != null || action != null) && (
        <div className={css.groupHeader}>
          {title != null ? <div className={css.groupTitle}>{title}</div> : <span />}
          {action != null && <div className={css.groupAction}>{action}</div>}
        </div>
      )}
      <div className={css.card}>{children}</div>
      {description != null && <p className={css.groupDescription}>{description}</p>}
    </section>
  )
}

/** Props for {@link SettingsRow}. */
export interface SettingsRowProps {
  title: ReactNode
  badge?: ReactNode | undefined
  description?: ReactNode | undefined
  control?: ReactNode | undefined
  children?: ReactNode | undefined
  alignTop?: boolean | undefined
  className?: string | undefined
}

/**
 * Horizontal settings row with title, optional badge and description, trailing control, and optional detail body.
 * @param props - row copy, trailing control, alignment, and extra content.
 * @returns settings row element.
 */
export function SettingsRow({
  title,
  badge,
  description,
  control,
  children,
  alignTop = false,
  className,
}: SettingsRowProps): ReactElement {
  return (
    <div className={clsx(css.row, alignTop && css.rowTop, className)}>
      <div className={css.rowMain}>
        <div className={css.rowText}>
          <div className={css.rowTitleLine}>
            <span className={css.rowTitle}>{title}</span>
            {badge != null && <span className={css.rowBadge}>{badge}</span>}
          </div>
          {description != null && <div className={css.rowDescription}>{description}</div>}
        </div>
        {control != null && <div className={css.rowControl}>{control}</div>}
      </div>
      {children != null && <div className={css.rowExtra}>{children}</div>}
    </div>
  )
}

/** Props for {@link SettingsFieldRow}. */
export interface SettingsFieldRowProps {
  label: ReactNode
  htmlFor?: string | undefined
  badge?: ReactNode | undefined
  reset?: ReactNode | undefined
  hint?: ReactNode | undefined
  description?: ReactNode | undefined
  error?: ReactNode | undefined
  children: ReactNode
  className?: string | undefined
}

/**
 * Vertical settings form field row with label, optional badge/reset action, control body, error, and hint.
 * @param props - label metadata, field body, error, and hint copy.
 * @returns vertical settings field row.
 */
export function SettingsFieldRow({
  label,
  htmlFor,
  badge,
  reset,
  hint,
  description,
  error,
  children,
  className,
}: SettingsFieldRowProps): ReactElement {
  const supporting = hint ?? description
  return (
    <div className={clsx(css.fieldRow, className)}>
      <div className={css.fieldHead}>
        <div className={css.fieldLabelGroup}>
          {htmlFor !== undefined
            ? <label className={css.fieldLabel} htmlFor={htmlFor}>{label}</label>
            : <span className={css.fieldLabel}>{label}</span>}
          {badge != null && <span className={css.fieldBadge}>{badge}</span>}
        </div>
        {reset != null && <div className={css.fieldReset}>{reset}</div>}
      </div>
      <div className={css.fieldBody}>{children}</div>
      {error != null && <div className={css.fieldError} role="alert">{error}</div>}
      {supporting != null && <div className={css.fieldHint}>{supporting}</div>}
    </div>
  )
}

/** Props for {@link SettingsTextarea}. */
export interface SettingsTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean | undefined
  className?: string | undefined
}

/**
 * Multi-line form textarea matching `<Input variant="form" />` field geometry and error states.
 */
export const SettingsTextarea = forwardRef<HTMLTextAreaElement, SettingsTextareaProps>(function SettingsTextarea({
  mono = false,
  className,
  ...rest
}, ref) {
  return <textarea ref={ref} className={clsx(css.textarea, mono && css.textareaMono, className)} {...rest} />
})

/** Props for {@link SettingsDirtyBar}. */
export interface SettingsDirtyBarProps {
  dirty?: boolean | undefined
  visible?: boolean | undefined
  message?: ReactNode | undefined
  discardLabel?: string | undefined
  saveLabel?: string | undefined
  saveAriaLabel?: string | undefined
  onDiscard?: (() => void) | undefined
  onSave: () => void
  busy?: boolean | undefined
  disabled?: boolean | undefined
  saveDisabled?: boolean | undefined
  className?: string | undefined
}

/**
 * Sticky frosted bottom action bar rendered only while a settings form has unsaved edits.
 * @param props - visibility, localized labels, and discard/save callbacks.
 * @returns sticky dirty bar or null when clean.
 */
export function SettingsDirtyBar({
  dirty,
  visible,
  message = '有未保存的更改',
  discardLabel = '放弃',
  saveLabel = '保存更改',
  saveAriaLabel,
  onDiscard,
  onSave,
  busy = false,
  disabled = false,
  saveDisabled = false,
  className,
}: SettingsDirtyBarProps): ReactElement | null {
  const shown = visible ?? dirty ?? false
  if (!shown) return null
  return (
    <div className={clsx(css.dirtyBar, className)} role="region" aria-label={typeof message === 'string' ? message : saveLabel}>
      <div className={css.dirtyBarStatus}>
        <StateDot state="warning" />
        <span className={css.dirtyBarMessage}>{message}</span>
      </div>
      <div className={css.dirtyBarActions}>
        {onDiscard !== undefined && (
          <Button variant="ghost" size="sm" shape="pill" disabled={disabled || busy} onClick={onDiscard}>
            {discardLabel}
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          shape="pill"
          aria-label={saveAriaLabel}
          loading={busy}
          disabled={disabled || saveDisabled}
          onClick={onSave}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
  )
}
