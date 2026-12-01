import { afterEach, describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { createWhichKeyPanel } from "../../src/vim/which-key"
import { createFixture } from "../helpers/fixture"

let fixture: Awaited<ReturnType<typeof createFixture>> | undefined
afterEach(() => {
  fixture?.dispose()
  fixture = undefined
})

const theme = {
  surface: RGBA.fromHex("#131313"),
  border: RGBA.fromHex("#484848"),
  text: RGBA.fromHex("#eeeeee"),
  muted: RGBA.fromHex("#808080"),
  accent: RGBA.fromHex("#7699fe"),
  selected: {
    background: RGBA.fromHex("#264f78"),
    foreground: RGBA.fromHex("#ffffff"),
  },
}

const keymaps = {
  normal: {
    "<C-g>n": ["insert", "text:first", "submit"],
    "<C-g>go": ["insert", "text:second", "submit"],
  },
}

function createPanel() {
  if (!fixture) throw new Error("fixture is not set")
  return createWhichKeyPanel({
    config: fixture.config,
    enabled: () => true,
    renderer: fixture.renderer,
    theme,
    pending: () => fixture?.adapter.pendingKeybind(),
    commandTitle: () => undefined,
  })
}

function rowBackground(text: string) {
  if (!fixture) throw new Error("fixture is not set")
  const spans = fixture.captureSpans().lines.flatMap((line) => line.spans)
  return spans.find((span) => span.text.includes(text))?.bg
}

function rowSpans(text: string) {
  if (!fixture) throw new Error("fixture is not set")
  const line = fixture.captureSpans().lines.find((line) =>
    line.spans
      .map((span) => span.text)
      .join("")
      .includes(text),
  )
  if (!line) throw new Error(`row ${text} is not drawn`)
  return line.spans
}

describe("which-key popup", () => {
  test("shows candidates for a pending prefix and hides after a match", async () => {
    fixture = await createFixture("", { defaultMode: "normal", keymaps, whichKey: { enabled: true } })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    const frame = fixture.captureCharFrame()
    expect(frame).toContain("first")
    expect(frame).toContain("second")
    // The prefix and the key hints share the last row, like the host popup's surface.
    expect(frame).toContain("<C-g> · ↑↓/<C-n>/<C-p> 选择 · Enter 执行 · Esc 取消")
    // A blank row separates the candidates from the key hints.
    const rows = frame.split("\n")
    const hintRow = rows.findIndex((row) => row.includes("Enter 执行"))
    expect(hintRow).toBeGreaterThan(0)
    expect(rows[hintRow - 1].replaceAll("┃", "").trim()).toBe("")
    expect(panel.visible()).toBe(true)

    await fixture.keys("n")
    await fixture.renderOnce()
    expect(fixture.captureCharFrame()).not.toContain("Enter 执行")
    expect(panel.visible()).toBe(false)
    expect(fixture.input.plainText).toBe("first")
    expect(fixture.submissions).toBe(1)

    panel.dispose()
  })

  test("owns arrows and Enter only while visible", async () => {
    fixture = await createFixture("", { defaultMode: "normal", keymaps, whichKey: { enabled: true } })
    const panel = createPanel()

    expect(panel.owns("<Down>", false)).toBeUndefined()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    expect(panel.owns("<Up>", false)).toBe("up")
    expect(panel.owns("<Down>", false)).toBe("down")
    expect(panel.owns("<C-p>", false)).toBe("up")
    expect(panel.owns("<C-n>", false)).toBe("down")
    expect(panel.owns("<CR>", false)).toBe("run")
    expect(panel.owns("<CR>", true)).toBeUndefined()
    expect(panel.owns("<C-n>", true)).toBeUndefined()
    expect(panel.owns("x", false)).toBeUndefined()

    panel.dispose()
  })

  test("matches the host completion popup style", async () => {
    fixture = await createFixture("", { defaultMode: "normal", keymaps, whichKey: { enabled: true } })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()

    // The highlighted row paints the whole interior and accents its left border.
    const selected = rowSpans("second")
    expect(selected[0]?.text).toBe("┃")
    expect(selected[0]?.fg?.equals(theme.accent)).toBe(true)
    expect(selected[selected.length - 1]?.fg?.equals(theme.border)).toBe(true)
    const content = selected[1]
    expect(content?.text.startsWith(" ")).toBe(true)
    expect(content?.text.startsWith("  ")).toBe(false)
    expect(content?.bg?.equals(theme.selected.background)).toBe(true)

    // Other rows keep the base border.
    const other = rowSpans("first")
    expect(other[0]?.fg?.equals(theme.border)).toBe(true)

    // Key hints use bright keys and muted actions, like the host footer.
    const hint = rowSpans("<C-g> ·")
    expect(hint.find((span) => span.text.includes("<C-g>"))?.fg?.equals(theme.text)).toBe(true)
    expect(hint.find((span) => span.text.includes("选择"))?.fg?.equals(theme.muted)).toBe(true)

    panel.dispose()
  })

  test("moves the highlight alphabetically with clamps and runs the selection", async () => {
    fixture = await createFixture("", { defaultMode: "normal", keymaps, whichKey: { enabled: true } })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    // Sorted: "go" (second) before "n" (first).
    expect(rowBackground("second")?.equals(theme.selected.background)).toBe(true)
    expect(rowBackground("first")?.equals(theme.surface)).toBe(true)
    expect(panel.selection()?.sequence).toBe("<C-g>go")

    expect(panel.move(-1)).toBe(false)
    expect(panel.move(1)).toBe(true)
    await fixture.renderOnce()
    expect(rowBackground("first")?.equals(theme.selected.background)).toBe(true)
    expect(rowBackground("second")?.equals(theme.surface)).toBe(true)

    expect(panel.move(1)).toBe(false)
    await fixture.renderOnce()
    expect(rowBackground("first")?.equals(theme.selected.background)).toBe(true)

    const target = panel.selection()
    expect(target?.sequence).toBe("<C-g>n")
    expect(fixture.execute(target!.sequence)).toBe(true)
    await fixture.renderOnce()
    expect(fixture.input.plainText).toBe("first")
    expect(fixture.submissions).toBe(1)
    expect(fixture.captureCharFrame()).not.toContain("Enter 执行")

    panel.dispose()
  })

  test("runs the alphabetically first candidate on Enter without moving", async () => {
    fixture = await createFixture("", { defaultMode: "normal", keymaps, whichKey: { enabled: true } })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    const target = panel.selection()
    expect(target?.sequence).toBe("<C-g>go")
    expect(fixture.execute(target!.sequence)).toBe(true)
    await fixture.renderOnce()

    expect(fixture.input.plainText).toBe("second")
    expect(fixture.submissions).toBe(1)

    panel.dispose()
  })

  test("scrolls the list to keep the selection visible", async () => {
    const many: Record<string, readonly string[]> = {}
    for (let index = 0; index < 14; index++) {
      many[`<C-g>k${index.toString(36)}`] = ["insert", `text:m${index}`, "submit"]
    }
    fixture = await createFixture("", { defaultMode: "normal", keymaps: { normal: many }, whichKey: { enabled: true } })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    const initial = fixture.captureCharFrame()
    const initialLines = initial.split("\n")
    // 14 candidates in 10 visible rows: later rows are below the window.
    expect(initial).toContain("m9")
    expect(initialLines.some((line) => line.startsWith("┃ ka"))).toBe(false)
    expect(initial).not.toContain("m13")
    expect(initialLines.some((line) => line.startsWith("┃ ↑ "))).toBe(false)
    expect(initialLines.some((line) => line.startsWith("┃ ↓ "))).toBe(false)

    for (let index = 0; index < 20; index++) panel.move(1)
    expect(panel.selection()?.sequence).toBe("<C-g>kd")
    await fixture.renderOnce()
    const scrolled = fixture.captureCharFrame()
    const lines = scrolled.split("\n")
    // Scrolled to the end: the window moved and still draws no scroll rows.
    expect(lines.some((line) => line.startsWith("┃ k4"))).toBe(true)
    expect(lines.some((line) => line.startsWith("┃ k3"))).toBe(false)
    expect(lines.some((line) => line.startsWith("┃ kd"))).toBe(true)
    expect(lines.some((line) => line.startsWith("┃ ↑ "))).toBe(false)
    expect(lines.some((line) => line.startsWith("┃ ↓ "))).toBe(false)
    const lastVisible = lines.findIndex((line) => line.startsWith("┃ kd"))
    expect(lines[lastVisible + 1].replaceAll("┃", "").trim()).toBe("")
    expect(lines[lastVisible + 2]).toContain("Enter 执行")
    expect(rowBackground("m13")?.equals(theme.selected.background)).toBe(true)

    const target = panel.selection()
    expect(fixture.execute(target!.sequence)).toBe(true)
    await fixture.renderOnce()
    expect(fixture.input.plainText).toBe("m13")

    panel.dispose()
  })

  test("limits the visible rows with maxRows", async () => {
    const many: Record<string, readonly string[]> = {}
    for (let index = 0; index < 6; index++) {
      many[`<C-g>k${index.toString(36)}`] = ["insert", `text:m${index}`, "submit"]
    }
    fixture = await createFixture("", {
      defaultMode: "normal",
      keymaps: { normal: many },
      whichKey: { enabled: true, maxRows: 3 },
    })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    const initial = fixture.captureCharFrame()
    expect(initial).toContain("m2")
    expect(initial).not.toContain("m3")

    for (let index = 0; index < 10; index++) panel.move(1)
    expect(panel.selection()?.sequence).toBe("<C-g>k5")
    await fixture.renderOnce()
    const scrolled = fixture.captureCharFrame()
    expect(scrolled).toContain("m5")
    expect(scrolled).not.toContain("m2")
    expect(scrolled).not.toContain("┃ ↑ ")

    panel.dispose()
  })

  test("does not draw or own keys when the feature is disabled", async () => {
    fixture = await createFixture("", {
      defaultMode: "normal",
      keymaps: { normal: { "<C-g>n": ["insert", "text:go", "submit"] } },
    })
    const panel = createPanel()

    fixture.mockInput.pressKey("g", { ctrl: true })
    await fixture.renderOnce()
    expect(fixture.captureCharFrame()).not.toContain("Enter 执行")
    expect(panel.visible()).toBe(false)
    expect(panel.owns("<CR>", false)).toBeUndefined()

    panel.dispose()
  })
})
