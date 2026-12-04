// Shared wrappers over @deepseek-ai/dsh-client-ui-primitives with safe DOM
// fallbacks when unit tests stub ui-primitives as {}.
import {
  forwardRef,
  useMemo,
  type ButtonHTMLAttributes,
  type ComponentType,
  type ForwardRefExoticComponent,
  type InputHTMLAttributes,
  type ReactNode,
  type RefAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import * as UiPrimitives from '@deepseek-ai/dsh-client-ui-primitives';

function resolvePrimitive<P>(name: string): ComponentType<P> | null {
  const candidate = (UiPrimitives as Record<string, unknown>)[name];
  if (typeof candidate === 'function') {
    return candidate as ComponentType<P>;
  }
  if (typeof candidate === 'object' && candidate !== null && ('render' in candidate || '$$typeof' in candidate)) {
    return candidate as ComponentType<P>;
  }
  return null;
}

function resolveForwardRefPrimitive<El, P>(
  name: string,
): ForwardRefExoticComponent<P & RefAttributes<El>> | null {
  const candidate = (UiPrimitives as Record<string, unknown>)[name];
  if (typeof candidate === 'function') {
    return candidate as ForwardRefExoticComponent<P & RefAttributes<El>>;
  }
  if (typeof candidate === 'object' && candidate !== null && ('render' in candidate || '$$typeof' in candidate)) {
    return candidate as ForwardRefExoticComponent<P & RefAttributes<El>>;
  }
  return null;
}

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  loading?: boolean;
  title?: string;
  className?: string;
  autoFocus?: boolean;
  describedBy?: string;
  dataVoiceSwitch?: boolean;
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  loading,
  title,
  className,
  autoFocus,
  describedBy,
  dataVoiceSwitch,
}: SwitchProps) {
  const Primitive = resolvePrimitive<Omit<SwitchProps, 'dataVoiceSwitch'>>('Switch');
  if (Primitive) {
    const node = (
      <Primitive
        checked={checked}
        onChange={onChange}
        label={label}
        disabled={disabled}
        loading={loading}
        title={title}
        className={className}
        autoFocus={autoFocus}
        describedBy={describedBy}
      />
    );
    return dataVoiceSwitch ? <span data-dsh-bots-voice-switch="">{node}</span> : node;
  }
  return (
    <button
      type="button"
      role="switch"
      className={className ? `dsh-bots-switch ${className}` : 'dsh-bots-switch'}
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      title={title}
      autoFocus={autoFocus}
      disabled={Boolean(disabled || loading)}
      {...(dataVoiceSwitch ? { 'data-dsh-bots-voice-switch': '' } : undefined)}
      onClick={() => onChange(!checked)}
    >
      <span className="dsh-bots-switch-thumb" />
    </button>
  );
}

export interface SettingsSelectOption {
  readonly id?: string;
  readonly value?: string;
  readonly label: string;
  readonly disabled?: boolean;
}

interface PrimitiveSettingsSelectOption {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface SettingsSelectProps {
  value: string;
  options: readonly SettingsSelectOption[];
  onChange: (id: string) => void;
  'aria-label': string;
  id?: string;
  disabled?: boolean;
  loading?: boolean;
  placeholder?: string;
  variant?: 'inline' | 'block';
  size?: 'md' | 'sm';
  align?: 'start' | 'end';
  className?: string;
  fallbackClassName?: string;
  'data-dsh-bots-channel-route'?: string;
}

export function SettingsSelect({
  value,
  options,
  onChange,
  'aria-label': ariaLabel,
  id,
  disabled,
  loading,
  placeholder,
  variant = 'inline',
  size = 'sm',
  align = 'end',
  className,
  fallbackClassName,
  'data-dsh-bots-channel-route': channelRoute,
}: SettingsSelectProps) {
  const normalizedOptions = useMemo<PrimitiveSettingsSelectOption[]>(
    () => options.map((opt) => {
      const resolvedId = opt.id ?? opt.value ?? '';
      return {
        id: resolvedId,
        label: opt.label || resolvedId,
        ...(opt.disabled !== undefined ? { disabled: opt.disabled } : {}),
      };
    }),
    [options],
  );
  const Primitive = resolvePrimitive<
    Omit<SettingsSelectProps, 'options' | 'fallbackClassName' | 'data-dsh-bots-channel-route'> & {
      options: readonly PrimitiveSettingsSelectOption[];
    }
  >('SettingsSelect');
  const mergedClassName = variant === 'inline'
    ? ['dsh-bots-select-inline', className ?? ''].filter(Boolean).join(' ')
    : className;
  if (Primitive) {
    const node = (
      <Primitive
        value={value}
        options={normalizedOptions}
        onChange={onChange}
        aria-label={ariaLabel}
        id={id}
        disabled={disabled}
        loading={loading}
        placeholder={placeholder}
        variant={variant}
        size={size}
        align={align}
        className={mergedClassName}
      />
    );
    return channelRoute ? (
      <span style={{ display: 'inline-flex', minWidth: 0, flex: '0 0 auto' }} data-dsh-bots-channel-route={channelRoute}>
        {node}
      </span>
    ) : node;
  }
  const selectClass = [
    fallbackClassName ?? className ?? (variant === 'block' ? 'dsh-bots-select' : 'dsh-bots-pselect'),
    variant === 'inline' ? 'dsh-bots-select-inline' : '',
  ].filter(Boolean).join(' ');
  return (
    <select
      id={id}
      className={selectClass}
      aria-label={ariaLabel}
      value={value}
      disabled={Boolean(disabled || loading)}
      {...(channelRoute ? { 'data-dsh-bots-channel-route': channelRoute } : undefined)}
      onChange={(e) => onChange(e.target.value)}
    >
      {placeholder !== undefined && value === '' && !normalizedOptions.some((opt) => opt.id === '') ? (
        <option value="" disabled>{placeholder}</option>
      ) : null}
      {normalizedOptions.map((opt) => (
        <option key={opt.id} value={opt.id} disabled={opt.disabled}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export interface SettingsGroupProps {
  title?: ReactNode;
  action?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SettingsGroup({ title, action, description, children, className }: SettingsGroupProps) {
  const Primitive = resolvePrimitive<SettingsGroupProps>('SettingsGroup');
  if (Primitive) {
    return (
      <Primitive title={title} action={action} description={description} className={className}>
        {children}
      </Primitive>
    );
  }
  return (
    <section className={className ? `dsh-bots-ui-group ${className}` : 'dsh-bots-ui-group'}>
      {(title !== undefined || action !== undefined) && (
        <div className="dsh-bots-ui-group-header">
          {title !== undefined ? <div className="dsh-bots-ui-group-title">{title}</div> : <span />}
          {action !== undefined && <div className="dsh-bots-ui-group-action">{action}</div>}
        </div>
      )}
      <div className="dsh-bots-ui-card">{children}</div>
      {description !== undefined && <p className="dsh-bots-ui-group-desc">{description}</p>}
    </section>
  );
}

export interface SettingsRowProps {
  title: ReactNode;
  badge?: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  alignTop?: boolean;
  className?: string;
}

export function SettingsRow({
  title,
  badge,
  description,
  control,
  children,
  alignTop = false,
  className,
}: SettingsRowProps) {
  const Primitive = resolvePrimitive<SettingsRowProps>('SettingsRow');
  if (Primitive) {
    return (
      <Primitive
        title={title}
        badge={badge}
        description={description}
        control={control}
        alignTop={alignTop}
        className={className}
      >
        {children}
      </Primitive>
    );
  }
  const rowCls = ['dsh-bots-ui-row', alignTop ? 'dsh-bots-ui-row-top' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <div className={rowCls}>
      <div className="dsh-bots-ui-row-main">
        <div className="dsh-bots-ui-row-text">
          <div className="dsh-bots-ui-row-title-line">
            <span className="dsh-bots-ui-row-title">{title}</span>
            {badge !== undefined && badge !== null && <span className="dsh-bots-ui-row-badge">{badge}</span>}
          </div>
          {description !== undefined && description !== null && (
            <div className="dsh-bots-ui-row-desc">{description}</div>
          )}
        </div>
        {control !== undefined && control !== null && <div className="dsh-bots-ui-row-control">{control}</div>}
      </div>
      {children !== undefined && children !== null && <div className="dsh-bots-ui-row-extra">{children}</div>}
    </div>
  );
}

export interface SettingsDirtyBarProps {
  dirty?: boolean;
  visible?: boolean;
  message?: ReactNode;
  discardLabel?: string;
  saveLabel?: string;
  onDiscard?: () => void;
  onSave: () => void;
  busy?: boolean;
  disabled?: boolean;
  saveDisabled?: boolean;
  className?: string;
}

export function SettingsDirtyBar(props: SettingsDirtyBarProps) {
  const Primitive = resolvePrimitive<SettingsDirtyBarProps>('SettingsDirtyBar');
  if (Primitive) {
    return <Primitive {...props} />;
  }
  const shown = props.visible ?? props.dirty ?? false;
  if (!shown) return null;
  const saveLabel = props.saveLabel ?? '保存更改';
  const discardLabel = props.discardLabel ?? '放弃';
  const message = props.message ?? '有未保存的更改';
  return (
    <div
      className={props.className ? `dsh-bots-ui-dirty-bar ${props.className}` : 'dsh-bots-ui-dirty-bar'}
      role="region"
      aria-label={typeof message === 'string' ? message : saveLabel}
    >
      <div className="dsh-bots-ui-dirty-bar-status">
        <span className="dsh-bots-ui-dirty-bar-dot" aria-hidden="true" />
        <span className="dsh-bots-ui-dirty-bar-msg">{message}</span>
      </div>
      <div className="dsh-bots-ui-dirty-bar-actions">
        {props.onDiscard && (
          <button
            type="button"
            className="dsh-bots-pbtn dsh-bots-pbtn-xs"
            disabled={Boolean(props.disabled || props.busy)}
            onClick={props.onDiscard}
          >
            {discardLabel}
          </button>
        )}
        <button
          type="button"
          className="dsh-bots-pbtn dsh-bots-pbtn-xs dsh-bots-pbtn-primary"
          disabled={Boolean(props.disabled || props.saveDisabled || props.busy)}
          onClick={props.onSave}
        >
          {saveLabel}
        </button>
      </div>
    </div>
  );
}

export type InputProps = {
  variant?: 'default' | 'form';
  icon?: ReactNode;
  className?: string;
  fallbackClassName?: string;
} & InputHTMLAttributes<HTMLInputElement>;

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { variant = 'default', icon, className, fallbackClassName, ...rest },
  ref,
) {
  const Primitive = resolveForwardRefPrimitive<HTMLInputElement, Omit<InputProps, 'fallbackClassName'>>('Input');
  if (Primitive) {
    return <Primitive ref={ref} variant={variant} icon={icon} className={className} {...rest} />;
  }
  const cls = fallbackClassName ?? className ?? (variant === 'form' ? 'dsh-bots-input' : 'dsh-bots-pinput');
  return <input ref={ref} className={cls} {...rest} />;
});

export type SettingsTextareaProps = {
  mono?: boolean;
  className?: string;
} & TextareaHTMLAttributes<HTMLTextAreaElement>;

export const SettingsTextarea = forwardRef<HTMLTextAreaElement, SettingsTextareaProps>(
  function SettingsTextarea({ mono, className, ...rest }, ref) {
    const Primitive = resolveForwardRefPrimitive<HTMLTextAreaElement, SettingsTextareaProps>('SettingsTextarea');
    if (Primitive) {
      return <Primitive ref={ref} mono={mono} className={className} {...rest} />;
    }
    const cls = ['dsh-bots-ptextarea', mono ? 'dsh-bots-ptextarea-mono' : '', className ?? ''].filter(Boolean).join(' ');
    return <textarea ref={ref} className={cls} {...rest} />;
  },
);

export type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'toolbar';

export type ButtonProps = {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  shape?: 'rounded' | 'pill';
  icon?: ReactNode;
  className?: string;
  fallbackClassName?: string;
  loading?: boolean;
  feedback?: string;
} & ButtonHTMLAttributes<HTMLButtonElement>;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'ghost', size = 'md', shape, icon, className, fallbackClassName, loading, feedback, disabled, children, type = 'button', ...rest },
  ref,
) {
  const Primitive = resolveForwardRefPrimitive<HTMLButtonElement, Omit<ButtonProps, 'fallbackClassName'>>('Button');
  if (Primitive) {
    return (
      <Primitive
        ref={ref}
        type={type}
        variant={variant}
        size={size}
        shape={shape}
        icon={icon}
        className={className}
        loading={loading}
        feedback={feedback}
        disabled={disabled}
        {...rest}
      >
        {children}
      </Primitive>
    );
  }
  const baseCls = fallbackClassName
    ?? [
      size === 'sm' ? 'dsh-bots-pbtn dsh-bots-pbtn-xs' : 'dsh-bots-btn',
      variant === 'primary' ? (size === 'sm' ? 'dsh-bots-pbtn-primary' : '') : '',
      className ?? '',
    ].filter(Boolean).join(' ');
  return (
    <button
      ref={ref}
      type={type}
      className={baseCls}
      data-variant={variant === 'primary' ? 'primary' : undefined}
      disabled={Boolean(disabled || loading)}
      {...rest}
    >
      {icon}
      {feedback ?? children}
    </button>
  );
});

export interface ToastPrimitiveProps {
  text: string;
  icon?: ReactNode;
  tone?: 'success' | 'error' | 'warning';
  anchor?: HTMLElement | null;
  holdMs?: number | null;
  actions?: readonly { label: string; prefix?: string; disabled?: boolean; onClick: () => void }[];
  onDone: () => void;
}

export function resolveUiToast(): ComponentType<ToastPrimitiveProps> | null {
  return resolvePrimitive<ToastPrimitiveProps>('Toast');
}
