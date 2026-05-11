import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import Head from 'next/head'
import html2canvas from 'html2canvas'
import Layout from '@/components/Layout'
import AdminGuard from '@/components/AdminGuard'
import Link from '@/components/Link'
import WeeklyChartPoster from '@/components/WeeklyChartPoster'
import { getTab } from '@/lib/tabs'
import { getSongThumbnail } from '@/lib/getSongThumbnail'
import { ArrowLeft, ChevronDown, ChevronUp, Trash2, Download } from 'lucide-react'

const DRAFT_KEY = 'pg_weekly_chart_draft'

function emptyChart() {
  return Array(10).fill(null)
}

function preloadCoverUrls(urls) {
  return Promise.all(
    urls.filter(Boolean).map(
      (url) =>
        new Promise((resolve) => {
          const img = new Image()
          img.crossOrigin = 'anonymous'
          img.onload = () => resolve()
          img.onerror = () => resolve()
          img.src = url
        })
    )
  )
}

export default function WeeklyChartAdminPage() {
  const posterRef = useRef(null)
  /** Skip persisting until draft restore finishes (avoid wiping localStorage). */
  const skipPersistRef = useRef(true)
  const draftRestoreRanRef = useRef(false)
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [tabs, setTabs] = useState([])
  const [artists, setArtists] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [chart, setChart] = useState(emptyChart)
  const [exporting, setExporting] = useState(false)
  const [message, setMessage] = useState(null)

  const showMessage = useCallback((text, type = 'success') => {
    setMessage({ text, type })
    setTimeout(() => setMessage(null), 5000)
  }, [])

  const artistById = useMemo(() => {
    const m = new Map()
    for (const a of artists) {
      if (a.id) m.set(a.id, a)
    }
    return m
  }, [artists])

  const resolveArtistName = useCallback(
    (tab) => {
      if (tab.artistName) return tab.artistName
      const aid = tab.artistId
      if (aid && artistById.has(aid)) return artistById.get(aid).name || '—'
      return '—'
    },
    [artistById]
  )

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/search-data')
        if (!res.ok) throw new Error(res.statusText)
        const data = await res.json()
        if (cancelled) return
        setTabs(Array.isArray(data.tabs) ? data.tabs : [])
        setArtists(Array.isArray(data.artists) ? data.artists : [])
      } catch (e) {
        console.error(e)
        showMessage('載入歌曲資料失敗：' + (e.message || '未知錯誤'), 'error')
      } finally {
        if (!cancelled) setCatalogLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [showMessage])

  const slotFromTab = useCallback(
    async (tab) => {
      const full = await getTab(tab.id, { skipCache: false })
      if (!full) return null
      const art = full.artistId ? artistById.get(full.artistId) : null
      const artistPhoto = art?.photo || null
      const coverUrl = getSongThumbnail(full, { artistPhoto }) || null
      return {
        id: full.id,
        title: full.title || '—',
        artistName: full.artistName || art?.name || resolveArtistName({ ...tab, ...full }),
        coverUrl
      }
    },
    [artistById, resolveArtistName]
  )

  // Restore draft once catalog is ready (avoid race with persist effect)
  useEffect(() => {
    if (catalogLoading || typeof window === 'undefined') return
    if (draftRestoreRanRef.current) return
    draftRestoreRanRef.current = true

    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) {
      skipPersistRef.current = false
      return
    }

    let cancelled = false
    try {
      const ids = JSON.parse(raw)
      if (!Array.isArray(ids) || ids.length !== 10) {
        skipPersistRef.current = false
        return
      }

      ;(async () => {
        try {
          const next = emptyChart()
          for (let i = 0; i < 10; i++) {
            const id = ids[i]
            if (!id) continue
            const full = await getTab(id)
            if (!full || cancelled) continue
            const art = full.artistId ? artistById.get(full.artistId) : null
            const coverUrl = getSongThumbnail(full, { artistPhoto: art?.photo || null }) || null
            next[i] = {
              id: full.id,
              title: full.title || '—',
              artistName: full.artistName || art?.name || '—',
              coverUrl
            }
          }
          if (!cancelled) {
            setChart(next)
            showMessage('已還原上次編輯草稿')
          }
        } finally {
          skipPersistRef.current = false
        }
      })()
    } catch {
      skipPersistRef.current = false
    }

    return () => {
      cancelled = true
    }
  }, [catalogLoading, artistById, showMessage])

  useEffect(() => {
    if (skipPersistRef.current || typeof window === 'undefined') return
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify(chart.map((s) => (s && s.id ? s.id : null)))
      )
    } catch (_) {}
  }, [chart])

  const filteredTabs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (q.length < 1) return []
    return tabs
      .filter((t) => {
        const title = (t.title || '').toLowerCase()
        const slim = { ...t, artistName: resolveArtistName(t) }
        const an = (slim.artistName || '').toLowerCase()
        return title.includes(q) || an.includes(q)
      })
      .slice(0, 40)
  }, [tabs, searchQuery, resolveArtistName])

  const addTab = async (tab) => {
    if (chart.some((s) => s && s.id === tab.id)) {
      showMessage('此曲已在榜單中', 'error')
      return
    }
    const emptyIdx = chart.findIndex((s) => !s)
    if (emptyIdx === -1) {
      showMessage('榜單已滿（10 首）', 'error')
      return
    }
    try {
      const slot = await slotFromTab(tab)
      if (!slot) {
        showMessage('無法載入樂譜', 'error')
        return
      }
      setChart((prev) => {
        const next = [...prev]
        next[emptyIdx] = slot
        return next
      })
      showMessage(`已加入：${slot.title}`)
    } catch (e) {
      showMessage('加入失敗：' + (e.message || '未知'), 'error')
    }
  }

  const removeAt = (index) => {
    setChart((prev) => {
      const next = [...prev]
      next[index] = null
      return next
    })
  }

  const moveUp = (index) => {
    if (index <= 0) return
    setChart((prev) => {
      const next = [...prev]
      ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
      return next
    })
  }

  const moveDown = (index) => {
    if (index >= 9) return
    setChart((prev) => {
      const next = [...prev]
      ;[next[index + 1], next[index]] = [next[index], next[index + 1]]
      return next
    })
  }

  const clearAll = () => {
    if (!confirm('清空全部 10 格？')) return
    setChart(emptyChart())
    try {
      localStorage.removeItem(DRAFT_KEY)
    } catch (_) {}
    showMessage('已清空')
  }

  const posterEntries = useMemo(
    () =>
      chart.map((slot, i) => ({
        title: slot?.title || '—',
        artistName: slot?.artistName || '—',
        coverUrl: i < 3 ? slot?.coverUrl || null : null
      })),
    [chart]
  )

  const chartComplete = chart.every((s) => s != null)

  const handleExportPng = async () => {
    if (!chartComplete) {
      showMessage('請填滿 10 首歌曲才可匯出', 'error')
      return
    }
    const el = posterRef.current
    if (!el) return
    const covers = chart.slice(0, 3).map((s) => s?.coverUrl).filter(Boolean)
    setExporting(true)
    try {
      await preloadCoverUrls(covers)
      const canvas = await html2canvas(el, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#FFD700',
        logging: false
      })
      await new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('toBlob failed'))
              return
            }
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `weekly-chart-${new Date().toISOString().slice(0, 10)}.png`
            a.click()
            URL.revokeObjectURL(url)
            resolve()
          },
          'image/png',
          1
        )
      })
      showMessage('PNG 已下載')
    } catch (e) {
      console.error(e)
      showMessage('匯出失敗：' + (e.message || '未知'), 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <AdminGuard>
      <Head>
        <title>本週熱彈圖表 | Polygon Admin</title>
      </Head>
      <Layout>
        <div className="mx-auto max-w-6xl px-4 py-6 md:px-8">
          <div className="mb-6 flex flex-wrap items-center gap-4">
            <Link
              href="/admin"
              className="inline-flex items-center gap-2 rounded-lg bg-[#282828] px-3 py-2 text-sm text-white hover:bg-[#3E3E3E]"
            >
              <ArrowLeft className="h-4 w-4" />
              管理台
            </Link>
            <h1 className="text-2xl font-bold text-white">本週熱彈圖表</h1>
          </div>

          {message && (
            <div
              className={`mb-4 rounded-lg px-4 py-3 text-sm ${
                message.type === 'error'
                  ? 'bg-red-900/40 text-red-200'
                  : 'bg-green-900/40 text-green-200'
              }`}
            >
              {message.text}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <div className="rounded-xl border border-neutral-800 bg-[#121212] p-4">
                <h2 className="mb-3 font-semibold text-white">搜尋樂譜</h2>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="歌名或歌手…"
                  disabled={catalogLoading}
                  className="mb-3 w-full rounded-lg bg-[#282828] px-4 py-2.5 text-white placeholder-[#666] outline-none ring-[#FFD700] focus:ring-2"
                />
                <div className="max-h-72 overflow-y-auto rounded-lg border border-neutral-800">
                  {catalogLoading ? (
                    <p className="p-4 text-neutral-500">載入中…</p>
                  ) : filteredTabs.length === 0 ? (
                    <p className="p-4 text-neutral-500">
                      {searchQuery.trim().length < 1 ? '輸入關鍵字搜尋' : '沒有結果'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-neutral-800">
                      {filteredTabs.map((t) => (
                        <li
                          key={t.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-white/5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-white">{t.title || '—'}</div>
                            <div className="truncate text-sm text-[#B3B3B3]">
                              {resolveArtistName(t)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => addTab(t)}
                            className="flex-shrink-0 rounded-lg bg-[#FFD700] px-3 py-1.5 text-sm font-medium text-black hover:bg-yellow-400"
                          >
                            加入
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-neutral-800 bg-[#121212] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="font-semibold text-white">榜單（1–10）</h2>
                  <button
                    type="button"
                    onClick={clearAll}
                    className="text-sm text-red-400 hover:text-red-300"
                  >
                    清空
                  </button>
                </div>
                <ul className="space-y-2">
                  {chart.map((slot, index) => (
                    <li
                      key={index}
                      className="flex items-center gap-2 rounded-lg bg-[#1a1a1a] px-3 py-2 text-sm"
                    >
                      <span className="w-6 flex-shrink-0 text-center font-bold text-[#FFD700]">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        {slot ? (
                          <>
                            <div className="truncate text-white">{slot.title}</div>
                            <div className="truncate text-xs text-[#B3B3B3]">{slot.artistName}</div>
                          </>
                        ) : (
                          <span className="text-neutral-500">（空）</span>
                        )}
                      </div>
                      <div className="flex flex-shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label="上移"
                          disabled={index === 0}
                          onClick={() => moveUp(index)}
                          className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                        >
                          <ChevronUp className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          aria-label="下移"
                          disabled={index === 9}
                          onClick={() => moveDown(index)}
                          className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                        >
                          <ChevronDown className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          aria-label="移除"
                          disabled={!slot}
                          onClick={() => removeAt(index)}
                          className="rounded p-1 text-neutral-400 hover:bg-red-900/50 hover:text-red-300 disabled:opacity-30"
                        >
                          <Trash2 className="h-5 w-5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={!chartComplete || exporting}
                  onClick={handleExportPng}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#FFD700] py-3 font-medium text-black hover:bg-yellow-400 disabled:opacity-40"
                >
                  <Download className="h-5 w-5" />
                  {exporting ? '匯出中…' : '下載 PNG'}
                </button>
                {!chartComplete && (
                  <p className="mt-2 text-center text-xs text-neutral-500">
                    填滿 10 首後可匯出（首三名會顯示專輯／封面圖）
                  </p>
                )}
              </div>
            </div>

            <div>
              <h2 className="mb-3 font-semibold text-white">預覽（與匯出一致）</h2>
              <div
                className="overflow-auto rounded-xl border border-neutral-800 bg-black/40 p-4"
                style={{ maxHeight: '85vh' }}
              >
                <div
                  style={{
                    width: 1080 * 0.42,
                    height: 1920 * 0.42,
                    position: 'relative'
                  }}
                >
                  <div
                    style={{
                      transform: 'scale(0.42)',
                      transformOrigin: 'top left',
                      position: 'absolute',
                      left: 0,
                      top: 0
                    }}
                  >
                    <WeeklyChartPoster ref={posterRef} entries={posterEntries} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Layout>
    </AdminGuard>
  )
}
