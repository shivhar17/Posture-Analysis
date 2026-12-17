const RAW_BASE_URL = (import.meta.env.VITE_API_URL || "").trim()
const BASE_URL = RAW_BASE_URL.replace(/\/+$/, "")

function buildApiUrl(path) {
  return `${BASE_URL}${path}`
}

async function parseErrorResponse(res, fallbackMessage) {
  const errData = await res.json().catch(() => ({}))
  return errData.error || fallbackMessage
}

export async function checkHealth() {
  try {
    const res = await fetch(buildApiUrl("/api/health"))
    if (!res.ok) {
      return { status: "offline", error: `Status ${res.status}` }
    }
    return await res.json()
  } catch (err) {
    console.error("Health check error:", err)
    return { status: "offline", error: err.message }
  }
}

export async function getModelInfo() {
  try {
    const res = await fetch(buildApiUrl("/api/model-info"))
    if (!res.ok) {
      return { status: "error", error: `Status ${res.status}` }
    }
    return await res.json()
  } catch (err) {
    console.error("Model info error:", err)
    return { status: "error", error: err.message }
  }
}

export async function retrainModel() {
  const res = await fetch(buildApiUrl("/api/train"), {
    method: "POST"
  })
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `Training failed with status ${res.status}`))
  }
  return await res.json()
}

export async function analyzeImageFile(file) {
  if (!(file instanceof Blob) || file.size === 0) {
    throw new Error("Please select a valid, non-empty image file.")
  }

  const formData = new FormData()
  formData.append("file", file)

  const res = await fetch(buildApiUrl("/api/analyze-image"), {
    method: "POST",
    body: formData
  })

  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `Image analysis failed (status ${res.status})`))
  }

  return await res.json()
}

export async function analyzeVideoFile(file) {
  if (!(file instanceof Blob) || file.size === 0) {
    throw new Error("Please select a valid, non-empty video file.")
  }

  const formData = new FormData()
  formData.append("file", file)

  const res = await fetch(buildApiUrl("/api/analyze-video"), {
    method: "POST",
    body: formData
  })

  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `Video analysis failed (status ${res.status})`))
  }

  return await res.json()
}

export async function fetchAnalysisHistory() {
  const res = await fetch(buildApiUrl("/api/analysis-history"))
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `Failed to load history (status ${res.status})`))
  }
  return await res.json()
}

export async function fetchSampleImages() {
  try {
    const res = await fetch(buildApiUrl("/api/sample-images"))
    if (!res.ok) {
      return []
    }
    return await res.json()
  } catch (err) {
    console.error("Failed to load samples:", err)
    return []
  }
}

export function getSampleImageUrl(sampleId) {
  return buildApiUrl(`/api/sample-image/${sampleId}`)
}

export async function fetchSampleImageFile(sampleId) {
  const res = await fetch(getSampleImageUrl(sampleId))
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `Failed to load sample image (status ${res.status}).`))
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase()
  if (contentType && !contentType.startsWith("image/") && contentType !== "application/octet-stream") {
    throw new Error("Sample image endpoint returned an unexpected response instead of an image.")
  }

  const blob = await res.blob()
  if (!blob || blob.size === 0) {
    throw new Error("Received an empty sample image file.")
  }

  const mimeType = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg"
  return new File([blob], `${sampleId}.jpg`, { type: mimeType })
}

export function getSampleVideoUrl() {
  return buildApiUrl("/api/sample-video")
}

export async function fetchSampleVideoFile() {
  const res = await fetch(getSampleVideoUrl())
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res, `Failed to load demo video (status ${res.status}).`))
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase()
  if (contentType && !contentType.startsWith("video/") && contentType !== "application/octet-stream") {
    throw new Error("Demo video endpoint did not return a valid video stream.")
  }

  const blob = await res.blob()
  if (!blob || blob.size === 0) {
    throw new Error("Received an empty demo video file.")
  }

  const mimeType = blob.type && blob.type.startsWith("video/") ? blob.type : "video/mp4"
  return new File([blob], "sample_posture_video.mp4", { type: mimeType })
}

export function getReportDownloadUrl(reportId) {
  return buildApiUrl(`/api/analysis-report/${reportId}`)
}
