/**
 * Client-side real-time biomechanical pose estimation analyzer & skeleton renderer.
 * Mirrors the pixel-space geometry and thresholds from backend/posture_classifier.py.
 */

const LM = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
}

export const POSE_CONNECTIONS = [
  // Face / Head alignment cues
  [LM.LEFT_EAR, LM.LEFT_SHOULDER],
  [LM.RIGHT_EAR, LM.RIGHT_SHOULDER],
  [LM.LEFT_EAR, LM.NOSE],
  [LM.RIGHT_EAR, LM.NOSE],
  // Torso
  [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
  [LM.LEFT_SHOULDER, LM.LEFT_HIP],
  [LM.RIGHT_SHOULDER, LM.RIGHT_HIP],
  [LM.LEFT_HIP, LM.RIGHT_HIP],
  // Arms
  [LM.LEFT_SHOULDER, LM.LEFT_ELBOW],
  [LM.LEFT_ELBOW, LM.LEFT_WRIST],
  [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW],
  [LM.RIGHT_ELBOW, LM.RIGHT_WRIST],
  // Legs
  [LM.LEFT_HIP, LM.LEFT_KNEE],
  [LM.LEFT_KNEE, LM.LEFT_ANKLE],
  [LM.RIGHT_HIP, LM.RIGHT_KNEE],
  [LM.RIGHT_KNEE, LM.RIGHT_ANKLE],
]

const KEY_LANDMARKS = [
  LM.NOSE,
  LM.LEFT_EAR,
  LM.RIGHT_EAR,
  LM.LEFT_SHOULDER,
  LM.RIGHT_SHOULDER,
  LM.LEFT_ELBOW,
  LM.RIGHT_ELBOW,
  LM.LEFT_WRIST,
  LM.RIGHT_WRIST,
  LM.LEFT_HIP,
  LM.RIGHT_HIP,
  LM.LEFT_KNEE,
  LM.RIGHT_KNEE,
  LM.LEFT_ANKLE,
  LM.RIGHT_ANKLE,
]

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val))
}

function toPixelPoint(lm, width, height) {
  return {
    x: (lm?.x ?? 0) * width,
    y: (lm?.y ?? 0) * height,
    visibility: lm?.visibility ?? 1.0,
  }
}

function calculateAngle2D(p1, p2, p3) {
  const v1x = p1.x - p2.x
  const v1y = p1.y - p2.y
  const v2x = p3.x - p2.x
  const v2y = p3.y - p2.y
  const norm1 = Math.hypot(v1x, v1y)
  const norm2 = Math.hypot(v2x, v2y)
  if (norm1 < 1e-6 || norm2 < 1e-6) return 180.0
  const cosTheta = clamp((v1x * v2x + v1y * v2y) / (norm1 * norm2), -1.0, 1.0)
  return (Math.acos(cosTheta) * 180.0) / Math.PI
}

/**
 * Evaluates normalized 33-point MediaPipe landmarks in true pixel space.
 */
export function analyzeLiveLandmarks(landmarks, width, height) {
  if (!landmarks || landmarks.length < 29 || width <= 0 || height <= 0) {
    return { detected: false, reason: "Step into frame" }
  }

  const ls = toPixelPoint(landmarks[LM.LEFT_SHOULDER], width, height)
  const rs = toPixelPoint(landmarks[LM.RIGHT_SHOULDER], width, height)
  const lh = toPixelPoint(landmarks[LM.LEFT_HIP], width, height)
  const rh = toPixelPoint(landmarks[LM.RIGHT_HIP], width, height)
  const le = toPixelPoint(landmarks[LM.LEFT_EAR], width, height)
  const re = toPixelPoint(landmarks[LM.RIGHT_EAR], width, height)
  const lk = toPixelPoint(landmarks[LM.LEFT_KNEE], width, height)
  const rk = toPixelPoint(landmarks[LM.RIGHT_KNEE], width, height)
  const la = toPixelPoint(landmarks[LM.LEFT_ANKLE], width, height)
  const ra = toPixelPoint(landmarks[LM.RIGHT_ANKLE], width, height)

  const upperVisible =
    Math.max(ls.visibility, rs.visibility) > 0.35 &&
    Math.max(le.visibility, re.visibility) > 0.25 &&
    Math.max(lh.visibility, rh.visibility) > 0.25

  if (!upperVisible) {
    return {
      detected: false,
      reason: "Show shoulders, ears, and hips clearly",
    }
  }

  const midShX = (ls.x + rs.x) / 2.0
  const midShY = (ls.y + rs.y) / 2.0
  const midHpX = (lh.x + rh.x) / 2.0
  const midHpY = (lh.y + rh.y) / 2.0

  const torsoHeight = Math.max(Math.abs(midHpY - midShY), 1.0)
  const torsoLength = Math.max(Math.hypot(midShX - midHpX, midShY - midHpY), 1.0)
  const shoulderWidth = Math.abs(ls.x - rs.x)
  const shoulderWidthRatio = shoulderWidth / torsoHeight

  // Sagittal side profile vs coronal front/back view
  const isSideView = shoulderWidthRatio < 0.30
  const viewOrientation = isSideView ? "side" : "front"

  // Dominant visible side
  const leftVis = (ls.visibility + le.visibility + lh.visibility) / 3.0
  const rightVis = (rs.visibility + re.visibility + rh.visibility) / 3.0
  const useLeft = leftVis >= rightVis

  const sh = useLeft ? ls : rs
  const ear = useLeft ? le : re
  const hip = useLeft ? lh : rh
  const knee = useLeft ? lk : rk
  const ankle = useLeft ? la : ra

  // 1. Craniovertebral Angle proxy (Shoulder-to-Ear relative to horizontal)
  const dxEar = Math.abs(ear.x - sh.x)
  const dyEar = sh.y - ear.y
  const rawCva =
    dxEar > 1e-6 || dyEar > 1e-6 ? (Math.atan2(dyEar, dxEar) * 180.0) / Math.PI : 90.0
  const cva = Math.round(clamp(rawCva, 10.0, 85.0) * 10) / 10

  // 2. Plumb-line Ear-to-Hip Offset
  const earHipOffset = Math.round((Math.abs(ear.x - hip.x) / torsoLength) * 1000) / 1000

  // 3. Trunk Inclination Angle relative to vertical
  const dxTrunk = Math.abs(midShX - midHpX)
  const dyTrunk = Math.abs(midHpY - midShY)
  const rawTrunk =
    dxTrunk > 1e-6 || dyTrunk > 1e-6 ? (Math.atan2(dxTrunk, dyTrunk) * 180.0) / Math.PI : 0.0
  const trunkInclination = Math.round(clamp(rawTrunk, 0.0, 85.0) * 10) / 10

  // 4. Front-view-only bilateral alignment metrics
  let shoulderTilt = null
  let lateralTilt = null
  if (!isSideView) {
    const dxSh = Math.abs(ls.x - rs.x)
    const dySh = Math.abs(ls.y - rs.y)
    const rawShTilt = dxSh > 1e-6 ? (Math.atan2(dySh, dxSh) * 180.0) / Math.PI : 0.0
    shoulderTilt = Math.round(clamp(rawShTilt, 0.0, 35.0) * 10) / 10

    const leftSideLen = Math.hypot(ls.x - lh.x, ls.y - lh.y)
    const rightSideLen = Math.hypot(rs.x - rh.x, rs.y - rh.y)
    const maxLen = Math.max(leftSideLen, rightSideLen)
    let rawLat = 0.0
    if (maxLen > 0) {
      const sideDiffPct = Math.abs(leftSideLen - rightSideLen) / maxLen
      rawLat = Math.max(sideDiffPct * 40.0, trunkInclination * 0.8)
    }
    lateralTilt = Math.round(clamp(rawLat, 0.0, 30.0) * 10) / 10
  }

  // 5. Lower-body articulation when visible
  const hasLowerBody = knee.visibility > 0.35 && ankle.visibility > 0.35
  const kneeFlexion = hasLowerBody ? calculateAngle2D(hip, knee, ankle) : 175.0

  // Rule-based posture classification matching backend thresholds
  let category = "Good Posture"
  const forwardHeadCva = cva < 58.0
  const severeCva = cva < 55.0
  const anteriorPlumb = isSideView && earHipOffset >= 0.25

  if (trunkInclination > 32.0) {
    category =
      hasLowerBody && kneeFlexion < 155.0
        ? "Incorrect Lifting Posture"
        : "Incorrect Forward Bending"
  } else if (!isSideView && lateralTilt !== null && lateralTilt >= 7.0) {
    category = "Left / Right Side Leaning"
  } else if (!isSideView && shoulderTilt !== null && shoulderTilt >= 6.5) {
    category = "Uneven Shoulder Alignment"
  } else if ((forwardHeadCva || anteriorPlumb) && trunkInclination > 16.0) {
    category = "Slouching / Rounded Back"
  } else if (severeCva || anteriorPlumb || forwardHeadCva) {
    category = "Forward Head Posture"
  } else if (trunkInclination > 16.0) {
    category = "Slouching / Rounded Back"
  }

  // Continuous 0-100 posture score matching backend formula
  let score = 100.0
  if (cva < 62.0) {
    if (cva >= 58.0) score -= (62.0 - cva) * 1.5
    else if (cva >= 55.0) score -= 6.0 + (58.0 - cva) * 4.0
    else score -= Math.min(34.0, 18.0 + (55.0 - cva) * 3.0)
  }

  if (isSideView && earHipOffset > 0.08) {
    if (earHipOffset <= 0.22) score -= (earHipOffset - 0.08) * 60.0
    else score -= Math.min(25.0, 8.4 + (earHipOffset - 0.22) * 55.0)
  }

  if (trunkInclination > 3.0) {
    if (trunkInclination <= 12.0) score -= (trunkInclination - 3.0) * 0.8
    else score -= Math.min(30.0, 7.2 + (trunkInclination - 12.0) * 1.1)
  }

  if (!isSideView) {
    if (shoulderTilt !== null && shoulderTilt > 1.0) {
      if (shoulderTilt <= 4.0) score -= (shoulderTilt - 1.0) * 1.5
      else score -= Math.min(22.0, 4.5 + (shoulderTilt - 4.0) * 2.5)
    }
    if (lateralTilt !== null && lateralTilt > 1.5) {
      if (lateralTilt <= 4.0) score -= (lateralTilt - 1.5) * 1.5
      else score -= Math.min(22.0, 3.75 + (lateralTilt - 4.0) * 2.2)
    }
  }

  if (category === "Incorrect Forward Bending" || category === "Incorrect Lifting Posture") {
    score -= 15.0
    score = Math.min(score, 52.0)
  } else if (category === "Forward Head Posture" || category === "Slouching / Rounded Back") {
    const isSevereSagittal = cva < 55.0 || (isSideView && earHipOffset >= 0.30) || trunkInclination > 22.0
    score = Math.min(score, isSevereSagittal ? 54.0 : 74.0)
  } else if (category !== "Good Posture") {
    score = Math.min(score, 78.0)
  }

  const finalScore = Math.round(clamp(score, 20.0, 100.0))

  let status = "Good"
  let statusPill = "Optimal Alignment"
  if (finalScore < 65) {
    status = "Alert"
    statusPill = category === "Good Posture" ? "Alignment Strain" : category
  } else if (finalScore < 85 || category !== "Good Posture") {
    status = "Warning"
    statusPill = category === "Good Posture" ? "Mild Fatigue" : category
  }

  let cvaLabel = "Normal"
  if (cva < 55.0) cvaLabel = "Forward Head"
  else if (cva < 58.0) cvaLabel = "Mild FHP"

  let spineLabel = "Vertical"
  if (trunkInclination > 22.0) spineLabel = "High Flexion"
  else if (trunkInclination > 12.0) spineLabel = "Slouching"

  return {
    detected: true,
    category,
    score: finalScore,
    status,
    statusPill,
    cva,
    cvaLabel,
    trunkInclination,
    spineLabel,
    shoulderTilt,
    lateralTilt,
    earHipOffset,
    viewOrientation,
    isSideView,
  }
}

/**
 * Calculates the exact displayed image rectangle for an `object-contain` video inside a container.
 */
export function getContainedVideoRect(containerWidth, containerHeight, videoWidth, videoHeight) {
  if (!containerWidth || !containerHeight || !videoWidth || !videoHeight) {
    return { offsetX: 0, offsetY: 0, drawWidth: containerWidth || 0, drawHeight: containerHeight || 0 }
  }
  const containerAspect = containerWidth / containerHeight
  const videoAspect = videoWidth / videoHeight

  if (containerAspect > videoAspect) {
    const drawHeight = containerHeight
    const drawWidth = containerHeight * videoAspect
    return {
      offsetX: (containerWidth - drawWidth) / 2,
      offsetY: 0,
      drawWidth,
      drawHeight,
    }
  }

  const drawWidth = containerWidth
  const drawHeight = containerWidth / videoAspect
  return {
    offsetX: 0,
    offsetY: (containerHeight - drawHeight) / 2,
    drawWidth,
    drawHeight,
  }
}

/**
 * Renders the 33-point MediaPipe skeleton directly onto the aligned canvas.
 */
export function drawPoseSkeleton(ctx, landmarks, rect, status = "Good") {
  if (!ctx || !landmarks || !rect) return
  const { offsetX, offsetY, drawWidth, drawHeight } = rect
  if (drawWidth <= 0 || drawHeight <= 0) return

  let lineColor = "#14b8a6"
  let jointColor = "#22c55e"
  if (status === "Warning") {
    lineColor = "#f59e0b"
    jointColor = "#fbbf24"
  } else if (status === "Alert") {
    lineColor = "#f43f5e"
    jointColor = "#fb7185"
  }

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  // Draw skeletal connections
  ctx.strokeStyle = lineColor
  ctx.lineWidth = Math.max(2.5, Math.min(4.5, drawWidth / 140))

  for (const [startIdx, endIdx] of POSE_CONNECTIONS) {
    const a = landmarks[startIdx]
    const b = landmarks[endIdx]
    if (!a || !b) continue
    if ((a.visibility ?? 1) < 0.25 || (b.visibility ?? 1) < 0.25) continue

    ctx.beginPath()
    ctx.moveTo(offsetX + a.x * drawWidth, offsetY + a.y * drawHeight)
    ctx.lineTo(offsetX + b.x * drawWidth, offsetY + b.y * drawHeight)
    ctx.stroke()
  }

  // Draw spine centerline highlight (mid-shoulder to mid-hip)
  const ls = landmarks[LM.LEFT_SHOULDER]
  const rs = landmarks[LM.RIGHT_SHOULDER]
  const lh = landmarks[LM.LEFT_HIP]
  const rh = landmarks[LM.RIGHT_HIP]
  if (ls && rs && lh && rh && (ls.visibility ?? 1) > 0.25 && (lh.visibility ?? 1) > 0.25) {
    const midShX = offsetX + ((ls.x + rs.x) / 2) * drawWidth
    const midShY = offsetY + ((ls.y + rs.y) / 2) * drawHeight
    const midHpX = offsetX + ((lh.x + rh.x) / 2) * drawWidth
    const midHpY = offsetY + ((lh.y + rh.y) / 2) * drawHeight
    ctx.strokeStyle = "#38bdf8"
    ctx.lineWidth = Math.max(3, Math.min(5, drawWidth / 120))
    ctx.beginPath()
    ctx.moveTo(midShX, midShY)
    ctx.lineTo(midHpX, midHpY)
    ctx.stroke()
  }

  // Draw key landmark nodes
  const radius = Math.max(3.5, Math.min(6, drawWidth / 100))
  for (const idx of KEY_LANDMARKS) {
    const pt = landmarks[idx]
    if (!pt || (pt.visibility ?? 1) < 0.25) continue
    const cx = offsetX + pt.x * drawWidth
    const cy = offsetY + pt.y * drawHeight

    ctx.beginPath()
    ctx.arc(cx, cy, radius + 1.5, 0, Math.PI * 2)
    ctx.fillStyle = "rgba(15, 23, 42, 0.75)"
    ctx.fill()

    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = jointColor
    ctx.fill()
  }

  ctx.restore()
}
