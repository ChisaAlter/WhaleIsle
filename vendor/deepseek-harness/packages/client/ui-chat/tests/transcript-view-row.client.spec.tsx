// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { allowAllAccess, bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { TranscriptViewRow, type TranscriptViewRowProps } from '../src/client/settings/TranscriptViewRow.tsx'
import { PerformanceUsageRow } from '../src/client/settings/PerformanceUsageRow.tsx'
import type { LinkOpening, PerformanceUsageMode, TranscriptViewMode } from '../src/chat-settings.ts'
import { LinkOpeningRow } from '../src/client/settings/LinkOpeningRow.tsx'
import { en, zh } from '../src/client/locale.ts'
import type { CollapseTiming, FoldedReplies } from '../src/client/presentation-policy.ts'

afterEach(cleanup)

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, phase: 'ready', projectionsBySession: {},
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

function noPendingInteraction() {
  return bindSnapshotSelector(createSnapshotStore<SessionStatusSnapshot>(new Map()))
}

// The resource hook the resources plugin merges into GlobalStandardProps; this row reads no address.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']

function mount(mode: TranscriptViewMode = 'standard', dictionary: typeof en | typeof zh = en) {
  const source = createSnapshotStore<TranscriptViewMode>(mode)
  const collapseTiming = createSnapshotStore<CollapseTiming>('completion')
  const foldedReplies = createSnapshotStore<FoldedReplies>('all')
  const setTranscriptView = vi.fn((next: TranscriptViewMode) => { source.set(next) })
  const setCollapseTiming = vi.fn((next: CollapseTiming) => { collapseTiming.set(next) })
  const setFoldedReplies = vi.fn((next: FoldedReplies) => { foldedReplies.set(next) })
  const props: TranscriptViewRowProps = {
    usePanelInfo: selector => selector({ activePanelId: null }),
    useSessions: emptySessions(),
    useSessionStatus: noPendingInteraction(),
    useWorkspaces: emptyWorkspaces(),
    useSessionRetainInfo: () => undefined,
    useResource,
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    useTranscriptView: bindSnapshotSelector(source),
    useCollapseTiming: bindSnapshotSelector(collapseTiming),
    useFoldedReplies: bindSnapshotSelector(foldedReplies),
    setTranscriptView,
    setCollapseTiming,
    setFoldedReplies,
    t: makeTranslate(dictionary),
  }
  render(<TranscriptViewRow {...props} />)
  return { setTranscriptView, setCollapseTiming, setFoldedReplies, collapseTiming, foldedReplies, props }
}

const selectedText = (trigger: HTMLElement) =>
  trigger.querySelector('[data-dsh-motion-part="current"]')?.textContent ?? trigger.textContent

describe('TranscriptViewRow', () => {
  it('explains the preference and shows Standard by default', () => {
    mount()
    expect(screen.getByText('Work details')).toBeDefined()
    expect(screen.getByText('Choose how much detail to show for tool calls')).toBeDefined()
    const trigger = screen.getByRole('button', { name: 'Work details' })
    expect(selectedText(trigger)).toBe('Standard')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it.each([
    [en, 'Work details', 'When to Collapse Work Details',
      'Choose when to automatically collapse work details', 'On completion', 'On next message'],
    [zh, '工作步骤展示', '工作步骤收起时机', '选择何时自动收起工作步骤', '回答结束后', '下次有新消息时'],
  ] as const)('selects either collapse timing independently with localized labels (%s)', (dictionary, detailTitle, title, description, completion, nextInput) => {
    const b = mount('standard', dictionary)
    const titleElement = screen.getByText(title)
    expect(screen.getByText(detailTitle).compareDocumentPosition(titleElement) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(screen.getByText(description)).toBeDefined()
    expect(screen.getAllByRole('button')).toHaveLength(3)
    const trigger = screen.getByRole('button', { name: title })
    expect(selectedText(trigger)).toBe(completion)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([completion, nextInput])
    fireEvent.click(screen.getByRole('menuitem', { name: nextInput }))
    expect(b.setCollapseTiming).toHaveBeenLastCalledWith('next-input')
    expect(b.collapseTiming.getSnapshot()).toBe('next-input')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(selectedText(screen.getByRole('button', { name: title }))).toBe(nextInput)
    fireEvent.click(screen.getByRole('button', { name: title }))
    fireEvent.click(screen.getByRole('menuitem', { name: completion }))
    expect(b.setCollapseTiming).toHaveBeenLastCalledWith('completion')
    const updatedTrigger = screen.getByRole('button', { name: title })
    expect(selectedText(updatedTrigger)).toBe(completion)
    expect(updatedTrigger.getAttribute('aria-expanded')).toBe('false')
    expect(b.setTranscriptView).not.toHaveBeenCalled()
  })

  it.each([
    [en, 'Replies After Collapse', 'Choose which assistant replies stay visible when work details collapse', 'All replies', 'Final answer only'],
    [zh, '收起后显示的回复', '工作步骤收起后，保留哪些助手回复', '全部回复', '仅最终回答'],
  ] as const)('selects which replies stay visible below collapse timing (%s)', (dictionary, title, description, all, final) => {
    const b = mount('standard', dictionary)
    const timingTitle = dictionary === en ? 'When to Collapse Work Details' : '工作步骤收起时机'
    expect(screen.getByText(timingTitle).compareDocumentPosition(screen.getByText(title)) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(screen.getByText(description)).toBeDefined()
    const trigger = screen.getByRole('button', { name: title })
    expect(selectedText(trigger)).toBe(all)
    fireEvent.click(trigger)
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([all, final])
    fireEvent.click(screen.getByRole('menuitem', { name: final }))
    expect(b.setFoldedReplies).toHaveBeenLastCalledWith('final')
    expect(b.foldedReplies.getSnapshot()).toBe('final')
    expect(selectedText(screen.getByRole('button', { name: title }))).toBe(final)
    fireEvent.click(screen.getByRole('button', { name: title }))
    fireEvent.click(screen.getByRole('menuitem', { name: all }))
    expect(b.setFoldedReplies).toHaveBeenLastCalledWith('all')
    expect(b.setCollapseTiming).not.toHaveBeenCalled()
    expect(b.setTranscriptView).not.toHaveBeenCalled()
  })

  it('omits the folded-reply choice while Verbose never folds a Turn', () => {
    const b = mount('verbose')
    expect(screen.queryByText('Replies After Collapse')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(2)
    const trigger = screen.getByRole('button', { name: 'Work details' })
    expect(selectedText(trigger)).toBe('Verbose')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Standard' }))
    expect(b.setTranscriptView).toHaveBeenLastCalledWith('standard')
    expect(screen.getByText('Replies After Collapse')).toBeDefined()
  })

  it('follows timing changes and closes its menu without changing either preference', () => {
    const b = mount()
    act(() => { b.collapseTiming.set('next-input') })
    const trigger = screen.getByRole('button', { name: 'When to Collapse Work Details' })
    expect(selectedText(trigger)).toBe('On next message')
    fireEvent.click(trigger)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(b.setCollapseTiming).not.toHaveBeenCalled()
    expect(b.setTranscriptView).not.toHaveBeenCalled()
  })

  it('returns focus before publishing a timing change', async () => {
    const b = mount()
    const trigger = screen.getByRole('button', { name: 'When to Collapse Work Details' })
    fireEvent.click(trigger)
    const item = screen.getByRole('menuitem', { name: 'On next message' })
    item.focus()
    const focus = vi.spyOn(trigger, 'focus')
    const publish = b.setCollapseTiming.getMockImplementation()!
    let focusedAtPublication = false
    b.setCollapseTiming.mockImplementation((timing) => {
      focusedAtPublication = document.activeElement === trigger
      publish(timing)
    })
    try {
      await act(async () => { fireEvent.click(item) })
      expect(focusedAtPublication).toBe(true)
      expect(document.activeElement).toBe(trigger)
      expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      focus.mockRestore()
    }
  })

  it.each([
    ['compact', 'Compact'],
    ['detailed', 'Detailed'],
    ['verbose', 'Verbose'],
  ] as const)('selects %s and follows the mirrored value', (mode, label) => {
    const b = mount()
    const trigger = screen.getByRole('button', { name: 'Work details' })
    expect(selectedText(trigger)).toBe('Standard')
    fireEvent.click(trigger)
    expect(screen.queryByRole('menuitem', { name: 'Normal' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Expanded' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: label }))
    expect(b.setTranscriptView).toHaveBeenCalledWith(mode)
    expect(selectedText(trigger)).toBe(label)
    fireEvent.click(trigger)
    expect(screen.getByRole('menuitem', { name: 'Compact' })).toBeDefined()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menuitem', { name: 'Compact' })).toBeNull()
  })

  it('shows all four work-detail values in Chinese', () => {
    const b = mount('compact', zh)
    expect(screen.getByText('工作步骤展示')).toBeDefined()
    expect(screen.getByText('选择希望看到多少工具调用细节')).toBeDefined()
    const trigger = screen.getByRole('button', { name: '工作步骤展示' })
    expect(selectedText(trigger)).toBe('简洁')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '标准' }))
    expect(b.setTranscriptView).toHaveBeenLastCalledWith('standard')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '详细' }))
    expect(b.setTranscriptView).toHaveBeenLastCalledWith('detailed')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '完全展开' }))
    expect(b.setTranscriptView).toHaveBeenLastCalledWith('verbose')
    expect(selectedText(trigger)).toBe('完全展开')
  })

  it('returns focus before publishing a mode change without refocusing after the menu closes', async () => {
    const b = mount()
    const trigger = screen.getByRole('button', { name: 'Work details' })
    fireEvent.click(trigger)
    const item = screen.getByRole('menuitem', { name: 'Detailed' })
    item.focus()
    const focus = vi.spyOn(trigger, 'focus')
    const publish = b.setTranscriptView.getMockImplementation()!
    let focusedAtPublication = false
    b.setTranscriptView.mockImplementation((mode) => {
      focusedAtPublication = document.activeElement === trigger
      publish(mode)
    })
    try {
      await act(async () => { fireEvent.click(item) })
      expect(focusedAtPublication).toBe(true)
      expect(document.activeElement).toBe(trigger)
      expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      focus.mockRestore()
    }
  })
})


describe('LinkOpeningRow', () => {
  it('follows browser availability without clearing the saved destination', () => {
    const b = mount()
    const browserAvailable = createSnapshotStore(false)
    const source = createSnapshotStore<LinkOpening>('new-tab')
    render(<LinkOpeningRow
      {...b.props}
      useLinkOpening={bindSnapshotSelector(source)}
      useBrowserAvailable={bindSnapshotSelector(browserAvailable)}
      setLinkOpening={vi.fn()}
    />)
    expect(screen.queryByText('Open chat links in')).toBeNull()
    act(() => { browserAvailable.set(true) })
    expect(selectedText(screen.getByRole('button', { name: 'Open chat links in' }))).toBe('Default Browser')
    act(() => { browserAvailable.set(false) })
    expect(screen.queryByText('Open chat links in')).toBeNull()
    expect(source.getSnapshot()).toBe('new-tab')
  })

  it.each([
    [en, 'Open chat links in', 'Choose where to open web links', 'In-App Sidebar', 'Default Browser'],
    [zh, '网页链接默认打开方式', '对话中网页链接的打开位置', '应用内侧边栏', '默认浏览器'],
  ] as const)('selects either destination using localized labels (%s)', (dictionary, title, description, sidebar, newTab) => {
    const b = mount('compact', dictionary)
    const source = createSnapshotStore<LinkOpening>('sidebar')
    const setLinkOpening = vi.fn((destination: LinkOpening) => { source.set(destination) })
    render(<LinkOpeningRow
      {...b.props}
      useLinkOpening={bindSnapshotSelector(source)}
      useBrowserAvailable={bindSnapshotSelector(createSnapshotStore(true))}
      setLinkOpening={setLinkOpening}
    />)
    expect(screen.getByText(title)).toBeDefined()
    expect(screen.getByText(description)).toBeDefined()
    const trigger = screen.getByRole('button', { name: title })
    expect(selectedText(trigger)).toBe(sidebar)
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: newTab }))
    expect(setLinkOpening).toHaveBeenLastCalledWith('new-tab')
    expect(selectedText(trigger)).toBe(newTab)
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: sidebar }))
    expect(setLinkOpening).toHaveBeenLastCalledWith('sidebar')
    expect(selectedText(trigger)).toBe(sidebar)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(b.setTranscriptView).not.toHaveBeenCalled()
  })
})

describe('PerformanceUsageRow', () => {
  it('selects compact statistics independently of conversation display', () => {
    const b = mount()
    const source = createSnapshotStore<PerformanceUsageMode>('detailed')
    const setPerformanceUsage = vi.fn((mode: PerformanceUsageMode) => { source.set(mode) })
    render(<PerformanceUsageRow
      {...b.props}
      usePerformanceUsage={bindSnapshotSelector(source)}
      setPerformanceUsage={setPerformanceUsage}
    />)
    expect(screen.getByText('Performance & usage')).toBeDefined()
    const trigger = screen.getByRole('button', { name: 'Performance & usage' })
    expect(selectedText(trigger)).toBe('Detailed')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Compact' }))
    expect(setPerformanceUsage).toHaveBeenCalledWith('compact')
    expect(screen.getAllByRole('button', { name: 'Performance & usage' })).toHaveLength(1)
    expect(selectedText(trigger)).toBe('Compact')
    expect(b.setTranscriptView).not.toHaveBeenCalled()
  })
})
