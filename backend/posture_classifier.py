import os
import math
import joblib
import numpy as np


class PostureClassifier:
    DEFAULT_FEATURE_COLS = [
        "craniovertebral_angle",
        "trunk_inclination",
        "shoulder_tilt",
        "lateral_tilt",
        "hip_flexion",
        "knee_flexion",
        "neck_flexion",
        "shoulder_hip_ratio",
        "ear_hip_offset",
        "is_side_view",
    ]

    FRONT_VIEW_ONLY_CATEGORIES = {
        "Uneven Shoulder Alignment",
        "Left / Right Side Leaning",
    }

    def __init__(self, model_path="data/posture_rf_model.pkl"):
        if not os.path.isabs(model_path):
            base_dir = os.path.dirname(os.path.abspath(__file__))
            self.model_path = os.path.join(base_dir, model_path)
        else:
            self.model_path = model_path

        self.model_bundle = None
        self.is_ml_mode = False
        self.feature_cols = list(self.DEFAULT_FEATURE_COLS)

        if os.path.exists(self.model_path):
            try:
                self.model_bundle = joblib.load(self.model_path)
                self.rf_model = self.model_bundle["model"]
                self.label_encoder = self.model_bundle["label_encoder"]
                self.feature_cols = self.model_bundle.get("feature_cols", list(self.DEFAULT_FEATURE_COLS))
                self.class_names = self.model_bundle["class_names"]
                self.is_ml_mode = True
                print(f"[PostureClassifier] ML Model loaded successfully from {self.model_path}")
            except Exception as e:
                print(f"[PostureClassifier] Error loading ML model: {e}. Falling back to Rule-Based Mode.")
        else:
            print(f"[PostureClassifier] Model file not found at {self.model_path}. Running in DEMO / RULE-BASED MODE.")

    @staticmethod
    def _parse_image_size(image_size):
        """Normalizes image_size into (width, height) floats or None."""
        if not image_size:
            return None
        if isinstance(image_size, dict):
            w = image_size.get("width")
            h = image_size.get("height")
        elif isinstance(image_size, (tuple, list)) and len(image_size) >= 2:
            w, h = image_size[0], image_size[1]
        else:
            return None
        if w and h and float(w) > 0 and float(h) > 0:
            return float(w), float(h)
        return None

    @classmethod
    def _resolve_pixel_landmarks(cls, lm_pixel, image_size=None):
        """
        Ensures all landmark coordinates are in true pixel space (x * width, y * height)
        before any trigonometric or vector calculation, preventing aspect-ratio distortion.
        """
        dims = cls._parse_image_size(image_size)
        resolved = {}
        for name, pt in lm_pixel.items():
            if not isinstance(pt, dict):
                continue
            if dims is not None and "norm_x" in pt and "norm_y" in pt:
                px = float(pt["norm_x"]) * dims[0]
                py = float(pt["norm_y"]) * dims[1]
            elif dims is not None and abs(float(pt.get("x", 0.0))) <= 1.5 and abs(float(pt.get("y", 0.0))) <= 1.5:
                px = float(pt["x"]) * dims[0]
                py = float(pt["y"]) * dims[1]
            else:
                px = float(pt["x"])
                py = float(pt["y"])

            resolved[name] = {
                **pt,
                "x": px,
                "y": py,
                "visibility": float(pt.get("visibility", 1.0)),
            }
        return resolved

    @staticmethod
    def calculate_angle_2d(p1, p2, p3):
        """Calculates internal angle between pixel-space vectors p1-p2 and p3-p2 in degrees (0 to 180)."""
        v1 = np.array([float(p1["x"]) - float(p2["x"]), float(p1["y"]) - float(p2["y"])])
        v2 = np.array([float(p3["x"]) - float(p2["x"]), float(p3["y"]) - float(p2["y"])])
        norm1 = np.linalg.norm(v1)
        norm2 = np.linalg.norm(v2)
        if norm1 < 1e-6 or norm2 < 1e-6:
            return 180.0
        cos_theta = np.dot(v1, v2) / (norm1 * norm2)
        cos_theta = np.clip(cos_theta, -1.0, 1.0)
        return float(np.degrees(np.arccos(cos_theta)))

    def extract_angles(self, lm_pixel, image_size=None):
        """
        Extracts biomechanical joint angles and view-orientation metrics from pixel landmarks.
        Front-view-only metrics (shoulder_tilt, lateral_tilt) are returned as None in side views.
        """
        lm = self._resolve_pixel_landmarks(lm_pixel, image_size=image_size)

        ls = lm["LEFT_SHOULDER"]
        rs = lm["RIGHT_SHOULDER"]
        le = lm["LEFT_EAR"]
        re = lm["RIGHT_EAR"]
        lh = lm["LEFT_HIP"]
        rh = lm["RIGHT_HIP"]
        lk = lm.get("LEFT_KNEE", lh)
        rk = lm.get("RIGHT_KNEE", rh)
        la = lm.get("LEFT_ANKLE", lk)
        ra = lm.get("RIGHT_ANKLE", rk)

        # Midpoints & torso geometry in pixel space
        mid_sh_x = (ls["x"] + rs["x"]) / 2.0
        mid_sh_y = (ls["y"] + rs["y"]) / 2.0
        mid_hp_x = (lh["x"] + rh["x"]) / 2.0
        mid_hp_y = (lh["y"] + rh["y"]) / 2.0

        torso_height = max(abs(mid_hp_y - mid_sh_y), 1.0)
        torso_length = max(math.hypot(mid_sh_x - mid_hp_x, mid_sh_y - mid_hp_y), 1.0)
        shoulder_width = abs(ls["x"] - rs["x"])
        shoulder_width_ratio = shoulder_width / torso_height

        # View orientation: sagittal side profile vs coronal front/back view
        is_side_view = bool(shoulder_width_ratio < 0.30)
        view_orientation = "side" if is_side_view else "front"

        # Dominant visible side
        left_vis = (ls["visibility"] + le["visibility"] + lh["visibility"]) / 3.0
        right_vis = (rs["visibility"] + re["visibility"] + rh["visibility"]) / 3.0
        use_left = left_vis >= right_vis

        sh = ls if use_left else rs
        ear = le if use_left else re
        hip = lh if use_left else rh
        knee = lk if use_left else rk
        ankle = la if use_left else ra

        # 1. Craniovertebral Angle proxy (Shoulder-to-Ear relative to horizontal, pixel space)
        dx_ear = abs(ear["x"] - sh["x"])
        dy_ear = sh["y"] - ear["y"]  # Positive when ear is superior to shoulder
        if dx_ear > 1e-6 or dy_ear > 1e-6:
            cva = math.degrees(math.atan2(dy_ear, dx_ear))
        else:
            cva = 90.0
        cva = round(float(np.clip(cva, 10.0, 85.0)), 2)

        # 2. Plumb-Line Ear-to-Hip Offset (normalized by torso length)
        ear_hip_offset = round(float(abs(ear["x"] - hip["x"]) / torso_length), 3)

        # Auxiliary ear-to-ankle plumb offset when lower body visible
        has_lower_body = bool(knee["visibility"] > 0.35 and ankle["visibility"] > 0.35)
        ear_ankle_offset = None
        if has_lower_body:
            body_len = max(math.hypot(mid_sh_x - ankle["x"], mid_sh_y - ankle["y"]), torso_length)
            ear_ankle_offset = round(float(abs(ear["x"] - ankle["x"]) / body_len), 3)

        # 3. Trunk Inclination Angle (mid-hip to mid-shoulder relative to vertical)
        dx_trunk = abs(mid_sh_x - mid_hp_x)
        dy_trunk = abs(mid_hp_y - mid_sh_y)
        trunk_inclination = math.degrees(math.atan2(dx_trunk, dy_trunk)) if (dx_trunk > 1e-6 or dy_trunk > 1e-6) else 0.0
        trunk_inclination = round(float(np.clip(trunk_inclination, 0.0, 85.0)), 2)

        # 4. Front-View-Only Metrics (excluded in side view to prevent distortion & score padding)
        if is_side_view:
            shoulder_tilt = None
            lateral_tilt = None
            shoulder_hip_ratio = None
        else:
            dx_sh = abs(ls["x"] - rs["x"])
            dy_sh = abs(ls["y"] - rs["y"])
            sh_tilt_val = math.degrees(math.atan2(dy_sh, dx_sh)) if dx_sh > 1e-6 else 0.0
            shoulder_tilt = round(float(np.clip(sh_tilt_val, 0.0, 35.0)), 2)

            left_side_len = math.hypot(ls["x"] - lh["x"], ls["y"] - lh["y"])
            right_side_len = math.hypot(rs["x"] - rh["x"], rs["y"] - rh["y"])
            if max(left_side_len, right_side_len) > 0:
                side_diff_pct = abs(left_side_len - right_side_len) / max(left_side_len, right_side_len)
                lat_val = max(side_diff_pct * 40.0, trunk_inclination * 0.8)
            else:
                lat_val = 0.0
            lateral_tilt = round(float(np.clip(lat_val, 0.0, 30.0)), 2)
            shoulder_hip_ratio = round(float(shoulder_tilt / (lateral_tilt + 0.1)), 3)

        # 5. Hip Flexion (Shoulder - Hip - Knee)
        hip_flexion = round(self.calculate_angle_2d(sh, hip, knee), 2)

        # 6. Knee Flexion (Hip - Knee - Ankle)
        knee_flexion = round(self.calculate_angle_2d(hip, knee, ankle), 2) if has_lower_body else 175.0

        # 7. Neck Flexion estimate
        neck_flexion = round(float(abs(90.0 - cva) * 0.75 + trunk_inclination * 0.25), 2)

        return {
            "craniovertebral_angle": cva,
            "ear_hip_offset": ear_hip_offset,
            "ear_ankle_offset": ear_ankle_offset,
            "trunk_inclination": trunk_inclination,
            "shoulder_tilt": shoulder_tilt,
            "lateral_tilt": lateral_tilt,
            "hip_flexion": hip_flexion,
            "knee_flexion": knee_flexion,
            "neck_flexion": neck_flexion,
            "shoulder_hip_ratio": shoulder_hip_ratio,
            "shoulder_width_ratio": round(float(shoulder_width_ratio), 3),
            "view_orientation": view_orientation,
            "is_side_view": is_side_view,
            "has_lower_body": has_lower_body,
        }

    def classify_rule_based(self, angles):
        """
        Deterministic biomechanical classification using recalibrated CVA thresholds,
        plumb-line ear-to-hip offset, and view-orientation awareness.
        """
        cva = angles["craniovertebral_angle"]
        ear_hip = angles.get("ear_hip_offset", 0.0)
        trunk = angles["trunk_inclination"]
        sh_tilt = angles.get("shoulder_tilt")
        lat_tilt = angles.get("lateral_tilt")
        knee = angles["knee_flexion"]
        is_side = angles.get("is_side_view", False)
        has_lower = angles.get("has_lower_body", False)

        # 1. Deep bending / lifting based on sagittal trunk flexion
        if trunk > 32.0:
            if has_lower and knee < 155.0:
                return "Incorrect Lifting Posture", 0.88
            return "Incorrect Forward Bending", 0.92

        # 2. Front-view-only coronal asymmetries
        if not is_side:
            if lat_tilt is not None and lat_tilt >= 7.0:
                return "Left / Right Side Leaning", 0.89
            if sh_tilt is not None and sh_tilt >= 6.5:
                return "Uneven Shoulder Alignment", 0.90

        # 3. Sagittal head / thoracic posture (recalibrated CVA & plumb-line offset)
        forward_head_cva = cva < 58.0
        severe_cva = cva < 55.0
        anterior_plumb = is_side and ear_hip >= 0.25

        if (forward_head_cva or anterior_plumb) and trunk > 16.0:
            return "Slouching / Rounded Back", 0.91

        if severe_cva or anterior_plumb:
            return "Forward Head Posture", 0.92

        if forward_head_cva:
            return "Forward Head Posture", 0.84

        if trunk > 16.0:
            return "Slouching / Rounded Back", 0.87

        return "Good Posture", 0.95

    def compute_ergonomic_score(self, angles, category, low_confidence_override=False):
        """
        Continuous 0-100 posture assessment score deducting smoothly from optimal biomechanical
        targets, excluding front-view-only metrics when in side view.
        """
        score = 100.0
        penalties = {}
        is_side = angles.get("is_side_view", False)

        # 1. CVA Penalty (Optimal target = 62.0°, Good >= 58°, Mild 55-58°, Mod/Severe < 55°)
        cva = angles["craniovertebral_angle"]
        if cva < 62.0:
            if cva >= 58.0:
                cva_pen = (62.0 - cva) * 1.5
            elif cva >= 55.0:
                cva_pen = 6.0 + (58.0 - cva) * 4.0
            else:
                cva_pen = min(34.0, 18.0 + (55.0 - cva) * 3.0)
            score -= cva_pen
            penalties["cva_penalty"] = round(cva_pen, 1)

        # 2. Plumb-Line Ear-to-Hip Offset Penalty (Side view, optimal target = 0.0)
        ear_hip = angles.get("ear_hip_offset", 0.0)
        if is_side and ear_hip > 0.08:
            if ear_hip <= 0.22:
                plumb_pen = (ear_hip - 0.08) * 60.0
            else:
                plumb_pen = min(25.0, 8.4 + (ear_hip - 0.22) * 55.0)
            score -= plumb_pen
            penalties["plumb_line_penalty"] = round(plumb_pen, 1)

        # 3. Trunk Inclination Penalty (Optimal target <= 2.0°)
        trunk = angles["trunk_inclination"]
        if trunk > 3.0:
            if trunk <= 12.0:
                trunk_pen = (trunk - 3.0) * 0.8
            else:
                trunk_pen = min(30.0, 7.2 + (trunk - 12.0) * 1.1)
            score -= trunk_pen
            penalties["trunk_penalty"] = round(trunk_pen, 1)

        # 4. Front-view-only penalties (excluded in side view!)
        if not is_side:
            sh_tilt = angles.get("shoulder_tilt")
            if sh_tilt is not None and sh_tilt > 1.0:
                if sh_tilt <= 4.0:
                    sh_pen = (sh_tilt - 1.0) * 1.5
                else:
                    sh_pen = min(22.0, 4.5 + (sh_tilt - 4.0) * 2.5)
                score -= sh_pen
                penalties["shoulder_penalty"] = round(sh_pen, 1)

            lat_tilt = angles.get("lateral_tilt")
            if lat_tilt is not None and lat_tilt > 1.5:
                if lat_tilt <= 4.0:
                    lat_pen = (lat_tilt - 1.5) * 1.5
                else:
                    lat_pen = min(22.0, 3.75 + (lat_tilt - 4.0) * 2.2)
                score -= lat_pen
                penalties["lateral_penalty"] = round(lat_pen, 1)

        # 5. Bending / Lifting spinal shear load penalty
        if category in ["Incorrect Forward Bending", "Incorrect Lifting Posture"]:
            score -= 15.0
            penalties["biomechanical_load_penalty"] = 15.0

        # 6. Severity caps for diagnosed postural deviations and low-confidence overrides
        is_severe_sagittal = (cva < 55.0) or (is_side and ear_hip >= 0.30) or (trunk > 22.0)
        if category in ["Incorrect Forward Bending", "Incorrect Lifting Posture"]:
            score = min(score, 52.0)
        elif category in ["Forward Head Posture", "Slouching / Rounded Back"]:
            if is_severe_sagittal:
                score = min(score, 54.0)
            else:
                score = min(score, 74.0)
        elif category != "Good Posture":
            score = min(score, 78.0)

        if low_confidence_override and category != "Good Posture":
            score = min(score, 54.0 if is_severe_sagittal else 68.0)

        final_score = int(round(np.clip(score, 20.0, 100.0)))

        if final_score >= 85:
            status = "Good"
            rating = "Optimal / Acceptable Posture"
        elif final_score >= 65:
            status = "Warning"
            rating = "Moderate Postural Fatigue"
        else:
            status = "Alert"
            rating = "High Ergonomic Risk"

        return final_score, status, rating, penalties

    def get_ergonomic_feedback(self, category, angles, score):
        """
        Returns structured ergonomic concerns and personalized corrective exercises.
        """
        concerns = []
        recommendations = []

        cva = angles["craniovertebral_angle"]
        ear_hip = angles.get("ear_hip_offset", 0.0)
        trunk = angles["trunk_inclination"]
        sh_tilt = angles.get("shoulder_tilt")
        lat_tilt = angles.get("lateral_tilt")
        is_side = angles.get("is_side_view", False)

        has_forward_head = (
            cva < 58.0
            or (is_side and ear_hip >= 0.25)
            or category in ["Forward Head Posture", "Slouching / Rounded Back"]
        )

        if has_forward_head:
            if cva < 55.0 or (is_side and ear_hip >= 0.30):
                severity = "Moderate-to-severe"
            else:
                severity = "Mild"
            plumb_note = f" and anterior ear-to-hip plumb offset of {ear_hip:.2f} torso lengths" if is_side else ""
            concerns.append(
                f"{severity} forward head / cervical protraction (CVA {cva}° vs optimal >=58°{plumb_note}), "
                f"elevating cervical shear load and upper-back extensor fatigue."
            )
            recommendations.append({
                "title": "Chin Tucks (Deep Cervical Retraction)",
                "duration": "10 reps x 5s hold, 3 sets daily",
                "purpose": "Strengthens deep neck flexors and retracts head over the shoulder-pelvis plumb line.",
                "area": "Cervical Spine",
            })
            recommendations.append({
                "title": "Thoracic Wall Angels & Doorway Pectoral Stretch",
                "duration": "30s stretch + 12 wall reps x 3 sets",
                "purpose": "Releases tight anterior chest muscles and counteracts upper-back kyphotic rounding.",
                "area": "Upper Back & Thoracic Spine",
            })

        if trunk > 15.0 or category == "Slouching / Rounded Back":
            concerns.append(
                f"Excessive thoracic/trunk inclination ({trunk}° from vertical), increasing spinal extensor strain "
                f"and compressing anterior ribcage excursion."
            )
            if not any(r["area"] == "Upper Back & Thoracic Spine" for r in recommendations):
                recommendations.append({
                    "title": "Thoracic Extensions over Foam Roller & Scapular Retractions",
                    "duration": "30s hold x 3 sets",
                    "purpose": "Restores natural thoracic extension and activates mid/lower trapezius stabilizers.",
                    "area": "Thoracic & Chest",
                })

        if not is_side:
            if (sh_tilt is not None and sh_tilt >= 6.5) or category == "Uneven Shoulder Alignment":
                concerns.append(
                    f"Shoulder elevation asymmetry ({sh_tilt}° tilt), suggesting unilateral upper trapezius or "
                    f"levator scapulae hypertonicity."
                )
                recommendations.append({
                    "title": "Unilateral Trapezius Stretch & Scapular Squeezes",
                    "duration": "20s hold per side, 3 reps",
                    "purpose": "Balances bilateral shoulder girdle muscle recruitment and alleviates neck tension.",
                    "area": "Shoulders & Upper Back",
                })

            if (lat_tilt is not None and lat_tilt > 5.0) or category == "Left / Right Side Leaning":
                concerns.append(
                    f"Lateral spinal deviation ({lat_tilt}° lateral tilt), distributing asymmetric compressive force "
                    f"across lumbar intervertebral discs."
                )
                recommendations.append({
                    "title": "Side Planks & Quadratus Lumborum Release",
                    "duration": "20-30s per side, 3 sets",
                    "purpose": "Activates lateral core stabilizers and aligns the pelvis-lumbar axis.",
                    "area": "Core & Lumbar Spine",
                })

        if category == "Incorrect Forward Bending":
            concerns.append(
                "Spinal flexion bending with straight knees, placing extreme mechanical shear force (>3000N) "
                "on L4-S1 lumbar discs."
            )
            recommendations.append({
                "title": "Hip Hinge Re-education & Hamstring Mobility",
                "duration": "12 controlled reps x 3 sets",
                "purpose": "Teaches proper posterior chain hinge mechanism to protect the lower spine.",
                "area": "Hips & Lumbar Spine",
            })

        if category == "Incorrect Lifting Posture":
            concerns.append(
                "Insufficient knee flexion during load lifting, transferring ground reaction moments directly "
                "to the lumbar spine."
            )
            recommendations.append({
                "title": "Squat-to-Stand Drill & Neutral Lumbar Lift Practice",
                "duration": "10 reps x 3 sets",
                "purpose": "Trains gluteal and quadriceps power initiation while keeping spine neutral and load close to body.",
                "area": "Lower Body & Core",
            })

        if not concerns:
            concerns.append(
                "No significant musculoskeletal postural deformities detected. Biomechanical angles are within healthy parameters."
            )
            recommendations.append({
                "title": "Postural Maintenance & Ergonomic Micro-breaks",
                "duration": "Every 45 minutes of prolonged positioning",
                "purpose": "Preserves healthy neuromuscular tone and prevents static postural fatigue.",
                "area": "Full Body",
            })

        return concerns, recommendations

    def _build_feature_vector(self, angles):
        """Constructs model input vector matching trained feature_cols."""
        feature_map = {
            "craniovertebral_angle": angles["craniovertebral_angle"],
            "trunk_inclination": angles["trunk_inclination"],
            "shoulder_tilt": 0.0 if angles["shoulder_tilt"] is None else angles["shoulder_tilt"],
            "lateral_tilt": 0.0 if angles["lateral_tilt"] is None else angles["lateral_tilt"],
            "hip_flexion": angles["hip_flexion"],
            "knee_flexion": angles["knee_flexion"],
            "neck_flexion": angles["neck_flexion"],
            "shoulder_hip_ratio": 0.0 if angles["shoulder_hip_ratio"] is None else angles["shoulder_hip_ratio"],
            "ear_hip_offset": angles["ear_hip_offset"],
            "is_side_view": 1.0 if angles["is_side_view"] else 0.0,
        }
        return np.array([[feature_map.get(col, 0.0) for col in self.feature_cols]], dtype=float)

    def analyze(self, landmarks_pixel, image_size=None):
        """
        Complete end-to-end analysis of landmarks with view-orientation awareness,
        recalibrated CVA + plumb-line checks, continuous scoring, and low-confidence overrides.
        """
        angles = self.extract_angles(landmarks_pixel, image_size=image_size)
        is_side = angles["is_side_view"]
        rule_category, rule_confidence = self.classify_rule_based(angles)

        low_confidence_override = False
        override_reason = None
        ml_confidence = None
        ml_raw_category = None

        if self.is_ml_mode:
            try:
                feature_vector = self._build_feature_vector(angles)
                probs = self.rf_model.predict_proba(feature_vector)[0]
                pred_idx = int(np.argmax(probs))
                ml_raw_category = self.class_names[pred_idx]
                ml_confidence = float(probs[pred_idx])

                # Determine whether to override uncertain or physically invalid ML predictions
                if ml_confidence < 0.55 and rule_category != "Good Posture":
                    category = rule_category
                    confidence = rule_confidence
                    low_confidence_override = True
                    override_reason = (
                        f"Random Forest confidence was low ({ml_confidence * 100:.1f}% < 55%); "
                        f"biomechanical rules detected {rule_category}."
                    )
                    mode_str = f"Biomechanical Override (ML uncertain: {ml_confidence * 100:.1f}%)"
                elif is_side and ml_raw_category in self.FRONT_VIEW_ONLY_CATEGORIES:
                    category = rule_category
                    confidence = rule_confidence
                    low_confidence_override = True
                    override_reason = (
                        f"ML predicted front-view class '{ml_raw_category}' on a side-profile view; "
                        f"overridden with sagittal diagnosis '{rule_category}'."
                    )
                    mode_str = "Biomechanical Sagittal Override (Side View)"
                elif ml_raw_category == "Good Posture" and rule_category != "Good Posture" and (
                    angles["craniovertebral_angle"] < 55.0
                    or (is_side and angles["ear_hip_offset"] >= 0.30)
                    or angles["trunk_inclination"] > 22.0
                ):
                    category = rule_category
                    confidence = rule_confidence
                    low_confidence_override = True
                    override_reason = (
                        f"Severe biomechanical deviation detected ({rule_category}) despite ML '{ml_raw_category}' "
                        f"prediction ({ml_confidence * 100:.1f}%)."
                    )
                    mode_str = f"Biomechanical Safety Override (ML: {ml_confidence * 100:.1f}%)"
                else:
                    category = ml_raw_category
                    confidence = ml_confidence
                    mode_str = "ML Model (Random Forest)"
            except Exception as e:
                category, confidence = rule_category, rule_confidence
                mode_str = f"Rule-Based Baseline (Fallback: {e})"
        else:
            category, confidence = rule_category, rule_confidence
            mode_str = "DEMO MODE (Biomechanical Rule-Based Baseline)"

        score, status, rating, penalties = self.compute_ergonomic_score(
            angles, category, low_confidence_override=low_confidence_override
        )
        concerns, recommendations = self.get_ergonomic_feedback(category, angles, score)

        # Alignment breakdowns for dashboard cards
        cva = angles["craniovertebral_angle"]
        ear_hip = angles["ear_hip_offset"]
        neck_status = "Good" if (cva >= 58.0 and (not is_side or ear_hip < 0.25)) else (
            "Warning" if (cva >= 55.0 and (not is_side or ear_hip < 0.32)) else "Alert"
        )

        if is_side:
            shoulder_alignment = {
                "name": "Shoulder Girdle Alignment",
                "angle": None,
                "unit": "",
                "display_value": "N/A (Side View)",
                "normal_range": "< 4.0° (Front View)",
                "status": "N/A",
                "excluded_from_score": True,
                "description": "Bilateral shoulder parity cannot be measured from a side-profile view.",
            }
        else:
            sh_tilt = angles["shoulder_tilt"]
            shoulder_alignment = {
                "name": "Shoulder Girdle Alignment",
                "angle": sh_tilt,
                "unit": "°",
                "display_value": f"{sh_tilt}°",
                "normal_range": "< 4.0°",
                "status": "Good" if sh_tilt < 4.0 else ("Warning" if sh_tilt < 6.5 else "Alert"),
                "excluded_from_score": False,
                "description": "Bilateral clavicle horizontal parity.",
            }

        alignments = {
            "neck": {
                "name": "Neck & Cervical Alignment",
                "angle": cva,
                "unit": "°",
                "display_value": f"{cva}°",
                "normal_range": ">= 58° (Target 62°)",
                "status": neck_status,
                "description": (
                    f"Shoulder-to-ear CVA ({cva}°) & ear-to-hip plumb offset ({ear_hip:.2f} torso lengths)."
                    if is_side
                    else "Shoulder-to-ear craniovertebral angle measuring head protrusion."
                ),
            },
            "shoulder": shoulder_alignment,
            "torso": {
                "name": "Torso / Spine Inclination",
                "angle": angles["trunk_inclination"],
                "unit": "°",
                "display_value": f"{angles['trunk_inclination']}°",
                "normal_range": "< 12.0°",
                "status": (
                    "Good"
                    if angles["trunk_inclination"] < 12.0
                    else ("Warning" if angles["trunk_inclination"] < 25.0 else "Alert")
                ),
                "description": "Deviation of spinal axis from true vertical.",
            },
            "hip_knee": {
                "name": "Pelvis & Lower Extremities",
                "angle": angles["hip_flexion"],
                "unit": "°",
                "display_value": f"{angles['hip_flexion']}°",
                "normal_range": "160° - 180° (Standing)",
                "status": (
                    "Good"
                    if angles["hip_flexion"] >= 150
                    else ("Warning" if angles["hip_flexion"] >= 120 else "Alert")
                ),
                "description": "Hip-thigh articulation and sagittal bending angle.",
            },
        }

        return {
            "category": category,
            "confidence": round(confidence * 100, 1),
            "ml_confidence": round(ml_confidence * 100, 1) if ml_confidence is not None else None,
            "ml_raw_category": ml_raw_category,
            "low_confidence_override": low_confidence_override,
            "override_reason": override_reason,
            "view_orientation": angles["view_orientation"],
            "is_side_view": is_side,
            "mode": mode_str,
            "is_ml_mode": self.is_ml_mode,
            "score": score,
            "status": status,
            "rating": rating,
            "angles": angles,
            "alignments": alignments,
            "concerns": concerns,
            "recommendations": recommendations,
            "penalties": penalties,
        }
