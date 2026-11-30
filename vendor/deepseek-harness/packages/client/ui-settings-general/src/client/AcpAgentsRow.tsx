/** Desktop-only Built-in features row: toggle the built-in dsh-acp-agents mount (default off). */
import { useEffect, useRef, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { Switch, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import { desktopShell, type DesktopConfig } from './desktop-shell.ts'
import css from './AcpAgentsRow.module.css'

/** Full Settings-row props. */
export type AcpAgentsRowProps =
  PropsRuntime<'settings.features.item'>
  & PropsLocale<'settings'>

/**
 * Render the external ACP agents enable switch (default off); the desktop
 * shell restarts Harness after the write so the overlay composes or drops
 * on the next start. Configured agent data stays on disk while disabled.
 * @param props - composed Settings slot props.
 * @returns the preference row.
 */
export function AcpAgentsRow({ t }: AcpAgentsRowProps) {
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null)
  const noticeId = useRef(0)
  const shell = desktopShell()

  useEffect(() => {
    let cancelled = false
    if (shell?.getConfig) setBusy(true)
    void shell?.getConfig?.().then((config: DesktopConfig | null) => {
      if (!cancelled) {
        setEnabled(config?.acpAgentsEnabled === true)
      }
    }).catch((caught: unknown) => {
      if (cancelled) return
      const text = t('feedback.readError', { message: caught instanceof Error ? caught.message : String(caught) })
      setError(text)
      setNotice({ id: ++noticeId.current, text })
    }).finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [shell, t])

  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t('acpAgents.title')}</div>
        <div className={css.desc}>{t('acpAgents.description')}</div>
        <div className={css.hint}>{t('acpAgents.restartHint')}</div>
      </div>
      <Switch
        label={t('acpAgents.title')}
        checked={enabled}
        disabled={busy}
        loading={busy}
        title={error || undefined}
        onChange={(next: boolean) => {
          if (!shell?.saveConfig) return
          const previous = enabled
          setEnabled(next)
          setBusy(true)
          void shell.saveConfig({ acpAgentsEnabled: next }).then(saved => {
            if (saved.acpAgentsEnabled !== next) {
              setEnabled(typeof saved.acpAgentsEnabled === 'boolean' ? saved.acpAgentsEnabled : previous)
              const text = t(saved.restartCancelled === true ? 'feedback.restartCancelled' : 'feedback.notSaved')
              setError(text)
              setNotice({ id: ++noticeId.current, text })
              return
            }
            setError('')
            setNotice(null)
          }).catch((caught: unknown) => {
            setEnabled(previous)
            const text = t('feedback.saveError', { message: caught instanceof Error ? caught.message : String(caught) })
            setError(text)
            setNotice({ id: ++noticeId.current, text })
          }).finally(() => { setBusy(false) })
        }}
      />
      {notice !== null && <Toast key={notice.id} text={notice.text} onDone={() => { setNotice(null) }} />}
    </div>
  )
}
