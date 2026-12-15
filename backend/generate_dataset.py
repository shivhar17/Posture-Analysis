import numpy as np
import pandas as pd
import os


def generate_posture_dataset(n_participants=35, samples_per_category=25, output_path="data/posture_dataset.csv"):
    """
    Generates a realistic synthetic biomechanical posture dataset aligned with
    recalibrated pixel-space CVA thresholds (>= 58° Good, < 58° Forward Head),
    normalized plumb-line ear-to-hip offset, and view-orientation awareness.
    Includes participant IDs to enable group-based train/test splitting.
    """
    np.random.seed(42)
    categories = [
        "Good Posture",
        "Slouching / Rounded Back",
        "Forward Head Posture",
        "Uneven Shoulder Alignment",
        "Left / Right Side Leaning",
        "Incorrect Forward Bending",
        "Incorrect Lifting Posture",
    ]

    rows = []

    for p_idx in range(1, n_participants + 1):
        pid = f"PARTICIPANT_{p_idx:02d}"
        p_cva_bias = np.random.normal(0, 1.2)
        p_trunk_bias = np.random.normal(0, 0.8)
        p_shoulder_bias = np.random.normal(0, 0.4)

        for cat in categories:
            for _ in range(samples_per_category):
                is_seated = np.random.rand() < 0.35

                if cat == "Good Posture":
                    is_side = 1 if np.random.rand() < 0.50 else 0
                    cva = np.random.uniform(58.5, 72.0) + p_cva_bias
                    cva = np.clip(cva, 58.2, 78.0)
                    trunk = np.random.normal(4.0, 2.2) + p_trunk_bias
                    trunk = np.clip(trunk, 0.0, 11.5)
                    if is_side:
                        shoulder_tilt = 0.0
                        lateral_tilt = 0.0
                        ear_hip_offset = np.random.uniform(0.01, 0.16)
                    else:
                        shoulder_tilt = np.abs(np.random.normal(1.8, 1.5) + p_shoulder_bias)
                        shoulder_tilt = np.clip(shoulder_tilt, 0.0, 5.8)
                        lateral_tilt = np.clip(np.abs(np.random.normal(1.2, 0.8)), 0.0, 4.5)
                        ear_hip_offset = np.random.uniform(0.01, 0.18)

                    if is_seated:
                        hip_flexion = np.random.normal(95.0, 8.0)
                        knee_flexion = np.random.normal(95.0, 8.0)
                    else:
                        hip_flexion = np.random.normal(174.0, 3.5)
                        knee_flexion = np.random.normal(175.0, 3.0)

                elif cat == "Slouching / Rounded Back":
                    is_side = 1 if np.random.rand() < 0.80 else 0
                    cva = np.random.normal(44.0, 5.5) + p_cva_bias
                    cva = np.clip(cva, 22.0, 56.5)
                    trunk = np.random.normal(22.0, 4.0) + p_trunk_bias
                    trunk = np.clip(trunk, 16.5, 31.5)
                    if is_side:
                        shoulder_tilt = 0.0
                        lateral_tilt = 0.0
                        ear_hip_offset = np.random.uniform(0.32, 0.72)
                    else:
                        shoulder_tilt = np.abs(np.random.normal(2.2, 1.0))
                        lateral_tilt = np.abs(np.random.normal(2.0, 1.0))
                        ear_hip_offset = np.random.uniform(0.20, 0.45)

                    if is_seated or np.random.rand() < 0.65:
                        hip_flexion = np.random.normal(88.0, 12.0)
                        knee_flexion = np.random.normal(135.0, 28.0)
                    else:
                        hip_flexion = np.random.normal(152.0, 8.0)
                        knee_flexion = np.random.normal(168.0, 6.0)

                elif cat == "Forward Head Posture":
                    is_side = 1 if np.random.rand() < 0.85 else 0
                    # Covers borderline 55-57.5° AND moderate/severe < 55° forward head
                    cva = np.random.uniform(32.0, 57.5) + p_cva_bias
                    cva = np.clip(cva, 20.0, 57.8)
                    trunk = np.random.normal(7.5, 3.5) + p_trunk_bias
                    trunk = np.clip(trunk, 0.5, 15.5)
                    if is_side:
                        shoulder_tilt = 0.0
                        lateral_tilt = 0.0
                        ear_hip_offset = np.random.uniform(0.25, 0.65)
                    else:
                        shoulder_tilt = np.abs(np.random.normal(1.8, 0.9))
                        lateral_tilt = np.abs(np.random.normal(1.4, 0.7))
                        ear_hip_offset = np.random.uniform(0.18, 0.40)

                    if is_seated or np.random.rand() < 0.50:
                        hip_flexion = np.random.normal(94.0, 11.0)
                        knee_flexion = np.random.normal(135.0, 30.0)
                    else:
                        hip_flexion = np.random.normal(170.0, 5.0)
                        knee_flexion = np.random.normal(172.0, 4.0)

                elif cat == "Uneven Shoulder Alignment":
                    is_side = 0  # Front-view-only class
                    cva = np.clip(np.random.normal(62.0, 3.0), 58.0, 74.0)
                    trunk = np.clip(np.random.normal(4.5, 2.2), 0.0, 12.0)
                    shoulder_tilt = np.random.uniform(6.8, 16.5)
                    lateral_tilt = np.clip(np.abs(np.random.normal(2.2, 1.0)), 0.0, 5.5)
                    ear_hip_offset = np.random.uniform(0.02, 0.18)
                    hip_flexion = np.random.normal(173.0, 4.0)
                    knee_flexion = np.random.normal(174.0, 3.5)

                elif cat == "Left / Right Side Leaning":
                    is_side = 0  # Front-view-only class
                    cva = np.clip(np.random.normal(61.0, 3.2), 56.0, 74.0)
                    trunk = np.clip(np.random.normal(9.5, 3.0), 3.0, 18.0)
                    shoulder_tilt = np.random.uniform(2.5, 8.0)
                    lateral_tilt = np.random.uniform(7.5, 20.0)
                    ear_hip_offset = np.random.uniform(0.05, 0.24)
                    hip_flexion = np.random.normal(170.0, 5.0)
                    knee_flexion = np.random.normal(172.0, 4.0)

                elif cat == "Incorrect Forward Bending":
                    is_side = 1 if np.random.rand() < 0.75 else 0
                    cva = np.clip(np.random.normal(48.0, 6.0), 20.0, 65.0)
                    trunk = np.clip(np.random.normal(50.0, 8.0), 34.0, 82.0)
                    shoulder_tilt = 0.0 if is_side else np.abs(np.random.normal(2.2, 1.2))
                    lateral_tilt = 0.0 if is_side else np.abs(np.random.normal(2.0, 1.0))
                    ear_hip_offset = np.random.uniform(0.35, 0.85)
                    hip_flexion = np.random.normal(88.0, 12.0)
                    knee_flexion = np.clip(np.random.normal(170.0, 5.5), 156.0, 180.0)

                elif cat == "Incorrect Lifting Posture":
                    is_side = 1 if np.random.rand() < 0.75 else 0
                    cva = np.clip(np.random.normal(46.0, 5.5), 20.0, 62.0)
                    trunk = np.clip(np.random.normal(43.0, 7.0), 33.5, 72.0)
                    shoulder_tilt = 0.0 if is_side else np.abs(np.random.normal(2.5, 1.5))
                    lateral_tilt = 0.0 if is_side else np.abs(np.random.normal(2.2, 1.2))
                    ear_hip_offset = np.random.uniform(0.30, 0.75)
                    hip_flexion = np.random.normal(102.0, 10.0)
                    knee_flexion = np.clip(np.random.normal(128.0, 12.0), 80.0, 152.0)

                neck_flexion = abs(90.0 - cva) * 0.75 + trunk * 0.25
                shoulder_hip_ratio = 0.0 if is_side else round(float(shoulder_tilt / (lateral_tilt + 0.1)), 3)

                rows.append({
                    "participant_id": pid,
                    "craniovertebral_angle": round(float(np.clip(cva, 10.0, 85.0)), 2),
                    "trunk_inclination": round(float(np.clip(trunk, 0.0, 85.0)), 2),
                    "shoulder_tilt": round(float(np.clip(shoulder_tilt, 0.0, 35.0)), 2),
                    "lateral_tilt": round(float(np.clip(lateral_tilt, 0.0, 30.0)), 2),
                    "hip_flexion": round(float(np.clip(hip_flexion, 40.0, 180.0)), 2),
                    "knee_flexion": round(float(np.clip(knee_flexion, 60.0, 180.0)), 2),
                    "neck_flexion": round(float(np.clip(neck_flexion, 0.0, 70.0)), 2),
                    "shoulder_hip_ratio": shoulder_hip_ratio,
                    "ear_hip_offset": round(float(np.clip(ear_hip_offset, 0.0, 1.2)), 3),
                    "is_side_view": int(is_side),
                    "posture_category": cat,
                })

    df = pd.DataFrame(rows)
    df = df.sample(frac=1, random_state=42).reset_index(drop=True)

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    df.to_csv(output_path, index=False)
    print(f"Generated dataset with {len(df)} samples across {n_participants} participants saved to {output_path}")
    print("\nClass distribution:")
    print(df["posture_category"].value_counts())
    return df


if __name__ == "__main__":
    generate_posture_dataset()
