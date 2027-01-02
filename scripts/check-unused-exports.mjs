#!/usr/bin/env node
/**
 * Lists exports in apps/* and packages/* that nothing uses.
 * Usage: pnpm check:unused [--ignore-tests] [--include-local] [path-prefix...]
 *   --ignore-tests   also report exports used only by tests
 *   --include-local  also report exports used only inside their own file
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import { join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const SOURCE = /\.(ts|tsx|mts|mjs|js)$/
const SKIP_DIRS = new Set(["node_modules", "dist", "dist-worker", "build", "coverage"])
const TEST = /(^|\/)(__test__|test)\/|\.test\.|(^|\/)vitest\.setup\.ts$/
const ENTRY = [
  /^apps\/api\/src\/(index|worker)\.ts$/,
  /^apps\/api\/src\/worker-stubs\//,
  /^apps\/[^/]+\/scripts\/[^/]+$/,
  /^apps\/web\/src\/(main|prerender)\.tsx$/,
  /^apps\/web\/src\/routes\//,
  /\.gen\.ts$/
]
const SCANNED = /^(apps|packages)\/[^/]+\/(src|scripts)\//

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(path, out)
    } else if (SOURCE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(path)
    }
  }
  return out
}

function workspacePackages(root) {
  return ["apps", "packages"].flatMap((group) => {
    const dir = join(root, group)
    if (!existsSync(dir)) return []
    return readdirSync(dir).map((name) => join(dir, name)).filter((path) => existsSync(join(path, "package.json")))
  })
}

function createProgram(files, packages) {
  const paths = {}
  for (const dir of packages) {
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    for (const [key, target] of Object.entries(manifest.exports ?? {})) {
      if (typeof target === "string") paths[join(manifest.name, key)] = [join(dir, target)]
    }
  }
  const options = {
    allowJs: true,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.Preserve,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    noLib: true,
    paths,
    target: ts.ScriptTarget.ESNext,
    types: []
  }
  const known = new Set(files)
  const host = ts.createCompilerHost(options, true)
  const cache = ts.createModuleResolutionCache(host.getCurrentDirectory(), (name) => name, options)
  host.resolveModuleNameLiterals = (literals, containingFile) =>
    literals.map((literal) => {
      const internal = literal.text.startsWith(".") || literal.text.startsWith("@teacher-exam/")
      if (!internal) return { resolvedModule: undefined }
      const resolved = ts.resolveModuleName(literal.text, containingFile, options, host, cache)
      return known.has(resolved.resolvedModule?.resolvedFileName) ? resolved : { resolvedModule: undefined }
    })
  return ts.createProgram({ rootNames: files, options, host })
}

function isCompanionType(declaration) {
  return ts.isTypeAliasDeclaration(declaration) && /^typeof\s+[\w$]+\.Type$/.test(declaration.type.getText())
}

function isDeclarationSite(identifier) {
  const parent = identifier.parent
  return ts.isExportSpecifier(parent) || ts.isImportSpecifier(parent) ||
    (parent.name === identifier && !ts.isShorthandPropertyAssignment(parent))
}

/**
 * Finds exports that no other file imports. Re-exports are followed to the declaring file.
 * Entry points loaded by a runtime and `typeof XSchema.Type` companion aliases are skipped, and a schema
 * referenced only by its own unused companion alias counts as unused.
 */
export function findUnusedExports(rootDir, { ignoreTests = false, includeLocal = false } = {}) {
  const root = realpathSync(rootDir)
  const rel = (file) => relative(root, file).split(sep).join("/")
  const packages = workspacePackages(root)
  const files = [...packages, join(root, "scripts")].flatMap((dir) => walk(dir)).sort()
  const program = createProgram(files, packages)
  const checker = program.getTypeChecker()
  const used = new Set()

  const target = (symbol) => symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const exportsOf = (module) => module ? checker.getExportsOfModule(module) : []
  const mark = (module, name) => {
    const found = exportsOf(module).find((symbol) => symbol.name === name)
    if (found) used.add(target(found))
  }
  const markAll = (module) => exportsOf(module).forEach((symbol) => used.add(target(symbol)))
  const moduleOf = (literal) => checker.getSymbolAtLocation(literal)

  const markDynamic = (call, module) => {
    const awaited = ts.isAwaitExpression(call.parent) ? call.parent : undefined
    const holder = awaited?.parent
    if (holder && ts.isVariableDeclaration(holder) && ts.isObjectBindingPattern(holder.name)) {
      for (const element of holder.name.elements) {
        if (element.dotDotDotToken) return markAll(module)
        mark(module, (element.propertyName ?? element.name).getText())
      }
      return
    }
    markAll(module)
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && node.importClause) {
      const module = moduleOf(node.moduleSpecifier)
      const { importClause: { name, namedBindings } } = node
      if (name) mark(module, "default")
      if (namedBindings && ts.isNamespaceImport(namedBindings)) markAll(module)
      else if (namedBindings) {
        for (const element of namedBindings.elements) mark(module, (element.propertyName ?? element.name).text)
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [literal] = node.arguments
      if (literal && ts.isStringLiteralLike(literal)) markDynamic(node, moduleOf(literal))
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const module = moduleOf(node.argument.literal)
      let qualifier = node.qualifier
      while (qualifier && ts.isQualifiedName(qualifier)) qualifier = qualifier.left
      if (qualifier) mark(module, qualifier.text)
      else markAll(module)
    }
    ts.forEachChild(node, visit)
  }

  const sources = files.map((file) => program.getSourceFile(file)).filter(Boolean)
  for (const source of sources) {
    if (!(ignoreTests && TEST.test(rel(source.fileName)))) visit(source)
  }

  const localUses = (source, ignored) => {
    const seen = new Set()
    const scan = (node) => {
      if (ignored.has(node)) return
      if (ts.isIdentifier(node) && !isDeclarationSite(node)) {
        const symbol = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node)
        if (symbol) seen.add(symbol)
      }
      ts.forEachChild(node, scan)
    }
    scan(source)
    return seen
  }

  const found = []
  for (const source of sources) {
    const file = rel(source.fileName)
    if (!SCANNED.test(file) || TEST.test(file) || ENTRY.some((pattern) => pattern.test(file))) continue
    let local
    const ignored = new Set(
      source.statements.filter((statement) =>
        isCompanionType(statement) && !used.has(checker.getSymbolAtLocation(statement.name))
      )
    )
    for (const exported of exportsOf(checker.getSymbolAtLocation(source))) {
      const site = exported.declarations?.[0]
      if (!site || site.getSourceFile() !== source) continue
      const symbol = target(exported)
      const declaration = symbol?.declarations?.[0]
      if (!declaration || declaration.getSourceFile() !== source) continue
      if (used.has(symbol) || isCompanionType(declaration)) continue
      if (!includeLocal && (local ??= localUses(source, ignored)).has(symbol)) continue
      const { line } = source.getLineAndCharacterOfPosition(declaration.getStart())
      found.push({ file, line: line + 1, name: exported.name })
    }
  }
  return found.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter((arg) => arg !== "--")
  const prefixes = args.filter((arg) => !arg.startsWith("--"))
  const unknown = args.filter((arg) => arg.startsWith("--") && !["--ignore-tests", "--include-local"].includes(arg))
  if (unknown.length > 0) {
    console.error(`Unknown option ${unknown.join(", ")}. Use --ignore-tests or --include-local.`)
    process.exit(2)
  }
  const found = findUnusedExports(fileURLToPath(new URL("..", import.meta.url)), {
    ignoreTests: args.includes("--ignore-tests"),
    includeLocal: args.includes("--include-local")
  }).filter((entry) => prefixes.length === 0 || prefixes.some((prefix) => entry.file.startsWith(prefix)))
  for (const { file, line, name } of found) console.log(`${file}:${line}  ${name}`)
  console.log(`${found.length} unused export${found.length === 1 ? "" : "s"}`)
  process.exitCode = found.length > 0 ? 1 : 0
}
