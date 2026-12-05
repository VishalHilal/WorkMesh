import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { stripMarkdownForSpeech, useVoiceInteraction } from './useVoiceInteraction'

describe('stripMarkdownForSpeech', () => {
  it('removes markdown formatting and inline source citations for natural TTS', () => {
    const raw = '## Leave Policy\nEmployees get **12 days** [Source: chk_1]. See [handbook](https://example.com).'
    expect(stripMarkdownForSpeech(raw)).toBe(
      'Leave Policy Employees get 12 days . See handbook.'
    )
  })
})

describe('useVoiceInteraction', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('reports error gracefully when SpeechRecognition is unsupported', () => {
    const onError = vi.fn()
    const { result } = renderHook(() => useVoiceInteraction({ onError }))

    act(() => {
      result.current.startListening()
    })

    expect(onError).toHaveBeenCalledWith(
      'Voice input is not supported in this browser. Please use Chrome or Edge.'
    )
  })

  it('captures speech recognition transcript and invokes onFinalTranscript', () => {
    const instances: Array<{
      onresult: ((e: unknown) => void) | null
      onend: (() => void) | null
      start: ReturnType<typeof vi.fn>
      stop: ReturnType<typeof vi.fn>
      abort: ReturnType<typeof vi.fn>
    }> = []

    class MockSpeechRecognition {
      continuous = false
      interimResults = true
      lang = 'en-US'
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      start = vi.fn()
      stop = vi.fn()
      abort = vi.fn()
      constructor() {
        instances.push(this)
      }
    }

    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition)

    const onInterim = vi.fn()
    const onFinal = vi.fn()
    const { result } = renderHook(() =>
      useVoiceInteraction({
        onInterimTranscript: onInterim,
        onFinalTranscript: onFinal,
      })
    )

    act(() => {
      result.current.startListening()
    })

    expect(result.current.isListening).toBe(true)
    expect(instances).toHaveLength(1)

    act(() => {
      instances[0].onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: 'What is our leave policy?' } }],
      })
      instances[0].onend?.()
    })

    expect(onInterim).toHaveBeenCalledWith('What is our leave policy?')
    expect(onFinal).toHaveBeenCalledWith('What is our leave policy?')
    expect(result.current.isListening).toBe(false)
  })

  it('speaks cleaned text via speechSynthesis and stops cleanly', () => {
    const speakMock = vi.fn()
    const cancelMock = vi.fn()
    class MockUtterance {
      text: string
      lang = 'en-US'
      rate = 1
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }

    vi.stubGlobal('speechSynthesis', { speak: speakMock, cancel: cancelMock })
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance)

    const { result } = renderHook(() => useVoiceInteraction({}))

    act(() => {
      result.current.speak('msg_1', '**Hello** team [Source: c1]')
    })

    expect(cancelMock).toHaveBeenCalled()
    expect(speakMock).toHaveBeenCalledTimes(1)
    expect(result.current.speakingMessageId).toBe('msg_1')

    act(() => {
      result.current.stopSpeaking()
    })

    expect(result.current.speakingMessageId).toBeNull()
  })
})
