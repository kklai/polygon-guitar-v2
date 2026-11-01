import { S3Client } from '@aws-sdk/client-s3'

let client

export function getR2Client() {
  if (client) return client
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const accessKeyId = process.env.R2_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY
  if (!accountId || !accessKeyId || !secretAccessKey) return null
  client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    // R2 rejects the default flexible checksums on presigned browser uploads.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return client
}

export function getR2Bucket() {
  return process.env.R2_BUCKET_NAME || ''
}

export function getR2PublicBaseUrl() {
  return (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/$/, '')
}
