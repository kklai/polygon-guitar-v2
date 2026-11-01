import { auth } from '@/lib/firebase'

/**
 * Upload a file to R2 using a short-lived signed URL.
 * Requires a logged-in Firebase user. Returns the public URL and object key.
 */
export async function uploadFileToR2(file, name, folder) {
  if (!file) throw new Error('請選擇檔案')
  const user = auth.currentUser
  if (!user) throw new Error('請先登入')
  const token = await user.getIdToken()

  const fromName = String(file.name || '')
  const dot = fromName.lastIndexOf('.')
  const extension = dot >= 0 ? fromName.slice(dot).toLowerCase() : ''
  const contentType = file.type || 'application/octet-stream'

  const presignRes = await fetch('/api/upload/presign', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      folder,
      name,
      extension,
      contentType,
      size: file.size,
    }),
  })

  const presignData = await presignRes.json().catch(() => ({}))
  if (!presignRes.ok) {
    throw new Error(presignData.error || '上傳失敗')
  }

  const putRes = await fetch(presignData.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': presignData.contentType || contentType },
    body: file,
  })
  if (!putRes.ok) {
    throw new Error('上傳到儲存空間失敗')
  }

  return { publicUrl: presignData.publicUrl, key: presignData.key }
}
