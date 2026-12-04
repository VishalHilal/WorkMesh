import path from 'node:path'
import { Router, type Request, type Response, type NextFunction } from 'express'
import {
  getObject,
  inferContentType,
  isLocalStorageEnabled,
  verifyLocalDownloadToken,
} from '../lib/storage.js'

const storageRouter = Router()

// GET /api/v1/storage/download?token=... — serve signed local-disk downloads
storageRouter.get('/download', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!isLocalStorageEnabled()) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Local storage download is not enabled.' },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const token = typeof req.query.token === 'string' ? req.query.token : ''
    if (!token) {
      res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'Missing download token.' },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    let key: string
    try {
      key = verifyLocalDownloadToken(token)
    } catch {
      res.status(401).json({
        error: { code: 'INVALID_TOKEN', message: 'Download link is invalid or expired.' },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const obj = await getObject(key)
    const fileName = path.basename(key).replace(/["\r\n]/g, '_')
    const contentType = obj.contentType ?? inferContentType(key)

    res.setHeader('Content-Type', contentType)
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    res.status(200).send(Buffer.from(obj.bytes ?? []))
  } catch (err) {
    next(err)
  }
})

export { storageRouter }
