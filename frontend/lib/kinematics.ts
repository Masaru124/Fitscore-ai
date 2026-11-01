// ============================================================================
// FitScore AI — Intelligent Real-Time Movement Analysis & Kinematics Engine
// ============================================================================

export type ExercisePhase =
  | "STARTING_POSITION"
  | "DOWNWARD_MOVEMENT"
  | "LOWEST_POINT"
  | "UPWARD_MOVEMENT"
  | "COMPLETED_REPETITION";

export type ExerciseType =
  | "squat"
  | "pushup"
  | "lunge"
  | "plank"
  | "bicep_curl"
  | "deadlift"
  | "overhead_press";

export interface LandmarkPoint {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface PersonalizedBaseline {
  calibrated: boolean;
  restingLockoutAngle: number;
  achievableDepthAngle: number;
  torsoHeightRatio: number;
  femurTibiaRatio: number;
  stanceWidthRatio: number;
  updatedAt: number;
}

export interface RepDetailedScore {
  repNumber: number;
  overallScore: number;
  kneeAlignmentScore: number;
  backPostureScore: number;
  armPositionScore: number;
  romScore: number;
  smoothnessScore: number;
  phaseDurations: {
    eccentricMs: number;
    inflectionHoldMs: number;
    concentricMs: number;
    totalMs: number;
  };
  peakDepthAngle: number;
  status: "optimal" | "warning" | "caution";
  statusText: string;
  actionableFeedback: string;
  flawType?: string;
  fatigueLevel: "fresh" | "moderate" | "fatigued";
}

// ----------------------------------------------------------------------------
// 1. Vector & Angle Trigonometry
// ----------------------------------------------------------------------------

export function calculate2DAngle(
  a: LandmarkPoint,
  b: LandmarkPoint, // vertex
  c: LandmarkPoint
): number {
  const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let angle = Math.abs((radians * 180.0) / Math.PI);
  if (angle > 180.0) {
    angle = 360.0 - angle;
  }
  return Number(angle.toFixed(1));
}

export function calculate3DAngle(
  a: LandmarkPoint,
  b: LandmarkPoint,
  c: LandmarkPoint
): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
  const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) };

  const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
  const mag1 = Math.sqrt(v1.x * v1.x + v1.y * v1.y + v1.z * v1.z);
  const mag2 = Math.sqrt(v2.x * v2.x + v2.y * v2.y + v2.z * v2.z);

  if (mag1 * mag2 === 0) return 180.0;
  const cosine = Math.max(-1.0, Math.min(1.0, dot / (mag1 * mag2)));
  return Number(((Math.acos(cosine) * 180.0) / Math.PI).toFixed(1));
}

// ----------------------------------------------------------------------------
// 2. Smoothness & Jerk Minimization Calculator
// ----------------------------------------------------------------------------

export class SmoothnessTracker {
  private angleHistory: { angle: number; timestamp: number }[] = [];
  private velocityHistory: { velocity: number; timestamp: number }[] = [];
  private jerkAccumulator = 0;
  private sampleCount = 0;

  public reset() {
    this.angleHistory = [];
    this.velocityHistory = [];
    this.jerkAccumulator = 0;
    this.sampleCount = 0;
  }

  public addSample(angle: number, timestamp: number) {
    this.angleHistory.push({ angle, timestamp });
    if (this.angleHistory.length > 30) this.angleHistory.shift();

    const n = this.angleHistory.length;
    if (n >= 2) {
      const dt1 = (this.angleHistory[n - 1].timestamp - this.angleHistory[n - 2].timestamp) / 1000;
      if (dt1 > 0.005) {
        const vel = (this.angleHistory[n - 1].angle - this.angleHistory[n - 2].angle) / dt1;
        this.velocityHistory.push({ velocity: vel, timestamp });
        if (this.velocityHistory.length > 20) this.velocityHistory.shift();

        const vn = this.velocityHistory.length;
        if (vn >= 2) {
          const dt2 = (this.velocityHistory[vn - 1].timestamp - this.velocityHistory[vn - 2].timestamp) / 1000;
          if (dt2 > 0.005) {
            const accel = (this.velocityHistory[vn - 1].velocity - this.velocityHistory[vn - 2].velocity) / dt2;
            const jerk = Math.abs(accel);
            this.jerkAccumulator += jerk;
            this.sampleCount += 1;
          }
        }
      }
    }
  }

  public computeSmoothnessScore(): number {
    if (this.sampleCount === 0) return 92;
    const meanJerk = this.jerkAccumulator / this.sampleCount;
    // Map mean jerk to a smooth 0-100 score: optimal is steady velocity, penalized for jitter
    const score = Math.max(45, Math.min(100, Math.round(100 - meanJerk * 0.04)));
    return score;
  }
}

// ----------------------------------------------------------------------------
// 3. Actionable Real-Time Corrective Guidance
// ----------------------------------------------------------------------------

export interface CorrectiveFeedback {
  flaw: string;
  actionableCue: string;
  category: "knee" | "back" | "arm" | "rom" | "tempo" | "optimal";
  severity: "high" | "medium" | "low" | "none";
}

export function getActionableCorrection(
  exercise: ExerciseType,
  metrics: {
    kneeDiff: number;
    spineAngle: number;
    peakAngle: number;
    targetAngle: number;
    repDuration: number;
    smoothness: number;
    armFlare?: number;
  }
): CorrectiveFeedback {
  const { kneeDiff, spineAngle, peakAngle, targetAngle, repDuration, smoothness, armFlare } = metrics;

  // 1. Dynamic Knee Valgus Check
  if (exercise === "squat" || exercise === "lunge") {
    if (kneeDiff > 12.0) {
      return {
        flaw: "Knees moving inward (Knee Valgus collapse)",
        actionableCue: "Keep your knees pushed out in line with your toes",
        category: "knee",
        severity: "high",
      };
    }
  }

  // 2. Back & Spine Posture Check
  if (exercise === "squat" || exercise === "deadlift" || exercise === "lunge") {
    if (spineAngle < 65.0) {
      return {
        flaw: "Back bending too much forward",
        actionableCue: "Keep your chest high, shoulders back, and engage your core",
        category: "back",
        severity: "high",
      };
    }
  }

  if (exercise === "pushup" || exercise === "plank") {
    if (spineAngle < 155.0) {
      return {
        flaw: "Hips sagging downward",
        actionableCue: "Squeeze your glutes and tighten your core to form a rigid plank",
        category: "back",
        severity: "medium",
      };
    } else if (spineAngle > 195.0) {
      return {
        flaw: "Hips piking upward",
        actionableCue: "Lower your hips to align with your shoulders and heels",
        category: "back",
        severity: "low",
      };
    }
  }

  // 3. Arm & Upper Position Check
  if (exercise === "pushup") {
    if (armFlare !== undefined && armFlare > 75.0) {
      return {
        flaw: "Elbows flaring too wide",
        actionableCue: "Tuck your elbows to a 45° angle along your ribcage",
        category: "arm",
        severity: "medium",
      };
    }
  }

  if (exercise === "bicep_curl") {
    if (armFlare !== undefined && armFlare > 25.0) {
      return {
        flaw: "Elbows drifting away from torso",
        actionableCue: "Pin your elbows to your sides and isolate the contraction",
        category: "arm",
        severity: "medium",
      };
    }
  }

  // 4. ROM & Depth Check
  const romDistance = Math.abs(peakAngle - targetAngle);
  if (peakAngle > targetAngle + 12.0) {
    if (exercise === "squat") {
      return {
        flaw: "Squat depth is shallow",
        actionableCue: "Lower hips until thighs are parallel to the floor",
        category: "rom",
        severity: "medium",
      };
    } else if (exercise === "pushup") {
      return {
        flaw: "Chest depth is short",
        actionableCue: "Lower chest down to 90° elbow flexion before pressing up",
        category: "rom",
        severity: "medium",
      };
    } else if (exercise === "bicep_curl") {
      return {
        flaw: "Incomplete curl contraction",
        actionableCue: "Squeeze all the way to the top of your shoulder",
        category: "rom",
        severity: "low",
      };
    }
  }

  // 5. Cadence / Tempo Check
  if (repDuration < 1.8) {
    return {
      flaw: "Cadence is too fast / rushed",
      actionableCue: "Control your downward descent: count 2 to 3 seconds down",
      category: "tempo",
      severity: "low",
    };
  }

  // 6. Smoothness Check
  if (smoothness < 65) {
    return {
      flaw: "Movement is jerky or uneven",
      actionableCue: "Drive smoothly with a consistent, controlled tempo",
      category: "optimal",
      severity: "low",
    };
  }

  return {
    flaw: "None",
    actionableCue: "Excellent movement control! Maintain this posture.",
    category: "optimal",
    severity: "none",
  };
}

// ----------------------------------------------------------------------------
// 4. Composite FitScore Index & Multi-Component Evaluation
// ----------------------------------------------------------------------------

export function computeRepScoreCard(
  exercise: ExerciseType,
  peakAngle: number,
  targetDepthAngle: number,
  repDurationSeconds: number,
  secondaryAngle: number,
  spineAngle: number,
  smoothnessScore: number,
  baseline?: PersonalizedBaseline | null,
  armFlareAngle?: number
): {
  overallFitScore: number;
  kneeAlignmentScore: number;
  backPostureScore: number;
  armPositionScore: number;
  romScore: number;
  smoothnessScore: number;
  feedback: CorrectiveFeedback;
} {
  // 1. Personalized Baseline Adjustment
  let effectiveTargetDepth = targetDepthAngle;
  if (baseline && baseline.calibrated && baseline.achievableDepthAngle > 50) {
    effectiveTargetDepth = baseline.achievableDepthAngle;
  }

  // 2. Range of Motion (ROM) Score (Target vs Peak)
  const romDist = Math.abs(peakAngle - effectiveTargetDepth);
  const romScore = Math.min(100, Math.max(50, Math.round(100 - romDist * 1.6)));

  // 3. Knee / Joint Alignment Score (Bilateral symmetry & coronal tracking)
  const diff = Math.abs(peakAngle - secondaryAngle);
  let kneeAlignmentScore = 95;
  if (exercise === "squat" || exercise === "lunge") {
    kneeAlignmentScore = diff <= 5.0 ? 100 : Math.max(45, Math.round(100 - (diff - 5.0) * 4.5));
  } else {
    kneeAlignmentScore = diff <= 8.0 ? 98 : Math.max(60, Math.round(100 - (diff - 8.0) * 3.5));
  }

  // 4. Back / Spine Posture Score
  let backPostureScore = 92;
  if (exercise === "squat" || exercise === "deadlift" || exercise === "lunge") {
    // Optimal trunk angle: 80° - 90°
    const spineDev = Math.abs(spineAngle - 85);
    backPostureScore = Math.min(100, Math.max(45, Math.round(100 - spineDev * 1.5)));
  } else if (exercise === "pushup" || exercise === "plank") {
    // Optimal straight line: 175° - 185°
    const plankDev = Math.abs(spineAngle - 180);
    backPostureScore = Math.min(100, Math.max(50, Math.round(100 - plankDev * 2.2)));
  }

  // 5. Arm / Upper Position Score
  let armPositionScore = 95;
  if (exercise === "pushup") {
    const flare = armFlareAngle ?? 45;
    const flareDev = Math.abs(flare - 45);
    armPositionScore = Math.min(100, Math.max(50, Math.round(100 - flareDev * 1.3)));
  } else if (exercise === "bicep_curl") {
    const sway = armFlareAngle ?? 10;
    armPositionScore = Math.min(100, Math.max(55, Math.round(100 - sway * 2.0)));
  } else if (exercise === "overhead_press") {
    const pressDiff = Math.abs(peakAngle - secondaryAngle);
    armPositionScore = Math.min(100, Math.max(50, Math.round(100 - pressDiff * 3.0)));
  }

  // 6. Posture composite (Back + Upper body posture)
  const postureScore = Math.round(backPostureScore * 0.6 + armPositionScore * 0.4);

  // 7. Alignment composite (Joint symmetry & knee alignment)
  const alignmentScore = kneeAlignmentScore;

  // 8. User Recommended FitScore Formula:
  // FitScore = 0.4(Posture) + 0.3(Alignment) + 0.2(ROM) + 0.1(Smoothness)
  const rawFitScore =
    0.4 * postureScore +
    0.3 * alignmentScore +
    0.2 * romScore +
    0.1 * smoothnessScore;

  const overallFitScore = Math.min(100, Math.max(50, Math.round(rawFitScore)));

  // Generate actionable corrective feedback
  const feedback = getActionableCorrection(exercise, {
    kneeDiff: diff,
    spineAngle,
    peakAngle,
    targetAngle: effectiveTargetDepth,
    repDuration: repDurationSeconds,
    smoothness: smoothnessScore,
    armFlare: armFlareAngle,
  });

  return {
    overallFitScore,
    kneeAlignmentScore,
    backPostureScore,
    armPositionScore,
    romScore,
    smoothnessScore,
    feedback,
  };
}

// ----------------------------------------------------------------------------
// 5. Automatic Exercise Recognition Engine
// ----------------------------------------------------------------------------

export function classifyExerciseFromPose(
  landmarks: LandmarkPoint[]
): {
  detectedExercise: ExerciseType;
  confidence: number;
  reason: string;
} {
  if (!landmarks || landmarks.length < 29) {
    return { detectedExercise: "squat", confidence: 0.5, reason: "Default fallback (insufficient landmarks)" };
  }

  const leftShoulder = landmarks[11];
  const rightShoulder = landmarks[12];
  const leftHip = landmarks[23];
  const rightHip = landmarks[24];
  const leftKnee = landmarks[25];
  const rightKnee = landmarks[26];
  const leftAnkle = landmarks[27];
  const rightAnkle = landmarks[28];
  const leftElbow = landmarks[13];
  const rightElbow = landmarks[14];
  const leftWrist = landmarks[15];
  const rightWrist = landmarks[16];

  const midShoulderY = (leftShoulder.y + rightShoulder.y) / 2;
  const midHipY = (leftHip.y + rightHip.y) / 2;
  const midAnkleY = (leftAnkle.y + rightAnkle.y) / 2;

  const midShoulderX = (leftShoulder.x + rightShoulder.x) / 2;
  const midHipX = (leftHip.x + rightHip.x) / 2;

  // Torso inclination relative to ground (vertical vs horizontal)
  const deltaX = Math.abs(midShoulderX - midHipX);
  const deltaY = Math.abs(midShoulderY - midHipY);
  const isHorizontalTorso = deltaX > deltaY * 0.85;

  const leftKneeAngle = calculate2DAngle(leftHip, leftKnee, leftAnkle);
  const rightKneeAngle = calculate2DAngle(rightHip, rightKnee, rightAnkle);
  const avgKneeAngle = (leftKneeAngle + rightKneeAngle) / 2;
  const kneeDiscrepancy = Math.abs(leftKneeAngle - rightKneeAngle);

  const leftArmAngle = calculate2DAngle(leftShoulder, leftElbow, leftWrist);
  const rightArmAngle = calculate2DAngle(rightShoulder, rightElbow, rightWrist);
  const avgArmAngle = (leftArmAngle + rightArmAngle) / 2;

  // Horizontal bodies: Push-up vs Plank
  if (isHorizontalTorso) {
    if (avgArmAngle < 125.0) {
      return {
        detectedExercise: "pushup",
        confidence: 0.88,
        reason: "Horizontal trunk with active elbow flexion detected",
      };
    }
    return {
      detectedExercise: "plank",
      confidence: 0.85,
      reason: "Horizontal rigid trunk in static position",
    };
  }

  // Vertical bodies: Squat, Lunge, Bicep Curl, Overhead Press
  if (avgKneeAngle > 155.0 && avgArmAngle < 110.0) {
    return {
      detectedExercise: "bicep_curl",
      confidence: 0.86,
      reason: "Standing vertical posture with isolated forearm flexion",
    };
  }

  if (kneeDiscrepancy > 28.0) {
    return {
      detectedExercise: "lunge",
      confidence: 0.84,
      reason: "Asymmetric lead vs rear knee angle divergence",
    };
  }

  return {
    detectedExercise: "squat",
    confidence: 0.82,
    reason: "Upright bilateral lower-body flexion detected",
  };
}

// ----------------------------------------------------------------------------
// 6. Fatigue Detection Engine
// ----------------------------------------------------------------------------

export interface FatigueAnalysis {
  status: "fresh" | "moderate" | "fatigued";
  deteriorationPct: number;
  warningNotice?: string;
}

export function evaluateFatigue(reps: { score: number; tempoSeconds: number }[]): FatigueAnalysis {
  if (reps.length < 4) {
    return { status: "fresh", deteriorationPct: 0 };
  }

  // Baseline is first 3 reps average
  const earlyScores = reps.slice(0, 3).map((r) => r.score);
  const baselineAvg = earlyScores.reduce((a, b) => a + b, 0) / earlyScores.length;

  // Latest 2 reps
  const recentScores = reps.slice(-2).map((r) => r.score);
  const recentAvg = recentScores.reduce((a, b) => a + b, 0) / recentScores.length;

  const drop = Math.max(0, baselineAvg - recentAvg);
  const dropPct = Math.round((drop / baselineAvg) * 100);

  if (dropPct >= 18 || (reps.length >= 14 && dropPct >= 12)) {
    return {
      status: "fatigued",
      deteriorationPct: dropPct,
      warningNotice: "Your posture quality has decreased due to fatigue. Consider taking a break.",
    };
  } else if (dropPct >= 10 || reps.length >= 9) {
    return {
      status: "moderate",
      deteriorationPct: dropPct,
      warningNotice: "Mild form deterioration detected. Stay focused on knee and back alignment.",
    };
  }

  return { status: "fresh", deteriorationPct: dropPct };
}

// ----------------------------------------------------------------------------
// 7. Ideal Reference Skeleton Generator (🟢 Ghost Overlay)
// ----------------------------------------------------------------------------

export function generateIdealSkeleton(
  userLandmarks: LandmarkPoint[],
  exercise: ExerciseType,
  phase: ExercisePhase,
  canvasWidth: number,
  canvasHeight: number
): { x: number; y: number; visibility: number }[] | null {
  if (!userLandmarks || userLandmarks.length < 33) return null;

  const leftShoulder = userLandmarks[11];
  const rightShoulder = userLandmarks[12];
  const leftHip = userLandmarks[23];
  const rightHip = userLandmarks[24];

  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return null;

  // Torso center and scaling factor
  const midHip = {
    x: (1.0 - (leftHip.x + rightHip.x) / 2) * canvasWidth,
    y: ((leftHip.y + rightHip.y) / 2) * canvasHeight,
  };
  const shoulderDist =
    Math.sqrt(
      Math.pow((leftShoulder.x - rightShoulder.x) * canvasWidth, 2) +
      Math.pow((leftShoulder.y - rightShoulder.y) * canvasHeight, 2)
    ) || 80;

  const legLength = shoulderDist * 2.2;
  const torsoHeight = shoulderDist * 1.5;

  const ideal = new Array(33).fill(null).map(() => ({ x: 0, y: 0, visibility: 0.9 }));

  // Head / Nose
  ideal[0] = { x: midHip.x, y: midHip.y - torsoHeight - 35, visibility: 0.9 };

  // Shoulders
  ideal[11] = { x: midHip.x - shoulderDist * 0.5, y: midHip.y - torsoHeight, visibility: 0.9 };
  ideal[12] = { x: midHip.x + shoulderDist * 0.5, y: midHip.y - torsoHeight, visibility: 0.9 };

  // Hips
  ideal[23] = { x: midHip.x - shoulderDist * 0.35, y: midHip.y, visibility: 0.9 };
  ideal[24] = { x: midHip.x + shoulderDist * 0.35, y: midHip.y, visibility: 0.9 };

  // Knees and Ankles depending on exercise & phase
  if (exercise === "squat") {
    const isAtDepth = phase === "LOWEST_POINT" || phase === "DOWNWARD_MOVEMENT";
    const kneeOffset = isAtDepth ? legLength * 0.55 : legLength * 0.5;
    const kneeSpread = isAtDepth ? shoulderDist * 0.75 : shoulderDist * 0.45;
    const kneeY = isAtDepth ? midHip.y + legLength * 0.25 : midHip.y + legLength * 0.5;
    const ankleY = midHip.y + legLength;

    ideal[25] = { x: midHip.x - kneeSpread, y: kneeY, visibility: 0.9 };
    ideal[26] = { x: midHip.x + kneeSpread, y: kneeY, visibility: 0.9 };
    ideal[27] = { x: midHip.x - shoulderDist * 0.6, y: ankleY, visibility: 0.9 };
    ideal[28] = { x: midHip.x + shoulderDist * 0.6, y: ankleY, visibility: 0.9 };

    // Arms extended forward for balance
    ideal[13] = { x: midHip.x - shoulderDist * 0.55, y: midHip.y - torsoHeight * 0.6, visibility: 0.9 };
    ideal[14] = { x: midHip.x + shoulderDist * 0.55, y: midHip.y - torsoHeight * 0.6, visibility: 0.9 };
    ideal[15] = { x: midHip.x - shoulderDist * 0.55, y: midHip.y - torsoHeight * 0.6, visibility: 0.9 };
    ideal[16] = { x: midHip.x + shoulderDist * 0.55, y: midHip.y - torsoHeight * 0.6, visibility: 0.9 };
  } else if (exercise === "bicep_curl") {
    ideal[25] = { x: midHip.x - shoulderDist * 0.4, y: midHip.y + legLength * 0.5, visibility: 0.9 };
    ideal[26] = { x: midHip.x + shoulderDist * 0.4, y: midHip.y + legLength * 0.5, visibility: 0.9 };
    ideal[27] = { x: midHip.x - shoulderDist * 0.4, y: midHip.y + legLength, visibility: 0.9 };
    ideal[28] = { x: midHip.x + shoulderDist * 0.4, y: midHip.y + legLength, visibility: 0.9 };

    const isCurled = phase === "LOWEST_POINT" || phase === "UPWARD_MOVEMENT";
    const wristY = isCurled ? midHip.y - torsoHeight * 0.9 : midHip.y + 10;
    ideal[13] = { x: midHip.x - shoulderDist * 0.5, y: midHip.y - torsoHeight * 0.2, visibility: 0.9 };
    ideal[14] = { x: midHip.x + shoulderDist * 0.5, y: midHip.y - torsoHeight * 0.2, visibility: 0.9 };
    ideal[15] = { x: midHip.x - shoulderDist * 0.5, y: wristY, visibility: 0.9 };
    ideal[16] = { x: midHip.x + shoulderDist * 0.5, y: wristY, visibility: 0.9 };
  } else {
    // Default straight standing target
    ideal[25] = { x: midHip.x - shoulderDist * 0.4, y: midHip.y + legLength * 0.5, visibility: 0.9 };
    ideal[26] = { x: midHip.x + shoulderDist * 0.4, y: midHip.y + legLength * 0.5, visibility: 0.9 };
    ideal[27] = { x: midHip.x - shoulderDist * 0.4, y: midHip.y + legLength, visibility: 0.9 };
    ideal[28] = { x: midHip.x + shoulderDist * 0.4, y: midHip.y + legLength, visibility: 0.9 };
    ideal[13] = { x: midHip.x - shoulderDist * 0.5, y: midHip.y - torsoHeight * 0.4, visibility: 0.9 };
    ideal[14] = { x: midHip.x + shoulderDist * 0.5, y: midHip.y - torsoHeight * 0.4, visibility: 0.9 };
    ideal[15] = { x: midHip.x - shoulderDist * 0.5, y: midHip.y, visibility: 0.9 };
    ideal[16] = { x: midHip.x + shoulderDist * 0.5, y: midHip.y, visibility: 0.9 };
  }

  return ideal;
}

