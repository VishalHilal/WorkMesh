import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { ArtifactDownloadCard } from './ArtifactDownloadCard'

describe('ArtifactDownloadCard', () => {
  it('renders inline PNG chart preview and download button for chart artifacts', () => {
    render(
      <ArtifactDownloadCard
        artifact={{
          file_name: 'department-spend.png',
          mime_type: 'image/png',
          format: 'png',
          file_size: 2048,
          content_base64: 'iVBORw0KGgo=',
        }}
      />
    )

    const img = screen.getByRole('img', { name: 'department-spend.png' })
    expect(img).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=')
    expect(screen.getByRole('button', { name: /Download PNG/i })).toBeInTheDocument()
  })
})
