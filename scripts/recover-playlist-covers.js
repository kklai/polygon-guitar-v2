#!/usr/bin/env node
/**
 * Upload the playlist covers the user matched and point Firestore at them.
 * Usage: node scripts/recover-playlist-covers.js
 */
require('dotenv').config({ path: '.env.local' })
const fs = require('fs')
const path = require('path')
const admin = require('firebase-admin')
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3')

const COVER_DIR = path.join(process.env.HOME, 'Downloads/polygon-images/cover')
const PAIRS = [
  ['經典入門結他歌', 'playlist cover-04.jpg'],
  ['80年代經典金曲', 'playlist cover-22.jpg'],
  ['2000年代廣東歌', 'playlist cover-01.jpg'],
  ['90年代勁歌金曲', 'playlist cover-02.jpg'],
  ['2024年度之歌', 'playlist cover-09.jpg'],
  ['最近上架', 'playlist cover-07.jpg'],
  ['苦情歌集', 'playlist cover-12.jpg'],
  ['音樂 大同', 'playlist cover-06.jpg'],
  ['戀愛等高線', 'playlist cover-20.jpg'],
  ['給前度的歌', 'playlist cover-25.jpg'],
  ['歷年叱咤十大', '叱咤十大playlist-03.jpg'],
  ['最新廣東歌', 'playlist cover-21.jpg'],
  ['黃偉文作品', 'playlist cover-16.jpg'],
  ['兒歌', '兒歌.jpg'],
  ['勁浪漫超溫馨', 'playlist cover-13.jpg'],
  ['Guarantee好聽', 'playlist cover-19.jpg'],
  ['2025年度之歌', 'playlist cover-08.jpg'],
  ['最愛陳奕迅', 'playlist cover-03.jpg'],
  ['MC世一', 'playlist cover-10.jpg'],
  ['兵歌', 'playlist cover-23.jpg'],
  ['給缺席的人', 'playlist cover-14.jpg'],
  ['深夜結他練習', 'playlist cover-05.jpg'],
  ['林夕作品', 'playlist cover-17.jpg'],
  ['hocc的滿地回憶', 'Keung BB ig-03.jpg'],
]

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

function norm(s) {
  return String(s || '').replace(/[\s_.．·・]+/g, '').toLowerCase()
}
function contentType(file) {
  const ext = path.extname(file).toLowerCase()
  return ext === '.png' ? 'image/png' : 'image/jpeg'
}
function publicUrl(key) {
  return `${PUBLIC_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`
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
        if (!blob.includes('res.cloudinary.com/drld2cjpo')) continue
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
  }
  console.log('documents updated', written)
}

async function main() {
  const report = require('../cloudinary-migration-report.json')
  const snap = await db.collection('playlists').get()
  const byTitle = new Map()
  snap.forEach((doc) => {
    const title = doc.data().title || doc.data().name || ''
    byTitle.set(norm(title), { id: doc.id, title, data: doc.data() })
  })

  const map = {}
  for (let i = 0; i < PAIRS.length; i++) {
    const [title, file] = PAIRS[i]
    const playlist = byTitle.get(norm(title))
    if (!playlist) throw new Error('Playlist not found: ' + title)
    const local = path.join(COVER_DIR, file)
    if (!fs.existsSync(local)) throw new Error('File not found: ' + file)
    const key = `playlist_covers/${norm(title)}_${Date.now()}_${i}${path.extname(file).toLowerCase()}`
    await r2.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: fs.readFileSync(local),
      ContentType: contentType(file),
      CacheControl: 'public, max-age=31536000, immutable',
    }))
    const url = publicUrl(key)
    const oldUrls = new Set()
    const current = playlist.data.coverImage || playlist.data.image || ''
    if (current.includes('res.cloudinary.com')) oldUrls.add(current)
    const titleNorm = norm(title)
    for (const doc of report.docs) {
      for (const found of doc.found) {
        const base = decodeURIComponent(found.url.split('/').pop()).replace(/_\d{10,}\.[a-z0-9]+$/i, '')
        if (norm(base) === titleNorm) oldUrls.add(found.url)
      }
    }
    for (const oldUrl of oldUrls) map[oldUrl] = url
    console.log(playlist.title, '<-', file, `(${oldUrls.size} old links)`)
  }
  await rewrite(map)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
