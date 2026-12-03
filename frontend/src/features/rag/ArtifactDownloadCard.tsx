import { Download, FileSpreadsheet, FileText } from 'lucide-react'
import type { ArtifactPayload } from './types'

interface ArtifactDownloadCardProps {
  artifact: ArtifactPayload
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function ArtifactDownloadCard({ artifact }: ArtifactDownloadCardProps) {
  const handleDownload = () => {
    const binary = window.atob(artifact.content_base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    const blob = new Blob([bytes], { type: artifact.mime_type })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = artifact.file_name
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  const isSheet = artifact.format === 'csv' || artifact.format === 'xlsx'

  return (
    <div
      data-testid="artifact-download-card"
      className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200/80 bg-white px-4 py-3 shadow-2xs"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center shrink-0">
          {isSheet ? <FileSpreadsheet className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900 truncate">{artifact.file_name}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
              {artifact.format}
            </span>
            <span className="text-[11px] text-slate-400">{formatBytes(artifact.file_size)}</span>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={handleDownload}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Download {artifact.format.toUpperCase()}</span>
      </button>
    </div>
  )
}
