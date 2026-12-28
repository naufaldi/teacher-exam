import Database from "better-sqlite3"
import { readdirSync, readFileSync } from "node:fs"
import { D1DbLayer } from "../api/services/d1-db"

const migrationsDir = new URL("../../../../packages/db/src/migrations/", import.meta.url)

export interface SqliteD1Fixture {
  readonly store: Database.Database
  readonly prepared: Array<string>
  readonly layer: ReturnType<typeof D1DbLayer>
  readonly close: () => void
}

export function makeSqliteD1Fixture(): SqliteD1Fixture {
  const store = new Database(":memory:")
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    store.exec(readFileSync(new URL(file, migrationsDir), "utf8"))
  }
  store.exec("INSERT INTO user (id,name,email,username) VALUES ('teacher','Test','synthetic@example.invalid','test')")
  store.exec("INSERT INTO user (id,name,email,username) VALUES ('other','Other','other@example.invalid','other')")
  const prepared: Array<string> = []
  const binding = {
    prepare(query: string) {
      prepared.push(query)
      const statement = store.prepare(query)
      function bind(...params: Array<unknown>) {
        return {
          run: async () => statement.run(...params),
          all: async () => ({ results: statement.reader ? statement.all(...params) : [statement.run(...params)] }),
          raw: async () => {
            if (statement.reader) return statement.raw().all(...params)
            statement.run(...params)
            return []
          },
          execute: () => statement.run(...params)
        }
      }
      return { ...bind(), bind }
    },
    batch: async (queries: Array<{ execute: () => unknown }>) =>
      store.transaction(() => queries.map((query) => query.execute()))()
  }
  return { store, prepared, layer: D1DbLayer(binding), close: () => store.close() }
}
