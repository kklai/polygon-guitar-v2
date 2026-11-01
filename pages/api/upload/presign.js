import { PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { getAdminAuth } from '@/lib/admin-db'
import { getR2Bucket, getR2Client, getR2PublicBaseUrl } from '@/lib/r2Server'

const IMAGE_FOLDERS = new Set([
  'artists',
  'artists/hero',
  'user-photos',
  'playlist_covers',
  'playlists',
  'category_covers',
  'tab_covers',
])
const GP_FOLDER = 'guitar-pro-segments'
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'])
const GP_EXT = new Set(['.gp', '.gp3', '.gp4', '.gp5', '.gpx'])
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_GP_BYTES = 5 * 1024 * 1024

function safeName(name) {
  const base = String(name || 'file').split('/').pop().split('\\').pop()
  const cleaned = base.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_').replace(/_+/g, '_').slice(0, 60)
  return cleaned || 'file'
}

function publicUrlForKey(key) {
  const base = getR2PublicBaseUrl()
  const encoded = key.split('/').map(encodeURIComponent).join('/')
  return `${base}/${encoded}`
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: '請先登入' })
  }
  const idToken = authHeader.slice(7).trim()
  const adminAuth = getAdminAuth()
  if (!adminAuth) {
    return res.status(503).json({ error: '伺服器未設定 Firebase Admin' })
  }
  try {
    await adminAuth.verifyIdToken(idToken)
  } catch (e) {
    console.error('[upload/presign] verifyIdToken', e?.message)
    return res.status(403).json({ error: '登入已過期，請重新登入' })
  }

  const bucket = getR2Bucket()
  const client = getR2Client()
  const publicBase = getR2PublicBaseUrl()
  if (!bucket || !client || !publicBase) {
    return res.status(503).json({ error: '伺服器未設定 R2' })
  }

  const folder = String(req.body?.folder || '')
  const extension = String(req.body?.extension || '').toLowerCase()
  const contentType = String(req.body?.contentType || 'application/octet-stream')
  const size = Number(req.body?.size)
  const isGp = folder === GP_FOLDER
  const allowedExt = isGp ? GP_EXT : IMAGE_EXT

  if (!IMAGE_FOLDERS.has(folder) && !isGp) {
    return res.status(400).json({ error: '不支援的資料夾' })
  }
  if (!allowedExt.has(extension)) {
    return res.status(400).json({ error: '不支援的檔案格式' })
  }
  if (!Number.isFinite(size) || size <= 0) {
    return res.status(400).json({ error: '檔案大小不正確' })
  }
  if (size > (isGp ? MAX_GP_BYTES : MAX_IMAGE_BYTES)) {
    return res.status(400).json({ error: '檔案太大' })
  }
  if (contentType.length > 120 || /[\r\n]/.test(contentType)) {
    return res.status(400).json({ error: '檔案類型不正確' })
  }

  const key = `${folder}/${safeName(req.body?.name)}_${Date.now()}${extension}`
  try {
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
    })
    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 120 })
    return res.status(200).json({
      uploadUrl,
      publicUrl: publicUrlForKey(key),
      key,
      contentType,
    })
  } catch (e) {
    console.error('[upload/presign]', e?.message)
    return res.status(500).json({ error: '無法建立上傳連結' })
  }
}
