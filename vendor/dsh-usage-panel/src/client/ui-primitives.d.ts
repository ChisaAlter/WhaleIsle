declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'

  export function Button(props: {
    variant?: 'primary' | 'ghost' | 'outline' | 'toolbar'
    size?: 'md' | 'sm'
    shape?: 'rounded' | 'pill'
    icon?: ReactNode
    className?: string
    loading?: boolean
    feedback?: string
    children?: ReactNode
  } & ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element

  export function Input(props: {
    variant?: 'default' | 'form'
    icon?: ReactNode
    className?: string
  } & InputHTMLAttributes<HTMLInputElement>): JSX.Element

  export interface MenuItem {
    id: string
    label: ReactNode
    disabled?: boolean
  }

  export function Menu(props: {
    open: boolean
    anchor: ReactNode
    items: readonly MenuItem[]
    onSelect: (id: string) => void
    onClose: () => void
    align?: 'start' | 'end'
    portal?: boolean
  }): JSX.Element

  export interface SettingsSelectOption {
    id: string
    label: string
    disabled?: boolean
  }

  export function SettingsSelect(props: {
    value: string
    options: readonly SettingsSelectOption[]
    onChange: (id: string) => void
    'aria-label': string
    disabled?: boolean
    loading?: boolean
    placeholder?: string
    variant?: 'inline' | 'block'
    size?: 'md' | 'sm'
    align?: 'start' | 'end'
    className?: string
  }): JSX.Element

  export function Modal(props: {
    open: boolean
    onClose: () => void
    title: ReactNode
    closeLabel?: string
    description?: ReactNode
    children?: ReactNode
    footer?: ReactNode
    className?: string
    contentClassName?: string
    headless?: boolean
  }): JSX.Element

  export function Switch(props: {
    checked: boolean
    onChange: (next: boolean) => void
    label: string
    disabled?: boolean
    loading?: boolean
    title?: string
    className?: string
  }): JSX.Element
  export function Switch(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role' | 'label'> & {
    label?: undefined
    loading?: boolean
  }): JSX.Element

  export function Toast(props: {
    text: string
    icon?: ReactNode
    tone?: 'success' | 'error' | 'warning'
    anchor?: HTMLElement | null
    holdMs?: number | null
    dismissLabel?: string
    actions?: readonly { label: string; prefix?: string; onClick: () => void }[]
    onDone: () => void
  }): JSX.Element
}
