// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfigField, type ConfigFieldProps } from '../src/ConfigField.tsx'

// jsdom has no matchMedia; a mouse can hover, nothing else is requested.
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: query === '(any-hover: hover)', media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  })
}

afterEach(cleanup)

it('shares controlled inputs and reset actions between generated and custom forms', () => {
  const props: ConfigFieldProps = {
    label: 'Timeout', value: '500', secret: false, choices: [], disabled: false,
    overridden: true, invalid: false,
    labels: { reset: 'Reset', inherited: 'Inherited', invalid: 'Invalid value' },
    onChange: vi.fn(), onReset: vi.fn(),
  }
  const view = render(<ConfigField {...props} />)
  fireEvent.change(screen.getByLabelText('Timeout'), { target: { value: '600' } })
  expect(props.onChange).toHaveBeenCalledWith('600')
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
  expect(props.onReset).toHaveBeenCalledOnce()
  view.rerender(<ConfigField {...props} choices={['500', '600']} invalid />)
  const invalidControl = screen.getByRole('button', { name: 'Timeout' })
  expect(invalidControl.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(invalidControl.getAttribute('aria-describedby')!)?.textContent).toBe('Invalid value')
  fireEvent.pointerEnter(invalidControl, { pointerType: 'mouse' })
  expect(screen.getByRole('tooltip').textContent).toBe('Invalid value')
  fireEvent.pointerLeave(invalidControl, { pointerType: 'mouse' })
  fireEvent.click(invalidControl)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Inherited' }))
  fireEvent.click(invalidControl)
  fireEvent.click(screen.getByRole('menuitem', { name: '600' }))
  expect(props.onReset).toHaveBeenCalledTimes(2)
  expect(props.onChange).toHaveBeenCalledTimes(2)
  expect(props.onChange).toHaveBeenLastCalledWith('600')
  view.rerender(<ConfigField {...props} secret overridden={false} />)
  expect(screen.getByLabelText('Timeout').getAttribute('type')).toBe('password')
  fireEvent.change(screen.getByLabelText('Timeout'), { target: { value: 'hidden' } })
  expect(props.onChange).toHaveBeenLastCalledWith('hidden')
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(<ConfigField {...props} secret disabled overridden={false} />)
  expect(screen.getByLabelText('Timeout').hasAttribute('disabled')).toBe(true)
})
