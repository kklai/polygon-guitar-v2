import { forwardRef } from 'react'
import { Crown } from 'lucide-react'

const W = 1080
const H = 1920
const FOOTER_H = 112
const SIDE_W = 260

/**
 * Fixed-size portrait poster for 「本週熱彈」weekly chart PNG export.
 * @param {{ entries: Array<{ title: string, artistName: string, coverUrl?: string | null }> }} props — exactly 10 entries; coverUrl used for ranks 1–3 only
 */
const WeeklyChartPoster = forwardRef(function WeeklyChartPoster({ entries }, ref) {
  const top3 = entries.slice(0, 3)
  const rest = entries.slice(3, 10)

  const truncate = (s, max) => {
    if (!s) return ''
    if (s.length <= max) return s
    return `${s.slice(0, max - 1)}…`
  }

  return (
    <div
      ref={ref}
      data-weekly-chart-poster
      className="relative overflow-hidden bg-[#FFD700] text-black"
      style={{
        width: W,
        height: H,
        fontFamily:
          'ui-sans-serif, system-ui, -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif'
      }}
    >
      {/* Black left panel + curved edge into yellow */}
      <div
        className="absolute left-0 bg-black z-[1]"
        style={{
          top: 0,
          width: SIDE_W,
          height: H - FOOTER_H,
          borderBottomRightRadius: 96
        }}
      >
        <div
          className="flex h-full w-full items-center justify-center pt-8 pb-24"
        >
          <span
            className="font-black tracking-wider text-white select-none"
            style={{
              writingMode: 'vertical-rl',
              fontSize: 56,
              letterSpacing: '0.08em'
            }}
          >
            本週熱彈
          </span>
        </div>
      </div>

      {/* Main yellow content */}
      <div
        className="absolute z-[2] flex flex-col"
        style={{
          left: SIDE_W,
          top: 0,
          width: W - SIDE_W,
          height: H - FOOTER_H,
          paddingLeft: 28,
          paddingRight: 32,
          paddingTop: 36
        }}
      >
        {/* Top 3 */}
        <div className="flex flex-col gap-5">
          {top3.map((entry, i) => {
            const rank = i + 1
            const coverUrl = i < 3 ? entry.coverUrl : null
            return (
              <div key={rank} className="flex items-center gap-4">
                <div className="flex h-[52px] w-[52px] flex-shrink-0 items-center justify-center">
                  {rank === 1 ? (
                    <Crown className="h-11 w-11 text-black" fill="currentColor" strokeWidth={1.2} />
                  ) : (
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-black text-xl font-bold text-white">
                      {rank}
                    </div>
                  )}
                </div>
                <div
                  className="h-[108px] w-[108px] flex-shrink-0 overflow-hidden rounded-[10px] bg-neutral-300"
                  style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}
                >
                  {coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={coverUrl}
                      alt=""
                      className="h-full w-full object-cover"
                      crossOrigin="anonymous"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-3xl text-neutral-500">
                      🎸
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className="font-bold leading-tight text-black"
                    style={{ fontSize: 26, maxHeight: 72, overflow: 'hidden' }}
                  >
                    {truncate(entry.title || '—', 18)}
                  </div>
                  <div className="mt-1 text-[20px] leading-snug text-black/90">
                    {truncate(entry.artistName || '—', 22)}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Divider */}
        <div className="my-6 h-px w-full bg-neutral-400/80" />

        {/* Ranks 4–10: two columns — 4–7 left, 8–10 right */}
        <div className="flex flex-1 gap-6">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            {rest.slice(0, 4).map((entry, j) => {
              const rank = j + 4
              return (
                <div key={rank} className="flex gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-black text-sm font-bold text-white">
                    {rank}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold leading-snug text-black" style={{ fontSize: 19 }}>
                      {truncate(entry.title || '—', 16)}
                    </div>
                    <div className="mt-0.5 text-[17px] text-black/85">
                      {truncate(entry.artistName || '—', 20)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            {rest.slice(4, 7).map((entry, j) => {
              const rank = j + 8
              return (
                <div key={rank} className="flex gap-3">
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-black text-sm font-bold text-white">
                    {rank}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold leading-snug text-black" style={{ fontSize: 19 }}>
                      {truncate(entry.title || '—', 16)}
                    </div>
                    <div className="mt-0.5 text-[17px] text-black/85">
                      {truncate(entry.artistName || '—', 20)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div
        className="absolute bottom-0 left-0 right-0 z-[3] flex items-center justify-between bg-black px-6 text-white"
        style={{ height: FOOTER_H }}
      >
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/polygon-logo-icon-only.png"
            alt=""
            width={48}
            height={48}
            className="h-12 w-12 rounded-full object-contain"
          />
          <span className="text-xl font-bold tracking-wide">POLYGON</span>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-white/80 px-3 py-1.5 text-sm">
          <span aria-hidden>🌐</span>
          <span className="font-medium">polygon.guitars</span>
        </div>
      </div>
    </div>
  )
})

export default WeeklyChartPoster
export { W as WEEKLY_CHART_POSTER_W, H as WEEKLY_CHART_POSTER_H }
