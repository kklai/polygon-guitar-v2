import { uploadFileToR2 } from '@/lib/r2Upload'

/**
 * 上傳 Guitar Pro 文件到 Cloudflare R2
 * @param {File} file - 用戶選擇的 GP 文件
 * @param {string} songTitle - 歌曲名（用於生成檔名）
 * @returns {Promise<{url: string, publicId: string}>}
 */
export async function uploadGpFile(file, songTitle = '') {
  if (!file) {
    throw new Error('請選擇文件')
  }

  const validExtensions = ['.gp3', '.gp4', '.gp5', '.gpx', '.gp']
  const fileExtension = file.name.toLowerCase().slice(file.name.lastIndexOf('.'))

  if (!validExtensions.includes(fileExtension)) {
    throw new Error(`不支援的文件格式。請上傳: ${validExtensions.join(', ')}`)
  }

  const maxSize = 5 * 1024 * 1024
  if (file.size > maxSize) {
    throw new Error('文件大小超過 5MB 限制')
  }

  const safeTitle = songTitle
    ? songTitle.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '-').slice(0, 30)
    : 'untitled'

  try {
    const { publicUrl, key } = await uploadFileToR2(file, `gp-${safeTitle}`, 'guitar-pro-segments')
    return {
      url: publicUrl,
      publicId: key,
      originalFilename: file.name,
      fileSize: file.size,
      format: fileExtension.slice(1),
      storageType: 'r2',
    }
  } catch (error) {
    console.error('R2 upload error:', error)
    throw new Error('上傳失敗: ' + error.message)
  }
}

/**
 * 從 Cloudinary 刪除 GP 文件
 * @param {string} publicId - Cloudinary public_id
 * @param {string} apiKey - Cloudinary API Key（需要後端支援）
 * @param {string} apiSecret - Cloudinary API Secret
 */
export async function deleteGpFile(publicId) {
  // 注意：刪除 raw 文件需要 API Key 和 Signature
  // 建議通過後端 API 處理刪除
  // 這裡只返回需要的信息，實際刪除由後端處理
  
  return {
    publicId,
    requiresBackend: true,
    message: '請通過後端 API 刪除文件'
  }
}

/**
 * 獲取文件信息
 */
export function getGpFileInfo(filename) {
  const extension = filename.toLowerCase().slice(filename.lastIndexOf('.'))
  
  const formatMap = {
    '.gp3': { format: 'Guitar Pro 3', version: 3 },
    '.gp4': { format: 'Guitar Pro 4', version: 4 },
    '.gp5': { format: 'Guitar Pro 5', version: 5 },
    '.gpx': { format: 'Guitar Pro 6', version: 6 },
    '.gp':  { format: 'Guitar Pro 7+', version: 7 }
  }
  
  return formatMap[extension] || { format: 'Unknown', version: 0 }
}
