/**
 * cache/searchData 嘅儲存格式（server only）。
 * 全部資料 gzip 後存入 dataGz，避免超過 Firestore 單一文件 1 MiB 上限。
 * 讀取時仍支援舊格式（未壓縮嘅 data 欄位）。
 */
import { gzipSync, gunzipSync } from 'zlib'

/** 文件上限 1,048,576 bytes，預少少空間俾欄位名同 updatedAt */
export const MAX_SEARCH_CACHE_BYTES = 1000 * 1000

export function encodeSearchData(payload) {
  const dataGz = gzipSync(JSON.stringify(payload))
  if (dataGz.length > MAX_SEARCH_CACHE_BYTES) {
    throw new Error(`searchData 壓縮後仍然太大（${Math.round(dataGz.length / 1024)}KB）`)
  }
  return dataGz
}

export function decodeSearchData(docData) {
  const gz = docData?.dataGz
  if (!gz) return docData?.data || null
  // Admin SDK 回傳 Buffer；Client SDK 回傳 Bytes
  const buffer = typeof gz.toUint8Array === 'function' ? Buffer.from(gz.toUint8Array()) : gz
  return JSON.parse(gunzipSync(buffer).toString('utf8'))
}
