import { enableCompileCache } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
enableCompileCache(path.resolve(scriptDir, "../../../node_modules/.cache/node-compile-cache"))
