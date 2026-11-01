/**
 * Allow browser uploads to the R2 bucket, then verify a public read.
 * Usage: node scripts/setup-r2-cors.js
 */
require('dotenv').config({ path: '.env.local' })
const { S3Client, PutBucketCorsCommand, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3')
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner')

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const bucket = process.env.R2_BUCKET_NAME
  const publicBase = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  if (!accountId || !bucket || !publicBase || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY) {
    throw new Error('Missing R2 env vars in .env.local')
  }

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })

  const key = `artists/_r2_write_test_${Date.now()}.txt`
  const body = Buffer.from('ok')
  const contentType = 'text/plain'
  const uploadUrl = await getSignedUrl(client, new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: body.length,
  }), { expiresIn: 60 })
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body,
  })
  console.log('signed upload', putRes.status)

  const url = `${publicBase}/${key}`
  const res = await fetch(url)
  const text = await res.text()
  console.log('public read', res.status, text === 'ok' ? 'ok' : `body=${text.slice(0, 80)}`)

  try {
    await client.send(new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: ['*'],
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }))
    console.log('CORS updated')
  } catch (err) {
    console.error('CORS update failed:', err.name || '', err.message || err)
  }

  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
  console.log('test object deleted')
}

main().catch((err) => {
  console.error(err.name || '', err.message || err)
  process.exit(1)
})
