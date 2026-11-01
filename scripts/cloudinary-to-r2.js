#!/usr/bin/env node
/**
 * Move every Cloudinary asset referenced in Firestore to Cloudflare R2.
 *
 * Usage:
 *   node scripts/cloudinary-to-r2.js --collections          # list collections + doc counts
 *   node scripts/cloudinary-to-r2.js --scan                 # dry run: find links, write report
 *   node scripts/cloudinary-to-r2.js --copy                 # copy files to R2 (no Firestore writes)
 *   node scripts/cloudinary-to-r2.js --rewrite              # rewrite Firestore links to R2
 *
 * Skips high-volume log collections that never hold image links.
 */
require('dotenv').config({ path: '.env.local' })
const admin = require('firebase-admin')
const path = require('path')
const fs = require('fs')
const { S3Client, PutObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3')

// cache/* is rebuilt from source collections after the rewrite.
const SKIP_COLLECTIONS = new Set(['pageViews', 'cache'])
const CLOUDINARY_RE = /https?:\/\/res\.cloudinary\.com\/drld2cjpo\/[^\s"'<>)\\]+/g
const REPORT = path.resolve(__dirname, '../cloudinary-migration-report.json')
const MAP_FILE = path.resolve(__dirname, '../cloudinary-to-r2-map.json')

if (!admin.apps.length) {
  const keyPath = path.resolve(__dirname, '../polygon-guitar-v2-firebase-adminsdk-fbsvc-1d54646e39.json')
  admin.initializeApp({ credential: admin.credential.cert(require(keyPath)) })
}
const db = admin.firestore()

const r2 = new S3Client({
  region: 'auto',
  endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
})
const BUCKET = process.env.R2_BUCKET_NAME
const PUBLIC_BASE = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/$/, '')

function findUrls(value, out, fieldPath = '') {
  if (typeof value === 'string') {
    const matches = value.match(CLOUDINARY_RE)
    if (matches) matches.forEach((u) => out.push({ field: fieldPath, url: u }))
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => findUrls(v, out, `${fieldPath}[${i}]`))
  } else if (value && typeof value === 'object' && !(value instanceof admin.firestore.Timestamp)) {
    for (const [k, v] of Object.entries(value)) findUrls(v, out, fieldPath ? `${fieldPath}.${k}` : k)
  }
}

/** Cloudinary delivery URL -> R2 object key, dropping transform and version segments. */
function keyFromUrl(url) {
  const u = new URL(url)
  const parts = u.pathname.split('/').filter(Boolean).slice(1) // drop cloud name
  const resourceType = parts.shift() // image | raw | video
  parts.shift() // upload
  while (parts.length && (/^v\d+$/.test(parts[0]) || /[,]|^[a-z]{1,3}_/.test(parts[0]))) parts.shift()
  const rest = parts.map((p) => decodeURIComponent(p)).join('/')
  return resourceType === 'image' ? rest : `${resourceType}/${rest}`
}

function publicUrl(key) {
  return `${PUBLIC_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`
}

async function listCollections() {
  const cols = await db.listCollections()
  for (const c of cols) {
    const snap = await c.count().get()
    console.log(c.id.padEnd(30), snap.data().count)
  }
}

async function scan() {
  const cols = await db.listCollections()
  const hits = []
  for (const c of cols) {
    if (SKIP_COLLECTIONS.has(c.id)) continue
    let last = null
    let count = 0
    for (;;) {
      let q = c.orderBy(admin.firestore.FieldPath.documentId()).limit(300)
      if (last) q = q.startAfter(last)
      const snap = await q.get()
      if (snap.empty) break
      for (const doc of snap.docs) {
        const found = []
        findUrls(doc.data(), found)
        if (found.length) hits.push({ path: doc.ref.path, found })
      }
      count += snap.size
      last = snap.docs[snap.docs.length - 1]
      if (snap.size < 300) break
    }
    console.log(`scanned ${c.id}: ${count}`)
  }
  const unique = [...new Set(hits.flatMap((h) => h.found.map((f) => f.url)))]
  fs.writeFileSync(REPORT, JSON.stringify({ docs: hits, uniqueUrls: unique }, null, 2))
  const byCol = {}
  hits.forEach((h) => { const c = h.path.split('/')[0]; byCol[c] = (byCol[c] || 0) + 1 })
  console.log('docs with Cloudinary links:', hits.length, byCol)
  console.log('unique URLs:', unique.length)
  console.log('report:', REPORT)
}

async function exists(key) {
  try {
    await r2.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))
    return true
  } catch {
    return false
  }
}

async function copy(extraUrls = []) {
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'))
  const urls = [...new Set([...report.uniqueUrls, ...extraUrls])]
  const map = fs.existsSync(MAP_FILE) ? JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')) : {}
  const failed = []
  let done = 0
  const queue = urls.filter((u) => !map[u])
  async function worker() {
    while (queue.length) {
      const url = queue.shift()
      const key = keyFromUrl(url)
      try {
        if (!(await exists(key))) {
          const res = await fetch(url)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const body = Buffer.from(await res.arrayBuffer())
          await r2.send(new PutObjectCommand({
            Bucket: BUCKET,
            Key: key,
            Body: body,
            ContentType: res.headers.get('content-type') || 'application/octet-stream',
            CacheControl: 'public, max-age=31536000, immutable',
          }))
        }
        map[url] = publicUrl(key)
      } catch (e) {
        failed.push({ url, error: e.message })
      }
      done++
      if (done % 50 === 0) {
        fs.writeFileSync(MAP_FILE, JSON.stringify(map, null, 2))
        console.log(`copied ${done}/${urls.length}`)
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  fs.writeFileSync(MAP_FILE, JSON.stringify(map, null, 2))
  console.log(`copied ${Object.keys(map).length}/${urls.length}, failed ${failed.length}`)
  if (failed.length) {
    fs.writeFileSync(path.resolve(__dirname, '../cloudinary-copy-failed.json'), JSON.stringify(failed, null, 2))
    console.log('failures written to cloudinary-copy-failed.json')
  }
}

function replaceDeep(value, map) {
  if (typeof value === 'string') {
    return value.replace(CLOUDINARY_RE, (u) => map[u] || u)
  }
  if (Array.isArray(value)) return value.map((v) => replaceDeep(v, map))
  if (value && typeof value === 'object' && !(value instanceof admin.firestore.Timestamp)
    && !(value instanceof admin.firestore.GeoPoint) && !(value instanceof admin.firestore.DocumentReference)) {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = replaceDeep(v, map)
    return out
  }
  return value
}

async function rewrite() {
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'))
  const map = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'))
  const missing = report.uniqueUrls.filter((u) => !map[u])
  if (missing.length) {
    console.log(`refusing: ${missing.length} URLs not copied yet`)
    process.exit(1)
  }
  let batch = db.batch()
  let pending = 0
  let written = 0
  for (const { path: docPath, found } of report.docs) {
    const ref = db.doc(docPath)
    const snap = await ref.get()
    if (!snap.exists) continue
    const data = snap.data()
    const topFields = [...new Set(found.map((f) => f.field.split(/[.[]/)[0]))]
    const update = {}
    for (const f of topFields) {
      const next = replaceDeep(data[f], map)
      if (JSON.stringify(next) !== JSON.stringify(data[f])) update[f] = next
    }
    if (!Object.keys(update).length) continue
    batch.update(ref, update)
    pending++
    if (pending === 400) {
      await batch.commit()
      written += pending
      console.log(`rewrote ${written}`)
      batch = db.batch()
      pending = 0
    }
  }
  if (pending) {
    await batch.commit()
    written += pending
  }
  console.log(`rewrote ${written} documents`)
}

const args = process.argv.slice(2)
;(async () => {
  if (args.includes('--collections')) await listCollections()
  else if (args.includes('--scan')) await scan()
  else if (args.includes('--copy')) {
    const extra = args.find((a) => a.startsWith('--extra='))
    await copy(extra ? JSON.parse(fs.readFileSync(extra.split('=')[1], 'utf8')) : [])
  } else if (args.includes('--rewrite')) await rewrite()
  else console.log('use --collections | --scan | --copy | --rewrite')
  process.exit(0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
