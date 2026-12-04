import * as React from 'react'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives'

export function RemoteGuideIcon({ size = 20, className }) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.2 4.8a1.4 1.4 0 0 1 1.4-1.4h3c.42 0 .82.18 1.08.5l.82.95h5.9a1.4 1.4 0 0 1 1.4 1.4v4.9a1.4 1.4 0 0 1-1.4 1.4H4.6a1.4 1.4 0 0 1-1.4-1.4V4.8Z" />
      <path d="M10 12.55v2.05" />
      <path d="M3.8 16h4.6" />
      <path d="M11.6 16h4.6" />
      <circle cx="10" cy="16" r="1.4" />
    </svg>
  )
}

/** Chip title for the remote explorer tab: a link glyph before the label. */
export function RemoteExplorerTitle({ useTabInfo }) {
  const { tab } = useTabInfo()
  return (
    <React.Fragment>
      <FileTypeIcon kind="folder" size={16} />
      {tab.title}
    </React.Fragment>
  )
}
