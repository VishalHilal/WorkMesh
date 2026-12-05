import { useCallback, useEffect, useRef, useState } from 'react'

interface SpeechRecognitionAlternativeLike {
  transcript: string
}

interface SpeechRecognitionResultLike {
  isFinal: boolean
  0: SpeechRecognitionAlternativeLike
}

interface SpeechRecognitionEventLike {
  resultIndex: number
  results: ArrayLike<SpeechRecognitionResultLike>
}

interface SpeechRecognitionErrorEventLike {
  error: string
}

interface SpeechRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function stripMarkdownForSpeech(markdown: string): string {
  return markdown
    .replace(/\[Source:\s*[^\]]+\]/gi, '')
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

interface UseVoiceInteractionOptions {
  onInterimTranscript?: (text: string) => void
  onFinalTranscript?: (text: string) => void
  onError?: (message: string) => void
}

export function useVoiceInteraction({
  onInterimTranscript,
  onFinalTranscript,
  onError,
}: UseVoiceInteractionOptions) {
  const [voiceMode, setVoiceMode] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null)

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const onInterimRef = useRef(onInterimTranscript)
  const onFinalRef = useRef(onFinalTranscript)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onInterimRef.current = onInterimTranscript
    onFinalRef.current = onFinalTranscript
    onErrorRef.current = onError
  }, [onInterimTranscript, onFinalTranscript, onError])

  const sttSupported = getSpeechRecognitionCtor() !== null
  const ttsSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setSpeakingMessageId(null)
  }, [])

  const speak = useCallback(
    (messageId: string, text: string) => {
      if (!ttsSupported) {
        onErrorRef.current?.('Text-to-speech is not supported in this browser.')
        return
      }
      const cleanText = stripMarkdownForSpeech(text)
      if (!cleanText) return

      window.speechSynthesis.cancel()
      const utterance = new window.SpeechSynthesisUtterance(cleanText)
      utterance.lang = 'en-US'
      utterance.rate = 1.0
      utterance.onend = () => {
        setSpeakingMessageId((prev) => (prev === messageId ? null : prev))
      }
      utterance.onerror = () => {
        setSpeakingMessageId((prev) => (prev === messageId ? null : prev))
      }
      setSpeakingMessageId(messageId)
      window.speechSynthesis.speak(utterance)
    },
    [ttsSupported]
  )

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop()
    setIsListening(false)
  }, [])

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      onErrorRef.current?.('Voice input is not supported in this browser. Please use Chrome or Edge.')
      return
    }

    stopSpeaking()
    recognitionRef.current?.abort()

    const recognition = new Ctor()
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = 'en-US'

    let finalAccumulated = ''

    recognition.onresult = (event) => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i]
        const transcript = res[0]?.transcript ?? ''
        if (res.isFinal) {
          finalAccumulated += `${transcript} `
        } else {
          interim += transcript
        }
      }
      const combined = `${finalAccumulated}${interim}`.trim()
      if (combined) {
        onInterimRef.current?.(combined)
      }
    }

    recognition.onerror = (event) => {
      setIsListening(false)
      if (event.error === 'not-allowed') {
        onErrorRef.current?.('Microphone access was denied. Please allow microphone permissions.')
      } else if (event.error === 'no-speech') {
        onErrorRef.current?.('No speech detected. Please try speaking again.')
      } else if (event.error !== 'aborted') {
        onErrorRef.current?.('Voice recognition failed. Please try again.')
      }
    }

    recognition.onend = () => {
      setIsListening(false)
      const finalText = finalAccumulated.trim()
      if (finalText) {
        onFinalRef.current?.(finalText)
      }
    }

    recognitionRef.current = recognition
    setIsListening(true)
    try {
      recognition.start()
    } catch {
      setIsListening(false)
      onErrorRef.current?.('Unable to start microphone input.')
    }
  }, [stopSpeaking])

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort()
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [])

  return {
    voiceMode,
    setVoiceMode,
    isListening,
    speakingMessageId,
    sttSupported,
    ttsSupported,
    startListening,
    stopListening,
    speak,
    stopSpeaking,
  }
}
