import { vi } from "vitest"

export function createDrizzleOrmMock() {
  return {
    eq: vi.fn((col: unknown, val: unknown) => ({ op: "eq", col, val })),
    and: vi.fn((...args: Array<unknown>) => ({ op: "and", args })),
    desc: vi.fn((col: unknown) => ({ op: "desc", col })),
    getTableColumns: vi.fn((table: unknown) => table),
    inArray: vi.fn((col: unknown, vals: unknown) => ({ op: "inArray", col, vals })),
    sql: Object.assign(
      vi.fn((strings: TemplateStringsArray, ...values: Array<unknown>) => ({
        op: "sql",
        strings,
        values
      })),
      { raw: vi.fn((raw: string) => ({ op: "sqlRaw", raw })) }
    )
  }
}
