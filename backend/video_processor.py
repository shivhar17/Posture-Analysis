import os
import cv2
import numpy as np
from collections import Counter
import base64

class VideoProcessor:
    def __init__(self, pose_detector, posture_classifier):
        self.detector = pose_detector
        self.classifier = posture_classifier

    def process_video(self, video_path, max_frames=120, target_fps=3):
        """
        Processes a video file by sampling frames at target_fps (up to max_frames).
        Returns a comprehensive multi-frame posture profile, timeline, and summary metrics.
        """
        if not os.path.exists(video_path) or os.path.getsize(video_path) == 0:
            raise ValueError("Uploaded video file is missing or empty.")

        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            cap.release()
            raise ValueError("Unable to open video stream. Please ensure the file uses a valid MP4, MOV, AVI, or WEBM codec.")

        orig_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if orig_fps <= 0 or np.isnan(orig_fps):
            orig_fps = 25.0

        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration_sec = (total_frames / orig_fps) if total_frames > 0 else 0.0

        # Calculate sample interval
        frame_interval = max(1, int(round(orig_fps / target_fps)))

        frame_idx = 0
        decoded_frames = 0
        sampled_count = 0
        timeline = []
        categories_detected = []
        scores = []

        annotated_sample_frames = []
        primary_concerns = set()
        all_recommendations = {}

        try:
            while cap.isOpened() and sampled_count < max_frames:
                ret, frame = cap.read()
                if not ret or frame is None:
                    break

                decoded_frames += 1

                if frame_idx % frame_interval == 0:
                    sampled_count += 1
                    timestamp_sec = float(round(frame_idx / orig_fps, 2))

                    # Resize large frames for fast processing
                    h, w = frame.shape[:2]
                    if w > 800:
                        scale = 800.0 / w
                        frame = cv2.resize(frame, (800, max(1, int(h * scale))))

                    detection = self.detector.detect_landmarks(frame)

                    if detection["detected"]:
                        analysis = self.classifier.analyze(
                            detection["landmarks_pixel"],
                            image_size=detection.get("image_size")
                        )
                        cat = str(analysis["category"])
                        score = int(round(float(analysis["score"])))
                        status = str(analysis["status"])

                        categories_detected.append(cat)
                        scores.append(score)

                        angles = analysis.get("angles") or {}
                        trunk_val = angles.get("trunk_inclination")
                        cva_val = angles.get("craniovertebral_angle")

                        timeline.append({
                            "frame_index": int(frame_idx),
                            "time_sec": timestamp_sec,
                            "time_str": f"{int(timestamp_sec // 60):02d}:{int(timestamp_sec % 60):02d}",
                            "category": cat,
                            "score": score,
                            "status": status,
                            "trunk_angle": float(trunk_val) if trunk_val is not None else 0.0,
                            "cva": float(cva_val) if cva_val is not None else 0.0
                        })

                        for c in analysis.get("concerns", []):
                            primary_concerns.add(str(c))
                        for rec in analysis.get("recommendations", []):
                            all_recommendations[rec["title"]] = rec

                        # Save up to 4 key annotated snapshots for visual confirmation
                        if len(annotated_sample_frames) < 4:
                            ann_img = self.detector.draw_skeleton(frame, detection["landmarks_pixel"], status)
                            ok, buf = cv2.imencode(".jpg", ann_img, [cv2.IMWRITE_JPEG_QUALITY, 80])
                            if ok:
                                b64 = base64.b64encode(buf).decode("utf-8")
                                annotated_sample_frames.append({
                                    "time_sec": timestamp_sec,
                                    "time_str": f"{int(timestamp_sec // 60):02d}:{int(timestamp_sec % 60):02d}",
                                    "category": cat,
                                    "score": score,
                                    "image_base64": f"data:image/jpeg;base64,{b64}"
                                })
                    else:
                        timeline.append({
                            "frame_index": int(frame_idx),
                            "time_sec": timestamp_sec,
                            "time_str": f"{int(timestamp_sec // 60):02d}:{int(timestamp_sec % 60):02d}",
                            "category": "No Person Detected",
                            "score": 0,
                            "status": "Alert",
                            "trunk_angle": 0.0,
                            "cva": 0.0
                        })

                frame_idx += 1
        finally:
            cap.release()

        if decoded_frames == 0:
            raise ValueError("Could not decode any video frames. The uploaded file may be corrupted or not a supported video.")

        if duration_sec <= 0.0:
            duration_sec = decoded_frames / orig_fps

        if not scores:
            return {
                "detected": False,
                "error": "No human subjects were detected across the entire video. Please ensure good lighting and full subject visibility."
            }

        avg_score = int(round(float(np.mean(scores))))
        min_score = int(min(scores))
        max_score = int(max(scores))

        # Category breakdown percentages
        cat_counts = Counter(categories_detected)
        total_valid = len(categories_detected)
        category_breakdown = []
        for cat, cnt in cat_counts.most_common():
            pct = float(round((cnt / total_valid) * 100, 1))
            category_breakdown.append({
                "category": cat,
                "count": int(cnt),
                "percentage": pct
            })
            
        dominant_posture = category_breakdown[0]["category"] if category_breakdown else "Unknown"
        
        # Determine overall rating
        if avg_score >= 85:
            overall_status = "Good"
            rating = "Optimal Dynamic Alignment"
        elif avg_score >= 68:
            overall_status = "Warning"
            rating = "Moderate Fatigue / Slouching Detected"
        else:
            overall_status = "Alert"
            rating = "High Ergonomic Strain"
            
        return {
            "detected": True,
            "duration_sec": round(duration_sec, 1),
            "total_frames_analyzed": len(timeline),
            "dominant_posture": dominant_posture,
            "average_score": avg_score,
            "min_score": min_score,
            "max_score": max_score,
            "overall_status": overall_status,
            "rating": rating,
            "category_breakdown": category_breakdown,
            "timeline": timeline,
            "sample_frames": annotated_sample_frames,
            "concerns": list(primary_concerns)[:4],
            "recommendations": list(all_recommendations.values())[:4]
        }
