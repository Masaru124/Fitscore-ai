"use client";

import React from "react";
import { ExercisePhase } from "@/lib/kinematics";
import { CheckCircle2, Flame, ShieldAlert, Sparkles } from "lucide-react";

export type RepCounterPhase =
  | ExercisePhase
  | "ECCENTRIC"
  | "CONCENTRIC"
  | "PEAK_HOLD"
  | "IDLE";

interface RepCounterProps {
  reps: number;
  targetReps?: number;
  phase: RepCounterPhase;
  tempoSeconds?: number;
  fatigueStatus?: "fresh" | "moderate" | "fatigued";
}

export const RepCounter: React.FC<RepCounterProps> = ({
  reps,
  targetReps = 12,
  phase,
  tempoSeconds = 0,
  fatigueStatus = "fresh",
}) => {
  // Normalize legacy phase names to standard 5-phase naming
  let normalizedPhase: ExercisePhase = "STARTING_POSITION";
  if (phase === "STARTING_POSITION" || phase === "IDLE") {
    normalizedPhase = "STARTING_POSITION";
  } else if (phase === "DOWNWARD_MOVEMENT" || phase === "ECCENTRIC") {
    normalizedPhase = "DOWNWARD_MOVEMENT";
  } else if (phase === "LOWEST_POINT" || phase === "PEAK_HOLD") {
    normalizedPhase = "LOWEST_POINT";
  } else if (phase === "UPWARD_MOVEMENT" || phase === "CONCENTRIC") {
    normalizedPhase = "UPWARD_MOVEMENT";
  } else if (phase === "COMPLETED_REPETITION") {
    normalizedPhase = "COMPLETED_REPETITION";
  }

  const phaseConfig = {
    STARTING_POSITION: {
      step: 1,
      title: "1. STARTING POSITION",
      subtitle: "Lockout & Core Braced",
      badgeColor: "text-slate-300 bg-slate-800/80 border-slate-700",
      dotColor: "bg-slate-400",
    },
    DOWNWARD_MOVEMENT: {
      step: 2,
      title: "2. DOWNWARD DESCENT",
      subtitle: "Controlled Eccentric",
      badgeColor: "text-cyan-400 bg-cyan-500/15 border-cyan-500/30",
      dotColor: "bg-cyan-400",
    },
    LOWEST_POINT: {
      step: 3,
      title: "3. LOWEST POINT",
      subtitle: "Target Depth Achieved",
      badgeColor: "text-emerald-400 bg-emerald-500/20 border-emerald-500/40",
      dotColor: "bg-emerald-400",
    },
    UPWARD_MOVEMENT: {
      step: 4,
      title: "4. UPWARD ASCENT",
      subtitle: "Concentric Drive",
      badgeColor: "text-blue-400 bg-blue-500/15 border-blue-500/30",
      dotColor: "bg-blue-400",
    },
    COMPLETED_REPETITION: {
      step: 5,
      title: "5. REP COMPLETED",
      subtitle: "Full Lockout Locked",
      badgeColor: "text-emerald-300 bg-emerald-500/30 border-emerald-400 font-bold",
      dotColor: "bg-emerald-300",
    },
  }[normalizedPhase];

  const currentStep = phaseConfig.step;

  return (
    <div className="flex flex-col items-center justify-center p-4 bg-[#141923] border border-[#232D42] rounded-2xl relative overflow-hidden">
      {/* Top Header */}
      <div className="flex items-center justify-between w-full mb-1">
        <span className="text-[10px] font-bold tracking-widest text-slate-400 uppercase font-mono">
          Reps Completed
        </span>

        {/* Fatigue Status Pill */}
        {fatigueStatus === "fatigued" ? (
          <span className="inline-flex items-center gap-1 text-[9px] font-mono px-2 py-0.5 rounded-full bg-red-500/20 border border-red-500/40 text-red-300 font-bold uppercase animate-pulse">
            <Flame className="w-3 h-3 text-red-400" /> Fatigue Detected
          </span>
        ) : fatigueStatus === "moderate" ? (
          <span className="inline-flex items-center gap-1 text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold uppercase">
            <Sparkles className="w-3 h-3 text-amber-400" /> Moderate Strain
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-semibold uppercase">
            <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Optimal Energy
          </span>
        )}
      </div>

      {/* Main Count Display */}
      <div className="flex items-baseline gap-1 my-1">
        <span className="text-5xl font-black text-white font-mono tracking-tight transition-transform transform scale-100 hover:scale-105">
          {reps}
        </span>
        <span className="text-lg text-slate-500 font-bold font-mono">
          /{targetReps}
        </span>
      </div>

      {/* 5-Step Movement Phase Indicator Bar */}
      <div className="w-full my-2.5 px-1">
        <div className="flex items-center justify-between gap-1">
          {[1, 2, 3, 4, 5].map((s) => {
            const isActive = s === currentStep;
            const isPast = s < currentStep;
            return (
              <div
                key={`phase-step-${s}`}
                className={`h-1.5 flex-1 rounded-full transition-all duration-200 ${
                  isActive
                    ? "bg-cyan-400 shadow-md shadow-cyan-400/50"
                    : isPast
                    ? "bg-emerald-500/70"
                    : "bg-white/10"
                }`}
                title={`Phase Step ${s}`}
              />
            );
          })}
        </div>
        <div className="flex justify-between text-[8px] font-mono text-slate-500 mt-1 uppercase">
          <span>Start</span>
          <span>Down</span>
          <span>Lowest</span>
          <span>Up</span>
          <span>Rep</span>
        </div>
      </div>

      {/* Current Phase Badge */}
      <div
        className={`w-full text-center py-1.5 px-3 rounded-xl border text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${phaseConfig.badgeColor}`}
      >
        <span className={`w-2 h-2 rounded-full ${phaseConfig.dotColor} animate-pulse`} />
        <span>{phaseConfig.title}</span>
      </div>

      {tempoSeconds > 0 && (
        <span className="text-[10px] font-mono text-slate-400 mt-2">
          Rep Tempo: <strong className="text-cyan-400">{tempoSeconds.toFixed(1)}s</strong>
        </span>
      )}
    </div>
  );
};
