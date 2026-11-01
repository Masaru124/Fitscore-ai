"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  Play,
  Square,
  Volume2,
  VolumeX,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Activity,
  Cpu,
  ZoomIn,
  ZoomOut,
  Target,
  UserCheck,
  Eye,
  Flame,
  Zap,
} from "lucide-react";
import { ScoreGauge } from "@/components/workout/ScoreGauge";
import { RepCounter } from "@/components/workout/RepCounter";
import { InjuryAlert, RiskWarning } from "@/components/workout/InjuryAlert";
import { Button } from "@/components/ui/Button";
import {
  ExercisePhase,
  ExerciseType,
  LandmarkPoint,
  PersonalizedBaseline,
  SmoothnessTracker,
  computeRepScoreCard,
  classifyExerciseFromPose,
  evaluateFatigue,
  generateIdealSkeleton,
  getActionableCorrection,
  CorrectiveFeedback,
  calculate2DAngle,
} from "@/lib/kinematics";

export interface RepTelemetry {
  id?: string;
  rep: number;
  score: number;
  kneeAlignmentScore?: number;
  backPostureScore?: number;
  armPositionScore?: number;
  romScore?: number;
  smoothnessScore?: number;
  depthLabel: string;
  depthAngle: string;
  rawAngle: number;
  tempo: string;
  tempoSeconds: number;
  symmetryDiscrepancy: string;
  stabilityScore: number;
  status: "optimal" | "warning" | "caution";
  statusText: string;
  issue?: string;
  actionableCue?: string;
  fatigueLevel?: "fresh" | "moderate" | "fatigued";
  timestamp: string;
}

interface LiveSessionProps {
  exerciseName?: string;
  exerciseId?: string;
  exerciseCategory?: string;
  targetReps?: number;
  exerciseDepth?: string;
}

// TEMPO GATE — responsive cadence for natural fitness reps
const MIN_REP_DURATION_MS = 800;
const MIN_PEAK_HOLD_MS = 50;
const FSM_SMOOTHING_ALPHA = 0.4;

export const LiveSession: React.FC<LiveSessionProps> = ({
  exerciseName: initialExerciseName = "Barbell Back Squat",
  exerciseId: initialExerciseId = "squat",
  exerciseCategory: initialExerciseCategory = "Lower Body",
  targetReps = 10,
  exerciseDepth = "85° Knee Depth",
}) => {
  const router = useRouter();

  // Active Exercise State (Allows Auto-Recognition to switch protocol dynamically)
  const [exerciseId, setExerciseId] = useState<string>(initialExerciseId);
  const [exerciseName, setExerciseName] = useState<string>(initialExerciseName);
  const [exerciseCategory, setExerciseCategory] = useState<string>(initialExerciseCategory);
  const [autoDetectExercise, setAutoDetectExercise] = useState<boolean>(false);
  const autoDetectCounterRef = useRef<number>(0);

  // Video & Canvas References
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // MediaPipe references
  const poseRef = useRef<any>(null);
  const [usingRealPose, setUsingRealPose] = useState(false);

  // Live Session State
  const [isLive, setIsLive] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [voiceCoach, setVoiceCoach] = useState(true);
  const [score, setScore] = useState(92);
  const [reps, setReps] = useState(0);
  const repsCountRef = useRef(0);
  const [phase, setPhase] = useState<ExercisePhase>("STARTING_POSITION");
  const [activeWarning, setActiveWarning] = useState<RiskWarning | null>(null);
  const [repsLog, setRepsLog] = useState<RepTelemetry[]>([]);

  // Real-Time Measured Biomechanical Angles
  const [primaryAngle, setPrimaryAngle] = useState(170);
  const [secondaryAngle, setSecondaryAngle] = useState(165);
  const [spineAngle, setSpineAngle] = useState(85);
  const [trackingConfidence, setTrackingConfidence] = useState("CALIBRATING");

  // Mode: Real Webcam vs Demo Simulation
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [autoSimulateDemo, setAutoSimulateDemo] = useState(false);

  // 1. Dual Skeleton & Ghost Overlay Toggle
  const [showGhostSkeleton, setShowGhostSkeleton] = useState<boolean>(true);

  // 2. Personalized Baseline State
  const [baseline, setBaseline] = useState<PersonalizedBaseline | null>(null);
  const [isCalibratingBaseline, setIsCalibratingBaseline] = useState<boolean>(false);
  const [calibrationCountdown, setCalibrationCountdown] = useState<number>(3);
  const baselineBufferRef = useRef<number[]>([]);

  // 3. Movement Smoothness & Jerk Tracker
  const smoothnessTrackerRef = useRef<SmoothnessTracker>(new SmoothnessTracker());
  const [liveSmoothness, setLiveSmoothness] = useState<number>(95);

  // 4. Itemized Posture Breakdown Scores (Live HUD)
  const [liveBreakdown, setLiveBreakdown] = useState({
    knee: 95,
    back: 92,
    arm: 94,
    rom: 92,
    smoothness: 95,
  });

  // 5. Intelligent Fatigue Detection
  const [fatigueStatus, setFatigueStatus] = useState<"fresh" | "moderate" | "fatigued">("fresh");
  const [fatigueNotice, setFatigueNotice] = useState<string | null>(null);

  // 6. Actionable Positive Real-Time Correction
  const [liveCorrectiveFeedback, setLiveCorrectiveFeedback] = useState<CorrectiveFeedback | null>(null);

  // FSM Rep Counter State
  const fsmStateRef = useRef<ExercisePhase>("STARTING_POSITION");
  const peakAngleReachedRef = useRef<number>(180);
  const repStartTimeRef = useRef<number>(0);
  const peakHoldStartRef = useRef<number>(0);
  const smoothPrimaryRef = useRef<number | null>(null);
  const tempoNoticeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [tempoNotice, setTempoNotice] = useState<string | null>(null);
  const isSendingFrameRef = useRef<boolean>(false);
  const handlePoseResultsRef = useRef<(results: any) => void>(() => {});
  const lastPoseDetectedTimeRef = useRef<number>(0);
  const calibrationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const sessionStartTimeRef = useRef<number | null>(null);

  // Device-Aware Camera Zoom & Unzoom State
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number }>({
    min: 0.75,
    max: 2.5,
    step: 0.1,
  });
  const [isHardwareZoom, setIsHardwareZoom] = useState<boolean>(false);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);

  // Load Saved Baseline on Mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem("fitscore_user_baseline");
      if (saved) {
        setBaseline(JSON.parse(saved));
      }
    } catch (e) {
      console.warn("Could not load user baseline:", e);
    }
  }, []);

  // Zoom Handler with Device Capability Awareness
  const handleZoomChange = async (targetZoom: number) => {
    const clamped = Math.min(zoomRange.max, Math.max(zoomRange.min, Number(targetZoom.toFixed(2))));
    setZoomLevel(clamped);

    if (isHardwareZoom && videoTrackRef.current) {
      try {
        await (videoTrackRef.current as any).applyConstraints({
          advanced: [{ zoom: clamped }],
        });
      } catch (err) {
        console.warn("Hardware zoom error, switching to digital scaling:", err);
        setIsHardwareZoom(false);
      }
    }
  };

  const zoomIn = () => {
    const delta = isHardwareZoom ? Math.max(zoomRange.step, 0.2) : 0.2;
    handleZoomChange(zoomLevel + delta);
  };

  const zoomOut = () => {
    const delta = isHardwareZoom ? Math.max(zoomRange.step, 0.2) : 0.2;
    handleZoomChange(zoomLevel - delta);
  };

  const resetZoom = () => {
    handleZoomChange(1.0);
  };

  // Audio Speech Coach with Positive Cues
  const speakVoice = useCallback(
    (text: string) => {
      if (!voiceCoach || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.05;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    },
    [voiceCoach]
  );

  // Personalized Baseline Calibration Routine
  const handleStartBaselineCalibration = () => {
    setIsCalibratingBaseline(true);
    setCalibrationCountdown(3);
    baselineBufferRef.current = [];
    speakVoice("Calibrating your movement baseline. Stand in your natural ready posture.");

    let count = 3;
    const interval = setInterval(() => {
      count -= 1;
      setCalibrationCountdown(count);
      if (count <= 0) {
        clearInterval(interval);
        // Complete calibration
        const rawAngles = baselineBufferRef.current;
        const avgAngle =
          rawAngles.length > 0
            ? Math.round(rawAngles.reduce((a, b) => a + b, 0) / rawAngles.length)
            : 172;

        const newBaseline: PersonalizedBaseline = {
          calibrated: true,
          restingLockoutAngle: avgAngle,
          achievableDepthAngle: exerciseId.includes("squat") ? 84 : 88,
          torsoHeightRatio: 1.0,
          femurTibiaRatio: 1.0,
          stanceWidthRatio: 1.0,
          updatedAt: Date.now(),
        };

        setBaseline(newBaseline);
        setIsCalibratingBaseline(false);
        try {
          localStorage.setItem("fitscore_user_baseline", JSON.stringify(newBaseline));
        } catch (e) {}

        speakVoice("Baseline calibrated! All scores are now customized to your natural biomechanics.");
      }
    }, 1000);
  };

  // Framing Guide when camera is active but athlete is not yet positioned
  const drawFramingGuide = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const w = canvas.width;
    const h = canvas.height;
    const boxW = Math.min(w * 0.55, 360);
    const boxH = Math.min(h * 0.85, 420);
    const bx = (w - boxW) / 2;
    const by = (h - boxH) / 2;

    ctx.save();
    ctx.strokeStyle = "rgba(0, 242, 254, 0.4)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.strokeRect(bx, by, boxW, boxH);
    ctx.setLineDash([]);

    // Corner brackets
    const cornerLen = 22;
    ctx.strokeStyle = "#00F2FE";
    ctx.lineWidth = 3;

    ctx.beginPath();
    ctx.moveTo(bx, by + cornerLen);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + cornerLen, by);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(bx + boxW - cornerLen, by);
    ctx.lineTo(bx + boxW, by);
    ctx.lineTo(bx + boxW, by + cornerLen);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(bx, by + boxH - cornerLen);
    ctx.lineTo(bx, by + boxH);
    ctx.lineTo(bx + cornerLen, by + boxH);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(bx + boxW - cornerLen, by + boxH);
    ctx.lineTo(bx + boxW, by + boxH);
    ctx.lineTo(bx + boxW, by + boxH - cornerLen);
    ctx.stroke();

    const normalizedId = exerciseId.toLowerCase();
    const isUpper =
      normalizedId.includes("curl") ||
      normalizedId.includes("press") ||
      normalizedId.includes("lateral") ||
      normalizedId.includes("raise");

    const pillW = isUpper ? 320 : 340;
    const pillH = 34;
    const pillX = (w - pillW) / 2;
    const pillY = by + 20;

    ctx.fillStyle = "rgba(11, 14, 20, 0.85)";
    ctx.strokeStyle = "rgba(0, 242, 254, 0.35)";
    ctx.lineWidth = 1;
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 8);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(pillX, pillY, pillW, pillH);
      ctx.strokeRect(pillX, pillY, pillW, pillH);
    }

    ctx.fillStyle = "#00F2FE";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.fillText(
      isUpper
        ? "DESK / UPPER BODY: HEAD & ARMS IN FRAME"
        : "FULL BODY: STEP 6-8 FT BACK OR TILT WEBCAM",
      w / 2,
      pillY + 21
    );
    ctx.restore();
  }, [exerciseId]);

  // Safe MediaPipe Pose Instance Initializer
  const initPoseEngine = useCallback(() => {
    if (typeof window === "undefined") return;
    const win = window as any;
    if (poseRef.current) return;

    if (!win.__fitscore_glog_filtered) {
      win.__fitscore_glog_filtered = true;
      const originalWarn = console.warn;
      const originalInfo = console.info;
      const isInternalGlog = (msg: any) =>
        typeof msg === "string" &&
        (msg.includes("gl_context") || msg.startsWith("I0000") || msg.startsWith("W0000"));

      console.warn = (...args: any[]) => {
        if (isInternalGlog(args[0])) return;
        originalWarn.apply(console, args);
      };
      console.info = (...args: any[]) => {
        if (isInternalGlog(args[0])) return;
        originalInfo.apply(console, args);
      };
    }

    try {
      const PoseClass = win.Pose;
      if (!PoseClass) {
        return;
      }

      const p = new PoseClass({
        locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/${file}`,
      });

      p.setOptions({
        modelComplexity: 1,
        smoothLandmarks: true,
        enableSegmentation: false,
        smoothSegmentation: false,
        minDetectionConfidence: 0.25,
        minTrackingConfidence: 0.25,
      });

      p.onResults((results: any) => {
        handlePoseResultsRef.current(results);
      });

      poseRef.current = p;
    } catch (e) {
      console.warn("MediaPipe Pose initialization warning:", e);
    }
  }, []);

  // Dynamic CDN Injection for MediaPipe Pose
  useEffect(() => {
    let isMounted = true;

    const loadPoseScript = () => {
      const win = typeof window !== "undefined" ? (window as any) : null;
      if (!win) return;
      if (win.Pose) {
        initPoseEngine();
        return;
      }

      const cdnUrl = "https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/pose.js";
      let script = document.querySelector(`script[data-mediapipe="pose"]`) as HTMLScriptElement | null;

      if (!script) {
        script = document.createElement("script");
        script.src = cdnUrl;
        script.dataset.mediapipe = "pose";
        script.crossOrigin = "anonymous";
        document.head.appendChild(script);
      }

      const onScriptReady = () => {
        if (!isMounted) return;
        initPoseEngine();
      };

      script.addEventListener("load", onScriptReady);

      // Polling fallback to handle React Strict Mode remount races
      const pollTimer = setInterval(() => {
        if (win.Pose) {
          clearInterval(pollTimer);
          onScriptReady();
        }
      }, 150);

      const timeoutTimer = setTimeout(() => {
        clearInterval(pollTimer);
      }, 8000);

      return () => {
        clearInterval(pollTimer);
        clearTimeout(timeoutTimer);
        script?.removeEventListener("load", onScriptReady);
      };
    };

    const cleanup = loadPoseScript();
    return () => {
      isMounted = false;
      cleanup?.();
    };
  }, [initPoseEngine]);

  // MediaPipe Results Consumer
  const handlePoseResults = (results: any) => {
    const lm = results?.poseLandmarks;
    if (!lm || lm.length < 17) {
      if (Date.now() - lastPoseDetectedTimeRef.current > 2500) {
        setUsingRealPose(false);
        setTrackingConfidence("SEARCHING FOR ATHLETE");
        drawFramingGuide();
      }
      return;
    }

    const normalizedId = exerciseId.toLowerCase();
    const isUpperBodyOnly =
      normalizedId.includes("curl") ||
      normalizedId.includes("press") ||
      normalizedId.includes("lateral") ||
      normalizedId.includes("raise");

    const upperVis =
      lm[0] != null ||
      lm[11] != null ||
      lm[12] != null ||
      (lm[11]?.visibility ?? 1.0) > 0.15 ||
      (lm[12]?.visibility ?? 1.0) > 0.15;
    const lowerVis = (lm[25]?.visibility ?? 1.0) > 0.25 || (lm[26]?.visibility ?? 1.0) > 0.25;

    if (!upperVis && !lowerVis) {
      if (Date.now() - lastPoseDetectedTimeRef.current > 2500) {
        setUsingRealPose(false);
        setTrackingConfidence("SEARCHING FOR ATHLETE");
        drawFramingGuide();
      }
      return;
    }

    lastPoseDetectedTimeRef.current = Date.now();
    setUsingRealPose(true);

    if (isUpperBodyOnly) {
      setTrackingConfidence("DESK / UPPER BODY LOCKED");
    } else if (!lowerVis) {
      setTrackingConfidence("UPPER BODY LOCKED • STEP BACK FOR SQUATS");
    } else {
      setTrackingConfidence("FULL BODY LOCKED (33 LANDMARKS)");
    }

    // Extract anatomical coordinates
    const leftHip = lm[23];
    const leftKnee = lm[25];
    const leftAnkle = lm[27];
    const rightHip = lm[24];
    const rightKnee = lm[26];
    const rightAnkle = lm[28];
    const leftShoulder = lm[11];
    const rightShoulder = lm[12];
    const leftElbow = lm[13];
    const rightElbow = lm[14];
    const leftWrist = lm[15];
    const rightWrist = lm[16];

    // Automatic Exercise Recognition if enabled
    if (autoDetectExercise) {
      autoDetectCounterRef.current += 1;
      if (autoDetectCounterRef.current % 25 === 0) {
        const classified = classifyExerciseFromPose(lm);
        if (classified.confidence >= 0.8 && classified.detectedExercise !== exerciseId) {
          setExerciseId(classified.detectedExercise);
          const nameMap: Record<string, string> = {
            squat: "Barbell Back Squat",
            pushup: "Standard Push-Up",
            lunge: "Forward Lunge",
            bicep_curl: "Standing Bicep Curl",
            plank: "Isometric Forearm Plank",
            deadlift: "Conventional Deadlift",
          };
          setExerciseName(nameMap[classified.detectedExercise] || "Active Protocol");
        }
      }
    }

    // Determine relevant angles based on current exercise type
    let currPrimary = 170;
    let currSecondary = 170;
    let currSpine = 85;
    let armFlare = 45;

    if (normalizedId.includes("squat") || normalizedId.includes("lunge")) {
      currPrimary = calculate2DAngle(leftHip, leftKnee, leftAnkle);
      currSecondary = calculate2DAngle(rightHip, rightKnee, rightAnkle);
      currSpine = calculate2DAngle({ x: leftHip.x, y: leftHip.y - 0.5 }, leftHip, leftShoulder);
    } else if (normalizedId.includes("deadlift") || normalizedId.includes("row")) {
      currPrimary = calculate2DAngle(leftShoulder, leftHip, leftKnee);
      currSecondary = calculate2DAngle(rightShoulder, rightHip, rightKnee);
      currSpine = calculate2DAngle({ x: leftHip.x, y: leftHip.y - 0.5 }, leftHip, leftShoulder);
    } else if (normalizedId.includes("press") || normalizedId.includes("pushup")) {
      currPrimary = calculate2DAngle(leftShoulder, leftElbow, leftWrist);
      currSecondary = calculate2DAngle(rightShoulder, rightElbow, rightWrist);
      currSpine = calculate2DAngle(leftShoulder, leftHip, leftAnkle);
      armFlare = calculate2DAngle(leftHip, leftShoulder, leftElbow);
    } else if (normalizedId.includes("curl")) {
      currPrimary = calculate2DAngle(leftShoulder, leftElbow, leftWrist);
      currSecondary = calculate2DAngle(rightShoulder, rightElbow, rightWrist);
      armFlare = Math.abs((leftElbow.x - leftShoulder.x) * 100);
    } else {
      currPrimary = calculate2DAngle(leftHip, leftKnee, leftAnkle);
      currSecondary = calculate2DAngle(rightHip, rightKnee, rightAnkle);
    }

    setPrimaryAngle(currPrimary);
    setSecondaryAngle(currSecondary);
    setSpineAngle(currSpine);

    // Track baseline calibration samples if currently calibrating
    if (isCalibratingBaseline) {
      baselineBufferRef.current.push(currPrimary);
    }

    // Sample smoothness tracker
    smoothnessTrackerRef.current.addSample(currPrimary, Date.now());
    const currentSmoothness = smoothnessTrackerRef.current.computeSmoothnessScore();
    setLiveSmoothness(currentSmoothness);

    // Feed real measured angles into the Strict 5-Phase FSM Rep Counter
    processFsmRepLogic(currPrimary, currSecondary, currSpine, armFlare);

    // Draw real landmarks & ideal ghost skeleton onto canvas
    drawRealSkeleton(results.poseLandmarks, currPrimary, currSecondary, currSpine);
  };

  handlePoseResultsRef.current = handlePoseResults;

  // --------------------------------------------------------------------------
  // Record Completed Rep with Itemized Scores & Positive Actionable Guidance
  // --------------------------------------------------------------------------
  const recordCompletedRep = (
    repNum: number,
    peakAngle: number,
    targetDepth: number,
    repDuration: number,
    secondaryAngle: number,
    currentSpine: number,
    exerciseKey: string,
    armFlareAngle?: number
  ) => {
    const diff = Number(Math.abs(peakAngle - secondaryAngle).toFixed(1));
    const cleanDuration = Number(repDuration.toFixed(2));
    const cleanPeak = Number(peakAngle.toFixed(1));
    const smoothness = smoothnessTrackerRef.current.computeSmoothnessScore();

    // Map exerciseId to typed exercise
    let typedExercise: ExerciseType = "squat";
    if (exerciseKey.includes("pushup")) typedExercise = "pushup";
    else if (exerciseKey.includes("lunge")) typedExercise = "lunge";
    else if (exerciseKey.includes("curl")) typedExercise = "bicep_curl";
    else if (exerciseKey.includes("deadlift")) typedExercise = "deadlift";
    else if (exerciseKey.includes("press")) typedExercise = "overhead_press";
    else if (exerciseKey.includes("plank")) typedExercise = "plank";

    // Compute Itemized Breakdown and Overall Score
    const scoreCard = computeRepScoreCard(
      typedExercise,
      cleanPeak,
      targetDepth,
      cleanDuration,
      secondaryAngle,
      currentSpine,
      smoothness,
      baseline,
      armFlareAngle
    );

    setLiveBreakdown({
      knee: scoreCard.kneeAlignmentScore,
      back: scoreCard.backPostureScore,
      arm: scoreCard.armPositionScore,
      rom: scoreCard.romScore,
      smoothness: scoreCard.smoothnessScore,
    });

    setLiveCorrectiveFeedback(scoreCard.feedback);

    // Dynamic Depth Label
    let depthText = `${cleanPeak.toFixed(1)}°`;
    if (exerciseKey.includes("squat")) depthText = `${cleanPeak.toFixed(1)}° Hip Depth`;
    else if (exerciseKey.includes("deadlift")) depthText = `${cleanPeak.toFixed(1)}° Hip Hinge`;
    else if (exerciseKey.includes("curl")) depthText = `${cleanPeak.toFixed(1)}° Elbow Flex`;
    else if (exerciseKey.includes("press")) depthText = `${cleanPeak.toFixed(1)}° Lockout`;
    else if (exerciseKey.includes("pushup")) depthText = `${cleanPeak.toFixed(1)}° Chest Depth`;

    // Clinical Diagnostics Status
    let status: "optimal" | "warning" | "caution" = "optimal";
    let statusText = "Optimal Form";
    if (scoreCard.feedback.severity === "high") {
      status = "warning";
      statusText = scoreCard.feedback.flaw;
    } else if (scoreCard.feedback.severity === "medium" || scoreCard.feedback.severity === "low") {
      status = "caution";
      statusText = scoreCard.feedback.flaw;
    }

    const newRecord: RepTelemetry = {
      id: `rep_${repNum}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      rep: repNum,
      score: scoreCard.overallFitScore,
      kneeAlignmentScore: scoreCard.kneeAlignmentScore,
      backPostureScore: scoreCard.backPostureScore,
      armPositionScore: scoreCard.armPositionScore,
      romScore: scoreCard.romScore,
      smoothnessScore: scoreCard.smoothnessScore,
      depthLabel: depthText,
      depthAngle: `${cleanPeak.toFixed(1)}°`,
      rawAngle: cleanPeak,
      tempo: `${cleanDuration}s`,
      tempoSeconds: cleanDuration,
      symmetryDiscrepancy: `Δ ${diff.toFixed(1)}°`,
      stabilityScore: scoreCard.backPostureScore,
      status,
      statusText,
      issue: scoreCard.feedback.flaw !== "None" ? scoreCard.feedback.flaw : undefined,
      actionableCue: scoreCard.feedback.actionableCue,
      timestamp: new Date().toLocaleTimeString([], { minute: "2-digit", second: "2-digit" }),
    };

    setRepsLog((prev) => {
      const filtered = prev.filter((r) => r.rep !== newRecord.rep);
      const updated = [newRecord, ...filtered];

      // Intelligent Fatigue Evaluation across completed repetitions
      const fatigueAnalysis = evaluateFatigue(
        updated.map((r) => ({ score: r.score, tempoSeconds: r.tempoSeconds }))
      );
      setFatigueStatus(fatigueAnalysis.status);
      if (fatigueAnalysis.status === "fatigued" && fatigueAnalysis.warningNotice) {
        setFatigueNotice(fatigueAnalysis.warningNotice);
        speakVoice("Notice: Your posture quality has decreased due to fatigue. Consider taking a 60 second rest.");
      } else {
        setFatigueNotice(null);
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(
            "fitscore_latest_session",
            JSON.stringify({
              id: `sess_${Date.now()}`,
              exercise: exerciseName,
              exerciseId,
              date: new Date().toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }),
              totalReps: updated.length,
              overallScore: scoreCard.overallFitScore,
              metrics: [
                { name: "Knee / Joint Alignment", score: scoreCard.kneeAlignmentScore, weight: "30%", note: `Bilateral tracking (Δ ${diff.toFixed(1)}°)` },
                { name: "Back / Spine Posture", score: scoreCard.backPostureScore, weight: "40%", note: `Spine neutrality ${currentSpine.toFixed(1)}°` },
                { name: "Range of Motion (ROM)", score: scoreCard.romScore, weight: "20%", note: `Inflection angle ${depthText}` },
                { name: "Movement Smoothness", score: scoreCard.smoothnessScore, weight: "10%", note: `Jerk variance index` },
              ],
              reps: updated.map((r, idx) => ({
                id: r.id || `rep_${r.rep}_${idx}`,
                rep: r.rep,
                score: r.score,
                kneeScore: r.kneeAlignmentScore ?? 90,
                backScore: r.backPostureScore ?? 85,
                armScore: r.armPositionScore ?? 95,
                smoothness: r.smoothnessScore ?? 90,
                depth: r.depthAngle,
                tempo: r.tempo,
                status: r.status,
                issue: r.issue,
                actionableCue: r.actionableCue,
              })),
            })
          );
        } catch (e) {}
      }
      return updated;
    });

    setScore(scoreCard.overallFitScore);
    return { calculatedFitScore: scoreCard.overallFitScore, statusText, diff, feedback: scoreCard.feedback };
  };

  // Transient HUD notice shown when a rep is rejected for being rushed
  const flashTempoNotice = (message: string) => {
    setTempoNotice(message);
    if (tempoNoticeTimerRef.current) clearTimeout(tempoNoticeTimerRef.current);
    tempoNoticeTimerRef.current = setTimeout(() => setTempoNotice(null), 2800);
  };

  // --------------------------------------------------------------------------
  // 5-PHASE FINITE STATE MACHINE (FSM) REP COUNTER
  // --------------------------------------------------------------------------
  const processFsmRepLogic = (
    rawPrimary: number,
    secondary: number,
    spine: number,
    armFlareAngle?: number
  ) => {
    if (!isLive && !cameraActive) return;

    // EMA smoothing so landmark jitter doesn't falsely flick across thresholds
    const primary =
      smoothPrimaryRef.current === null
        ? rawPrimary
        : smoothPrimaryRef.current * (1 - FSM_SMOOTHING_ALPHA) + rawPrimary * FSM_SMOOTHING_ALPHA;
    smoothPrimaryRef.current = primary;

    const normalizedId = exerciseId.toLowerCase();
    const isDecreasingAngleExercise =
      normalizedId.includes("squat") ||
      normalizedId.includes("lunge") ||
      normalizedId.includes("pushup") ||
      normalizedId.includes("curl") ||
      normalizedId.includes("deadlift") ||
      normalizedId.includes("row");

    const isIncreasingAngleExercise =
      normalizedId.includes("press") || normalizedId.includes("lateral");

    if (isDecreasingAngleExercise) {
      // Resting lockout angle adjusted by personalized baseline if calibrated
      const restingLockout = baseline?.calibrated ? baseline.restingLockoutAngle - 15 : 142;
      const eccentricStart = restingLockout - 10;
      const targetDepth = baseline?.calibrated
        ? baseline.achievableDepthAngle
        : normalizedId.includes("curl") ? 65 : 100;

      switch (fsmStateRef.current) {
        case "STARTING_POSITION":
        case "COMPLETED_REPETITION":
          if (primary < eccentricStart) {
            fsmStateRef.current = "DOWNWARD_MOVEMENT";
            setPhase("DOWNWARD_MOVEMENT");
            repStartTimeRef.current = Date.now();
            peakAngleReachedRef.current = primary;
            smoothnessTrackerRef.current.reset();
          }
          break;

        case "DOWNWARD_MOVEMENT":
          if (primary < peakAngleReachedRef.current) {
            peakAngleReachedRef.current = primary;
          }
          if (primary <= targetDepth) {
            fsmStateRef.current = "LOWEST_POINT";
            peakHoldStartRef.current = Date.now();
            setPhase("LOWEST_POINT");
          } else if (primary > restingLockout) {
            // Aborted rep (reversed before reaching depth)
            fsmStateRef.current = "STARTING_POSITION";
            setPhase("STARTING_POSITION");
          }
          break;

        case "LOWEST_POINT":
          if (primary < peakAngleReachedRef.current) {
            peakAngleReachedRef.current = primary;
          }
          if (primary > targetDepth + 8) {
            fsmStateRef.current = "UPWARD_MOVEMENT";
            setPhase("UPWARD_MOVEMENT");
          }
          break;

        case "UPWARD_MOVEMENT":
          if (primary >= restingLockout) {
            // Reached lockout -> Completed Repetition!
            const now = Date.now();
            const repDuration = (now - repStartTimeRef.current) / 1000;
            fsmStateRef.current = "COMPLETED_REPETITION";
            setPhase("COMPLETED_REPETITION");

            // Tempo Gate check (0.8s minimum and at least 50ms hold)
            const heldDepth = now - peakHoldStartRef.current >= MIN_PEAK_HOLD_MS;
            const controlledTempo = now - repStartTimeRef.current >= MIN_REP_DURATION_MS;
            if (!heldDepth || !controlledTempo) {
              flashTempoNotice(
                `Rep too fast (${repDuration.toFixed(1)}s) — not counted. Control your descent.`
              );
              fsmStateRef.current = "STARTING_POSITION";
              setPhase("STARTING_POSITION");
              return;
            }
            setTempoNotice(null);

            const newReps = repsCountRef.current + 1;
            repsCountRef.current = newReps;
            setReps(newReps);
            setReps(newReps);

            const { calculatedFitScore, statusText, diff, feedback } = recordCompletedRep(
              newReps,
              peakAngleReachedRef.current,
              targetDepth,
              repDuration,
              secondary,
              spine,
              normalizedId,
              armFlareAngle
            );

            // Active Warning & Speech Biofeedback
            if (diff > 12 && normalizedId.includes("squat")) {
              setActiveWarning({
                id: String(Date.now()),
                type: "knee_valgus",
                title: "Knee Alignment Flaw",
                message: feedback.actionableCue,
                severity: "high",
                timestamp: "Just now",
              });
              speakVoice(feedback.actionableCue);
            } else if (feedback.severity === "high" || feedback.severity === "medium") {
              setActiveWarning({
                id: String(Date.now()),
                type: "asymmetry",
                title: feedback.flaw,
                message: feedback.actionableCue,
                severity: feedback.severity,
                timestamp: "Just now",
              });
              speakVoice(feedback.actionableCue);
            } else {
              setActiveWarning(null);
              speakVoice(`Rep ${newReps}! ${newReps === targetReps ? "Target completed!" : statusText}`);
            }

            // Reset back to starting position for next rep
            setTimeout(() => {
              if (fsmStateRef.current === "COMPLETED_REPETITION") {
                fsmStateRef.current = "STARTING_POSITION";
                setPhase("STARTING_POSITION");
              }
            }, 250);
          }
          break;

        case "COMPLETED_REPETITION":
          if (primary < eccentricStart) {
            fsmStateRef.current = "DOWNWARD_MOVEMENT";
            setPhase("DOWNWARD_MOVEMENT");
            repStartTimeRef.current = Date.now();
            peakAngleReachedRef.current = primary;
            smoothnessTrackerRef.current.reset();
          }
          break;
      }
    } else if (isIncreasingAngleExercise) {
      // Overhead press / Lateral raise
      const restingShelf = 90;
      const concentricDrive = 105;
      const targetLockout = 150;

      switch (fsmStateRef.current) {
        case "STARTING_POSITION":
        case "COMPLETED_REPETITION":
          if (primary > concentricDrive) {
            fsmStateRef.current = "UPWARD_MOVEMENT";
            setPhase("UPWARD_MOVEMENT");
            repStartTimeRef.current = Date.now();
            peakAngleReachedRef.current = primary;
            smoothnessTrackerRef.current.reset();
          }
          break;

        case "UPWARD_MOVEMENT":
          if (primary > peakAngleReachedRef.current) {
            peakAngleReachedRef.current = primary;
          }
          if (primary >= targetLockout) {
            fsmStateRef.current = "LOWEST_POINT";
            peakHoldStartRef.current = Date.now();
            setPhase("LOWEST_POINT");
          } else if (primary < restingShelf) {
            fsmStateRef.current = "STARTING_POSITION";
            setPhase("STARTING_POSITION");
          }
          break;

        case "LOWEST_POINT":
          if (primary < targetLockout - 12) {
            fsmStateRef.current = "DOWNWARD_MOVEMENT";
            setPhase("DOWNWARD_MOVEMENT");
          }
          break;

        case "DOWNWARD_MOVEMENT":
          if (primary <= restingShelf + 15) {
            const now = Date.now();
            const repDuration = (now - repStartTimeRef.current) / 1000;
            fsmStateRef.current = "COMPLETED_REPETITION";
            setPhase("COMPLETED_REPETITION");

            const heldPeak = now - peakHoldStartRef.current >= MIN_PEAK_HOLD_MS;
            const controlledTempo = now - repStartTimeRef.current >= MIN_REP_DURATION_MS;
            if (!heldPeak || !controlledTempo) {
              flashTempoNotice(`Rep too fast (${repDuration.toFixed(1)}s) — not counted.`);
              fsmStateRef.current = "STARTING_POSITION";
              setPhase("STARTING_POSITION");
              return;
            }
            setTempoNotice(null);

            const newReps = repsCountRef.current + 1;
            repsCountRef.current = newReps;
            setReps(newReps);

            const { calculatedFitScore, statusText, feedback } = recordCompletedRep(
              newReps,
              peakAngleReachedRef.current,
              targetLockout,
              repDuration,
              secondary,
              spine,
              normalizedId,
              armFlareAngle
            );

            setActiveWarning(null);
            speakVoice(`Rep ${newReps}! ${statusText}`);

            setTimeout(() => {
              if (fsmStateRef.current === "COMPLETED_REPETITION") {
                fsmStateRef.current = "STARTING_POSITION";
                setPhase("STARTING_POSITION");
              }
            }, 250);
          }
          break;
      }
    }
  };

  // --------------------------------------------------------------------------
  // Draw Real MediaPipe Skeleton + Ideal Reference Ghost Skeleton (🟢 vs 🔴)
  // --------------------------------------------------------------------------
  const drawRealSkeleton = (
    landmarks: any[],
    pAngle: number,
    sAngle: number,
    spine: number
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const w = canvas.width;
    const h = canvas.height;

    const pt = (index: number) => {
      const l = landmarks[index];
      if (!l) return { x: 0, y: 0, visibility: 0 };
      return {
        x: (1.0 - l.x) * w,
        y: l.y * h,
        visibility: l.visibility ?? 1.0,
      };
    };

    const NOSE = 0;
    const L_SHOULDER = 11, R_SHOULDER = 12;
    const L_ELBOW = 13, R_ELBOW = 14;
    const L_WRIST = 15, R_WRIST = 16;
    const L_HIP = 23, R_HIP = 24;
    const L_KNEE = 25, R_KNEE = 26;
    const L_ANKLE = 27, R_ANKLE = 28;

    const bones: [number, number][] = [
      [NOSE, L_SHOULDER],
      [NOSE, R_SHOULDER],
      [L_SHOULDER, R_SHOULDER],
      [L_SHOULDER, L_ELBOW],
      [L_ELBOW, L_WRIST],
      [R_SHOULDER, R_ELBOW],
      [R_ELBOW, R_WRIST],
      [L_SHOULDER, L_HIP],
      [R_SHOULDER, R_HIP],
      [L_HIP, R_HIP],
      [L_HIP, L_KNEE],
      [L_KNEE, L_ANKLE],
      [R_HIP, R_KNEE],
      [R_KNEE, R_ANKLE],
    ];

    ctx.save();

    // 1. Draw Ideal Reference Ghost Skeleton (🟢 Emerald Dashed Lines)
    if (showGhostSkeleton) {
      try {
        let exerciseKey: ExerciseType = "squat";
        if (exerciseId.includes("pushup")) exerciseKey = "pushup";
        else if (exerciseId.includes("lunge")) exerciseKey = "lunge";
        else if (exerciseId.includes("curl")) exerciseKey = "bicep_curl";

        const idealPoints = generateIdealSkeleton(landmarks, exerciseKey, phase, w, h);
        if (idealPoints) {
          ctx.save();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = "rgba(16, 185, 129, 0.45)"; // Emerald translucent
          ctx.setLineDash([6, 6]);

          bones.forEach(([i1, i2]) => {
            const p1 = idealPoints[i1];
            const p2 = idealPoints[i2];
            if (p1 && p2 && p1.visibility > 0.4 && p2.visibility > 0.4) {
              ctx.beginPath();
              ctx.moveTo(p1.x, p1.y);
              ctx.lineTo(p2.x, p2.y);
              ctx.stroke();
            }
          });

          // Small ideal joint dots
          ctx.fillStyle = "rgba(16, 185, 129, 0.6)";
          [L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_HIP, R_HIP, L_KNEE, R_KNEE].forEach((idx) => {
            const p = idealPoints[idx];
            if (p && p.visibility > 0.4) {
              ctx.beginPath();
              ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
              ctx.fill();
            }
          });
          ctx.restore();
        }
      } catch (e) {
        // Safe fallback - ideal ghost shouldn't block real skeleton
      }
    }

    // 2. Draw User's Active Skeleton (Color-Coded by Joint Flaws)
    const isValgusFlaw = Math.abs(pAngle - sAngle) > 12 && exerciseId.includes("squat");
    const isSpineFlaw = spine < 65 && (exerciseId.includes("squat") || exerciseId.includes("deadlift"));

    ctx.lineWidth = 4;
    ctx.strokeStyle = isValgusFlaw || isSpineFlaw
      ? "#EF4444"
      : phase === "LOWEST_POINT"
      ? "#10B981"
      : "#00F2FE";
    ctx.shadowColor = isValgusFlaw || isSpineFlaw ? "#EF4444" : "#00F2FE";
    ctx.shadowBlur = 10;

    bones.forEach(([i1, i2]) => {
      const p1 = pt(i1);
      const p2 = pt(i2);
      if (p1.visibility > 0.2 && p2.visibility > 0.2) {
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    });

    // Color-code individual joints: Red on strained joints, Green on aligned joints
    const activeJoints = [
      L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_WRIST, R_WRIST,
      L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE,
    ];

    activeJoints.forEach((idx) => {
      const p = pt(idx);
      if (p.visibility > 0.2) {
        const isStrained =
          (isValgusFlaw && (idx === L_KNEE || idx === R_KNEE)) ||
          (isSpineFlaw && (idx === L_HIP || idx === R_HIP || idx === L_SHOULDER));

        ctx.fillStyle = isStrained ? "#EF4444" : "#FFFFFF";
        ctx.shadowColor = isStrained ? "#EF4444" : "#00F2FE";
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, isStrained ? 7 : 5, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    ctx.shadowBlur = 0;

    // 3. Interactive Joint Angle & Target Depth Arc
    const normalizedId = exerciseId.toLowerCase();
    let trackedJoint = pt(L_KNEE);
    let jointLabel = "KNEE";
    let targetAngleRef = 85;

    if (normalizedId.includes("curl") || normalizedId.includes("press") || normalizedId.includes("pushup")) {
      trackedJoint = pt(L_ELBOW);
      jointLabel = "ELBOW";
      targetAngleRef = normalizedId.includes("curl") ? 45 : 90;
    } else if (normalizedId.includes("deadlift") || normalizedId.includes("row")) {
      trackedJoint = pt(L_HIP);
      jointLabel = "HIP";
      targetAngleRef = 75;
    }

    if (trackedJoint.visibility > 0.2) {
      // Background badge
      ctx.fillStyle = "rgba(10, 14, 24, 0.9)";
      ctx.strokeStyle = phase === "LOWEST_POINT" ? "#10B981" : "#00F2FE";
      ctx.lineWidth = 1;
      const bw = 110;
      const bh = 28;
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(trackedJoint.x + 12, trackedJoint.y - 14, bw, bh, 6);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(trackedJoint.x + 12, trackedJoint.y - 14, bw, bh);
        ctx.strokeRect(trackedJoint.x + 12, trackedJoint.y - 14, bw, bh);
      }

      ctx.fillStyle = phase === "LOWEST_POINT" ? "#10B981" : "#00F2FE";
      ctx.font = "bold 11px monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${pAngle}° ${jointLabel}`, trackedJoint.x + 18, trackedJoint.y + 4);

      // Target depth indicator line
      ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
      ctx.font = "9px monospace";
      ctx.fillText(`Target: ≤${targetAngleRef}°`, trackedJoint.x + 18, trackedJoint.y + 13);
    }

    ctx.restore();
  };

  // Video Frame Loop
  useEffect(() => {
    if (!cameraActive || isDemoMode) return;

    let animFrame: number;
    const video = videoRef.current;
    if (!video) return;

    const pumpFrame = () => {
      if (video.readyState >= 2 && video.videoWidth > 0 && !video.paused) {
        // Ensure canvas coordinates match video stream 1-to-1
        const canvas = canvasRef.current;
        if (canvas && video.videoWidth > 0 && (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight)) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }

        if (!poseRef.current) {
          initPoseEngine();
        }

        if (poseRef.current && !isSendingFrameRef.current) {
          isSendingFrameRef.current = true;
          const frameTimeout = setTimeout(() => {
            isSendingFrameRef.current = false;
          }, 350);

          try {
            const sendPromise = poseRef.current.send({ image: video });
            if (sendPromise && typeof sendPromise.then === "function") {
              sendPromise
                .catch((err: any) => {
                  console.warn("MediaPipe frame send error:", err);
                })
                .finally(() => {
                  clearTimeout(frameTimeout);
                  isSendingFrameRef.current = false;
                });
            } else {
              clearTimeout(frameTimeout);
              isSendingFrameRef.current = false;
            }
          } catch (syncErr) {
            clearTimeout(frameTimeout);
            isSendingFrameRef.current = false;
          }
        }
      }
      animFrame = requestAnimationFrame(pumpFrame);
    };

    animFrame = requestAnimationFrame(pumpFrame);
    return () => cancelAnimationFrame(animFrame);
  }, [cameraActive, isDemoMode, initPoseEngine]);

  // Framing guide when waiting for athlete
  useEffect(() => {
    if (cameraActive && !isDemoMode && !usingRealPose) {
      drawFramingGuide();
    }
  }, [cameraActive, isDemoMode, usingRealPose, drawFramingGuide]);

  // Start Camera
  const startCamera = async () => {
    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        throw new Error("Camera API not available");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: "user" },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraActive(true);
        setIsLive(true);
        setIsDemoMode(false);
        setTrackingConfidence("CALIBRATING SENSOR...");

        const track = stream.getVideoTracks()[0];
        videoTrackRef.current = track;
        let hwZoomAvailable = false;
        let minZ = 0.75;
        let maxZ = 2.5;
        let stepZ = 0.1;

        if (track && typeof (track as any).getCapabilities === "function") {
          try {
            const caps = (track as any).getCapabilities();
            if (caps && caps.zoom) {
              hwZoomAvailable = true;
              minZ = caps.zoom.min ?? 1.0;
              maxZ = caps.zoom.max ?? 4.0;
              stepZ = caps.zoom.step ?? 0.1;
              const settings = (track as any).getSettings ? (track as any).getSettings() : {};
              const initialZoom = settings.zoom ?? 1.0;
              setZoomLevel(initialZoom);
            }
          } catch (e) {
            console.warn("Could not query device zoom capabilities:", e);
          }
        }

        setIsHardwareZoom(hwZoomAvailable);
        setZoomRange({ min: minZ, max: maxZ, step: stepZ });
        if (!hwZoomAvailable) {
          setZoomLevel(1.0);
        }

        initPoseEngine();

        if (calibrationTimerRef.current) clearTimeout(calibrationTimerRef.current);
        calibrationTimerRef.current = setTimeout(() => {
          setTrackingConfidence((prev) => {
            if (prev.includes("CALIBRATING") || prev === "CALIBRATING") {
              setUsingRealPose(true);
              lastPoseDetectedTimeRef.current = Date.now();
              return "OPTICAL SENSOR LOCKED";
            }
            return prev;
          });
        }, 800);
      }
    } catch (err) {
      console.warn("Webcam access unavailable, switching to Synthetic Biomechanics:", err);
      setCameraActive(true);
      setIsDemoMode(true);
    }
  };

  // Stop Camera
  const stopCamera = () => {
    if (calibrationTimerRef.current) {
      clearTimeout(calibrationTimerRef.current);
      calibrationTimerRef.current = null;
    }
    if (videoTrackRef.current) {
      videoTrackRef.current = null;
    }
    setZoomLevel(1.0);
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  // Start Live Session
  const handleStart = async () => {
    if (!cameraActive) {
      await startCamera();
    }
    setIsLive(true);
    sessionStartTimeRef.current = Date.now();
    repsCountRef.current = 0;
    setReps(0);
    setRepsLog([]);
    fsmStateRef.current = "STARTING_POSITION";
    setPhase("STARTING_POSITION");
    smoothPrimaryRef.current = null;
    peakHoldStartRef.current = 0;
    repStartTimeRef.current = 0;
    setTempoNotice(null);
    setFatigueStatus("fresh");
    setFatigueNotice(null);
    smoothnessTrackerRef.current.reset();
    if (tempoNoticeTimerRef.current) clearTimeout(tempoNoticeTimerRef.current);
    speakVoice(`Live evaluation active for ${exerciseName}. Ready on camera.`);
  };

  // Stop Session
  const handleStop = async () => {
    setIsLive(false);
    stopCamera();
    speakVoice("Great workout! Biomechanics analysis completed.");

    const durationSec = sessionStartTimeRef.current
      ? Math.max(1, Math.round((Date.now() - sessionStartTimeRef.current) / 1000))
      : Math.max(1, repsCountRef.current * 3);
    const mins = Math.floor(durationSec / 60);
    const secs = durationSec % 60;
    const durationLabel = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
    const calories = Math.max(1, Math.round(durationSec * 0.14 + repsCountRef.current * 0.8));

    const now = new Date();
    const realDateStr = now.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const newSessionId = `sess_${Date.now()}`;
    const cleanReps = [...repsLog].sort((a, b) => a.rep - b.rep);
    const finalScore = cleanReps.length > 0
      ? Math.round(cleanReps.reduce((acc, r) => acc + (r.score || 90), 0) / cleanReps.length)
      : score;

    const avgKnee = cleanReps.length > 0
      ? Math.round(cleanReps.reduce((acc, r) => acc + (r.kneeAlignmentScore ?? 92), 0) / cleanReps.length)
      : 92;
    const avgBack = cleanReps.length > 0
      ? Math.round(cleanReps.reduce((acc, r) => acc + (r.backPostureScore ?? 88), 0) / cleanReps.length)
      : 88;
    const avgRom = cleanReps.length > 0
      ? Math.round(cleanReps.reduce((acc, r) => acc + (r.romScore ?? 90), 0) / cleanReps.length)
      : 90;
    const avgSmoothness = cleanReps.length > 0
      ? Math.round(cleanReps.reduce((acc, r) => acc + (r.smoothnessScore ?? 90), 0) / cleanReps.length)
      : 90;

    const riskCount = cleanReps.filter((r) => r.status === "warning").length;

    const sessionPayload = {
      id: newSessionId,
      exercise: exerciseName,
      exerciseId,
      date: realDateStr,
      timestamp: Date.now(),
      duration: durationLabel,
      durationSeconds: durationSec,
      totalReps: cleanReps.length,
      overallScore: finalScore,
      caloriesBurned: calories,
      fatigueStatus,
      baselineUsed: baseline?.calibrated ?? false,
      metrics: [
        { name: "Knee / Joint Alignment", score: avgKnee, weight: "30%", note: "Coronal tracking & bilateral symmetry" },
        { name: "Back / Spine Posture", score: avgBack, weight: "40%", note: "Sagittal lordosis vs lumbar rounding" },
        { name: "Range of Motion (ROM)", score: avgRom, weight: "20%", note: "Target clinical joint depth achievement" },
        { name: "Movement Smoothness", score: avgSmoothness, weight: "10%", note: "Jerk minimization & steady cadence" },
      ],
      reps: cleanReps.map((r) => ({
        id: r.id,
        rep: r.rep,
        score: r.score,
        kneeScore: r.kneeAlignmentScore ?? 90,
        backScore: r.backPostureScore ?? 85,
        armScore: r.armPositionScore ?? 95,
        smoothness: r.smoothnessScore ?? 90,
        depth: r.depthAngle,
        tempo: r.tempo,
        status: r.status,
        issue: r.issue,
        actionableCue: r.actionableCue,
      })),
      aiCoaching: [
        `Completed ${cleanReps.length} repetitions of ${exerciseName} with ${finalScore}/100 composite FitScore.`,
        riskCount > 0
          ? `${riskCount} form flaw(s) flagged under fatigue. Focus on stabilizing your eccentric descent.`
          : "Flawless joint angles, cadence, and smoothness maintained across working sets.",
      ],
    };

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("fitscore_latest_session", JSON.stringify(sessionPayload));
        const rawSaved = localStorage.getItem("fitscore_saved_sessions");
        const savedList = rawSaved ? JSON.parse(rawSaved) : [];
        const filtered = savedList.filter((s: any) => s.id !== newSessionId);
        localStorage.setItem("fitscore_saved_sessions", JSON.stringify([sessionPayload, ...filtered]));
      } catch (e) {
        console.warn("LocalStorage save warning:", e);
      }
    }

    // Persist real session directly to DB
    try {
      await fetch("http://localhost:8000/api/v1/sessions/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exercise_name: exerciseName,
          total_reps: cleanReps.length,
          duration_seconds: durationSec,
          overall_fitscore: finalScore,
          rom_score: avgRom,
          tempo_score: 90,
          symmetry_score: avgKnee,
          stability_score: avgBack,
          injury_risk_count: riskCount,
          ai_coaching_notes: sessionPayload.aiCoaching.join(" "),
          reps: cleanReps.map((r) => ({
            rep: r.rep,
            score: r.score,
            depth: r.depthAngle,
            tempo: r.tempo,
            status: r.status,
            issue: r.issue,
          })),
        }),
      });
    } catch (err) {
      console.warn("Async DB save note:", err);
    }

    router.push(`/session/${newSessionId}`);
  };

  // Manual Trigger for a Single Simulated Rep (Strictly in Demo Mode)
  const triggerManualSimulatedRep = () => {
    const next = repsCountRef.current + 1;
    repsCountRef.current = next;
    setReps(next);

    const simDuration = +(2.2 + (Math.random() * 0.4 - 0.2)).toFixed(2);
    const simDepth = +(84.2 + (Math.random() * 2.5 - 1.2)).toFixed(1);
    const simDiff = +(1.4 + (Math.random() * 1.2)).toFixed(1);
    const { statusText } = recordCompletedRep(
      next,
      simDepth,
      85,
      simDuration,
      simDepth + simDiff,
      84.8,
      exerciseId.toLowerCase()
    );
    speakVoice(`Simulated Rep ${next}! ${statusText}`);
  };

  // Synthetic Exoskeleton Renderer (Sandbox Demo Mode Only)
  useEffect(() => {
    if (!isDemoMode) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId: number;
    let tick = 0;

    const renderSynthetic = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = "#0B0E14";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.strokeStyle = "#161D2B";
      ctx.lineWidth = 1;
      for (let x = 0; x < canvas.width; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
      }
      for (let y = 0; y < canvas.height; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
      }

      if (isLive || cameraActive) {
        tick += 0.05;
        const cx = canvas.width / 2;
        const cy = canvas.height / 2;
        const normalizedId = exerciseId.toLowerCase();
        const cycleProgress = autoSimulateDemo ? (Math.sin(tick) + 1) / 2 : 0;

        let head = { x: cx, y: cy - 140 };
        let chest = { x: cx, y: cy - 80 };
        let lShoulder = { x: cx - 45, y: cy - 75 };
        let rShoulder = { x: cx + 45, y: cy - 75 };
        let lElbow = { x: cx - 65, y: cy - 25 };
        let rElbow = { x: cx + 65, y: cy - 25 };
        let lWrist = { x: cx - 60, y: cy + 30 };
        let rWrist = { x: cx + 60, y: cy + 30 };
        let lHip = { x: cx - 35, y: cy + 10 };
        let rHip = { x: cx + 35, y: cy + 10 };
        let lKnee = { x: cx - 45, y: cy + 95 };
        let rKnee = { x: cx + 45, y: cy + 95 };
        let lAnkle = { x: cx - 40, y: cy + 175 };
        let rAnkle = { x: cx + 40, y: cy + 175 };

        if (normalizedId.includes("squat")) {
          const squatDrop = cycleProgress * 65;
          const kneeFlare = cycleProgress * 22;
          head.y += squatDrop;
          chest.y += squatDrop;
          lShoulder.y += squatDrop;
          rShoulder.y += squatDrop;
          lHip.y += squatDrop;
          rHip.y += squatDrop;
          lElbow = { x: cx - 40, y: cy - 50 + squatDrop };
          rElbow = { x: cx + 40, y: cy - 50 + squatDrop };
          lWrist = { x: cx - 25, y: cy - 65 + squatDrop };
          rWrist = { x: cx + 25, y: cy - 65 + squatDrop };
          lKnee = { x: cx - 45 - kneeFlare, y: cy + 95 + squatDrop * 0.35 };
          rKnee = { x: cx + 45 + kneeFlare, y: cy + 95 + squatDrop * 0.35 };
        }

        const bones = [
          [head, chest],
          [chest, lShoulder],
          [chest, rShoulder],
          [lShoulder, lElbow],
          [rShoulder, rElbow],
          [lElbow, lWrist],
          [rElbow, rWrist],
          [chest, lHip],
          [chest, rHip],
          [lHip, rHip],
          [lHip, lKnee],
          [rHip, rKnee],
          [lKnee, lAnkle],
          [rKnee, rAnkle],
        ];

        ctx.lineWidth = 4;
        ctx.strokeStyle = activeWarning ? "#EF4444" : "#00F2FE";
        ctx.shadowColor = activeWarning ? "#EF4444" : "#00F2FE";
        ctx.shadowBlur = 10;

        bones.forEach(([p1, p2]) => {
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        });

        const joints = [
          head, chest, lShoulder, rShoulder, lElbow, rElbow,
          lWrist, rWrist, lHip, rHip, lKnee, rKnee, lAnkle, rAnkle,
        ];
        ctx.fillStyle = "#FFFFFF";
        ctx.shadowBlur = 8;
        joints.forEach((p) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      animId = requestAnimationFrame(renderSynthetic);
    };

    animId = requestAnimationFrame(renderSynthetic);
    return () => cancelAnimationFrame(animId);
  }, [isDemoMode, isLive, cameraActive, autoSimulateDemo, exerciseId, activeWarning]);

  return (
    <div className="space-y-6">
      {/* Top Header Bar with Exercise & Mode Controls */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-[#0D121F] p-5 rounded-2xl border border-white/[0.08] shadow-2xl relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-cyan-500/30 to-transparent pointer-events-none" />

        <div className="flex items-center gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <span className="text-[11px] font-mono uppercase font-bold text-cyan-400 tracking-wider">
                {exerciseCategory} | {exerciseName}
              </span>

              {/* Auto-Detection Indicator */}
              {autoDetectExercise && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold">
                  <Zap className="w-3 h-3 text-cyan-400" /> Auto-Detecting
                </span>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-white mt-0.5 tracking-tight">
              Intelligent Real-Time Movement Studio
            </h2>
          </div>
        </div>

        {/* Action Controls: Auto-Detect, Ghost Skeleton, Baseline Calibrate, Voice Coach, Start/Stop */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Ghost Skeleton Toggle */}
          <button
            onClick={() => setShowGhostSkeleton(!showGhostSkeleton)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              showGhostSkeleton
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                : "bg-[#070A12] border-white/10 text-slate-400 hover:text-white"
            }`}
            title="Toggle Ideal Reference Skeleton Ghost Overlay"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Ideal Ghost: {showGhostSkeleton ? "ON" : "OFF"}</span>
          </button>

          {/* Auto-Detect Exercise Toggle */}
          <button
            onClick={() => setAutoDetectExercise(!autoDetectExercise)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              autoDetectExercise
                ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-300"
                : "bg-[#070A12] border-white/10 text-slate-400 hover:text-white"
            }`}
            title="Automatically recognize exercise being performed"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Auto-Detect: {autoDetectExercise ? "ON" : "OFF"}</span>
          </button>

          {/* Calibrate Baseline Button */}
          <button
            onClick={handleStartBaselineCalibration}
            disabled={isCalibratingBaseline || !cameraActive}
            className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              baseline?.calibrated
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                : "bg-[#070A12] border-white/10 text-slate-400 hover:text-white"
            }`}
            title="Calibrate your personal movement baseline"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>
              {isCalibratingBaseline
                ? `Hold Stance (${calibrationCountdown}s)`
                : baseline?.calibrated
                ? "Baseline Active ✓"
                : "Calibrate Baseline"}
            </span>
          </button>

          {/* Audio Coach Toggle */}
          <button
            onClick={() => setVoiceCoach(!voiceCoach)}
            className={`p-2 rounded-xl border transition-all cursor-pointer ${
              voiceCoach
                ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-400"
                : "bg-[#070A12] border-white/10 text-slate-500 hover:text-slate-300"
            }`}
            title="Toggle Voice AI Coaching"
          >
            {voiceCoach ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {/* Start / Stop Session */}
          {!isLive ? (
            <button
              onClick={handleStart}
              className="group inline-flex items-center gap-2 pl-4 pr-2.5 py-2 rounded-full bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-xs shadow-lg shadow-cyan-500/25 transition-all active:scale-98 cursor-pointer"
            >
              <span>Start Live Evaluation</span>
              <span className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center transition-transform group-hover:translate-x-0.5">
                <Play className="w-3.5 h-3.5 fill-current" />
              </span>
            </button>
          ) : (
            <button
              onClick={handleStop}
              className="group inline-flex items-center gap-2 pl-4 pr-2.5 py-2 rounded-full bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-bold text-xs shadow-lg shadow-red-600/25 transition-all active:scale-98 cursor-pointer"
            >
              <span>Finish &amp; Save Session</span>
              <span className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center transition-transform group-hover:scale-105">
                <Square className="w-3.5 h-3.5 fill-current" />
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Main Biomechanics Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Camera Feed & Canvas */}
        <div className="lg:col-span-2 relative rounded-2xl overflow-hidden bg-black border border-[#232D42] shadow-2xl min-h-[440px] flex items-center justify-center">
          {/* Zoomable Container */}
          <div
            className="absolute inset-0 w-full h-full overflow-hidden flex items-center justify-center"
            style={{
              transform: `scale(${isHardwareZoom ? 1 : zoomLevel})`,
              transformOrigin: "center center",
              transition: "transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
            }}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-cover transform -scale-x-100 ${
                cameraActive && !isDemoMode ? "block" : "hidden"
              }`}
            />

            <canvas
              ref={canvasRef}
              width={720}
              height={480}
              className="absolute inset-0 w-full h-full z-10 pointer-events-none"
            />
          </div>

          {/* Zoom & Unzoom Controls */}
          {cameraActive && !isDemoMode && (
            <div className="absolute top-16 right-4 z-20 flex flex-col items-end gap-1.5 pointer-events-auto">
              <div className="bg-[#0B0E14]/90 backdrop-blur-md px-2.5 py-1.5 rounded-2xl border border-white/10 shadow-2xl flex items-center gap-1.5">
                <button
                  onClick={zoomOut}
                  disabled={zoomLevel <= zoomRange.min}
                  className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 disabled:opacity-30 border border-white/10 flex items-center justify-center text-slate-300 hover:text-white transition-all cursor-pointer active:scale-95"
                  title="Unzoom / Wide View (-)"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={resetZoom}
                  className="px-2 py-0.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 font-mono text-xs font-bold transition-all cursor-pointer"
                  title="Reset to 1.0x"
                >
                  {zoomLevel.toFixed(1)}x
                </button>

                <button
                  onClick={zoomIn}
                  disabled={zoomLevel >= zoomRange.max}
                  className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 disabled:opacity-30 border border-white/10 flex items-center justify-center text-slate-300 hover:text-white transition-all cursor-pointer active:scale-95"
                  title="Zoom In (+)"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Idle Camera Activator */}
          {!cameraActive && (
            <div className="text-center z-20 space-y-4 p-8">
              <div className="w-16 h-16 rounded-2xl bg-[#141923] border border-[#232D42] flex items-center justify-center mx-auto text-slate-400 shadow-xl">
                <Camera className="w-8 h-8 text-cyan-400" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">Optical Vision Sensor Standby</h3>
                <p className="text-xs text-slate-400 max-w-sm mt-1">
                  FitScore AI tracks movement in real time. Repetitions only count when you actively perform them.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3">
                <Button onClick={startCamera} variant="primary" size="sm">
                  <Camera className="w-4 h-4" /> Enable Webcam (Real MoCap)
                </Button>
                <Button
                  onClick={() => {
                    setCameraActive(true);
                    setIsDemoMode(true);
                  }}
                  variant="secondary"
                  size="sm"
                >
                  <Sparkles className="w-4 h-4 text-cyan-400" /> Synthetic Avatar Preview
                </Button>
              </div>
            </div>
          )}

          {/* Top Overlay HUD Badges */}
          {cameraActive && (
            <div className="absolute top-4 left-4 right-4 z-20 flex items-center justify-between pointer-events-none">
              <div className="flex items-center gap-2 bg-[#0B0E14]/85 backdrop-blur-md px-3 py-1.5 rounded-xl border border-[#232D42] text-xs">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                <span className="font-mono text-emerald-400 font-bold">
                  {usingRealPose ? "BLAZEPOSE 3D ONLINE" : "OPTICAL SENSOR READY"}
                </span>
                <span className="text-slate-500">|</span>
                <span className="text-slate-300 font-mono text-[11px]">{trackingConfidence}</span>
              </div>

              {/* Ghost Skeleton Indicator */}
              {showGhostSkeleton && (
                <div className="bg-emerald-500/20 backdrop-blur-md text-emerald-300 text-xs px-3 py-1 rounded-xl border border-emerald-500/40 font-semibold flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-emerald-400" /> Ideal Ghost Guide (🟢) Active
                </div>
              )}
            </div>
          )}

          {/* Positive Real-Time Corrective Guidance Drawer */}
          <div className="absolute bottom-4 left-4 right-4 z-20 space-y-2">
            {liveCorrectiveFeedback && liveCorrectiveFeedback.severity !== "none" && (
              <div className="flex items-center gap-2.5 p-3 rounded-xl bg-cyan-950/90 border border-cyan-500/40 text-cyan-200 text-xs shadow-2xl backdrop-blur-md animate-fade-in">
                <CheckCircle2 className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                <div className="flex-1">
                  <span className="font-bold text-white mr-1.5 uppercase font-mono text-[11px]">Coach:</span>
                  <span>{liveCorrectiveFeedback.actionableCue}</span>
                </div>
              </div>
            )}

            {/* Fatigue Warning Banner */}
            {fatigueNotice && (
              <div className="flex items-center gap-2.5 p-3 rounded-xl bg-red-950/90 border border-red-500/40 text-red-200 text-xs shadow-2xl backdrop-blur-md animate-bounce-short">
                <Flame className="w-4 h-4 text-red-400 flex-shrink-0 animate-pulse" />
                <div className="flex-1">
                  <span className="font-bold text-white mr-1.5 uppercase font-mono text-[11px]">Fatigue Alert:</span>
                  <span>{fatigueNotice}</span>
                </div>
              </div>
            )}

            <InjuryAlert
              activeWarning={activeWarning}
              onDismiss={() => setActiveWarning(null)}
            />
          </div>
        </div>

        {/* Right 1 Col: Score Gauge, Rep Counter & Live Posture Breakdown */}
        <div className="space-y-4">
          {/* FitScore Circular Gauge */}
          <div className="p-[1px] rounded-2xl bg-gradient-to-b from-white/[0.12] to-white/[0.02] shadow-xl shadow-black/40">
            <div className="rounded-[calc(1rem-1px)] bg-[#0C111E] p-5 flex flex-col items-center justify-center text-center relative overflow-hidden">
              <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/10 to-transparent pointer-events-none" />
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-400 mb-2">
                Real-Time FitScore Index
              </h3>
              <ScoreGauge score={score} size={145} strokeWidth={12} />
              <p className="text-[11px] font-mono text-cyan-400 mt-2 font-medium">
                FitScore = 0.4(Posture) + 0.3(Alignment) + 0.2(ROM) + 0.1(Smoothness)
              </p>
            </div>
          </div>

          {/* 5-Phase Rep Counter */}
          <RepCounter
            reps={reps}
            targetReps={targetReps}
            phase={phase}
            fatigueStatus={fatigueStatus}
          />

          {/* Itemized Posture Scoring Breakdown (Live Rep Card) */}
          <div className="p-[1px] rounded-2xl bg-gradient-to-b from-white/[0.12] to-white/[0.02] shadow-xl shadow-black/40">
            <div className="rounded-[calc(1rem-1px)] bg-[#0C111E] p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                <span className="text-[11px] font-mono font-bold uppercase text-slate-300">
                  Itemized Posture Scores
                </span>
                <span className="text-[10px] font-mono text-cyan-400">Live Breakdown</span>
              </div>

              <div className="space-y-2 text-xs">
                {/* Knee / Joint Alignment */}
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Knee Alignment:</span>
                  <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 rounded-full"
                        style={{ width: `${liveBreakdown.knee}%` }}
                      />
                    </div>
                    <span className="font-mono font-bold text-white w-8 text-right">
                      {liveBreakdown.knee}%
                    </span>
                  </div>
                </div>

                {/* Back / Spine Posture */}
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Back Posture:</span>
                  <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 rounded-full"
                        style={{ width: `${liveBreakdown.back}%` }}
                      />
                    </div>
                    <span className="font-mono font-bold text-white w-8 text-right">
                      {liveBreakdown.back}%
                    </span>
                  </div>
                </div>

                {/* Arm / Upper Position */}
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Arm / Upper Position:</span>
                  <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-blue-400 rounded-full"
                        style={{ width: `${liveBreakdown.arm}%` }}
                      />
                    </div>
                    <span className="font-mono font-bold text-white w-8 text-right">
                      {liveBreakdown.arm}%
                    </span>
                  </div>
                </div>

                {/* Smoothness & Jerk */}
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Movement Smoothness:</span>
                  <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-purple-400 rounded-full"
                        style={{ width: `${liveBreakdown.smoothness}%` }}
                      />
                    </div>
                    <span className="font-mono font-bold text-white w-8 text-right">
                      {liveBreakdown.smoothness}%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Rep-by-Rep Precision Telemetry Table */}
      <div className="p-[1px] rounded-2xl bg-gradient-to-b from-white/[0.12] to-white/[0.02] shadow-xl shadow-black/40">
        <div className="rounded-[calc(1rem-1px)] bg-[#0C111E] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white tracking-tight">
                Rep-by-Rep Movement Quality Ledger
              </h3>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono">
              <span className="text-slate-400">
                Baseline:{" "}
                <strong className={baseline?.calibrated ? "text-emerald-400" : "text-slate-400"}>
                  {baseline?.calibrated ? "Personalized Active" : "Standard Model"}
                </strong>
              </span>
              <span className="text-slate-600">•</span>
              <span className="text-slate-400">
                Recorded: <strong className="text-white">{repsLog.length} Reps</strong>
              </span>
            </div>
          </div>

          {repsLog.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-500 font-mono flex flex-col items-center justify-center gap-2">
              <Activity className="w-5 h-5 text-slate-600 animate-pulse" />
              <span>Perform your first repetition on camera to begin real-time precision telemetry recording...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="text-[10px] uppercase font-semibold text-slate-500 border-b border-white/[0.08]">
                  <tr>
                    <th className="pb-2.5">Rep #</th>
                    <th className="pb-2.5">FitScore</th>
                    <th className="pb-2.5">Knee Align</th>
                    <th className="pb-2.5">Back Posture</th>
                    <th className="pb-2.5">Arm Position</th>
                    <th className="pb-2.5">Smoothness</th>
                    <th className="pb-2.5">ROM Depth</th>
                    <th className="pb-2.5">Actionable Coaching Advice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {repsLog.map((r, idx) => (
                    <tr key={`live-rep-row-${r.rep}-${idx}`} className="hover:bg-[#151C2C]/50 transition-colors">
                      <td className="py-3 font-mono font-bold text-white">Rep {r.rep}</td>
                      <td className="py-3 font-mono font-bold">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            r.score >= 90
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                              : r.score >= 80
                              ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/30"
                              : "bg-amber-500/10 text-amber-400 border border-amber-500/30"
                          }`}
                        >
                          {r.score}/100
                        </span>
                      </td>
                      <td className="py-3 font-mono text-cyan-300 font-medium">
                        {r.kneeAlignmentScore ?? 90}%
                      </td>
                      <td className="py-3 font-mono text-emerald-300 font-medium">
                        {r.backPostureScore ?? 85}%
                      </td>
                      <td className="py-3 font-mono text-blue-300 font-medium">
                        {r.armPositionScore ?? 95}%
                      </td>
                      <td className="py-3 font-mono text-purple-300 font-medium">
                        {r.smoothnessScore ?? 92}%
                      </td>
                      <td className="py-3 font-mono text-slate-300">{r.depthLabel}</td>
                      <td className="py-3">
                        <span className="text-[11px] text-emerald-300 flex items-center gap-1.5 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                          <span>{r.actionableCue || "Maintain current alignment and tempo."}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
