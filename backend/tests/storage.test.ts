import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import { env } from '../src/config/env.js'
import {
  uploadObject,
  getObject,
  deleteObject,
  getPresignedDownloadUrl,
  resolveLocalPath,
} from '../src/lib/storage.js'
import { app } from '../src/app.js'

describe('Local disk storage fallback', () => {
  let tmpDir: string
  const origProvider = env.STORAGE_PROVIDER
  const origDir = env.LOCAL_STORAGE_DIR

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'workmesh-storage-'))
    env.STORAGE_PROVIDER = 'local'
    env.LOCAL_STORAGE_DIR = tmpDir
  })

  afterEach(async () => {
    env.STORAGE_PROVIDER = origProvider
    env.LOCAL_STORAGE_DIR = origDir
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('uploads, reads, generates signed download URL, serves file, and deletes locally', async () => {
    const key = 'documents/comp_1/sample.txt'
    const payload = Buffer.from('WorkMesh local storage test')

    await uploadObject(key, payload, 'text/plain')

    const fetched = await getObject(key)
    expect(Buffer.from(fetched.bytes ?? []).toString('utf8')).toBe('WorkMesh local storage test')

    const downloadUrl = await getPresignedDownloadUrl(key, 60)
    expect(downloadUrl).toMatch(/^\/api\/v1\/storage\/download\?token=/)

    const res = await request(app).get(downloadUrl)
    expect(res.status).toBe(200)
    expect(res.text).toBe('WorkMesh local storage test')

    await deleteObject(key)
    await expect(getObject(key)).rejects.toThrow()
  })

  it('rejects path traversal keys', () => {
    expect(() => resolveLocalPath('../../etc/passwd')).toThrow('Invalid storage key path.')
  })
})
