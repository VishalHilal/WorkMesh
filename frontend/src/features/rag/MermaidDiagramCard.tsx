import { useEffect, useId, useState } from 'react'
import mermaid from 'mermaid'
import { Check, Code2, Copy, Download, Eye, Loader2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'

interface MermaidDiagramCardProps {
  chart: string
}

let mermaidInitialized = false
const svgCache = new Map<string, string>()

function cacheSvg(key: string, svg: string) {
  if (svgCache.size >= 100) {
    const firstKey = svgCache.keys().next().value
    if (firstKey !== undefined) svgCache.delete(firstKey)
  }
  svgCache.set(key, svg)
}

function ensureMermaidInitialized() {
  if (mermaidInitialized) return
  mermaid.initialize({
    startOnLoad: false,
    theme: 'neutral',
    securityLevel: 'strict',
    fontFamily: 'inherit',
  })
  mermaidInitialized = true
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function MermaidDiagramCard({ chart }: MermaidDiagramCardProps) {
  const reactId = useId()
  const trimmedChart = chart.trim()
  const [svg, setSvg] = useState<string>(() => svgCache.get(trimmedChart) ?? '')
  const [error, setError] = useState<string | null>(null)
  const [showCode, setShowCode] = useState(false)
  const [copied, setCopied] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [downloadingFormat, setDownloadingFormat] = useState<'svg' | 'png' | null>(null)
  const [downloadedFormat, setDownloadedFormat] = useState<'svg' | 'png' | null>(null)

  useEffect(() => {
    if (!trimmedChart || svgCache.has(trimmedChart)) return undefined
    let cancelled = false

    ensureMermaidInitialized()
    const safeId = `workmesh-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${Date.now()}`

    mermaid
      .render(safeId, trimmedChart)
      .then((result) => {
        if (!cancelled) {
          cacheSvg(trimmedChart, result.svg)
          setSvg(result.svg)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSvg('')
          setError(err instanceof Error ? err.message : 'Unable to render Mermaid diagram.')
        }
      })

    return () => {
      cancelled = true
    }
  }, [trimmedChart, reactId])

  const effectiveSvg = trimmedChart ? (svgCache.get(trimmedChart) ?? svg) : ''
  const effectiveError = trimmedChart ? error : 'Empty Mermaid diagram.'

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(chart)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  const markDownloaded = (fmt: 'svg' | 'png') => {
    setDownloadingFormat(null)
    setDownloadedFormat(fmt)
    window.setTimeout(() => {
      setDownloadedFormat((curr) => (curr === fmt ? null : curr))
    }, 1800)
  }

  const handleDownloadSvg = () => {
    if (!effectiveSvg || downloadingFormat) return
    setDownloadingFormat('svg')
    const blob = new Blob([effectiveSvg], { type: 'image/svg+xml;charset=utf-8' })
    triggerBlobDownload(blob, 'workmesh-diagram.svg')
    markDownloaded('svg')
  }

  const handleDownloadPng = () => {
    if (!effectiveSvg || downloadingFormat) return
    setDownloadingFormat('png')
    const svgBlob = new Blob([effectiveSvg], { type: 'image/svg+xml;charset=utf-8' })
    const svgUrl = URL.createObjectURL(svgBlob)
    const img = new Image()

    img.onload = () => {
      const scale = 2
      const width = Math.max(img.naturalWidth || 800, 320)
      const height = Math.max(img.naturalHeight || 480, 240)
      const canvas = document.createElement('canvas')
      canvas.width = width * scale
      canvas.height = height * scale
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.scale(scale, scale)
        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob((pngBlob) => {
          if (pngBlob) {
            triggerBlobDownload(pngBlob, 'workmesh-diagram.png')
            markDownloaded('png')
          } else {
            setDownloadingFormat(null)
          }
          URL.revokeObjectURL(svgUrl)
        }, 'image/png')
      } else {
        setDownloadingFormat(null)
        URL.revokeObjectURL(svgUrl)
      }
    }

    img.onerror = () => {
      setDownloadingFormat(null)
      URL.revokeObjectURL(svgUrl)
    }
    img.src = svgUrl
  }

  const showDiagram = Boolean(effectiveSvg) && !effectiveError && !showCode

  return (
    <div
      data-testid="mermaid-diagram-card"
      className="my-3 rounded-xl border border-slate-200/90 bg-white shadow-2xs overflow-hidden"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200/70 px-2 py-0.5 rounded">
            Mermaid Diagram
          </span>
          {showDiagram && (
            <span className="text-[11px] font-medium text-slate-500" data-testid="mermaid-zoom-label">
              {Math.round(zoom * 100)}%
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {showDiagram && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out diagram"
                title="Zoom out"
                className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in diagram"
                title="Zoom in"
                className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset diagram zoom"
                title="Reset zoom"
                className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowCode((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            {showDiagram ? (
              <>
                <Code2 className="w-3.5 h-3.5" />
                Code
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" />
                Diagram
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>

          {effectiveSvg && !effectiveError && (
            <>
              <button
                type="button"
                onClick={handleDownloadSvg}
                disabled={downloadingFormat !== null}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/70 transition-colors cursor-pointer disabled:opacity-60"
              >
                {downloadingFormat === 'svg' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : downloadedFormat === 'svg' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {downloadingFormat === 'svg' ? 'Exporting…' : downloadedFormat === 'svg' ? 'Saved' : 'SVG'}
              </button>
              <button
                type="button"
                onClick={handleDownloadPng}
                disabled={downloadingFormat !== null}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-60"
              >
                {downloadingFormat === 'png' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : downloadedFormat === 'png' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {downloadingFormat === 'png' ? 'Exporting…' : downloadedFormat === 'png' ? 'Saved' : 'PNG'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Body */}
      {showDiagram ? (
        <div className="p-4 overflow-auto max-h-[480px] bg-white">
          <div
            data-testid="mermaid-svg-container"
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
            className="inline-block min-w-full transition-transform duration-150"
            // Safe: mermaid.render uses securityLevel: 'strict'
            dangerouslySetInnerHTML={{ __html: effectiveSvg }}
          />
        </div>
      ) : !showCode && !effectiveError ? (
        <div className="p-4 text-xs text-slate-400 bg-white">Rendering diagram…</div>
      ) : (
        <div className="bg-slate-900 text-slate-100 p-3.5 overflow-x-auto">
          {effectiveError && (
            <p className="text-[11px] text-amber-300 mb-2 font-medium">
              Diagram preview unavailable — showing Mermaid source.
            </p>
          )}
          <pre className="text-xs font-mono leading-relaxed m-0">
            <code>{chart}</code>
          </pre>
        </div>
      )}
    </div>
  )
}
