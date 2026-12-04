/**
 * The action row every provider card ends with: dismiss on the left, commit on
 * the right.
 *
 * The two cards commit different things — one creates a route, one edits an
 * existing profile — but the row itself carries no such knowledge. It renders
 * what it is handed, so the cards keep sole ownership of when a commit is
 * allowed and what the in-flight wording is.
 *
 * Cancel refuses input only while a commit is in flight, never because the card
 * is disabled: a card the deployment cannot write to must still be dismissable.
 *
 * @module dsh-client-ui-settings-models/client/EditorFooter
 */

import type { ReactNode } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link EditorFooter}. */
export interface EditorFooterProps {
  /** Localizer for the row's own labels. */
  t: (key: keyof typeof en) => string
  /** Whether a commit is in flight; holds Cancel and overlays its busy feedback. */
  busy: boolean
  /** Whether the commit is refused, as judged by the owning card. */
  submitDisabled: boolean
  /** Commit label while idle. */
  submitLabelKey: keyof typeof en
  /** Commit label while a commit is in flight. */
  submitBusyLabelKey: keyof typeof en
  /** Readable reason the current draft cannot be submitted. */
  submitHint?: string | undefined
  /** Dismiss label; defaults to the settings editor copy. */
  cancelLabelKey?: keyof typeof en
  /** Button size tier; inline editors default to sm pills while modals pass md. */
  size?: 'sm' | 'md'
  /** Dismiss the card without committing. */
  onCancel: () => void
  /** Run the card's commit. */
  onSubmit: () => void
}

/**
 * Render one provider card's action row.
 * @param props - the labels, commit gating, and handlers the owning card supplies.
 * @returns the cancel/commit row.
 */
export function EditorFooter(props: EditorFooterProps): ReactNode {
  const { t, size = 'sm' } = props
  return (
    <div className={styles['editorActions']}>
      <Button
        size={size}
        variant="outline" shape="pill"
        disabled={props.busy}
        onClick={props.onCancel}
      >
        {t(props.cancelLabelKey ?? 'cancel')}
      </Button>
      <Tooltip label={props.submitHint ?? ''} disabled={props.submitHint === undefined || props.busy} portal side="top">
        <span className={styles['buttonAnchor']} tabIndex={props.submitDisabled && props.submitHint !== undefined ? 0 : undefined}
          aria-label={props.submitDisabled && props.submitHint !== undefined ? `${t(props.submitLabelKey)}: ${props.submitHint}` : undefined}>
          <Button size={size} variant="primary" shape="pill" disabled={props.submitDisabled}
            loading={props.busy} feedback={props.busy ? t(props.submitBusyLabelKey) : undefined} title={props.submitHint} onClick={props.onSubmit}>
            {t(props.submitLabelKey)}
          </Button>
        </span>
      </Tooltip>
    </div>
  )
}
