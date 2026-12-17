import React from "react"
import { Camera, Video, Zap, ArrowRight } from "lucide-react"
import LivePostureWidget from "./LivePostureWidget"

export default function HeroSection({ onAnalyzeImage, onAnalyzeVideo }) {
  return (
    <section className="relative overflow-hidden pt-8 pb-14 bg-gradient-to-b from-white via-slate-50/70 to-slate-100/50 border-b border-slate-200">
      {/* Decorative background glow */}
      <div className="absolute top-0 right-1/4 w-96 h-96 bg-teal-200/25 rounded-full blur-3xl pointer-events-none -z-10" />
      <div className="absolute top-20 left-10 w-72 h-72 bg-blue-200/20 rounded-full blur-3xl pointer-events-none -z-10" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid lg:grid-cols-12 gap-10 items-center">
          
          {/* Left Column: Heading & CTAs */}
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold tracking-wide uppercase">
              <Zap className="w-3.5 h-3.5 text-teal-600 fill-teal-600" />
              Next-Gen Computer Vision & Machine Learning
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-slate-900 leading-[1.12]">
              Understand Your <span className="text-transparent bg-clip-text bg-gradient-to-r from-teal-600 to-blue-600">Posture.</span><br />
              Improve Your <span className="text-teal-700">Health.</span>
            </h1>

            <p className="text-lg text-slate-600 max-w-2xl leading-relaxed">
              Clinical-grade posture analysis powered by MediaPipe Pose and Random Forest Machine Learning.
              Detect subtle musculoskeletal imbalances from photos and videos across <span className="font-semibold text-slate-800">standing, sitting, bending, and lifting</span> body positions.
            </p>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                onClick={onAnalyzeImage}
                className="flex items-center gap-2.5 px-6 py-3.5 bg-gradient-to-r from-teal-600 to-teal-700 hover:from-teal-700 hover:to-teal-800 text-white font-bold rounded-xl shadow-lg shadow-teal-600/25 hover:shadow-xl hover:shadow-teal-600/35 transition-all transform hover:-translate-y-0.5 cursor-pointer"
              >
                <Camera className="w-5 h-5" />
                <span>Analyze Image</span>
                <ArrowRight className="w-4 h-4 ml-1 opacity-80" />
              </button>

              <button
                onClick={onAnalyzeVideo}
                className="flex items-center gap-2.5 px-6 py-3.5 bg-white hover:bg-slate-50 text-slate-800 border-2 border-slate-300 hover:border-teal-600 font-bold rounded-xl shadow-sm hover:shadow-md transition-all transform hover:-translate-y-0.5 cursor-pointer"
              >
                <Video className="w-5 h-5 text-teal-600" />
                <span>Analyze Video</span>
              </button>
            </div>

            {/* Metric pill tags */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-slate-200">
              <div className="bg-white/80 p-2.5 rounded-xl border border-slate-200/80 shadow-xs">
                <p className="text-xs text-slate-500 font-medium">Pose Landmarks</p>
                <p className="text-lg font-extrabold text-slate-900">33 Points</p>
              </div>
              <div className="bg-white/80 p-2.5 rounded-xl border border-slate-200/80 shadow-xs">
                <p className="text-xs text-slate-500 font-medium">Categories</p>
                <p className="text-lg font-extrabold text-teal-700">7 Postures</p>
              </div>
              <div className="bg-white/80 p-2.5 rounded-xl border border-slate-200/80 shadow-xs">
                <p className="text-xs text-slate-500 font-medium">Scoring Engine</p>
                <p className="text-lg font-extrabold text-slate-900">0 - 100 RULA</p>
              </div>
              <div className="bg-white/80 p-2.5 rounded-xl border border-slate-200/80 shadow-xs">
                <p className="text-xs text-slate-500 font-medium">Output Reports</p>
                <p className="text-lg font-extrabold text-teal-700">Instant PDF</p>
              </div>
            </div>
          </div>

          {/* Right Column: Live Interactive Webcam Posture & Audio Coaching Card */}
          <div className="lg:col-span-5">
            <LivePostureWidget />
          </div>

        </div>
      </div>
    </section>
  )
}
