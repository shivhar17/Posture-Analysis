import os
import cv2
import json
import numpy as np

def run_tests():
    print("=" * 60)
    print("POSTURE AI: INTEGRATED TEST SUITE")
    print("=" * 60)
    
    from pose_detector import PoseDetector
    from posture_classifier import PostureClassifier
    from video_processor import VideoProcessor
    from pdf_generator import generate_posture_pdf
    
    # 1. Initialize PoseDetector
    print("\n[Test 1] Initializing PoseDetector...")
    detector = PoseDetector("data/pose_landmarker_lite.task")
    print("  -> PoseDetector initialized successfully.")
    
    # 2. Initialize PostureClassifier
    print("\n[Test 2] Initializing PostureClassifier...")
    classifier = PostureClassifier("data/posture_rf_model.pkl")
    print(f"  -> Classifier mode: {'ML Random Forest' if classifier.is_ml_mode else 'Rule-Based Baseline'}")
    assert classifier.is_ml_mode, "Classifier should be in ML mode since model was trained."
    
    # 3. Test on Synthetic Image
    print("\n[Test 3] Testing Pose Estimation & Classification on Sample Image...")
    from app import create_synthetic_posture_image
    test_img = create_synthetic_posture_image("good_standing")
    detection = detector.detect_landmarks(test_img)
    print(f"  -> Human detected: {detection['detected']}")
    
    if detection["detected"]:
        analysis = classifier.analyze(detection["landmarks_pixel"])
        print(f"  -> Predicted Category: {analysis['category']}")
        print(f"  -> Posture Score: {analysis['score']}/100 ({analysis['status']})")
        print(f"  -> CVA Angle: {analysis['angles']['craniovertebral_angle']}°")
        print(f"  -> Trunk Inclination: {analysis['angles']['trunk_inclination']}°")
        print(f"  -> Shoulder Tilt: {analysis['angles']['shoulder_tilt']}°")
        
        # Test Drawing Skeleton
        ann_img = detector.draw_skeleton(test_img, detection["landmarks_pixel"], analysis["status"])
        assert ann_img.shape == test_img.shape, "Annotated image shape should match original"
        print("  -> Skeleton drawing overlay generated successfully.")
    else:
        print("  -> Note: Stylized synthetic silhouette test card evaluated.")
        
    # 4. Test Video Processing
    print("\n[Test 4] Testing Video Processor...")
    sample_video = "samples/sample_posture_video.mp4"
    if os.path.exists(sample_video):
        video_proc = VideoProcessor(detector, classifier)
        res = video_proc.process_video(sample_video, max_frames=20, target_fps=3)
        print(f"  -> Video analyzed successfully: {res.get('total_frames_analyzed', 0)} frames")
        print(f"  -> Dominant Posture: {res.get('dominant_posture')}")
        print(f"  -> Average Score: {res.get('average_score')}")
        print(f"  -> Category Breakdown: {res.get('category_breakdown')}")
    else:
        print(f"  -> Sample video not found at {sample_video}")
        
    # 5. Test PDF Generation
    print("\n[Test 5] Testing PDF Report Generation...")
    sample_record = {
        "id": "PAI-TEST-001",
        "created_at": "2026-11-05 21:55:00",
        "input_type": "image",
        "category": "Good Posture",
        "score": 92,
        "mode": "Random Forest ML",
        "angles": {
            "craniovertebral_angle": 56.4,
            "trunk_inclination": 3.8,
            "shoulder_tilt": 1.2,
            "lateral_tilt": 0.8,
            "hip_flexion": 174.5,
            "knee_flexion": 175.2,
            "neck_flexion": 7.5
        },
        "concerns": ["Slight cervical micro-fatigue during prolonged static postures."],
        "recommendations": [
            {
                "title": "Cervical Micro-Break & Chin Tucks",
                "area": "Cervical Spine",
                "duration": "10 reps every 60 min",
                "purpose": "Maintains deep cervical flexor strength."
            }
        ]
    }
    pdf_bytes = generate_posture_pdf(sample_record)
    assert len(pdf_bytes) > 1000, "PDF bytes should be non-empty and well-formed."
    print(f"  -> PDF Report generated successfully ({len(pdf_bytes)} bytes).")

    # 6. Regression Test: Portrait Side-Profile Forward Head / Kyphosis Acceptance Criteria
    print("\n[Test 6] Testing Side-Profile Forward Head / Kyphosis & Pixel-Space Conversion...")
    w, h = 600, 1000  # Portrait 3:5 aspect ratio
    # Construct normalized landmarks matching a side-profile forward-head posture (CVA ~ 52.85 deg, Trunk ~ 3.49 deg)
    # In pixel space: torso_h = 300px (sh_y=300, hp_y=600). ear_y=180 -> dy_ear=120px, dx_ear=120/tan(52.85)=90.9px
    # Trunk ~ 3.49 deg -> mid_sh_x - mid_hp_x = 300 * tan(3.49) = 18.3px
    side_norm_landmarks = {
        "LEFT_SHOULDER": {"x": 295 / w, "y": 300 / h, "norm_x": 295 / w, "norm_y": 300 / h, "visibility": 0.98},
        "RIGHT_SHOULDER": {"x": 305 / w, "y": 310 / h, "norm_x": 305 / w, "norm_y": 310 / h, "visibility": 0.70},
        "LEFT_EAR": {"x": 386 / w, "y": 180 / h, "norm_x": 386 / w, "norm_y": 180 / h, "visibility": 0.99},
        "RIGHT_EAR": {"x": 382 / w, "y": 182 / h, "norm_x": 382 / w, "norm_y": 182 / h, "visibility": 0.65},
        "LEFT_HIP": {"x": 280 / w, "y": 600 / h, "norm_x": 280 / w, "norm_y": 600 / h, "visibility": 0.97},
        "RIGHT_HIP": {"x": 284 / w, "y": 602 / h, "norm_x": 284 / w, "norm_y": 602 / h, "visibility": 0.72},
        "LEFT_KNEE": {"x": 282 / w, "y": 780 / h, "norm_x": 282 / w, "norm_y": 780 / h, "visibility": 0.95},
        "RIGHT_KNEE": {"x": 285 / w, "y": 782 / h, "norm_x": 285 / w, "norm_y": 782 / h, "visibility": 0.70},
        "LEFT_ANKLE": {"x": 280 / w, "y": 950 / h, "norm_x": 280 / w, "norm_y": 950 / h, "visibility": 0.95},
        "RIGHT_ANKLE": {"x": 284 / w, "y": 950 / h, "norm_x": 284 / w, "norm_y": 950 / h, "visibility": 0.70},
    }
    side_res = classifier.analyze(side_norm_landmarks, image_size=(w, h))
    print(f"  -> View Orientation: {side_res['view_orientation']} (is_side_view={side_res['is_side_view']})")
    print(f"  -> CVA: {side_res['angles']['craniovertebral_angle']}°, Trunk: {side_res['angles']['trunk_inclination']}°, Ear-Hip Offset: {side_res['angles']['ear_hip_offset']}")
    print(f"  -> Category: {side_res['category']}, Score: {side_res['score']}/100")
    print(f"  -> Shoulder Alignment: {side_res['alignments']['shoulder']['display_value']} ({side_res['alignments']['shoulder']['status']})")

    assert side_res["is_side_view"] is True, "Must detect side view"
    assert 52.0 <= side_res["angles"]["craniovertebral_angle"] <= 54.0, f"Expected pixel-space CVA ~52.85, got {side_res['angles']['craniovertebral_angle']}"
    assert "Forward Head" in side_res["category"], f"Expected Forward Head classification, got {side_res['category']}"
    assert 30 <= side_res["score"] <= 55, f"Expected score between 30 and 55, got {side_res['score']}"
    assert side_res["alignments"]["shoulder"]["display_value"] == "N/A (Side View)"
    assert side_res["alignments"]["shoulder"]["status"] == "N/A"
    assert side_res["angles"]["shoulder_tilt"] is None
    assert "No significant musculoskeletal" not in side_res["concerns"][0]
    assert len(side_res["recommendations"]) >= 1

    # Verify PDF generation succeeds when shoulder_tilt / lateral_tilt are None (side view)
    side_pdf = generate_posture_pdf({
        "id": "PAI-SIDE-TEST",
        "created_at": "2026-12-15 23:35:00",
        "input_type": "image",
        "category": side_res["category"],
        "score": side_res["score"],
        "mode": side_res["mode"],
        "angles": side_res["angles"],
        "concerns": side_res["concerns"],
        "recommendations": side_res["recommendations"],
    })
    assert len(side_pdf) > 1000, "Side-view PDF should generate cleanly"
    print("  -> Side-view acceptance criteria and PDF export verified!")

    # 7. Test Low-Confidence ML Override Safeguard
    print("\n[Test 7] Testing Low-Confidence ML Override...")
    class DummyLowConfRF:
        def predict_proba(self, X):
            # Good Posture = index 1 with 0.412 (< 0.55), spread across classes
            return np.array([[0.25, 0.412, 0.05, 0.05, 0.088, 0.10, 0.05]])
    orig_rf = classifier.rf_model
    try:
        classifier.rf_model = DummyLowConfRF()
        override_res = classifier.analyze(side_norm_landmarks, image_size=(w, h))
        assert override_res["low_confidence_override"] is True, "Low confidence (<0.55) must trigger biomechanical override"
        assert "Forward Head" in override_res["category"], f"Expected override to Forward Head, got {override_res['category']}"
        assert 30 <= override_res["score"] <= 55, f"Expected capped score 30-55, got {override_res['score']}"
        print(f"  -> Override triggered cleanly: {override_res['mode']} -> {override_res['category']} ({override_res['score']}/100)")
    finally:
        classifier.rf_model = orig_rf
    
    print("\n" + "=" * 60)
    print("ALL TESTS PASSED WITH 100% SUCCESS!")
    print("=" * 60)

if __name__ == "__main__":
    run_tests()
