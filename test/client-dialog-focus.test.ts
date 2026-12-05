import { afterEach, describe, expect, it, vi } from 'vitest'
import { backdropMouseDown, focusableIn, trapKeyDown } from '../src/client/dialog-focus'

/** Minimal focusable element stand-in; only `focus` matters here. */
interface FakeControl {
  focused: boolean
  focus(): void
}

function controls(count: number): FakeControl[] {
  return Array.from(
    { length: count },
    (): FakeControl => ({
      focused: false,
      focus() {
        this.focused = true
        activeElement = this
      },
    }),
  )
}

let activeElement: unknown

function stubDocument(): void {
  vi.stubGlobal('document', {
    get activeElement() {
      return activeElement
    },
  })
}

function fakeDialog(items: readonly FakeControl[]): HTMLElement {
  return {
    querySelectorAll: () => items,
  } as unknown as HTMLElement
}

function keyEvent(key: string, shiftKey = false) {
  const preventDefault = vi.fn()
  return {
    event: { key, shiftKey, preventDefault } as unknown as Parameters<typeof trapKeyDown>[0],
    preventDefault,
  }
}

afterEach(() => {
  activeElement = undefined
  vi.unstubAllGlobals()
})

describe('dialog focus trap (R01.14)', () => {
  it('collects every focusable descendant of the dialog', () => {
    const items = controls(3)
    expect(focusableIn(fakeDialog(items))).toEqual(items)
  })

  it('wraps Tab from the last control back to the first', () => {
    stubDocument()
    const first = { focused: false, focus: vi.fn() }
    const last = { focused: false, focus: vi.fn() }
    activeElement = last
    const { event, preventDefault } = keyEvent('Tab')

    trapKeyDown(event, fakeDialog([first, last]), true, () => {})

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(first.focus).toHaveBeenCalledTimes(1)
  })

  it('wraps Shift+Tab from the first control back to the last', () => {
    stubDocument()
    const first = { focused: false, focus: vi.fn() }
    const last = { focused: false, focus: vi.fn() }
    activeElement = first
    const { event, preventDefault } = keyEvent('Tab', true)

    trapKeyDown(event, fakeDialog([first, last]), true, () => {})

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(last.focus).toHaveBeenCalledTimes(1)
  })

  it('leaves Tab alone in the middle of the dialog', () => {
    stubDocument()
    const middle: FakeControl = { focused: false, focus: vi.fn() }
    activeElement = middle
    const { event, preventDefault } = keyEvent('Tab')

    trapKeyDown(
      event,
      fakeDialog([{ focused: false, focus: vi.fn() }, middle, { focused: false, focus: vi.fn() }]),
      true,
      () => {},
    )

    expect(preventDefault).not.toHaveBeenCalled()
    expect(middle.focus).not.toHaveBeenCalled()
  })

  it('closes on Escape', () => {
    stubDocument()
    const close = vi.fn()
    const { event, preventDefault } = keyEvent('Escape')

    trapKeyDown(event, fakeDialog([]), true, close)

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('keeps Escape inert while an action is running', () => {
    stubDocument()
    const close = vi.fn()
    const { event } = keyEvent('Escape')

    trapKeyDown(event, fakeDialog([]), false, close)

    expect(close).not.toHaveBeenCalled()
  })
})

describe('failure backdrop (R01.14)', () => {
  function mouseEvent(target: object, currentTarget: object) {
    return { target, currentTarget } as unknown as Parameters<typeof backdropMouseDown>[0]
  }

  it('dismisses when the backdrop itself is pressed', () => {
    const close = vi.fn()
    const backdrop = {}

    backdropMouseDown(mouseEvent(backdrop, backdrop), true, close)

    expect(close).toHaveBeenCalledTimes(1)
  })

  it('ignores a press inside the dialog card', () => {
    const close = vi.fn()
    const backdrop = {}
    const card = {}

    backdropMouseDown(mouseEvent(card, backdrop), true, close)

    expect(close).not.toHaveBeenCalled()
  })

  it('ignores the backdrop while an action is running', () => {
    const close = vi.fn()
    const backdrop = {}

    backdropMouseDown(mouseEvent(backdrop, backdrop), false, close)

    expect(close).not.toHaveBeenCalled()
  })
})
