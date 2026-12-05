import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MermaidDiagramCard } from './MermaidDiagramCard'

const { mockRender, mockInitialize } = vi.hoisted(() => ({
  mockRender: vi.fn(),
  mockInitialize: vi.fn(),
}))

vi.mock('mermaid', () => ({
  default: {
    initialize: mockInitialize,
    render: mockRender,
  },
}))

describe('MermaidDiagramCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRender.mockResolvedValue({
      svg: '<svg data-testid="rendered-svg" width="200" height="100"><rect width="200" height="100"/></svg>',
    })
  })

  it('renders the Mermaid SVG diagram and supports zoom controls', async () => {
    render(<MermaidDiagramCard chart={'flowchart TD\n  A[Start] --> B[End]'} />)

    await waitFor(() => {
      expect(screen.getByTestId('mermaid-svg-container').innerHTML).toContain('rendered-svg')
    })

    expect(screen.getByTestId('mermaid-zoom-label')).toHaveTextContent('100%')

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in diagram' }))
    expect(screen.getByTestId('mermaid-zoom-label')).toHaveTextContent('125%')

    fireEvent.click(screen.getByRole('button', { name: 'Zoom out diagram' }))
    expect(screen.getByTestId('mermaid-zoom-label')).toHaveTextContent('100%')

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in diagram' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset diagram zoom' }))
    expect(screen.getByTestId('mermaid-zoom-label')).toHaveTextContent('100%')
  })

  it('toggles between rendered diagram and raw Mermaid code', async () => {
    const source = 'sequenceDiagram\n  Alice->>Bob: Hello'
    render(<MermaidDiagramCard chart={source} />)

    await waitFor(() => {
      expect(screen.getByTestId('mermaid-svg-container')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Code' }))
    expect(screen.queryByTestId('mermaid-svg-container')).not.toBeInTheDocument()
    expect(screen.getByText(/sequenceDiagram/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Diagram' }))
    expect(screen.getByTestId('mermaid-svg-container')).toBeInTheDocument()
  })

  it('exports SVG when SVG button is clicked', async () => {
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-svg')
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    render(<MermaidDiagramCard chart={'flowchart LR\n  A --> B'} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'SVG' })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'SVG' }))
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-svg')

    createObjectURLSpy.mockRestore()
    revokeObjectURLSpy.mockRestore()
  })

  it('falls back cleanly to code view if Mermaid fails to parse', async () => {
    mockRender.mockRejectedValueOnce(new Error('Syntax error in graph'))

    render(<MermaidDiagramCard chart={'invalid %%% diagram'} />)

    await waitFor(() => {
      expect(screen.getByText(/Diagram preview unavailable/i)).toBeInTheDocument()
    })
    expect(screen.getByText('invalid %%% diagram')).toBeInTheDocument()
  })
})
