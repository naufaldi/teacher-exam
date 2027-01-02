import { Either, Schema } from "effect"
import { describe, expect, test } from "vitest"
import {
  checkClockDrawing,
  checkFigureAnswer,
  checkNumberLineDrawing,
  drawnClockTime,
  type FigureCheck,
  figureForAnswer,
  renderFigureSvg,
  type TopicDiagramKind
} from "../diagram.js"
import { type FigureSpec, FigureSpecSchema } from "../schemas/figures.js"

type Letter = "a" | "b" | "c" | "d"
type Choices = [string, string, string, string]

function mcq(figure: FigureSpec | null, correct: Letter, [a, b, c, d]: Choices) {
  return { _tag: "mcq_single" as const, figure, correct, options: { a, b, c, d } }
}

const match = (derived: string): FigureCheck => ({ _tag: "Match", derived })
const mismatch = (derived: string, keyedText: string): FigureCheck => ({ _tag: "Mismatch", derived, keyedText })

function numberLine(value: number, { max = 10, min = 0, step = 2 } = {}): FigureSpec {
  return { type: "number_line", min, max, step, marks: [{ value }], measure: { kind: "value", index: 0 } }
}
const fraction = (shaded: number, form?: "bar" | "circle"): FigureSpec => ({
  type: "fraction",
  denominator: 4,
  shaded,
  measure: "value",
  ...(form ? { form } : {})
})
const clock = (hour: number, minute: number): FigureSpec => ({ type: "clock", hour, minute, measure: "time" })
const barSum = (...values: Array<number>): FigureSpec => ({
  type: "bar_chart",
  bars: values.map((value, index) => ({ name: "ABC"[index]!, value })),
  measure: { kind: "sum" }
})
const circleArea: FigureSpec = { type: "circle", radius: 7, measure: { kind: "area" } }
const legacyCircle: FigureSpec = { type: "circle", radius: 7, label: "r = 7 cm" }
const reversedPlane = { type: "coordinate_plane", xMin: 5, xMax: 1, yMin: 0, yMax: 4 } as const

const labelsOf = (svg: string) => [...svg.matchAll(/<text x="(\d+)"[^>]*>([^<]*)<\/text>/g)]
const labelAt = (svg: string, x: number | string) => labelsOf(svg).find((label) => label[1] === String(x))?.[2]
const count = (svg: string, pattern: RegExp) => svg.match(pattern)?.length ?? 0

describe("FigureSpecSchema diagrams", () => {
  test.each([
    legacyCircle,
    { type: "square", side: 8, label: "s = 8 cm" },
    { type: "rectangle", width: 12, height: 5, label: "12 cm x 5 cm" },
    { type: "triangle", base: 10, height: 6, label: "a = 10 cm, t = 6 cm" },
    { type: "trapezoid", topBase: 6, bottomBase: 12, height: 4, label: "t = 4 cm" },
    { type: "coordinate_plane", xMin: -2, xMax: 4, yMin: -1, yMax: 5, points: [{ x: 1, y: 2, label: "A" }] }
  ])("decodes a stored $type", (figure) => {
    expect(Schema.decodeUnknownSync(FigureSpecSchema)(figure)).toEqual(figure)
  })

  test.each([
    ["overshaded fraction", fraction(5)],
    ["reversed number line", numberLine(4, { min: 10, max: 0 })],
    ["unsupported shape", { type: "pentagon", side: 5 }],
    ["rectangle without height", { type: "rectangle", width: 12 }]
  ])("rejects a %s", (_label, figure) => {
    expect(Either.isLeft(Schema.decodeUnknownEither(FigureSpecSchema)(figure))).toBe(true)
  })
})

describe("renderFigureSvg", () => {
  test.each<[string, FigureSpec, Array<string>, Array<string>]>([
    ["small circle", { type: "circle", radius: 3 }, ["<circle cx=\"126\" cy=\"76\" r=\"24\""], []],
    ["large circle", { type: "circle", radius: 7 }, ["<circle cx=\"126\" cy=\"76\" r=\"56\""], []],
    ["wide rectangle", { type: "rectangle", width: 12, height: 5 }, ["width=\"96\" height=\"40\""], []],
    ["tall rectangle", { type: "rectangle", width: 5, height: 12 }, ["width=\"40\" height=\"96\""], []],
    ["triangle", { type: "triangle", base: 10, height: 6 }, ["points=\"126,52 86,100 166,100\""], []],
    [
      "coordinate point",
      { type: "coordinate_plane", xMin: -2, xMax: 4, yMin: -1, yMax: 5, points: [{ x: 1, y: 2, label: "A" }] },
      ["<circle cx=\"126\" cy=\"76\" r=\"4\""],
      []
    ],
    ["reversed axis", { ...reversedPlane, points: [{ x: 2, y: 2 }] }, ["data-figure-error=\"1\""], ["<circle"]],
    ["number line mark", numberLine(5), ["<circle cx=\"126\" cy=\"96\" r=\"5\""], []],
    [
      "clock at 3:00",
      clock(3, 0),
      ["<line x1=\"126\" y1=\"76\" x2=\"152\" y2=\"76\"", "<line x1=\"126\" y1=\"76\" x2=\"126\" y2=\"36\""],
      ["3:00"]
    ],
    ["bar heights", barSum(2, 5, 3), ["height=\"48\"", "height=\"120\"", "height=\"72\""], []],
    ["escaped label", { ...circleArea, label: "r < 7 & cm" }, ["r &lt; 7 &amp; cm"], ["r < 7 & cm"]],
    ["label with a foreign number", { ...circleArea, label: "luas 154" }, ["r = 7"], ["154", "49"]]
  ])("draws %s", (_label, figure, present, absent) => {
    const svg = renderFigureSvg(figure)
    for (const part of present) expect(svg).toContain(part)
    for (const part of absent) expect(svg).not.toContain(part)
  })

  test("labels a mark of 5 as 5, apart from the neighboring tick 6", () => {
    const svg = renderFigureSvg(numberLine(5))
    const x = svg.match(/<circle cx="(\d+)" cy="96" r="5"/)?.[1] ?? ""
    expect(labelAt(svg, x)).toBe("5")
    expect(labelsOf(svg).find((label) => label[2] === "6")?.[1]).not.toBe(x)
    expect(checkNumberLineDrawing(svg, "5")).toEqual(match("5"))
    expect(checkNumberLineDrawing(svg, "6")).toEqual(mismatch("5", "6"))
    expect(checkNumberLineDrawing(renderFigureSvg(numberLine(6)), "5")).toEqual(mismatch("6", "5"))
  })

  test("shades the right number of fraction parts without printing the answer", () => {
    const pie = renderFigureSvg(fraction(1, "circle"))
    expect([count(pie, /<path /g), count(pie, /fill="#111827"/g)]).toEqual([4, 1])
    expect(pie).not.toContain("<rect")
    const bar = renderFigureSvg(fraction(3))
    expect([count(bar, /fill="#111827"/g), count(bar, /fill="#ffffff"/g)]).toEqual([3, 1])
    expect(bar).not.toContain("3/4")
  })

  test("reads the time from clock hands and fails a face that only has a digit", () => {
    const svg = renderFigureSvg(clock(7, 30))
    expect(drawnClockTime(svg)).toEqual({ hour: 7, minute: 30 })
    expect(svg).not.toContain(">1<")
    const face = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160" viewBox="0 0 240 160">` +
      `<circle cx="126" cy="76" r="48" fill="none" stroke="#111827" stroke-width="2"/>` +
      `<text x="126" y="82" text-anchor="middle">1</text></svg>`
    expect(checkClockDrawing(face, "07.30")).toEqual(mismatch("no hands", "07.30"))
  })
})

describe("checkFigureAnswer", () => {
  const labelled: FigureSpec = { ...circleArea, label: "luas 100" }
  const unordered: FigureSpec = {
    ...reversedPlane,
    points: [{ x: 2, y: 2, label: "A" }],
    measure: { kind: "coordinates", index: 0 }
  }

  test.each<[string, FigureSpec, Letter, Choices, FigureCheck]>([
    ["circle area in π", labelled, "a", ["49π", "14", "7", "21"], match("49π")],
    ["circle area without pi", labelled, "a", ["154", "14", "7", "21"], mismatch("49π", "154")],
    [
      "circle area with pi 22/7",
      { type: "circle", radius: 7, measure: { kind: "area", pi: "22/7" } },
      "b",
      ["49π", "154", "44", "7"],
      match("154")
    ],
    ["legacy circle", legacyCircle, "a", ["49π", "14", "7", "154"], { _tag: "Unchecked" }],
    ["repeated distractor", circleArea, "a", ["49π", "49π", "14", "7"], mismatch("49π", "49π")],
    ["number line mark", numberLine(5), "c", ["2", "4", "5", "10"], match("5")],
    ["fraction", fraction(3), "a", ["3/4", "1/4", "3", "4"], match("3/4")],
    ["clock", clock(7, 30), "d", ["7.00", "3:30", "8:30", "07.30"], match("7:30")],
    ["bar sum", barSum(2, 5, 3), "b", ["5", "10", "3", "2"], match("10")],
    ["unordered plane", unordered, "a", ["(2, 2)", "(0, 0)", "(1, 1)", "(5, 1)"], { _tag: "NotOrderable" }]
  ])("%s", (_label, figure, correct, choices, expected) => {
    expect(checkFigureAnswer(mcq(figure, correct, choices))).toEqual(expected)
  })
})

describe("diagram snapshots", () => {
  test.each<[string, FigureSpec]>([
    ["circle", circleArea],
    ["number line", numberLine(4)],
    ["fraction bar", fraction(3, "bar")],
    ["fraction circle", fraction(1, "circle")],
    ["clock", clock(3, 0)],
    ["bar chart", barSum(2, 5)]
  ])("%s", (_name, figure) => {
    expect(renderFigureSvg(figure)).toMatchSnapshot()
  })
})

describe("figureForAnswer", () => {
  const latex: Choices = ["$\\frac{3}{4}$", "1/5", "1/8", "2/7"]

  test("builds a fraction bar that matches a LaTeX kunci", () => {
    const figure = figureForAnswer("fraction", mcq(null, "a", latex), "bar")
    expect(figure).toEqual(fraction(3, "bar"))
    expect(checkFigureAnswer(mcq(figure, "a", latex))).toEqual(match("3/4"))
  })

  test.each<[TopicDiagramKind, Choices, FigureSpec | null]>([
    ["fraction", ["1/2", "2/4", "1/8", "2/7"], null],
    ["number_line", ["4", "5", "6", "7"], numberLine(4, { step: 1 })],
    ["clock", ["7:30", "8:00", "6:30", "7:00"], clock(7, 30)],
    [
      "bar_chart",
      ["5", "2", "8", "4"],
      { type: "bar_chart", bars: [{ name: "A", value: 5 }], measure: { kind: "value", index: 0 } }
    ]
  ])("builds %s for %j", (kind, choices, expected) => {
    expect(figureForAnswer(kind, mcq(null, "a", choices))).toEqual(expected)
  })
})

function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = state + 0x6d2b79f5 | 0
    let t = Math.imul(state ^ state >>> 15, 1 | state)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

const int = (next: () => number, min: number, max: number) => min + Math.floor(next() * (max - min + 1))
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

function fractionText(numerator: number, denominator: number): string {
  const divisor = gcd(numerator, denominator)
  const den = denominator / divisor
  return den === 1 ? String(numerator / divisor) : `${numerator / divisor}/${den}`
}

function otherAnswer(answer: string): string {
  if (answer.includes(":")) return answer === "1:11" ? "2:22" : "1:11"
  if (answer.startsWith("(")) return answer === "(9, 9)" ? "(8, 8)" : "(9, 9)"
  if (answer.includes("π")) return "0"
  return answer === "0" ? "1" : "0"
}

function expectAnswerAgrees(figure: FigureSpec, answer: string): void {
  const wrong = otherAnswer(answer)
  const choices: Choices = [answer, wrong, "lain", "bukan"]
  expect(checkFigureAnswer(mcq(figure, "a", choices))).toEqual(match(answer))
  expect(checkFigureAnswer(mcq(figure, "b", choices))._tag).toBe("Mismatch")
}

const scaleX = (value: number, min: number, max: number) => Math.round(36 + ((value - min) / (max - min)) * 180)

describe("diagram property checks", () => {
  test("random number lines label the marked value under the dot", () => {
    const next = mulberry32(11)
    for (let sample = 0; sample < 20; sample++) {
      const step = int(next, 1, 3)
      const steps = int(next, 2, 8)
      const max = step * steps
      const onTick = next() < 0.5
      const value = onTick ? step * int(next, 0, steps) : int(next, 0, max)
      const figure = numberLine(value, { max, step })
      const svg = renderFigureSvg(figure)
      expect(labelAt(svg, scaleX(value, 0, max))).toBe(String(value))
      expectAnswerAgrees(figure, String(value))
    }
  })

  test("random fraction bars and circles agree with the shaded value", () => {
    const next = mulberry32(22)
    for (const form of ["bar", "circle"] as const) {
      for (let sample = 0; sample < 12; sample++) {
        const denominator = int(next, 2, 8)
        const shaded = int(next, 0, denominator)
        const measure = (["value", "shaded_count", "unshaded_count"] as const)[int(next, 0, 2)] ?? "value"
        const figure: FigureSpec = { type: "fraction", denominator, shaded, measure, form }
        const svg = renderFigureSvg(figure)
        const painted = count(svg, form === "circle" ? /<path [^>]*fill="#111827"/g : /<rect [^>]*fill="#111827"/g)
        expect(painted).toBe(shaded)
        const answer = measure === "shaded_count"
          ? String(shaded)
          : measure === "unshaded_count"
          ? String(denominator - shaded)
          : fractionText(shaded, denominator)
        expectAnswerAgrees(figure, answer)
      }
    }
  })

  test("random clocks draw the structured time", () => {
    const next = mulberry32(33)
    for (let sample = 0; sample < 20; sample++) {
      const hour = int(next, 1, 12)
      const minute = int(next, 0, 59)
      const figure = clock(hour, minute)
      const svg = renderFigureSvg(figure)
      expect(drawnClockTime(svg)).toEqual({ hour, minute })
      expectAnswerAgrees(figure, `${hour}:${String(minute).padStart(2, "0")}`)
    }
  })

  test("random bar charts agree with the measured bar", () => {
    const next = mulberry32(44)
    for (let sample = 0; sample < 16; sample++) {
      const count = int(next, 1, 4)
      const bars = Array.from({ length: count }, (_, index) => ({ name: `B${index + 1}`, value: int(next, 0, 9) }))
      const figure: FigureSpec = { type: "bar_chart", bars, measure: { kind: "value", index: 0 } }
      const svg = renderFigureSvg(figure)
      const max = Math.max(...bars.map((bar) => bar.value), 0)
      const heights = [...svg.matchAll(/height="(\d+)" fill="#111827"/g)].map((match) => Number(match[1]))
      const expected = bars.map((bar) => max === 0 ? 0 : Math.round((bar.value / max) * 120))
      expect(heights).toEqual(expected)
      expectAnswerAgrees(figure, String(bars[0]?.value))
    }
  })

  test("random circles, squares, rectangles, triangles, and trapezoids agree", () => {
    const next = mulberry32(55)
    for (let sample = 0; sample < 8; sample++) {
      const radius = int(next, 1, 7)
      const circle: FigureSpec = { type: "circle", radius, measure: { kind: "area" } }
      expect(renderFigureSvg(circle)).toContain(`r="${radius * 8}"`)
      const area = radius * radius
      expectAnswerAgrees(circle, area === 1 ? "π" : `${area}π`)

      const side = int(next, 1, 12)
      const square: FigureSpec = { type: "square", side, measure: "area" }
      expect(renderFigureSvg(square)).toContain(`width="${side * 8}" height="${side * 8}"`)
      expectAnswerAgrees(square, String(side * side))

      const width = int(next, 1, 10)
      const height = int(next, 1, 10)
      const rectangle: FigureSpec = { type: "rectangle", width, height, measure: "area" }
      expect(renderFigureSvg(rectangle)).toContain(`width="${width * 8}" height="${height * 8}"`)
      expectAnswerAgrees(rectangle, String(width * height))

      const base = int(next, 2, 10)
      const triangleHeight = int(next, 2, 8)
      const triangle: FigureSpec = { type: "triangle", base, height: triangleHeight, measure: "area" }
      const triangleSvg = renderFigureSvg(triangle)
      expect(triangleSvg).toContain(`points="`)
      expect(triangleSvg).not.toContain("data-figure-error")
      expectAnswerAgrees(triangle, fractionText(base * triangleHeight, 2))

      const top = int(next, 2, 8)
      const bottom = int(next, top, 12)
      const trapHeight = int(next, 2, 8)
      const trapezoid: FigureSpec = {
        type: "trapezoid",
        topBase: top,
        bottomBase: bottom,
        height: trapHeight,
        measure: "area"
      }
      expect(renderFigureSvg(trapezoid)).not.toContain("data-figure-error")
      expectAnswerAgrees(trapezoid, fractionText((top + bottom) * trapHeight, 2))
    }
  })

  test("random coordinate points agree with the plotted answer", () => {
    const next = mulberry32(66)
    for (let sample = 0; sample < 12; sample++) {
      const x = int(next, -2, 3)
      const y = int(next, -1, 4)
      const figure: FigureSpec = {
        type: "coordinate_plane",
        xMin: -3,
        xMax: 4,
        yMin: -2,
        yMax: 5,
        points: [{ x, y, label: "A" }],
        measure: { kind: "coordinates", index: 0 }
      }
      const svg = renderFigureSvg(figure)
      const cx = scaleX(x, -3, 4)
      const cy = Math.round(136 - ((y - -2) / (5 - -2)) * 120)
      expect(svg).toContain(`<circle cx="${cx}" cy="${cy}" r="4"`)
      expectAnswerAgrees(figure, `(${x}, ${y})`)
    }
  })
})
