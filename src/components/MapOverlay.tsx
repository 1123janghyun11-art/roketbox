import React from 'react';
import { Crosshair, Eye, Globe2, X } from 'lucide-react';
import { BODY_MAP, VISIBLE_SOLAR_SYSTEM } from '../data/solarSystem';
import {
  formatDistance,
  formatTime,
  getBodyHeliocentricState,
  v3Add,
  v3Len,
  v3Sub,
} from '../engine/math3d';
import { Lang, TEXT } from '../i18n/strings';
import { OrbitalElements, VesselState } from '../types/physics';

interface MapOverlayProps {
  lang: Lang;
  vessel: VesselState;
  elements: OrbitalElements | null;
  simTime: number;
  focusBodyId: string;
  targetBodyId: string | null;
  onFocusBody: (id: string) => void;
  onSelectTarget: (id: string | null) => void;
  onStartDestinationMission: (id: string) => void;
  onCloseMap: () => void;
}

export const MapOverlay: React.FC<MapOverlayProps> = ({
  lang,
  vessel,
  elements,
  simTime,
  focusBodyId,
  targetBodyId,
  onFocusBody,
  onSelectTarget,
  onStartDestinationMission,
  onCloseMap,
}) => {
  const t = TEXT[lang];
  const soiBody = BODY_MAP[vessel.soiBodyId];
  const soiHelio = getBodyHeliocentricState(vessel.soiBodyId, simTime);
  const vesselHelioPos = v3Add(soiHelio.pos, vessel.position);

  let targetDistance: number | null = null;
  if (targetBodyId && BODY_MAP[targetBodyId]) {
    const tHelio = getBodyHeliocentricState(targetBodyId, simTime);
    targetDistance = v3Len(v3Sub(tHelio.pos, vesselHelioPos)) - BODY_MAP[targetBodyId].radius;
  }

  return (
    <div className="pointer-events-none fixed inset-x-3 top-16 bottom-44 flex justify-between items-start z-10">
      {/* Left: Solar System Directory */}
      <div className="pointer-events-auto hud-panel rounded-2xl w-64 max-h-full flex flex-col overflow-hidden">
        <div className="px-3 py-2.5 border-b border-slate-700/60 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold text-sky-300">
            <Globe2 className="w-4 h-4" />
            {lang === 'ko' ? '태양계 천체 목록' : 'Solar System'}
          </span>
          <button
            onClick={onCloseMap}
            className="p-1 rounded hover:bg-slate-800 text-slate-400"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <p className="px-3 pt-2 text-[10px] leading-snug text-slate-400">
          {lang === 'ko'
            ? '천체 이름을 더블 클릭하면 AI 목적지 비행을 시작합니다.'
            : 'Double-click a body to start an AI destination flight.'}
        </p>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {VISIBLE_SOLAR_SYSTEM.map((b) => {
            const isFocused = focusBodyId === b.id;
            const isTarget = targetBodyId === b.id;
            const isMoon = b.type === 'moon';
            return (
              <div
                key={b.id}
                className={`flex items-center justify-between px-2 py-1.5 rounded-lg border text-xs transition ${
                  isFocused
                    ? 'bg-sky-500/20 border-sky-400/60'
                    : 'bg-slate-900/60 border-slate-800/80 hover:border-slate-700'
                } ${isMoon ? 'ml-4' : ''}`}
              >
                <button
                  onClick={() => onFocusBody(b.id)}
                  onDoubleClick={() => {
                    if (b.id === 'sun') return;
                    onFocusBody(b.id);
                    onSelectTarget(b.id);
                    onStartDestinationMission(b.id);
                  }}
                  title={
                    b.id === 'sun'
                      ? (lang === 'ko' ? '태양은 착륙 목적지로 선택할 수 없습니다' : 'The Sun is not a landable destination')
                      : (lang === 'ko'
                        ? '더블 클릭하여 이 천체로 AI 비행·착륙 시작'
                        : 'Double-click to start an AI flight and landing mission')
                  }
                  className="flex items-center gap-2 text-left flex-1 min-w-0"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: b.orbitColor }}
                  />
                  <span className="truncate font-medium text-slate-200">
                    {lang === 'ko' ? b.nameKo : b.name}
                  </span>
                </button>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => onFocusBody(b.id)}
                    title={t.focus}
                    className={`p-1 rounded ${
                      isFocused ? 'text-sky-300' : 'text-slate-500 hover:text-slate-200'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  {b.id !== 'sun' && (
                    <button
                      onClick={() => onSelectTarget(isTarget ? null : b.id)}
                      title={`${t.target}: ${lang === 'ko' ? b.nameKo : b.name}`}
                      aria-label={`${t.target}: ${lang === 'ko' ? b.nameKo : b.name}`}
                      className={`flex items-center gap-0.5 p-1 rounded ${
                        isTarget
                          ? 'bg-emerald-500/25 text-emerald-300'
                          : 'text-slate-500 hover:text-emerald-300'
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span className="text-[9px] font-semibold">
                        {lang === 'ko' ? '목표' : 'Target'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 w-[min(420px,calc(100vw-2rem))] hud-panel rounded-2xl p-3">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] uppercase tracking-widest text-slate-400">
            {lang === 'ko' ? '실시간 태양계 지도' : 'LIVE SYSTEM MAP'}
          </span>
          <span className="text-[10px] text-sky-300 mono">
            {lang === 'ko' ? '실시간 위치' : 'LIVE POSITIONS'}
          </span>
        </div>
        <svg
          viewBox="0 0 420 150"
          className="w-full h-auto"
          role="img"
          aria-label={lang === 'ko' ? '지구, 달, 화성과 로켓의 실시간 위치 및 목적지 경로' : 'Live positions of Earth, Moon, Mars, the rocket and destination route'}
        >
          <ellipse cx="210" cy="76" rx="33" ry="25" fill="none" stroke="#38bdf8" strokeOpacity=".25" />
          <ellipse cx="210" cy="76" rx="96" ry="73" fill="none" stroke="#fb923c" strokeOpacity=".25" />
          <circle cx="210" cy="76" r="4" fill="#fde68a" />
          {(['earth', 'moon', 'mars'] as const).map((id) => {
            const body = BODY_MAP[id];
            const state = getBodyHeliocentricState(id, simTime);
            const isTarget = targetBodyId === id;
            const x = 210 + (state.pos.x / BODY_MAP.mars.semiMajorAxis) * 96;
            const y = 76 + (state.pos.z / BODY_MAP.mars.semiMajorAxis) * 73;
            const isMoon = id === 'moon';
            const displayX = isMoon ? x + 14 : x;
            const displayY = isMoon ? y - 11 : y;
            return (
              <g key={id}>
                {isTarget && (
                  <>
                    <circle
                      cx={displayX}
                      cy={displayY}
                      r={isMoon ? 8 : 9}
                      fill="#34d399"
                      fillOpacity=".15"
                      stroke="#34d399"
                      strokeWidth="1.5"
                    />
                    <text
                      x={displayX + 10}
                      y={displayY + 13}
                      fill="#6ee7b7"
                      fontSize="7"
                      fontWeight="700"
                    >
                      {lang === 'ko' ? '목적지' : 'TARGET'}
                    </text>
                  </>
                )}
                <circle
                  cx={displayX}
                  cy={displayY}
                  r={isMoon ? (isTarget ? 4 : 2.5) : (isTarget ? 5 : 4)}
                  fill={isTarget ? '#34d399' : id === 'earth' ? '#38bdf8' : isMoon ? '#cbd5e1' : '#fb923c'}
                />
                <text x={displayX + 6} y={displayY - 5} fill="#cbd5e1" fontSize="8">
                  {lang === 'ko' ? body.nameKo : body.name}
                </text>
              </g>
            );
          })}
          {(() => {
            const x = 210 + (vesselHelioPos.x / BODY_MAP.mars.semiMajorAxis) * 96;
            const y = 76 + (vesselHelioPos.z / BODY_MAP.mars.semiMajorAxis) * 73;
            const target = targetBodyId ? BODY_MAP[targetBodyId] : null;
            const targetState = target ? getBodyHeliocentricState(target.id, simTime) : null;
            const targetX = targetState
              ? 210 + (targetState.pos.x / BODY_MAP.mars.semiMajorAxis) * 96 + (target?.id === 'moon' ? 14 : 0)
              : x;
            const targetY = targetState
              ? 76 + (targetState.pos.z / BODY_MAP.mars.semiMajorAxis) * 73 + (target?.id === 'moon' ? -11 : 0)
              : y;
            return (
              <g>
                {target && <line x1={x} y1={y} x2={targetX} y2={targetY} stroke="#34d399" strokeWidth="1.5" strokeDasharray="4 3" />}
                <path d={`M ${x} ${y - 5} L ${x + 4} ${y + 4} L ${x - 4} ${y + 4} Z`} fill="#fff" stroke="#38bdf8" strokeWidth="1" />
                <text x={x + 7} y={y + 11} fill="#e0f2fe" fontSize="8">
                  {lang === 'ko' ? '로켓' : 'ROCKET'}
                </text>
              </g>
            );
          })()}
        </svg>
      </div>

      {/* Right: Orbital Conic Readout & Target Telemetry */}
      <div className="pointer-events-auto hud-panel rounded-2xl w-64 p-3 space-y-2.5">
        <div className="text-xs font-bold text-sky-300">
          {lang === 'ko'
            ? `${soiBody.nameKo} 궤도 요소`
            : `${soiBody.name} Orbit Elements`}
        </div>

        {elements && (
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <div className="text-[10px] text-slate-400">{t.apoapsis}</div>
              <div className="mono font-bold text-cyan-300">
                {elements.isHyperbolic
                  ? 'HYPERBOLIC'
                  : formatDistance(elements.apoapsisAlt)}
              </div>
              {!elements.isHyperbolic && (
                <div className="mono text-[9px] text-slate-400">
                  T-{formatTime(elements.timeToApoapsis)}
                </div>
              )}
            </div>
            <div>
              <div className="text-[10px] text-slate-400">{t.periapsis}</div>
              <div className="mono font-bold text-amber-300">
                {formatDistance(elements.periapsisAlt)}
              </div>
              <div className="mono text-[9px] text-slate-400">
                T-{formatTime(elements.timeToPeriapsis)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Eccentricity</div>
              <div className="mono font-bold text-slate-200">
                {elements.eccentricity.toFixed(3)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">{t.period}</div>
              <div className="mono font-bold text-slate-200">
                {formatTime(elements.period)}
              </div>
            </div>
          </div>
        )}

        {targetBodyId && BODY_MAP[targetBodyId] && (
          <div className="border-t border-slate-700/70 pt-2 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">{t.target}</span>
              <span className="font-bold text-emerald-300">
                {lang === 'ko'
                  ? BODY_MAP[targetBodyId].nameKo
                  : BODY_MAP[targetBodyId].name}
              </span>
            </div>
            {targetDistance !== null && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  {lang === 'ko' ? '표면 거리' : 'Distance'}
                </span>
                <span className="mono font-bold text-white">
                  {formatDistance(targetDistance)}
                </span>
              </div>
            )}
            <div className="text-[10px] text-slate-400 leading-snug pt-1">
              {lang === 'ko'
                ? '달(Moon) 전이 팁: 저궤도(35~45km)에서 원지점을 15,750 km까지 올리면 달 SOI 진입이 표시됩니다.'
                : 'Lunar Transfer Tip: From LEO (35-45 km), burn Prograde until Apoapsis reaches ~15,750 km to intercept the Moon SOI.'}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
