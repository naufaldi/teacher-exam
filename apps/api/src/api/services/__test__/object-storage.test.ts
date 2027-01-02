import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3"
import { Effect, type Layer } from "effect"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"
import { ObjectStorage, ObjectStorageError, type ObjectStorageService } from "../object-storage"
import { createObjectStorageLayer, resolveObjectStorageBackend } from "../object-storage-live"
import { createR2ObjectStorageService } from "../object-storage-r2"
import { createR2BindingObjectStorage } from "../object-storage-r2-binding"

const KEY = "documents/u1/d1/original.pdf"
const run = <A>(effect: Effect.Effect<A, ObjectStorageError>) => Effect.runPromise(effect)
const build = (layer: Layer.Layer<ObjectStorage>) => Effect.runPromise(Effect.provide(ObjectStorage, layer))

afterEach(() => {
  vi.unstubAllEnvs()
})

function live(backend: string) {
  const dir = mkdtempSync(join(tmpdir(), "object-storage-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  vi.stubEnv("OBJECT_STORAGE_BACKEND", backend)
  vi.stubEnv("UPLOAD_DIR", dir)
  return build(createObjectStorageLayer())
}

function binding() {
  const objects = new Map<string, Uint8Array>()
  const put = vi.fn(async (key: string, value: Uint8Array, _options?: unknown) => objects.set(key, value))
  const storage = createR2BindingObjectStorage({
    put,
    get: async (key) => {
      const value = objects.get(key)
      return value ? { arrayBuffer: async () => new Uint8Array(value).buffer } : null
    },
    head: async (key) => objects.get(key) ?? null,
    delete: async (key) => void objects.delete(key)
  })
  return { storage, put }
}

function s3() {
  const objects = new Map<string, Buffer>()
  const send = vi.fn(async (command: GetObjectCommand | PutObjectCommand | DeleteObjectCommand) => {
    const key = `${command.input.Bucket}/${command.input.Key}`
    if (command instanceof PutObjectCommand) return objects.set(key, command.input.Body as Buffer)
    if (command instanceof DeleteObjectCommand) return objects.delete(key)
    const body = objects.get(key)
    if (!body) throw new NoSuchKey({ message: "not found", $metadata: {} })
    return { Body: { transformToByteArray: async () => new Uint8Array(body) } }
  })
  return { storage: createR2ObjectStorageService({ bucketName: "ujian" }, { send } as unknown as S3Client), send }
}

it.each<[string, () => Promise<ObjectStorageService> | ObjectStorageService]>([
  ["filesystem", () => live("filesystem")],
  ["memory", () => live("memory")],
  ["R2 binding", () => binding().storage],
  ["R2 over S3", () => s3().storage]
])("%s stores, reads and idempotently deletes an object", async (_name, make) => {
  const storage = await make()
  await run(storage.putObject(KEY, Buffer.from("pdf-bytes"), "application/pdf"))
  await run(storage.requireObject(KEY))
  expect(await run(storage.getObject(KEY))).toEqual(Buffer.from("pdf-bytes"))
  await run(storage.deleteObject(KEY))
  await run(storage.deleteObject(KEY))
  for (const read of [storage.getObject(KEY), storage.requireObject(KEY)]) {
    const error = await run(Effect.flip(read as Effect.Effect<unknown, ObjectStorageError>))
    expect(error).toBeInstanceOf(ObjectStorageError)
    expect(error.message).toBe(`Object not found: ${KEY}`)
  }
})

it("selects the backend from the environment", async () => {
  vi.stubEnv("OBJECT_STORAGE_BACKEND", undefined)
  expect(resolveObjectStorageBackend()).toBe("filesystem")
  vi.stubEnv("OBJECT_STORAGE_BACKEND", "s3")
  expect(() => resolveObjectStorageBackend()).toThrow(/OBJECT_STORAGE_BACKEND/)
  await run((await live("filesystem")).putObject(KEY, Buffer.from("x"), "application/pdf"))
  expect(existsSync(join(process.env["UPLOAD_DIR"]!, KEY))).toBe(true)
  vi.stubEnv("R2_ACCOUNT_ID", undefined)
  await expect(live("r2")).rejects.toThrow(/R2_ACCOUNT_ID/)
})

it("hands the R2 binding exactly the sliced bytes without copying them", async () => {
  const { put, storage } = binding()
  const backing = Buffer.from([9, 9, 9, 0x25, 0x50, 0x44, 0x46, 7, 7])
  const slice = backing.subarray(3, 7)
  await run(storage.putObject(KEY, slice, "application/pdf"))
  const [key, value, options] = put.mock.calls[0]!
  expect({ key, bytes: Array.from(value), options }).toEqual({
    key: KEY,
    bytes: [0x25, 0x50, 0x44, 0x46],
    options: { httpMetadata: { contentType: "application/pdf" } }
  })
  expect(value.buffer).toBe(backing.buffer)
  expect([value.byteOffset, value.byteLength]).toEqual([slice.byteOffset, 4])
})

it("sends the bucket, key and content type to the S3 API", async () => {
  const { send, storage } = s3()
  const data = Buffer.from("pdf-bytes")
  await run(storage.putObject(KEY, data, "application/pdf"))
  await run(storage.getObject(KEY))
  await run(storage.deleteObject(KEY))
  const commands = send.mock.calls.map(([command]) => command)
  expect(commands.map((command) => command.constructor)).toEqual([
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand
  ])
  const target = { Bucket: "ujian", Key: KEY }
  expect(commands.map((command) => command.input)).toEqual([
    { ...target, Body: data, ContentType: "application/pdf" },
    target,
    target
  ])
})
