/**
 * Mobile-compatible Web Audio & SpeechSynthesis coaching engine with
 * gesture-based audio unlock, sustained-deviation debounce, and cooldown throttling.
 */

export const AUDIO_MODES = ["voice", "chime", "muted"]

export const POSTURE_CUES = {
  "Forward Head Posture": "Pull your chin back",
  "Slouching / Rounded Back": "Sit upright and lift your chest",
  "Uneven Shoulder Alignment": "Level your shoulders",
  "Left / Right Side Leaning": "Center your torso upright",
  "Incorrect Forward Bending": "Keep your back neutral when bending",
  "Incorrect Lifting Posture": "Bend your knees and keep your spine straight",
}

const SUSTAINED_POOR_MS = 5000
const COOLDOWN_MS = 20000
const RECOVERY_CONFIRM_MS = 1800

export class PostureAudioCoach {
  constructor() {
    this.audioCtx = null
    this.poorSinceMs = null
    this.goodSinceMs = null
    this.lastAlertMs = null
    this.awaitingRecoveryConfirm = false
  }

  reset() {
    this.poorSinceMs = null
    this.goodSinceMs = null
    this.lastAlertMs = null
    this.awaitingRecoveryConfirm = false
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore speech cleanup issues on restricted browsers
      }
    }
  }

  /**
   * Must be invoked directly inside a user tap/click handler so iOS Safari and Android Chrome unlock audio.
   */
  unlock() {
    if (typeof window === "undefined") return
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (AudioCtx) {
        if (!this.audioCtx) {
          this.audioCtx = new AudioCtx()
        }
        if (this.audioCtx.state === "suspended") {
          this.audioCtx.resume().catch(() => {})
        }
        // Play an inaudible pulse to unlock Web Audio output
        const osc = this.audioCtx.createOscillator()
        const gain = this.audioCtx.createGain()
        gain.gain.setValueAtTime(0.0001, this.audioCtx.currentTime)
        osc.connect(gain)
        gain.connect(this.audioCtx.destination)
        osc.start()
        osc.stop(this.audioCtx.currentTime + 0.02)
      }
    } catch {
      // Ignore if AudioContext is unavailable
    }

    try {
      if (window.speechSynthesis) {
        const primer = new SpeechSynthesisUtterance("")
        primer.volume = 0
        window.speechSynthesis.speak(primer)
      }
    } catch {
      // Ignore SpeechSynthesis unlock issues
    }
  }

  playTone(type = "alert") {
    if (!this.audioCtx) return
    try {
      if (this.audioCtx.state === "suspended") {
        this.audioCtx.resume().catch(() => {})
      }
      const now = this.audioCtx.currentTime
      const notes = type === "confirm" ? [523.25, 659.25] : [440, 349.23]

      notes.forEach((freq, idx) => {
        const osc = this.audioCtx.createOscillator()
        const gain = this.audioCtx.createGain()
        osc.type = "sine"
        const start = now + idx * 0.14
        osc.frequency.setValueAtTime(freq, start)

        gain.gain.setValueAtTime(0.001, start)
        gain.gain.exponentialRampToValueAtTime(0.11, start + 0.03)
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24)

        osc.connect(gain)
        gain.connect(this.audioCtx.destination)
        osc.start(start)
        osc.stop(start + 0.25)
      })
    } catch {
      // Ignore Web Audio playback errors
    }
  }

  speakCue(text) {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      this.playTone("alert")
      return
    }
    try {
      if (window.speechSynthesis.speaking) {
        window.speechSynthesis.cancel()
      }
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.rate = 1.0
      utterance.pitch = 1.0
      utterance.volume = 0.9
      window.speechSynthesis.speak(utterance)
    } catch {
      this.playTone("alert")
    }
  }

  /**
   * Evaluates live posture state and triggers Voice / Chime feedback with debounce and cooldown.
   * Returns any newly triggered cue string for optional HUD display.
   */
  evaluate({ detected, category, mode, nowMs = Date.now() }) {
    if (!detected || mode === "muted") {
      this.poorSinceMs = null
      this.goodSinceMs = null
      return null
    }

    const isPoor = Boolean(category && category !== "Good Posture")

    if (isPoor) {
      this.goodSinceMs = null
      if (this.poorSinceMs === null) {
        this.poorSinceMs = nowMs
        return null
      }

      const sustainedMs = nowMs - this.poorSinceMs
      const cooldownElapsed = this.lastAlertMs === null || nowMs - this.lastAlertMs >= COOLDOWN_MS

      if (sustainedMs >= SUSTAINED_POOR_MS && cooldownElapsed) {
        const cue = POSTURE_CUES[category] || "Adjust your posture"
        this.lastAlertMs = nowMs
        this.awaitingRecoveryConfirm = true

        if (mode === "voice") {
          this.speakCue(cue)
        } else if (mode === "chime") {
          this.playTone("alert")
        }
        return { type: "alert", message: cue }
      }
      return null
    }

    // Returned to Good Posture
    this.poorSinceMs = null
    if (this.awaitingRecoveryConfirm) {
      if (this.goodSinceMs === null) {
        this.goodSinceMs = nowMs
        return null
      }
      if (nowMs - this.goodSinceMs >= RECOVERY_CONFIRM_MS) {
        this.awaitingRecoveryConfirm = false
        this.goodSinceMs = null
        if (mode === "voice") {
          this.speakCue("Good posture restored")
        } else if (mode === "chime") {
          this.playTone("confirm")
        }
        return { type: "confirm", message: "Good posture restored" }
      }
    }

    return null
  }
}
