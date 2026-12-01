import React from 'react';
import { BODY_MAP } from '../data/solarSystem';
import {
  conjugateQuat,
  getBodyStateRelativeToParent,
  rotateVecByQuat,
  v3Cross,
  v3Dot,
  v3Len,
  v3Norm,
  v3Scale,
  v3Sub,
} from '../engine/math3d';
import { getBodyAngularVelocity } from '../engine/simulation';
import { SasMode, Vec3, VesselState } from '../types/physics';

interface NavballProps {
  vessel: VesselState;
  simTime: number;
  targetBodyId: string | null;
  onSetSasMode: (mode: SasMode) => void;
}

const SAS_BUTTONS: { mode: SasMode; label: string; color: string }[] = [
  { mode: 'HOLD', label: 'HOLD', color: 'text-sky-300' },
  { mode: 'PROGRADE', label: 'PRO', color: 'text-lime-400' },
  { mode: 'RETROGRADE', label: 'RET', color: 'text-amber-400' },
  { mode: 'RADIAL_OUT', label: 'RAD+', color: 'text-cyan-300' },
  { mode: 'RADIAL_IN', label: 'RAD-', color: 'text-cyan-300' },
  { mode: 'NORMAL', label: 'NRM+', color: 'text-fuchsia-400' },
  { mode: 'SURFACE_UP', label: 'UP', color: 'text-emerald-300' },
  { mode: 'TARGET', label: 'TGT', color: 'text-pink-400' },
];

export const Navball: React.FC<NavballProps> = ({
  vessel,
  simTime,
  targetBodyId,
  onSetSasMode,
}) => {
  const body = BODY_MAP[vessel.soiBodyId];
  const up = v3Norm(vessel.position);
  const northPole: Vec3 = { x: 0, y: 1, z: 0 };
  let east = v3Cross(northPole, up);
  if (v3Len(east) < 1e-5) east = { x: 1, y: 0, z: 0 };
  east = v3Norm(east);
  const north = v3Norm(v3Cross(up, east));

  // Rocket nose (+Y local) in world frame
  const nose = rotateVecByQuat({ x: 0, y: 1, z: 0 }, vessel.quaternion);
  const rocketRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, vessel.quaternion);

  // Pitch (-90..+90) and Heading (0..360)
  const pitchRad = Math.asin(Math.max(-1, Math.min(1, v3Dot(nose, up))));
  const pitchDeg = (pitchRad * 180) / Math.PI;
  const headingRad = Math.atan2(v3Dot(nose, east), v3Dot(nose, north));
  const headingDeg = ((headingRad * 180) / Math.PI + 360) % 360;

  // Roll angle around nose
  const refRight = v3Cross(nose, up);
  let rollDeg = 0;
  if (v3Len(refRight) > 1e-3) {
    const rN = v3Norm(refRight);
    const rUp = v3Norm(v3Cross(rN, nose));
    rollDeg =
      (Math.atan2(v3Dot(rocketRight, rUp), v3Dot(rocketRight, rN)) * 180) /
      Math.PI;
  }

  // Project any world direction vector onto the Navball 2D disc (relative to current rocket nose!)
  const invQ = conjugateQuat(vessel.quaternion);
  const projectMarker = (worldDir: Vec3): { x: number; y: number; visible: boolean } => {
    const local = rotateVecByQuat(v3Norm(worldDir), invQ);
    // local.y = along nose (+1 front, -1 behind)
    // local.x = right, local.z = back/dorsal
    const front = local.y;
    const x = Math.max(-52, Math.min(52, local.x * 54));
    const y = Math.max(-52, Math.min(52, local.z * 54));
    return { x: 64 + x, y: 64 + y, visible: front > -0.15 };
  };

  const omega = getBodyAngularVelocity(body);
  const vGround = v3Cross(omega, vessel.position);
  const vUse =
    vessel.altitudeASL < body.atmosphereHeight * 0.7
      ? v3Sub(vessel.velocity, vGround)
      : vessel.velocity;
  const speed = v3Len(vUse);

  const progradePt = speed > 1 ? projectMarker(vUse) : null;
  const retroPt = speed > 1 ? projectMarker(v3Scale(vUse, -1)) : null;

  const hVec = v3Cross(vessel.position, vessel.velocity);
  const normalPt = v3Len(hVec) > 1 ? projectMarker(hVec) : null;

  let targetPt: { x: number; y: number; visible: boolean } | null = null;
  if (targetBodyId && BODY_MAP[targetBodyId]?.parentId === vessel.soiBodyId) {
    const tState = getBodyStateRelativeToParent(BODY_MAP[targetBodyId], simTime);
    targetPt = projectMarker(v3Sub(tState.pos, vessel.position));
  }

  // Horizon offset inside 128x128 circle: pitchDeg * 0.85 px
  const horizonShift = Math.max(-54, Math.min(54, pitchDeg * 0.85));

  return (
    <div className="hud-panel rounded-2xl p-3 flex items-center gap-3">
      {/* Navball Sphere SVG */}
      <div className="relative flex flex-col items-center">
        <svg width="128" height="128" viewBox="0 0 128 128" className="drop-shadow-lg">
          <defs>
            <clipPath id="navClip">
              <circle cx="64" cy="64" r="56" />
            </clipPath>
            <radialGradient id="ballShade" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
              <stop offset="65%" stopColor="rgba(0,0,0,0)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.55)" />
            </radialGradient>
          </defs>

          {/* Outer Bezel */}
          <circle cx="64" cy="64" r="60" fill="#0f172a" stroke="#334155" strokeWidth="2" />

          {/* Rotating Artificial Horizon */}
          <g clipPath="url(#navClip)">
            <g transform={`rotate(${-rollDeg.toFixed(1)}, 64, 64) translate(0, ${horizonShift.toFixed(1)})`}>
              {/* Sky hemisphere */}
              <rect x="-40" y="-120" width="208" height="184" fill="#0284c7" />
              {/* Ground hemisphere */}
              <rect x="-40" y="64" width="208" height="184" fill="#7c4a1a" />
              {/* Horizon line */}
              <line x1="-40" y1="64" x2="168" y2="64" stroke="#f8fafc" strokeWidth="2" />
              {/* Pitch Ladder */}
              {[-60, -30, 30, 60].map((deg) => {
                const y = 64 - deg * 0.85;
                return (
                  <g key={deg}>
                    <line
                      x1="44"
                      y1={y}
                      x2="84"
                      y2={y}
                      stroke="rgba(255,255,255,0.6)"
                      strokeWidth="1"
                      strokeDasharray={deg < 0 ? '3 2' : undefined}
                    />
                    <text
                      x="64"
                      y={y - 2}
                      textAnchor="middle"
                      fontSize="7"
                      fill="rgba(255,255,255,0.8)"
                    >
                      {deg}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Sphere 3D lighting overlay */}
            <circle cx="64" cy="64" r="56" fill="url(#ballShade)" />

            {/* Prograde Marker */}
            {progradePt?.visible && (
              <g transform={`translate(${progradePt.x}, ${progradePt.y})`}>
                <circle cx="0" cy="0" r="5" fill="none" stroke="#a3e635" strokeWidth="1.8" />
                <line x1="-9" y1="0" x2="-5" y2="0" stroke="#a3e635" strokeWidth="1.8" />
                <line x1="5" y1="0" x2="9" y2="0" stroke="#a3e635" strokeWidth="1.8" />
                <line x1="0" y1="-5" x2="0" y2="-9" stroke="#a3e635" strokeWidth="1.8" />
              </g>
            )}

            {/* Retrograde Marker */}
            {retroPt?.visible && (
              <g transform={`translate(${retroPt.x}, ${retroPt.y})`}>
                <circle cx="0" cy="0" r="5" fill="none" stroke="#fbbf24" strokeWidth="1.8" />
                <line x1="-4" y1="-4" x2="4" y2="4" stroke="#fbbf24" strokeWidth="1.5" />
                <line x1="4" y1="-4" x2="-4" y2="4" stroke="#fbbf24" strokeWidth="1.5" />
              </g>
            )}

            {/* Normal Marker */}
            {normalPt?.visible && (
              <polygon
                points="0,-6 5,4 -5,4"
                transform={`translate(${normalPt.x}, ${normalPt.y})`}
                fill="none"
                stroke="#e879f9"
                strokeWidth="1.6"
              />
            )}

            {/* Target Marker */}
            {targetPt?.visible && (
              <polygon
                points="0,-6 6,0 0,6 -6,0"
                transform={`translate(${targetPt.x}, ${targetPt.y})`}
                fill="none"
                stroke="#f472b6"
                strokeWidth="1.8"
              />
            )}
          </g>

          {/* Center Aircraft Level Reticle */}
          <path
            d="M 44 64 L 56 64 L 64 70 L 72 64 L 84 64"
            fill="none"
            stroke="#fbbf24"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="64" cy="64" r="2.2" fill="#fbbf24" />
        </svg>

        {/* Heading & Pitch Digital Readout */}
        <div className="flex gap-2 mt-1 text-[10px] mono text-slate-300">
          <span>HDG {headingDeg.toFixed(0).padStart(3, '0')}°</span>
          <span className="text-sky-400">PIT {pitchDeg.toFixed(0)}°</span>
        </div>
      </div>

      {/* SAS Autopilot Mode Buttons */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            SAS [T]
          </span>
          <button
            onClick={() =>
              onSetSasMode(vessel.sasMode === 'OFF' ? 'HOLD' : 'OFF')
            }
            className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
              vessel.sasMode !== 'OFF'
                ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/50'
                : 'bg-slate-800 text-slate-400 border border-slate-700'
            }`}
          >
            {vessel.sasMode === 'OFF' ? 'OFF' : 'ON'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 w-28">
          {SAS_BUTTONS.map((btn) => {
            const active = vessel.sasMode === btn.mode;
            const disabled = btn.mode === 'TARGET' && !targetBodyId;
            return (
              <button
                key={btn.mode}
                disabled={disabled}
                onClick={() =>
                  onSetSasMode(active ? 'OFF' : btn.mode)
                }
                className={`px-1.5 py-1 rounded text-[10px] font-bold mono transition border ${
                  active
                    ? 'bg-sky-500/25 border-sky-400 text-white shadow-[0_0_8px_rgba(56,189,248,0.4)]'
                    : disabled
                      ? 'bg-slate-900/50 border-slate-800 text-slate-600 cursor-not-allowed'
                      : `bg-slate-900/80 border-slate-700/70 hover:border-slate-500 ${btn.color}`
                }`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
