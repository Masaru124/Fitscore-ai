"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import {
  ArrowRight,
  Dumbbell,
  ShieldAlert,
  CheckCircle,
  Camera,
  Loader2,
  TrendingUp,
  Activity,
  Calendar,
  Sparkles,
} from "lucide-react";

interface SessionItem {
  id: string;
  dayLabel: string;
  exercise: string;
  date: string;
  timestamp: number;
  duration: string;
  reps: number;
  avgScore: number;
  riskCount: number; // Bad reps
  fatigueLevel: "fresh" | "moderate" | "fatigued";
  scoreDelta?: number;
}

export const RecentSessions: React.FC = () => {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"progress" | "telemetry">("progress");

  useEffect(() => {
    const fetchRecent = async () => {
      setIsLoading(true);
      const sessionMap = new Map<string, any>();

      // 1. Fetch from backend SQLite DB
      try {
        const res = await fetch("http://localhost:8000/api/v1/sessions/");
        if (res.ok) {
          const dbList = await res.json();
          if (Array.isArray(dbList)) {
            for (const item of dbList) {
              const createdAt = item.created_at ? new Date(item.created_at) : new Date();
              const dateStr = formatRelativeDate(createdAt);

              const durSec = item.duration_seconds || (item.total_reps * 3);
              const m = Math.floor(durSec / 60);
              const s = durSec % 60;
              const durLabel = m > 0 ? `${m}m ${s}s` : `${s}s`;

              sessionMap.set(String(item.id), {
                id: String(item.id),
                exercise: item.exercise_name || "Workout Session",
                date: dateStr,
                timestamp: createdAt.getTime(),
                duration: durLabel,
                reps: item.total_reps || 0,
                avgScore: Math.round(item.overall_fitscore || 90),
                riskCount: item.injury_risk_count || 0,
                fatigueLevel: (item.total_reps || 0) >= 15 ? "fatigued" : (item.total_reps || 0) >= 9 ? "moderate" : "fresh",
              });
            }
          }
        }
      } catch (err) {
        console.warn("Backend recent sessions fetch note:", err);
      }

      // 2. Fetch from localStorage saved sessions
      if (typeof window !== "undefined") {
        try {
          const rawSaved = localStorage.getItem("fitscore_saved_sessions");
          if (rawSaved) {
            const list = JSON.parse(rawSaved);
            if (Array.isArray(list)) {
              for (const item of list) {
                const key = item.dbId ? String(item.dbId) : (item.id || `local_${Date.now()}`);
                if (!sessionMap.has(key)) {
                  const createdAt = item.timestamp ? new Date(item.timestamp) : new Date();
                  const dateStr = formatRelativeDate(createdAt);
                  const repsCount = Array.isArray(item.reps) ? item.reps.length : (item.totalReps || 0);
                  const riskCnt = Array.isArray(item.reps)
                    ? item.reps.filter((r: any) => r.status === "warning").length
                    : 0;

                  sessionMap.set(key, {
                    id: item.id || key,
                    exercise: item.exercise || "Workout Session",
                    date: dateStr,
                    timestamp: createdAt.getTime(),
                    duration: item.duration || "2m 10s",
                    reps: repsCount,
                    avgScore: item.overallScore || 90,
                    riskCount: riskCnt,
                    fatigueLevel: item.fatigueStatus || (repsCount >= 15 ? "fatigued" : repsCount >= 9 ? "moderate" : "fresh"),
                  });
                }
              }
            }
          }
        } catch (e) {
          console.warn("LocalStorage recent sessions parse note:", e);
        }
      }

      // Sort chronologically ascending to compute Day 1, Day 2, Day 3 and deltas
      const chronological = Array.from(sessionMap.values()).sort((a, b) => a.timestamp - b.timestamp);

      const computed: SessionItem[] = chronological.map((s, idx) => {
        const prev = idx > 0 ? chronological[idx - 1] : null;
        const delta = prev ? s.avgScore - prev.avgScore : undefined;
        return {
          ...s,
          dayLabel: `Day ${idx + 1}`,
          scoreDelta: delta,
        };
      });

      // Display most recent first in UI
      setSessions(computed.reverse());
      setIsLoading(false);
    };

    fetchRecent();
  }, []);

  function formatRelativeDate(d: Date): string {
    const now = new Date();
    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    const yesterday = new Date();
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      d.getDate() === yesterday.getDate() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getFullYear() === yesterday.getFullYear();

    const timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    if (isToday) return `Today, ${timeStr}`;
    if (isYesterday) return `Yesterday, ${timeStr}`;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  // Demonstration progression rows if the user has fewer than 2 real sessions recorded yet
  const sampleProgression = [
    { day: "Day 3", exercise: "Barbell Squat", reps: 20, avgScore: 89, badReps: 2, delta: "+8 pts", status: "High Precision" },
    { day: "Day 2", exercise: "Barbell Squat", reps: 20, avgScore: 81, badReps: 5, delta: "+9 pts", status: "Form Calibrating" },
    { day: "Day 1", exercise: "Barbell Squat", reps: 20, avgScore: 72, badReps: 8, delta: "Baseline", status: "Initial Calibration" },
  ];

  return (
    <Card hoverEffect className="w-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 pb-3 border-b border-[#232D42]">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-white">Progress Dashboard &amp; Biomechanics Log</h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 font-semibold">
              ENHANCEMENT 7 ACTIVE
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Form quality improvement tracking, bad rep reduction, and Day-by-Day progression
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Tab Selector */}
          <div className="flex rounded-lg bg-[#070A12] p-1 border border-white/10 text-xs">
            <button
              onClick={() => setActiveTab("progress")}
              className={`px-3 py-1 rounded-md font-mono text-[11px] font-medium transition-all ${
                activeTab === "progress"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Day-by-Day Progress
            </button>
            <button
              onClick={() => setActiveTab("telemetry")}
              className={`px-3 py-1 rounded-md font-mono text-[11px] font-medium transition-all ${
                activeTab === "telemetry"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Session History
            </button>
          </div>

          <Link
            href="/history"
            className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 flex items-center gap-1 transition-colors pl-2"
          >
            All <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
      </div>

      {isLoading ? (
        <div className="py-12 text-center text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          <span className="text-xs font-mono">Loading authentic session progression...</span>
        </div>
      ) : sessions.length === 0 ? (
        <div className="py-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400 mx-auto">
            <Dumbbell className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <p className="text-sm font-semibold text-white">No workout sessions recorded yet</p>
            <p className="text-xs text-slate-400">
              Start your first camera session to track your Day-by-Day posture score improvement and watch bad reps decline.
            </p>
          </div>

          {/* Enhancement 7 Preview Benchmark */}
          <div className="mt-4 pt-4 border-t border-[#232D42]/60 text-left max-w-xl mx-auto">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" /> Progression Dashboard Benchmark Preview:
            </div>
            <div className="overflow-x-auto rounded-xl border border-white/5 bg-[#070A12]">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="text-[10px] uppercase font-semibold text-slate-500 border-b border-[#232D42] bg-[#0C111E]">
                  <tr>
                    <th className="py-2 px-3">Session</th>
                    <th className="py-2">Reps</th>
                    <th className="py-2">Avg Score</th>
                    <th className="py-2">Bad Reps</th>
                    <th className="py-2">Improvement Trajectory</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#232D42]/40 font-mono">
                  {sampleProgression.map((s) => (
                    <tr key={s.day} className="hover:bg-white/[0.02]">
                      <td className="py-2 px-3 font-bold text-white">{s.day}</td>
                      <td className="py-2">{s.reps}</td>
                      <td className="py-2 text-cyan-400 font-bold">{s.avgScore} / 100</td>
                      <td className="py-2 text-amber-400">{s.badReps}</td>
                      <td className="py-2 text-emerald-400 font-semibold">{s.delta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="pt-2">
            <Link
              href="/workout"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-all shadow-lg shadow-cyan-500/20"
            >
              <Camera className="w-4 h-4" /> Start Day 1 Workout
            </Link>
          </div>
        </div>
      ) : activeTab === "progress" ? (
        /* Day-by-Day Progress Dashboard Table (Enhancement 7) */
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="border-b border-[#232D42] text-[11px] uppercase tracking-wider text-slate-400 font-semibold bg-[#0A0D17]">
              <tr>
                <th className="py-2.5 pl-3">Session</th>
                <th className="py-2.5">Exercise</th>
                <th className="py-2.5">Reps</th>
                <th className="py-2.5">Avg Score</th>
                <th className="py-2.5">Bad Reps</th>
                <th className="py-2.5">Fatigue Level</th>
                <th className="py-2.5">Improvement Delta</th>
                <th className="py-2.5 text-right pr-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D42]/60 font-mono">
              {sessions.map((s) => (
                <tr key={`prog-${s.id}`} className="hover:bg-[#1A2234]/50 transition-colors">
                  <td className="py-3 pl-3 font-bold text-white flex items-center gap-2 font-mono">
                    <span className="w-6 h-6 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 flex items-center justify-center text-[10px] font-bold">
                      {s.dayLabel}
                    </span>
                    <span className="text-slate-400 text-[11px] font-normal">{s.date}</span>
                  </td>
                  <td className="py-3 font-sans font-medium text-slate-200">{s.exercise}</td>
                  <td className="py-3 font-bold text-white">{s.reps}</td>
                  <td className="py-3">
                    <Badge
                      variant={
                        s.avgScore >= 85
                          ? "success"
                          : s.avgScore >= 70
                          ? "warning"
                          : "danger"
                      }
                      size="sm"
                    >
                      {s.avgScore} / 100
                    </Badge>
                  </td>
                  <td className="py-3">
                    {s.riskCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-amber-400 font-bold text-xs">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {s.riskCount} bad rep{s.riskCount > 1 ? "s" : ""}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold text-xs">
                        <CheckCircle className="w-3.5 h-3.5" /> 0 (Clean)
                      </span>
                    )}
                  </td>
                  <td className="py-3">
                    <span
                      className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded ${
                        s.fatigueLevel === "fresh"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/20"
                          : s.fatigueLevel === "moderate"
                          ? "bg-amber-500/15 text-amber-300 border border-amber-500/20"
                          : "bg-red-500/15 text-red-300 border border-red-500/20"
                      }`}
                    >
                      {s.fatigueLevel}
                    </span>
                  </td>
                  <td className="py-3">
                    {s.scoreDelta !== undefined ? (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold ${
                          s.scoreDelta > 0
                            ? "text-emerald-400"
                            : s.scoreDelta === 0
                            ? "text-slate-400"
                            : "text-amber-400"
                        }`}
                      >
                        {s.scoreDelta > 0 && <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />}
                        {s.scoreDelta > 0 ? `+${s.scoreDelta} pts` : `${s.scoreDelta} pts`}
                      </span>
                    ) : (
                      <span className="text-slate-500 text-[11px]">Baseline Form</span>
                    )}
                  </td>
                  <td className="py-3 text-right pr-3 font-sans">
                    <Link
                      href={`/session/${s.id}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                    >
                      Inspect <ArrowRight className="w-3 h-3" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Detailed Telemetry History View */
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="border-b border-[#232D42] text-[11px] uppercase tracking-wider text-slate-400 font-semibold bg-[#0A0D17]">
              <tr>
                <th className="pb-3 pl-3">Exercise</th>
                <th className="pb-3">Date</th>
                <th className="pb-3">Volume &amp; Duration</th>
                <th className="pb-3">Overall FitScore</th>
                <th className="pb-3">Safety Status</th>
                <th className="pb-3 text-right pr-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D42]/60">
              {sessions.map((s) => (
                <tr key={s.id} className="hover:bg-[#1A2234]/50 transition-colors">
                  <td className="py-3 pl-3 font-medium text-white flex items-center gap-2">
                    <div className="w-6 h-6 rounded bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
                      <Dumbbell className="w-3.5 h-3.5" />
                    </div>
                    <span>{s.exercise}</span>
                  </td>
                  <td className="py-3 text-slate-400">{s.date}</td>
                  <td className="py-3 font-mono font-medium">
                    {s.reps} reps <span className="text-slate-500 text-[10px]">({s.duration})</span>
                  </td>
                  <td className="py-3">
                    <Badge
                      variant={
                        s.avgScore >= 85
                          ? "success"
                          : s.avgScore >= 70
                          ? "warning"
                          : "danger"
                      }
                      size="sm"
                    >
                      {s.avgScore} / 100
                    </Badge>
                  </td>
                  <td className="py-3">
                    {s.riskCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-amber-400 font-medium text-[11px]">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                        {s.riskCount} Risk Warning{s.riskCount > 1 ? "s" : ""}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-400 font-medium text-[11px]">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                        Zero Flaws
                      </span>
                    )}
                  </td>
                  <td className="py-3 text-right pr-3">
                    <Link
                      href={`/session/${s.id}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                    >
                      Details <ArrowRight className="w-3 h-3" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};
