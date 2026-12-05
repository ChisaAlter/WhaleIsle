/**
 * Shared non-layout-shifting `Toast` wrapper using `@deepseek-ai/dsh-client-ui-primitives`
 * Portal when available, with an accessible fallback for minimal unit-test mocks.
 */

import * as React from 'react';
import * as Primitives from '@deepseek-ai/dsh-client-ui-primitives';

const h = React.createElement;
const isComponentType = (comp) => typeof comp === 'function' || (typeof comp === 'object' && comp !== null && '$$typeof' in comp);

/**
 * Render `Toast` via ui-primitives Portal when available, falling back to status text in unit mocks.
 * @param {{ text: string, tone: 'error' | 'success' | 'warning', holdMs?: number, onDone?: () => void }} props
 */
export function SafeToast({ text, tone, holdMs = 4500, onDone }) {
  if (!text) return null;
  const Toast = Primitives.Toast;
  if (isComponentType(Toast)) {
    return h(Toast, { text, tone, holdMs, onDone });
  }
  return h(
    'div',
    {
      role: tone === 'error' ? 'alert' : 'status',
      className: tone === 'error' ? 'dshc-error' : 'dshc-ok',
      'data-toast-tone': tone,
      'data-cloud-toast': tone,
    },
    text,
  );
}
