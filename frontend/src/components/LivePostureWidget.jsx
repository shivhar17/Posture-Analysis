import React, { useState, useRef, useEffect, useCallback } from "react"
import {
  Video,
  Square,
  RefreshCw,
  Volume2,
  VolumeX,
  Bell,
  AlertCircle,
  Loader2,
  Maximize2,
  Minimize2,
} from "lucide-react"
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision"
import {
  analyzeLiveLandmarks,
  getContainedVideoRect,
  drawPoseSkeleton,
} from "../utils/livePostureAnalyzer"
import { PostureAudioCoach, AUDIO_MODES } from "../utils/audioCoach"

const DETECTION_INTERVAL_MS = 80 // ~12.5 FPS throttle for mobile efficiency

const AUDIO_META = {
  voice: { label: "Voice", icon: Volume2, title: "Voice Coaching Active (click for Chime)" },
  chime: { label: "Chime", icon: Bell, title: "Chime Alerts Active (click to Mute)" },
  muted: { label: "Mute", icon: VolumeX, title: "Audio Muted (click for Voice Coaching)" },
}

export default function LivePostureWidget() {
  const [isExpanded, setIsExpanded] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [isStartingCamera, setIsStartingCamera] = useState(false)
  const [isModelLoading, setIsModelLoading] = useState(false)
  const [facingMode, setFacingMode] = useState("user") // "user" (Front) | "environment" (Back)
  const [audioMode, setAudioMode] = useState("voice")
  const [cameraError, setCameraError] = useState(null)
  const [liveMetrics, setLiveMetrics] = useState(null)
  const [coachingToast, setCoachingToast] = useState(null)

  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const viewportRef = useRef(null)
  const streamRef = useRef(null)
  const landmarkerRef = useRef(null)
  const rafRef = useRef(null)
  const wakeLockRef = useRef(null)
  const lastDetectMsRef = useRef(0)
  const lastVideoTimeRef = useRef(-1)
  const latestLandmarksRef = useRef(null)
  const latestStatusRef = useRef("Good")
  const audioModeRef = useRef(audioMode)
  const isStreamingRef = useRef(isStreaming)
  const facingModeRef = useRef(facingMode)
  const toastTimerRef = useRef(null)
  const coachRef = useRef(null)

  const getCoach = useCallback(() => {
    if (!coachRef.current) {
      coachRef.current = new PostureAudioCoach()
    }
    return coachRef.current
  }, [])

  useEffect(() => {
    audioModeRef.current = audioMode
  }, [audioMode])

  useEffect(() => {
    isStreamingRef.current = isStreaming
  }, [isStreaming])

  useEffect(() => {
    facingModeRef.current = facingMode
  }, [facingMode])

  const isMirrored = facingMode === "user"

  const showCoachingToast = useCallback((cue) => {
    if (!cue) return
    setCoachingToast(cue)
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = setTimeout(() => {
      setCoachingToast(null)
    }, 3500)
  }, [])

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release()
      } catch {
        // Ignore release errors
      }
      wakeLockRef.current = null
    }
  }, [])

  const requestWakeLock = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.wakeLock?.request) {
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen")
      } catch {
        // Wake lock optional on unsupported devices / low battery mode
      }
    }
  }, [])

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [])

  const syncCanvasAndDraw = useCallback((landmarks = latestLandmarksRef.current, status = latestStatusRef.current) => {
    const container = viewportRef.current
    const canvas = canvasRef.current
    const video = videoRef.current
    if (!container || !canvas) return

    const rect = container.getBoundingClientRect()
    const cw = Math.max(1, Math.round(rect.width))
    const ch = Math.max(1, Math.round(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    const targetW = Math.round(cw * dpr)
    const targetH = Math.round(ch * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }

    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cw, ch)

    if (!landmarks || !video || !video.videoWidth || !video.videoHeight) return

    const drawRect = getContainedVideoRect(cw, ch, video.videoWidth, video.videoHeight)
    drawPoseSkeleton(ctx, landmarks, drawRect, status)
  }, [])

  const stopTracks = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          // Ignore track stop failures
        }
      })
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  const stopCamera = useCallback(() => {
    stopTracks()
    releaseWakeLock()
    coachRef.current?.reset()
    latestLandmarksRef.current = null
    latestStatusRef.current = "Good"
    lastVideoTimeRef.current = -1
    clearCanvas()
    setIsStreaming(false)
    setIsStartingCamera(false)
    setLiveMetrics(null)
    setCoachingToast(null)
  }, [stopTracks, releaseWakeLock, clearCanvas])

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      stopTracks()
      releaseWakeLock()
      coachRef.current?.reset()
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      if (landmarkerRef.current) {
        try {
          landmarkerRef.current.close()
        } catch {
          // Ignore cleanup errors
        }
        landmarkerRef.current = null
      }
    }
  }, [stopTracks, releaseWakeLock])

  // Whole-screen body scroll lock & Escape handler
  useEffect(() => {
    if (!isExpanded) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsExpanded(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [isExpanded])

  // Keep canvas synced across inline <-> whole-screen, orientation, and window resize
  useEffect(() => {
    const container = viewportRef.current
    if (!container) return

    const handleResize = () => {
      syncCanvasAndDraw()
    }

    let observer = null
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(handleResize)
      observer.observe(container)
    }
    window.addEventListener("resize", handleResize)
    window.addEventListener("orientationchange", handleResize)

    return () => {
      if (observer) observer.disconnect()
      window.removeEventListener("resize", handleResize)
      window.removeEventListener("orientationchange", handleResize)
    }
  }, [syncCanvasAndDraw])

  // Re-acquire wake lock if tab regains visibility while streaming
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && isStreamingRef.current) {
        requestWakeLock()
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => document.removeEventListener("visibilitychange", onVisibilityChange)
  }, [requestWakeLock])

  const ensureLandmarker = useCallback(async () => {
    if (landmarkerRef.current) return landmarkerRef.current
    setIsModelLoading(true)
    try {
      const vision = await FilesetResolver.forVisionTasks("/mediapipe/wasm")
      try {
        landmarkerRef.current = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: "/mediapipe/pose_landmarker_lite.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numPoses: 1,
        })
      } catch {
        // Fallback to CPU delegate when WebGL/GPU delegate is unavailable
        landmarkerRef.current = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: "/mediapipe/pose_landmarker_lite.task",
            delegate: "CPU",
          },
          runningMode: "VIDEO",
          numPoses: 1,
        })
      }
      return landmarkerRef.current
    } finally {
      setIsModelLoading(false)
    }
  }, [])

  const runDetectionLoop = useCallback(() => {
    const tick = () => {
      if (!isStreamingRef.current) return

      const video = videoRef.current
      const landmarker = landmarkerRef.current
      const nowPerf = performance.now()

      if (
        video &&
        landmarker &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        nowPerf - lastDetectMsRef.current >= DETECTION_INTERVAL_MS
      ) {
        lastDetectMsRef.current = nowPerf
        const videoTimestamp = Math.max(nowPerf, lastVideoTimeRef.current + 1)
        lastVideoTimeRef.current = videoTimestamp

        try {
          const result = landmarker.detectForVideo(video, videoTimestamp)
          const landmarks = result?.landmarks?.[0] || null
          latestLandmarksRef.current = landmarks

          if (landmarks) {
            const evaluation = analyzeLiveLandmarks(
              landmarks,
              video.videoWidth,
              video.videoHeight
            )
            setLiveMetrics(evaluation)
            latestStatusRef.current = evaluation.detected ? evaluation.status : "Warning"
            syncCanvasAndDraw(landmarks, latestStatusRef.current)

            const cue = getCoach().evaluate({
              detected: evaluation.detected,
              category: evaluation.category,
              mode: audioModeRef.current,
              nowMs: Date.now(),
            })
            if (cue) {
              showCoachingToast(cue)
            }
          } else {
            latestStatusRef.current = "Warning"
            setLiveMetrics({ detected: false, reason: "Step into frame" })
            syncCanvasAndDraw(null, "Warning")
            getCoach().evaluate({
              detected: false,
              category: null,
              mode: audioModeRef.current,
              nowMs: Date.now(),
            })
          }
        } catch {
          // Skip transient frame errors without crashing loop
        }
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(tick)
  }, [syncCanvasAndDraw, showCoachingToast, getCoach])

  const openCameraStream = async (targetFacing) => {
    const isLocalhost =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    if (!window.isSecureContext && !isLocalhost) {
      throw new Error("Live camera requires HTTPS (or localhost). Open this app over HTTPS to continue.")
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera capture is not supported in this browser.")
    }

    try {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: targetFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      })
    } catch (primaryErr) {
      if (
        primaryErr?.name === "NotAllowedError" ||
        primaryErr?.name === "PermissionDeniedError"
      ) {
        throw primaryErr
      }

      // Fallback to enumerateDevices when facingMode constraint fails on certain devices
      const devices = await navigator.mediaDevices.enumerateDevices()
      const videoInputs = devices.filter((d) => d.kind === "videoinput")
      if (videoInputs.length === 0) {
        throw primaryErr
      }

      const wantBack = targetFacing === "environment"
      const matched = videoInputs.find((d) => {
        const label = (d.label || "").toLowerCase()
        return wantBack
          ? label.includes("back") || label.includes("rear") || label.includes("environment")
          : label.includes("front") || label.includes("user")
      })
      const chosen = matched || (wantBack && videoInputs.length > 1 ? videoInputs[1] : videoInputs[0])

      return await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: chosen.deviceId } },
        audio: false,
      })
    }
  }

  const startCamera = async (targetFacing = facingModeRef.current) => {
    // Unlock audio synchronously within the click/tap gesture for mobile Safari/Chrome
    getCoach().unlock()
    setCameraError(null)
    setIsStartingCamera(true)

    try {
      // Stop existing tracks before requesting a new camera on mobile hardware
      stopTracks()
      clearCanvas()

      const [stream] = await Promise.all([
        openCameraStream(targetFacing),
        ensureLandmarker(),
      ])

      streamRef.current = stream
      const video = videoRef.current
      if (!video) {
        stopTracks()
        return
      }

      video.srcObject = stream
      await video.play()

      isStreamingRef.current = true
      setIsStreaming(true)
      setLiveMetrics({ detected: false, reason: "Aligning skeleton..." })
      requestWakeLock()
      syncCanvasAndDraw()
      runDetectionLoop()
    } catch (err) {
      stopTracks()
      isStreamingRef.current = false
      setIsStreaming(false)

      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        setCameraError("Camera permission denied. Allow camera access in browser settings and retry.")
      } else if (err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError") {
        setCameraError("No webcam or device camera detected.")
      } else {
        setCameraError(err?.message || "Unable to access camera stream.")
      }
    } finally {
      setIsStartingCamera(false)
    }
  }

  const handleToggleWholeScreen = () => {
    setIsExpanded((prev) => !prev)
  }

  const handleGreenAction = () => {
    getCoach().unlock()
    if (!isStreaming && !isStartingCamera) {
      startCamera(facingMode)
    }
  }

  const handleRedAction = () => {
    if (isStreaming || isStartingCamera) {
      stopCamera()
    }
    if (isExpanded) {
      setIsExpanded(false)
    }
  }

  const handleSwitchCamera = async () => {
    const nextFacing = facingMode === "user" ? "environment" : "user"
    setFacingMode(nextFacing)
    facingModeRef.current = nextFacing
    if (isStreaming) {
      await startCamera(nextFacing)
    }
  }

  const handleCycleAudioMode = () => {
    const coach = getCoach()
    coach.unlock()
    const idx = AUDIO_MODES.indexOf(audioMode)
    const next = AUDIO_MODES[(idx + 1) % AUDIO_MODES.length]
    setAudioMode(next)
    if (next === "muted") {
      coach.reset()
      setCoachingToast(null)
    } else if (next === "chime") {
      coach.playTone("confirm")
    }
  }

  // Computed HUD display values (default idle matches original static widget identically)
  const displayScore = isStreaming
    ? liveMetrics?.detected
      ? `${liveMetrics.score}`
      : "--"
    : "94"

  const displayStatusText = isStreaming
    ? liveMetrics?.detected
      ? liveMetrics.statusPill
      : liveMetrics?.reason || "Step into frame"
    : "Optimal Alignment"

  const displayStatusTier = isStreaming
    ? liveMetrics?.detected
      ? liveMetrics.status
      : "Warning"
    : "Good"

  const statusBadgeClass =
    displayStatusTier === "Good"
      ? isExpanded
        ? "text-emerald-300 bg-emerald-500/20 border border-emerald-500/30"
        : "text-emerald-700 bg-emerald-100"
      : displayStatusTier === "Warning"
      ? isExpanded
        ? "text-amber-300 bg-amber-500/20 border border-amber-500/30"
        : "text-amber-800 bg-amber-100"
      : isExpanded
      ? "text-rose-300 bg-rose-500/20 border border-rose-500/30"
      : "text-rose-700 bg-rose-100"

  const pingDotClass =
    displayStatusTier === "Good"
      ? "bg-emerald-500"
      : displayStatusTier === "Warning"
      ? "bg-amber-500"
      : "bg-rose-500"

  const cvaText = isStreaming
    ? liveMetrics?.detected
      ? `${liveMetrics.cva}° (${liveMetrics.cvaLabel})`
      : "--° (Scanning)"
    : "56.2° (Normal)"

  const cvaColorClass =
    !isStreaming || !liveMetrics?.detected
      ? "text-emerald-400"
      : liveMetrics.cva >= 58
      ? "text-emerald-400"
      : liveMetrics.cva >= 55
      ? "text-amber-400"
      : "text-rose-400"

  const spineText = isStreaming
    ? liveMetrics?.detected
      ? `${liveMetrics.trunkInclination}° ${liveMetrics.spineLabel}`
      : "--° Waiting"
    : "1.8° Vertical"

  const AudioIcon = AUDIO_META[audioMode].icon

  return (
    <div
      className={
        isExpanded
          ? "fixed inset-0 z-50 w-screen h-[100dvh] bg-slate-950 text-white flex flex-col p-2.5 sm:p-5 overflow-hidden"
          : "relative mx-auto max-w-md bg-white rounded-2xl shadow-xl shadow-slate-200/80 border border-slate-200 p-5 overflow-hidden"
      }
      data-testid="posture-stream-card"
      data-expanded={isExpanded ? "true" : "false"}
    >
      {/* Card Header / Traffic Lights */}
      <div
        className={`flex items-center justify-between pb-3 border-b shrink-0 ${
          isExpanded ? "border-slate-800" : "border-slate-100"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleRedAction}
            aria-label="Stop live webcam and exit whole screen"
            title={isExpanded ? "Stop camera & exit whole screen" : "Stop camera"}
            className="relative flex items-center justify-center w-6 h-7 -mx-1.5 -my-2 rounded-full cursor-pointer group focus:outline-none"
          >
            <span className="w-3 h-3 rounded-full bg-red-400 group-hover:bg-red-500 group-focus-visible:ring-2 group-focus-visible:ring-red-400 group-focus-visible:ring-offset-1 transition-transform group-hover:scale-110" />
          </button>

          <button
            type="button"
            onClick={handleToggleWholeScreen}
            aria-label="Toggle whole screen"
            aria-pressed={isExpanded}
            title={isExpanded ? "Exit whole screen" : "Expand to whole screen"}
            className="relative flex items-center justify-center w-6 h-7 -mx-1.5 -my-2 rounded-full cursor-pointer group focus:outline-none"
          >
            <span className="w-3 h-3 rounded-full bg-amber-400 group-hover:bg-amber-500 group-focus-visible:ring-2 group-focus-visible:ring-amber-400 group-focus-visible:ring-offset-1 transition-transform group-hover:scale-110" />
          </button>

          <button
            type="button"
            onClick={handleGreenAction}
            aria-label="Start live webcam"
            title="Start live camera"
            className="relative flex items-center justify-center w-6 h-7 -mx-1.5 -my-2 rounded-full cursor-pointer group focus:outline-none"
          >
            <span className="w-3 h-3 rounded-full bg-emerald-400 group-hover:bg-emerald-500 group-focus-visible:ring-2 group-focus-visible:ring-emerald-400 group-focus-visible:ring-offset-1 transition-transform group-hover:scale-110" />
          </button>

          <span
            className={`text-xs font-mono ml-2 truncate ${
              isExpanded ? "text-slate-300" : "text-slate-500"
            }`}
          >
            posture_stream.live
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isExpanded && (
            <button
              type="button"
              onClick={handleToggleWholeScreen}
              aria-label="Exit whole screen"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
            >
              <Minimize2 className="w-3 h-3" />
              <span>Esc</span>
            </button>
          )}
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider ${
              isStreaming
                ? isExpanded
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  : "bg-emerald-100 text-emerald-800"
                : isExpanded
                ? "bg-teal-500/20 text-teal-300 border border-teal-500/30"
                : "bg-teal-100 text-teal-800"
            }`}
          >
            {isStreaming ? "● LIVE" : "REAL-TIME CV"}
          </span>
        </div>
      </div>

      {/* Main Dark Viewport */}
      <div
        ref={viewportRef}
        className={`relative bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center ${
          isExpanded ? "flex-1 min-h-0 my-2.5 sm:my-4" : "h-64 my-4"
        }`}
      >
        {/* Subtle dot grid pattern */}
        <div className="absolute inset-0 bg-[radial-gradient(#14b8a6_1px,transparent_1px)] [background-size:16px_16px] opacity-20 pointer-events-none" />

        {/* Live Video + Aligned Skeleton Canvas (always mounted so ref stays attached, shown when streaming) */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onLoadedMetadata={() => syncCanvasAndDraw()}
          className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-200 ${
            isStreaming ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
          style={{ transform: isMirrored ? "scaleX(-1)" : "none" }}
        />
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-200 ${
            isStreaming ? "opacity-100" : "opacity-0"
          }`}
          style={{ transform: isMirrored ? "scaleX(-1)" : "none" }}
        />

        {/* Idle Static Skeleton Illustration */}
        {!isStreaming && !cameraError && (
          <div className="relative z-10 w-full h-full p-4 flex items-center justify-center pointer-events-none">
            <svg className={isExpanded ? "w-56 h-72 max-h-full" : "w-48 h-full"} viewBox="0 0 200 280">
              <line x1="100" y1="45" x2="100" y2="75" stroke="#14b8a6" strokeWidth="4" strokeLinecap="round" />
              <line x1="70" y1="85" x2="130" y2="85" stroke="#14b8a6" strokeWidth="4" strokeLinecap="round" />
              <line x1="100" y1="85" x2="100" y2="160" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
              <line x1="75" y1="160" x2="125" y2="160" stroke="#14b8a6" strokeWidth="4" strokeLinecap="round" />
              <line x1="70" y1="85" x2="50" y2="130" stroke="#14b8a6" strokeWidth="3" />
              <line x1="50" y1="130" x2="45" y2="175" stroke="#14b8a6" strokeWidth="3" />
              <line x1="130" y1="85" x2="150" y2="130" stroke="#14b8a6" strokeWidth="3" />
              <line x1="150" y1="130" x2="155" y2="175" stroke="#14b8a6" strokeWidth="3" />
              <line x1="75" y1="160" x2="70" y2="215" stroke="#14b8a6" strokeWidth="4" />
              <line x1="70" y1="215" x2="68" y2="265" stroke="#14b8a6" strokeWidth="4" />
              <line x1="125" y1="160" x2="130" y2="215" stroke="#14b8a6" strokeWidth="4" />
              <line x1="130" y1="215" x2="132" y2="265" stroke="#14b8a6" strokeWidth="4" />
              <circle cx="100" cy="40" r="18" fill="none" stroke="#22c55e" strokeWidth="3" />
              <circle cx="100" cy="40" r="6" fill="#22c55e" />
              <circle cx="70" cy="85" r="5" fill="#22c55e" />
              <circle cx="130" cy="85" r="5" fill="#22c55e" />
              <circle cx="50" cy="130" r="4" fill="#38bdf8" />
              <circle cx="150" cy="130" r="4" fill="#38bdf8" />
              <circle cx="75" cy="160" r="5" fill="#22c55e" />
              <circle cx="125" cy="160" r="5" fill="#22c55e" />
              <circle cx="70" cy="215" r="5" fill="#22c55e" />
              <circle cx="130" cy="215" r="5" fill="#22c55e" />
              <circle cx="68" cy="265" r="4" fill="#38bdf8" />
              <circle cx="132" cy="265" r="4" fill="#38bdf8" />
            </svg>
          </div>
        )}

        {/* Camera / Permission / HTTPS Error Overlay */}
        {cameraError && (
          <div className="relative z-20 max-w-xs mx-4 p-4 rounded-xl bg-slate-950/90 border border-rose-500/40 text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-rose-400 mx-auto" />
            <p className="text-xs text-slate-200 leading-relaxed">{cameraError}</p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setCameraError(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Top-Left Live Status / Coaching Cue Pill */}
        {isStreaming && !cameraError && (
          <div className="absolute top-3 left-3 z-20 flex flex-col gap-1.5 max-w-[52%] pointer-events-none">
            {(isModelLoading || isStartingCamera) && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/85 border border-slate-700 text-[10px] font-semibold text-teal-300">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span>Loading Pose AI...</span>
              </div>
            )}

            {coachingToast && (
              <div
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shadow-md backdrop-blur-sm ${
                  coachingToast.type === "confirm"
                    ? "bg-emerald-950/85 border-emerald-500/40 text-emerald-300"
                    : "bg-amber-950/85 border-amber-500/40 text-amber-300"
                }`}
              >
                {coachingToast.message}
              </div>
            )}

            {!coachingToast && liveMetrics && !liveMetrics.detected && !isModelLoading && (
              <div className="px-2.5 py-1 rounded-lg bg-amber-950/85 border border-amber-500/40 text-[11px] font-semibold text-amber-300">
                {liveMetrics.reason || "Step into frame"}
              </div>
            )}

            {!coachingToast && liveMetrics?.detected && isExpanded && (
              <div className="px-2.5 py-1 rounded-lg bg-slate-900/85 border border-slate-700 text-[10px] font-semibold text-slate-300">
                {liveMetrics.isSideView
                  ? `Side View · Plumb Offset ${liveMetrics.earHipOffset}`
                  : `Front View · Shoulder Tilt ${liveMetrics.shoulderTilt ?? 0}°`}
              </div>
            )}
          </div>
        )}

        {/* Top-Right CVA Angle Overlay (preserved in both idle and active states) */}
        {!cameraError && (
          <div
            className={`absolute z-20 bg-slate-800/90 border border-slate-700 rounded-lg p-2 text-right pointer-events-none ${
              isStreaming || isExpanded ? "top-3 right-3" : "top-5 right-4"
            }`}
          >
            <p className="text-[10px] text-slate-400 font-medium">CVA Angle</p>
            <p className={`text-xs font-bold ${cvaColorClass}`}>{cvaText}</p>
          </div>
        )}

        {/* Bottom HUD Row: Spine Alignment (Left) + Controls Dock (Right, wraps cleanly on narrow mobile) */}
        {!cameraError && (
          <div
            className={`absolute z-20 flex flex-wrap items-end justify-between gap-2 pointer-events-none ${
              isStreaming || isExpanded ? "bottom-3 inset-x-3" : "bottom-5 inset-x-3 sm:inset-x-4"
            }`}
          >
            <div className="bg-slate-800/90 border border-slate-700 rounded-lg p-2">
              <p className="text-[10px] text-slate-400 font-medium">Spine Alignment</p>
              <p className="text-xs font-bold text-teal-400">{spineText}</p>
            </div>

            <div className="pointer-events-auto ml-auto flex items-center gap-1">
              {isStreaming ? (
                <div className="flex items-center gap-1 bg-slate-900/85 backdrop-blur-md border border-slate-700/80 rounded-xl p-1 shadow-lg">
                  <button
                    type="button"
                    onClick={stopCamera}
                    aria-label="Stop Live Camera"
                    title="Stop Live Camera"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/90 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Stop</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    disabled={isStartingCamera}
                    aria-label="Switch Front or Back Camera"
                    title={facingMode === "user" ? "Front Camera (switch to Back)" : "Back Camera (switch to Front)"}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold border border-slate-700 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3 text-teal-400" />
                    <span>{facingMode === "user" ? "Front" : "Back"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCycleAudioMode}
                    aria-label="Toggle Audio Coaching Mode"
                    title={AUDIO_META[audioMode].title}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold border border-slate-700 transition-colors cursor-pointer"
                  >
                    <AudioIcon
                      className={`w-3 h-3 ${
                        audioMode === "muted" ? "text-slate-400" : "text-teal-400"
                      }`}
                    />
                    <span>{AUDIO_META[audioMode].label}</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {isExpanded && (
                    <>
                      <button
                        type="button"
                        onClick={handleSwitchCamera}
                        aria-label="Switch Front or Back Camera"
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-teal-400" />
                        <span>{facingMode === "user" ? "Front" : "Back"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCycleAudioMode}
                        aria-label="Toggle Audio Coaching Mode"
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 cursor-pointer"
                      >
                        <AudioIcon className="w-3.5 h-3.5 text-teal-400" />
                        <span>{AUDIO_META[audioMode].label}</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => startCamera(facingMode)}
                    disabled={isStartingCamera}
                    aria-label="Start Live Camera"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold shadow-lg shadow-teal-900/40 border border-teal-400/30 transition-all disabled:opacity-60 cursor-pointer"
                  >
                    {isStartingCamera ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Starting...</span>
                      </>
                    ) : (
                      <>
                        <Video className="w-3.5 h-3.5" />
                        <span>Start Live Camera</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Posture Score & Alignment Pill */}
      <div className="flex items-center justify-between pt-1 gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${pingDotClass} ${
              !isStreaming || liveMetrics?.detected ? "animate-ping" : ""
            }`}
          />
          <span
            className={`text-xs font-bold truncate ${
              isExpanded ? "text-slate-100" : "text-slate-700"
            }`}
          >
            Posture Score: {displayScore} / 100
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${statusBadgeClass}`}>
            {displayStatusText}
          </span>
          {!isExpanded && isStreaming && (
            <button
              type="button"
              onClick={handleToggleWholeScreen}
              aria-label="Expand whole screen"
              title="Expand to whole screen"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
