#!/usr/bin/env node
/**
 * Recover Cloudinary images from ~/Downloads/polygon-images.
 * 1:1  -> square artist photos
 * 3:2  -> hero photos
 *
 *   node scripts/recover-local-images.js            # upload to R2 and rewrite Firestore
 *   node scripts/recover-local-images.js --dry      # print the match plan only
 */
require('dotenv').config({ path: '.env.local' })
const fs = require('fs')
const path = require('path')
const admin = require('firebase-admin')
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3')

const ROOT = path.join(process.env.HOME, 'Downloads/polygon-images')
const REPORT = path.resolve(__dirname, '../cloudinary-migration-report.json')
const EXTRA = path.resolve(__dirname, '../cloudinary-extra-urls.json')
const DRY = process.argv.includes('--dry')

const keyPath = path.resolve(__dirname, '../polygon-guitar-v2-firebase-adminsdk-fbsvc-1d54646e39.json')
if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(require(keyPath)) })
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

const CLOUDINARY_RE = /https?:\/\/res\.cloudinary\.com\/drld2cjpo\/[^\s"'<>)\\]+/g

function fold(s) {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}
function tokens(s) {
  const t = fold(s).replace(/\.[a-z0-9]+$/i, '')
  const cjk = [...t.matchAll(/\p{Script=Han}{2,}/gu)].map((m) => m[0])
  const latin = [...t.matchAll(/[a-z0-9]{2,}/g)].map((m) => m[0]).filter((w) => !['jpg', 'png', 'webp', 'hero', 'copy'].includes(w))
  const joined = latin.join('')
  return { cjk, latin, joined }
}
function cloudItem(url) {
  const p = new URL(url).pathname.split('/').filter(Boolean)
  const i = p.findIndex((x) => /^v\d+$/.test(x))
  const rest = p.slice(i + 1).map(decodeURIComponent)
  const file = rest.pop()
  const folder = rest.join('/') || '(root)'
  const base = file.replace(/\.[^.]+$/, '').replace(/_?\d{10,}$/, '').replace(/_hero$/, '').replace(/^hero_/, '')
  return { url, folder, file, base, ...tokens(base) }
}
function keyFromUrl(url) {
  const u = new URL(url)
  const parts = u.pathname.split('/').filter(Boolean).slice(1)
  const resourceType = parts.shift()
  parts.shift()
  while (parts.length && (/^v\d+$/.test(parts[0]) || /[,]|^[a-z]{1,3}_/.test(parts[0]))) parts.shift()
  const rest = parts.map((seg) => decodeURIComponent(seg)).join('/')
  return resourceType === 'image' ? rest : `${resourceType}/${rest}`
}
function publicUrl(key) {
  return `${PUBLIC_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`
}
function contentType(file) {
  const ext = path.extname(file).toLowerCase()
  return { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream'
}

function walk(dir, acc = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full, acc)
    else if (/\.(jpe?g|png|webp|gif|svg)$/i.test(name)) acc.push(full)
  }
  return acc
}

function score(cloud, local) {
  if (cloud.joined && cloud.joined === local.joined && cloud.joined.length >= 2) return 100
  if (cloud.joined && local.joined.startsWith(cloud.joined) && /^[0-9]?$/.test(local.joined.slice(cloud.joined.length)) && cloud.joined.length >= 4) return 90
  const cjkHit = cloud.cjk.find((c) => local.cjk.some((l) => l.includes(c) || c.includes(l)))
  const latHit = cloud.latin.filter((w) => w.length >= 3 && local.latin.includes(w))
  const joinedLocal = local.latin.join('')
  if (cloud.joined && cloud.joined === joinedLocal && cloud.joined.length >= 4) return 95
  let s = 0
  if (cjkHit) s += 50 + cjkHit.length * 5
  if (latHit.length) s += latHit.reduce((n, w) => n + w.length, 0)
  if (cloud.cjk.length && !cjkHit) {
    s = latHit.length >= 2 ? 45 : 0
  }
  if (s && !cloud.cjk.length && latHit.length === 0) s = 0
  return s
}

function pick(cloud, pool) {
  let best = []
  let bestScore = 0
  for (const local of pool) {
    const s = score(cloud, local)
    if (s > bestScore) { bestScore = s; best = [local] }
    else if (s === bestScore && s > 0) best.push(local)
  }
  if (best.length > 1 && cloud.cjk.length) {
    const withCjk = best.filter((b) => b.cjk.some((l) => cloud.cjk.some((c) => l.includes(c) || c.includes(l))))
    if (withCjk.length) best = withCjk
  }
  if (best.length > 1) {
    const plain = best.filter((b) => !/copy/i.test(b.name) && !/ \./.test(b.name) && !/(^|[^\d])\d+(\.[a-z0-9]+)?$/i.test(b.name))
    if (plain.length) best = plain
  }
  if (best.length > 1) {
    const exact = best.filter((b) => b.joined === cloud.joined)
    if (exact.length === 1) best = exact
  }
  if (bestScore >= 40 && best.length === 1) return best[0]
  if (pool.length === 1 && bestScore >= 10) return pool[0]
  const byToken = pool.filter((b) => cloud.joined.length >= 4 && b.joined.length >= 4 && (b.latin.includes(cloud.joined) || b.joined.startsWith(cloud.joined) || cloud.joined.startsWith(b.joined)))
  if (byToken.length === 1) return byToken[0]
  const close = pool.filter((b) => b.joined.length > 8 && editDistance(b.joined, cloud.joined) <= 1)
  if (close.length === 1) return close[0]
  return null
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 9
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 0; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1])
    }
  }
  return dp[a.length][b.length]
}

function buildPlan() {
  const locals = walk(ROOT).map((f) => {
    const rel = f.slice(ROOT.length + 1)
    const kind = rel.startsWith('1:1') ? 'square' : rel.startsWith('3:2') ? 'hero' : rel.startsWith('cover') ? 'cover' : 'icon'
    return { f, name: path.basename(f), kind, ...tokens(path.basename(f)) }
  })
  const squares = locals.filter((l) => l.kind === 'square')
  const heroes = locals.filter((l) => l.kind === 'hero')
  const urls = [...new Set([
    ...require(REPORT).uniqueUrls,
    ...(fs.existsSync(EXTRA) ? require(EXTRA) : []),
  ])]
  const matched = []
  const missing = []
  for (const url of urls) {
    const item = cloudItem(url)
    if (!/\.(jpe?g|png|webp|gif|svg)$/i.test(item.file)) {
      missing.push(item)
      continue
    }
    const isHero = item.folder === 'artists/hero' || item.file.startsWith('hero_')
    let pool = []
    if (item.folder === 'category_covers') {
      const which = item.base.match(/category_(male|female|group)/)
      pool = which ? squares.filter((l) => l.name.includes(`category_${which[1]}`)) : []
    } else if (isHero) pool = heroes
    else if (item.folder === 'artists' || item.folder === 'game_artists') pool = squares
    const local = pool.length ? pick(item, pool) : null
    if (local) matched.push({ item, local })
    else missing.push(item)
  }
  return { matched, missing }
}

function replaceDeep(value, map) {
  if (typeof value === 'string') return value.replace(CLOUDINARY_RE, (u) => map[u] || u)
  if (Array.isArray(value)) return value.map((v) => replaceDeep(v, map))
  if (value && typeof value === 'object'
    && !(value instanceof admin.firestore.Timestamp)
    && !(value instanceof admin.firestore.GeoPoint)
    && !(value instanceof admin.firestore.DocumentReference)) {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = replaceDeep(v, map)
    return out
  }
  return value
}

async function rewrite(map) {
  const cols = await db.listCollections()
  let written = 0
  const state = { batch: db.batch(), pending: 0 }

  async function commitBatch() {
    const current = state.batch
    const count = state.pending
    state.batch = db.batch()
    state.pending = 0
    if (!count) return
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        await current.commit()
        written += count
        console.log('rewrote', written)
        return
      } catch (err) {
        console.log(`batch commit failed (attempt ${attempt}): ${err.message}`)
        if (attempt === 4) throw err
        await new Promise((r) => setTimeout(r, attempt * 2000))
      }
    }
  }

  for (const col of cols) {
    if (col.id === 'pageViews') continue
    state.batch = db.batch()
    state.pending = 0
    let last = null
    for (;;) {
      let q = col.orderBy(admin.firestore.FieldPath.documentId()).limit(100)
      if (last) q = q.startAfter(last)
      const snap = await q.get()
      if (snap.empty) break
      for (const doc of snap.docs) {
        const data = doc.data()
        const blob = JSON.stringify(data)
        if (!blob.includes('res.cloudinary.com')) continue
        const next = replaceDeep(data, map)
        const update = {}
        for (const key of Object.keys(data)) {
          if (JSON.stringify(next[key]) !== JSON.stringify(data[key])) update[key] = next[key]
        }
        if (!Object.keys(update).length) continue
        state.batch.update(doc.ref, update)
        state.pending++
        if (state.pending === 20) await commitBatch()
      }
      last = snap.docs[snap.docs.length - 1]
      if (snap.size < 100) break
    }
    await commitBatch()
    console.log('checked', col.id)
  }
  console.log('documents updated', written)
}

async function main() {
  const { matched, missing } = buildPlan()
  console.log('matched', matched.length, 'unrecovered', missing.length)
  if (DRY) {
    const odd = matched.filter(({ item, local }) => item.joined !== local.joined && !local.joined.startsWith(item.joined) && !item.joined.startsWith(local.joined))
    console.log('\nmatches where the filename differs:')
    for (const { item, local } of odd) console.log(item.file, '=>', local.name)
  }
  const byFolder = {}
  for (const m of missing) (byFolder[m.folder] = byFolder[m.folder] || []).push(m.file)
  for (const [folder, files] of Object.entries(byFolder)) {
    console.log(`\n# ${folder} (${files.length})`)
    files.sort().forEach((f) => console.log(f))
  }
  if (DRY) return

  if (process.argv.includes('--rewrite-only')) {
    const map = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../cloudinary-to-r2-map.json'), 'utf8'))
    await rewrite(map)
    return
  }

  const map = {}
  let n = 0
  for (const { item, local } of matched) {
    const key = keyFromUrl(item.url)
    const body = fs.readFileSync(local.f)
    await r2.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType(local.f),
      CacheControl: 'public, max-age=31536000, immutable',
    }))
    map[item.url] = publicUrl(key)
    n++
    if (n % 50 === 0) console.log('uploaded', n)
  }
  console.log('uploaded', n)
  fs.writeFileSync(path.resolve(__dirname, '../cloudinary-to-r2-map.json'), JSON.stringify(map, null, 2))
  await rewrite(map)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
