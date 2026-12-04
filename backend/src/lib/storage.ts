import fs from 'node:fs/promises'
import path from 'node:path'
import jwt from 'jsonwebtoken'
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { env } from '../config/env.js'

let s3ClientInstance: S3Client | null = null

export function isLocalStorageEnabled(): boolean {
  if (env.STORAGE_PROVIDER === 'local') return true
  if (env.STORAGE_PROVIDER === 's3') return false
  return !env.AWS_ENDPOINT_URL_S3 || !env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY
}

export function getLocalStorageDir(): string {
  const configured = env.LOCAL_STORAGE_DIR?.trim()
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), 'storage')
}

export function resolveLocalPath(key: string): string {
  const baseDir = getLocalStorageDir()
  const cleanKey = key.replace(/^[/\\]+/, '')
  const resolved = path.resolve(baseDir, cleanKey)
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`
  if (resolved !== baseDir && !resolved.startsWith(prefix)) {
    throw new Error('Invalid storage key path.')
  }
  return resolved
}

export function getS3Client(): S3Client {
  if (!s3ClientInstance) {
    if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY || !env.AWS_ENDPOINT_URL_S3) {
      throw new Error('Neon Object Storage credentials are not configured in environment.')
    }

    s3ClientInstance = new S3Client({
      forcePathStyle: true, // required: Neon uses path-style addressing
      region: env.AWS_REGION,
      endpoint: env.AWS_ENDPOINT_URL_S3,
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    })
  }

  return s3ClientInstance
}

export function buildStorageKey(companyId: string, fileName: string): string {
  const sanitized = fileName.replace(/[^a-zA-Z0-9._-]/g, '_')
  const timestamp = Date.now()
  const randomSuffix = Math.random().toString(36).substring(2, 8)
  return `documents/${companyId}/${timestamp}-${randomSuffix}-${sanitized}`
}

export async function uploadObject(
  key: string,
  body: Buffer | Uint8Array | string,
  contentType: string = 'application/octet-stream',
  bucketName: string = env.NEON_STORAGE_BUCKET
) {
  const buffer = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body)
  if (isLocalStorageEnabled()) {
    const filePath = resolveLocalPath(key)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, buffer)
    return { key, storage: 'local' as const }
  }

  const client = getS3Client()
  return client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  )
}

export async function getObject(key: string, bucketName: string = env.NEON_STORAGE_BUCKET) {
  if (isLocalStorageEnabled()) {
    const filePath = resolveLocalPath(key)
    const bytes = await fs.readFile(filePath)
    return {
      bytes: new Uint8Array(bytes),
      contentType: inferContentType(key),
      contentLength: bytes.byteLength,
    }
  }

  const client = getS3Client()
  const res = await client.send(
    new GetObjectCommand({
      Bucket: bucketName,
      Key: key,
    })
  )

  const bytes = await res.Body?.transformToByteArray()
  return {
    bytes,
    contentType: res.ContentType,
    contentLength: res.ContentLength,
  }
}

export async function deleteObject(key: string, bucketName: string = env.NEON_STORAGE_BUCKET) {
  if (isLocalStorageEnabled()) {
    const filePath = resolveLocalPath(key)
    await fs.rm(filePath, { force: true })
    return { key, deleted: true }
  }

  const client = getS3Client()
  return client.send(
    new DeleteObjectCommand({
      Bucket: bucketName,
      Key: key,
    })
  )
}

export async function getPresignedDownloadUrl(
  key: string,
  expiresInSeconds: number = 3600,
  bucketName: string = env.NEON_STORAGE_BUCKET
) {
  if (isLocalStorageEnabled()) {
    const token = jwt.sign(
      { key, purpose: 'local_download' },
      env.JWT_ACCESS_SECRET,
      { expiresIn: expiresInSeconds }
    )
    return `/api/v1/storage/download?token=${encodeURIComponent(token)}`
  }

  const client = getS3Client()
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucketName,
      Key: key,
    }),
    { expiresIn: expiresInSeconds }
  )
}

export function verifyLocalDownloadToken(token: string): string {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as {
    key?: string
    purpose?: string
  }
  if (decoded?.purpose !== 'local_download' || !decoded.key) {
    throw new Error('Invalid download token.')
  }
  return decoded.key
}

export function inferContentType(key: string): string {
  const ext = path.extname(key).toLowerCase()
  switch (ext) {
    case '.pdf':
      return 'application/pdf'
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    case '.csv':
      return 'text/csv; charset=utf-8'
    case '.txt':
      return 'text/plain; charset=utf-8'
    default:
      return 'application/octet-stream'
  }
}
