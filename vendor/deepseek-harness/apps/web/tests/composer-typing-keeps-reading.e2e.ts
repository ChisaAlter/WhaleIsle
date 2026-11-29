// Desktop fork (composer editor): typing never scrolls a reader-scrolled
// transcript. The composer seat renders inside the conversation scroller but
// below its box, so Lexical's ancestor scroll-into-view used to pull the
// transcript down on every keystroke. The draft's own scrollport still keeps
// the caret visible once the draft outgrows it.
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const SCROLLER = '[data-conversation-scroll]'
const BODY = 'Event sourcing stores every change as an immutable event. '.repeat(30)

function transcriptTop(page: Page): Promise<number> {
  return page.evaluate(selector => Math.round(document.querySelector(selector)!.scrollTop), SCROLLER)
}

describe('desktop fork: typing keeps the reader position', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.setViewportSize({ width: 1400, height: 900 })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const agent = scaffold.ctx.agents.list()[0]
    if (agent === undefined) throw new Error('workspace did not create an Agent')
    for (let turn = 1; turn <= 12; turn++) {
      agent.session.append('turn/start', { turn })
      agent.session.append('user/message', createUserMessage({
        content: [{ type: 'text', text: `Question ${turn}` }], source: { kind: 'user' },
      }), { surfaceOp: 'append' })
      agent.session.append('step/start', { turn, step: 1 })
      agent.session.append('assistant/message', {
        stream: [], turn, step: 1,
        message: createMessage({
          role: 'assistant', content: [{ type: 'text', text: `Answer ${turn}. ${BODY}` }],
          source: { kind: 'model', provider: 'fixture', model: 'fixture' },
        }),
      }, { surfaceOp: 'append' })
      agent.session.append('step/end', { turn, step: 1 })
      agent.session.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
    await scaffold.ctx.sessions.flush(agent.session)
    await page.getByText('Answer 12.').waitFor({ timeout: 30_000 })
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('keeps the input card at the same bottom gap when scrolling collapses it', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-collapsed-composer-bottom-gap'))
    const host = page.locator('[data-conversation-scroll]')
    const card = host.locator('[data-composer-card]')
    const collapsedCard = host.locator('[data-composer-card][data-composer-collapsed]')
    const dock = host.locator('[data-composer-dock]')
    const measure = () => card.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map(animation => animation.finished))
      const seat = element.closest('[data-composer-seat]')!
      const box = element.getBoundingClientRect()
      return { gap: seat.getBoundingClientRect().bottom - box.bottom, height: box.height }
    })

    await host.evaluate(element => { element.scrollTop = element.scrollHeight })
    await collapsedCard.waitFor({ state: 'detached' })
    await dock.waitFor({ state: 'visible' })
    const expanded = await measure()

    await page.mouse.move(700, 300)
    await page.mouse.wheel(0, -650)
    await collapsedCard.waitFor({ state: 'visible' })
    await dock.waitFor({ state: 'hidden' })
    const collapsed = await measure()
    expect(collapsed.height).toBeLessThan(expanded.height)
    expect(collapsed.gap).toBeCloseTo(expanded.gap, 1)

    await page.getByRole('button', { name: 'Back to bottom', exact: true }).click()
    await collapsedCard.waitFor({ state: 'detached' })
    await dock.waitFor({ state: 'visible' })
    expect((await measure()).gap).toBeCloseTo(expanded.gap, 1)
    expect(tripwire.pageErrors).toEqual([])
  }, 60_000)

  it('types, grows, and overflows the draft without moving the transcript', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-fork-composer-typing-reading'))
    await page.mouse.move(700, 300)
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, -400)
      await page.waitForTimeout(50)
    }
    // Let wheel momentum settle before taking the reader position.
    let reading = -1
    await expect.poll(async () => {
      const top = await transcriptTop(page)
      const settled = top === reading
      reading = top
      return settled
    }, { timeout: 5_000, interval: 300 }).toBe(true)
    const max = await page.evaluate((selector) => {
      const el = document.querySelector(selector)!
      return el.scrollHeight - el.clientHeight
    }, SCROLLER)
    expect(reading).toBeLessThan(max - 500)

    await page.locator('[data-composer-input]').first().click()
    await page.keyboard.type('hello')
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'one typed line').toBe(reading)

    await page.keyboard.press('Backspace')
    await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toBe('hell')
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'Backspace in one line').toBe(reading)

    for (let offset = 0; offset < 4; offset++) await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(300)
    await page.keyboard.press('Delete')
    await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toBe('ell')
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'Delete in one line').toBe(reading)
    for (let offset = 0; offset < 3; offset++) await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(300)

    for (let line = 0; line < 3; line++) {
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type(`line ${line}`)
    }
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'draft grew to four lines').toBe(reading)

    for (let line = 0; line < 30; line++) {
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type(`overflow ${line}`)
    }
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'draft outgrew its scrollport').toBe(reading)
    const caret = await page.evaluate(() => {
      const scrollport = document.querySelector('[data-input-scroll]')!
      const box = scrollport.getBoundingClientRect()
      const range = getSelection()!.getRangeAt(0).getBoundingClientRect()
      return { inside: range.top >= box.top - 1 && range.bottom <= box.bottom + 1, scrolled: scrollport.scrollTop > 0 }
    })
    expect(caret, 'caret stays visible in the draft scrollport').toEqual({ inside: true, scrolled: true })

    await page.keyboard.press('Backspace')
    await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toBe([
      'ell', 'line 0', 'line 1', 'line 2',
      ...Array.from({ length: 29 }, (_, line) => `overflow ${line}`), 'overflow 2',
    ].join('\n'))
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'Backspace inside an overflowing draft').toBe(reading)

    await page.keyboard.press('Home')
    await page.waitForTimeout(300)
    await page.keyboard.press('Backspace')
    await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toBe([
      'ell', 'line 0', 'line 1', 'line 2',
      ...Array.from({ length: 28 }, (_, line) => `overflow ${line}`), 'overflow 28overflow 2',
    ].join('\n'))
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'Backspace removed a line break').toBe(reading)

    const heightBefore = await page.locator('[data-input-scroll]').first().evaluate(el => el.clientHeight)
    await page.locator('[data-composer-input]').first().evaluate((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const text = walker.nextNode()!
      let tail = text
      for (let next = walker.nextNode(); next !== null; next = walker.nextNode()) tail = next
      getSelection()!.setBaseAndExtent(text, 3, tail, tail.textContent!.length)
    })
    await page.waitForTimeout(300)
    await page.keyboard.press('Backspace')
    await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toBe('ell')
    await page.waitForTimeout(300)
    expect(await page.locator('[data-input-scroll]').first().evaluate(el => el.clientHeight)).toBeLessThan(heightBefore)
    expect(await transcriptTop(page), 'deleting lines shrank the draft below its cap').toBe(reading)

    // Keys that change neither the text nor the caret still commit an editor
    // update: an emptied draft must not scroll the transcript on each press.
    for (let index = 0; index < 3; index++) await page.keyboard.press('Backspace')
    await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toMatch(/^\n?$/)
    for (const key of ['Backspace', 'Backspace', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'Backspace']) await page.keyboard.press(key)
    await page.waitForTimeout(300)
    expect(await transcriptTop(page), 'keys in an empty draft').toBe(reading)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
