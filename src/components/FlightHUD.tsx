import React from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  Compass,
  Flame,
  Globe2,
  HelpCircle,
  Map as MapIcon,
  Rewind,
  RotateCcw,
  ShieldAlert,
  Sun,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { PARTS_MAP } from '../data/partsCatalog';
import { BODY_MAP, VISIBLE_SOLAR_SYSTEM } from '../data/solarSystem';
import { CameraPreset } from '../engine/SceneController';
import { formatDistance, formatTime, formatVelocity } from '../engine/math3d';
import { Lang, TEXT } from '../i18n/strings';
import {
  EncounterPrediction,
  MilestoneEvent,
  OrbitalElements,
  SasMode,
  VesselState,
} from '../types/physics';
import { Navball } from './Navball';

interface FlightHUDProps {
  lang: Lang;
  onToggleLang: () => void;
  vessel: VesselState;
  elements: OrbitalElements | null;
  encounter: EncounterPrediction | null;
  simTime: number;
  timeWarp: number;
  maxAllowedWarp: number;
  cameraPreset: CameraPreset;
  targetBodyId: string | null;
  autoLanding: boolean;
  milestones: MilestoneEvent[];
  muted: boolean;
  isMapMode: boolean;
  onSetThrottle: (v: number) => void;
  onMobileControlChange: (input: { pitch: number; yaw: number; roll: number }) => void;
  onStage: () => void;
  onStartAutoLanding: (targetId: string) => void;
  onStopAutoLanding: () => void;
  onSetSasMode: (m: SasMode) => void;
  onToggleGear: () => void;
  onToggleSolar: () => void;
  onDeployChutes: () => void;
  onToggleRcs: () => void;
  onSetTimeWarp: (w: number) => void;
  onCycleCamera: () => void;
  onToggleMap: () => void;
  onRevertLaunch: () => void;
  canRewind: boolean;
  onRewind: () => void;
  onBackToVab: () => void;
  onToggleMute: () => void;
  onOpenHelp: () => void;
}

const WARP_LEVELS = [1, 2, 5, 10, 50, 250, 1000, 10000, 50000];

export const FlightHUD: React.FC<FlightHUDProps> = ({
  lang,
  onToggleLang,
  vessel,
  elements,
  encounter,
  simTime,
  timeWarp,
  maxAllowedWarp,
  cameraPreset,
  targetBodyId,
  autoLanding,
  milestones,
  muted,
  isMapMode,
  onSetThrottle,
  onMobileControlChange,
  onStage,
  onStartAutoLanding,
  onStopAutoLanding,
  onSetSasMode,
  onToggleGear,
  onToggleSolar,
  onDeployChutes,
  onToggleRcs,
  onSetTimeWarp,
  onCycleCamera,
  onToggleMap,
  onRevertLaunch,
  canRewind,
  onRewind,
  onBackToVab,
  onToggleMute,
  onOpenHelp,
}) => {
  const [showDestinationPicker, setShowDestinationPicker] = React.useState(false);
  const [pendingTargetId, setPendingTargetId] = React.useState<string | null>(null);
  const mobileInputRef = React.useRef({ pitch: 0, yaw: 0, roll: 0 });
  const [joystickPosition, setJoystickPosition] = React.useState({ x: 0, y: 0 });
  const t = TEXT[lang];
  const body = BODY_MAP[vessel.soiBodyId];
  const targetIsCurrentBody = targetBodyId === vessel.soiBodyId;
  const landingApproachAltitude = Math.min(
    body.soiRadius * 0.3,
    Math.max(50_000, body.atmosphereHeight * 1.5)
  );
  const landingApproachReady =
    vessel.altitudeAGL <= landingApproachAltitude &&
    (vessel.verticalSpeed < -0.5 || vessel.sasMode === 'LANDING');
  const hasEngineParts = vessel.parts.some((p) => {
    const def = PARTS_MAP[p.partId];
    return !p.destroyed && !p.decoupled && def?.stageAction === 'engine';
  });

  // Compute Fuel & Resource totals
  let totalFuel = 0;
  let maxFuel = 0;
  let ablator = 0;
  let maxAblator = 0;
  let hasChutes = false;
  let chutesDeployed = false;
  let hasSolarPanels = false;

  for (const p of vessel.parts) {
    if (p.destroyed || p.decoupled) continue;
    const def = PARTS_MAP[p.partId];
    if (!def) continue;
    if (def.fuelMass > 0) {
      totalFuel += p.fuelRemaining;
      maxFuel += def.fuelMass;
    }
    if (def.meshVariant === 'solar_panel') hasSolarPanels = true;
    if (def.ablatorMax) {
      ablator += p.ablatorRemaining;
      maxAblator += def.ablatorMax;
    }
    if (def.chuteArea) {
      hasChutes = true;
      if (p.chuteState === 'semi' || p.chuteState === 'full') chutesDeployed = true;
    }
  }

  const nextStageParts = vessel.parts.filter(
    (p) => !p.destroyed && !p.decoupled && p.stage === vessel.currentStage
  );

  const atmoPct = body.hasAtmosphere
    ? Math.min(100, (vessel.atmosphericDensity / Math.max(0.01, body.surfaceDensity)) * 100)
    : 0;
  const tempPct = Math.min(100, Math.max(0, ((vessel.maxPartTemp - 290) / 2000) * 100));
  const fuelPct = maxFuel > 0 ? (totalFuel / maxFuel) * 100 : 0;
  const powerPct =
    vessel.maxElectricCharge > 0
      ? (vessel.electricCharge / vessel.maxElectricCharge) * 100
      : 0;
  const landableBodies = VISIBLE_SOLAR_SYSTEM;
  const updateMobileInput = (patch: Partial<typeof mobileInputRef.current>) => {
    mobileInputRef.current = { ...mobileInputRef.current, ...patch };
    onMobileControlChange(mobileInputRef.current);
  };
  const handleToggleAutoLanding = () => {
    if (autoLanding) {
      onStopAutoLanding();
      return;
    }
    setPendingTargetId(null);
    setShowDestinationPicker(true);
  };
  const moveJoystick = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const radius = Math.max(1, Math.min(bounds.width, bounds.height) * 0.38);
    const dx = (event.clientX - (bounds.left + bounds.width / 2)) / radius;
    const dy = (event.clientY - (bounds.top + bounds.height / 2)) / radius;
    const magnitude = Math.hypot(dx, dy);
    const scale = magnitude > 1 ? 1 / magnitude : 1;
    const x = dx * scale;
    const y = dy * scale;
    setJoystickPosition({ x, y });
    updateMobileInput({
      yaw: Math.abs(x) < 0.08 ? 0 : x,
      pitch: Math.abs(y) < 0.08 ? 0 : -y,
    });
  };
  const releaseJoystick = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setJoystickPosition({ x: 0, y: 0 });
    updateMobileInput({ pitch: 0, yaw: 0 });
  };

  return (
    <div className="flight-hud-root pointer-events-none fixed inset-0 flex flex-col justify-between z-10 p-3">
      {/* TOP BAR */}
      <div className="flight-top-row flex items-start justify-between gap-2">
        {/* Left: Mission Clock & Body Badge */}
        <div className="pointer-events-auto hud-panel rounded-xl px-3 py-2 flex items-center gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              {vessel.name}
            </div>
            <div className="mono text-sm font-bold text-sky-300">
              T+ {formatTime(simTime)}
            </div>
          </div>
          <div className="h-7 w-px bg-slate-700/70" />
          <div className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-full"
              style={{ backgroundColor: body.orbitColor }}
            />
            <div>
              <div className="text-[10px] text-slate-400">SOI</div>
              <div className="text-xs font-bold text-white">
                {lang === 'ko' ? body.nameKo : body.name}
              </div>
            </div>
          </div>
        </div>

        {/* Center: Time Warp Control */}
        <div className="flight-warp-control pointer-events-auto hud-panel rounded-xl px-2.5 py-1.5 flex items-center gap-1.5">
          <span className="text-[10px] text-slate-400 font-semibold mr-1 hidden md:inline">
            {t.timeWarp}
          </span>
          {WARP_LEVELS.map((w) => {
            const disabled = w > maxAllowedWarp;
            const active = timeWarp === w;
            return (
              <button
                key={w}
                disabled={disabled}
                onClick={() => onSetTimeWarp(w)}
                className={`px-2 py-1 rounded text-[11px] mono font-bold transition ${
                  active
                    ? 'bg-amber-400 text-slate-950 shadow-[0_0_10px_rgba(251,191,36,0.5)]'
                    : disabled
                      ? 'text-slate-600 cursor-not-allowed'
                      : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {w >= 1000 ? `${w / 1000}k` : w}x
              </button>
            );
          })}
        </div>

        {/* Right: Mode & Actions */}
        <div className="flight-actions-toolbar pointer-events-auto hud-panel rounded-xl px-2.5 py-1.5 flex items-center gap-1.5">
          <button
            onClick={onCycleCamera}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700"
          >
            <Camera className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden sm:inline capitalize">{cameraPreset}</span>
          </button>

          <button
            onClick={onToggleMap}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition ${
              isMapMode
                ? 'bg-sky-500 text-slate-950 border-sky-300'
                : 'bg-slate-800 hover:bg-slate-700 text-sky-300 border-slate-700'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            {t.mapBtn}
          </button>

          <button
            onClick={onRevertLaunch}
            title={t.revertPad}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            onClick={onRewind}
            disabled={!canRewind}
            title={lang === 'ko' ? '시뮬레이션 5초 되감기' : 'Rewind simulation by 5 seconds'}
            aria-label={lang === 'ko' ? '시뮬레이션 5초 되감기' : 'Rewind simulation by 5 seconds'}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-cyan-300 border border-slate-700"
          >
            <Rewind className="w-4 h-4" />
          </button>

          <button
            onClick={onBackToVab}
            title={t.backToVab}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700"
          >
            <Wrench className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden md:inline">VAB</span>
          </button>

          <button
            onClick={onToggleLang}
            className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold mono text-sky-300 border border-slate-700"
          >
            {lang === 'ko' ? 'EN' : 'KR'}
          </button>

          <button
            onClick={onToggleMute}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            onClick={onOpenHelp}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* MILESTONE NOTIFICATIONS (TOP CENTER) */}
      <div className="fixed top-16 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 pointer-events-none z-20">
        {milestones.slice(-3).map((m) => (
          <div
            key={m.id}
            className={`px-4 py-2 rounded-xl border backdrop-blur-md shadow-xl text-center transition-all ${
              m.type === 'danger'
                ? 'bg-red-950/85 border-red-400 text-red-100'
                : m.type === 'milestone'
                  ? 'bg-emerald-950/85 border-emerald-400 text-emerald-100'
                  : 'bg-slate-900/85 border-sky-400/60 text-sky-100'
            }`}
          >
            <div className="text-xs font-bold">
              {lang === 'ko' ? m.titleKo : m.title}
            </div>
            <div className="text-[10px] opacity-85">
              {lang === 'ko' ? m.detailKo : m.detail}
            </div>
          </div>
        ))}
      </div>

      {/* MIDDLE ROW: TELEMETRY POD (LEFT) */}
      <div className="flex-1 flex items-center justify-between pointer-events-none">
        {!isMapMode && (
          <div className="flight-telemetry pointer-events-auto hud-panel rounded-2xl p-3 w-64 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[10px] text-slate-400">{t.altAsl}</div>
                <div className="mono text-sm font-bold text-white">
                  {formatDistance(vessel.altitudeASL)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.altAgl}</div>
                <div className="mono text-sm font-bold text-emerald-300">
                  {formatDistance(vessel.altitudeAGL)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.surfSpeed}</div>
                <div className="mono text-xs font-bold text-sky-300">
                  {formatVelocity(vessel.surfaceSpeed)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.orbSpeed}</div>
                <div className="mono text-xs font-bold text-indigo-300">
                  {formatVelocity(vessel.orbitalSpeed)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.vertSpeed}</div>
                <div
                  className={`mono text-xs font-bold ${
                    vessel.verticalSpeed >= 0 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {vessel.verticalSpeed >= 0 ? '+' : ''}
                  {vessel.verticalSpeed.toFixed(1)} m/s
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">{t.gForce}</div>
                <div className="mono text-xs font-bold text-slate-200">
                  {vessel.gForce.toFixed(2)} G
                </div>
              </div>
            </div>

            {elements && (
              <div className="border-t border-slate-700/70 pt-2 grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] text-slate-400">{t.apoapsis}</div>
                  <div className="mono text-xs font-bold text-cyan-300">
                    {elements.isHyperbolic
                      ? 'ESCAPE'
                      : formatDistance(elements.apoapsisAlt)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">{t.periapsis}</div>
                  <div
                    className={`mono text-xs font-bold ${
                      elements.periapsisAlt > body.atmosphereHeight
                        ? 'text-emerald-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {formatDistance(elements.periapsisAlt)}
                  </div>
                </div>
              </div>
            )}

            {/* Atmosphere & Thermal Bars */}
            <div className="border-t border-slate-700/70 pt-2 space-y-1.5">
              <div>
                <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                  <span>{t.atmo}</span>
                  <span className="mono">
                    {vessel.atmosphericDensity.toFixed(3)} kg/m³
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-sky-400 to-blue-600 transition-all"
                    style={{ width: `${atmoPct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                  <span className="flex items-center gap-1">
                    <Flame className="w-3 h-3 text-orange-400" />
                    {t.temp}
                  </span>
                  <span
                    className={`mono ${
                      vessel.maxPartTemp > 1400 ? 'text-red-400 font-bold' : ''
                    }`}
                  >
                    {vessel.maxPartTemp.toFixed(0)} K
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      tempPct > 65
                        ? 'bg-red-500'
                        : tempPct > 30
                          ? 'bg-orange-400'
                          : 'bg-emerald-400'
                    }`}
                    style={{ width: `${tempPct}%` }}
                  />
                </div>
              </div>
            </div>

            {encounter && (
              <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-400/50 text-[11px] text-emerald-200">
                <div className="font-bold">
                  {t.encounter}: {lang === 'ko' ? encounter.bodyNameKo : encounter.bodyName}
                </div>
                <div className="mono text-[10px] text-emerald-300 mt-0.5">
                  Pe {formatDistance(encounter.periapsisAlt)} · T-{formatTime(encounter.timeToEncounter)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM BAR: NAVBALL (LEFT) & THROTTLE / STAGING / SYSTEMS (RIGHT) */}
      <div className="flight-bottom-row flex items-end justify-between gap-3">
        <div className="flight-navball pointer-events-auto">
          <Navball
            vessel={vessel}
            simTime={simTime}
            targetBodyId={targetBodyId}
            onSetSasMode={onSetSasMode}
          />
        </div>

        {/* Bottom-Right Flight Controls */}
        <div className="flight-desktop-controls pointer-events-auto hud-panel rounded-2xl p-3 flex items-stretch gap-3">
          {/* Throttle Column */}
          <div className="flex flex-col items-center justify-between bg-slate-900/80 rounded-xl p-2 border border-slate-800 w-16">
            <span className="text-[10px] font-bold text-slate-400">THR</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(vessel.throttle * 100)}
              onChange={(e) => onSetThrottle(Number(e.target.value) / 100)}
              className="h-24 w-4 [writing-mode:vertical-lr] rotate-180 cursor-pointer"
            />
            <span className="mono text-xs font-bold text-amber-300">
              {Math.round(vessel.throttle * 100)}%
            </span>
            <div className="flex gap-1 mt-1">
              <button
                onClick={() => onSetThrottle(1)}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[9px] mono text-emerald-300"
              >
                Z
              </button>
              <button
                onClick={() => onSetThrottle(0)}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[9px] mono text-red-300"
              >
                X
              </button>
            </div>
          </div>

          {/* Resources & Systems Grid */}
          <div className="flex flex-col justify-between gap-2 w-56">
            <div className="space-y-1.5">
              <div>
                <div className="flex justify-between text-[10px] text-slate-300">
                  <span>{t.totalFuel}</span>
                  <span className="mono">{totalFuel.toFixed(1)} t</span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden mt-0.5">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500 to-lime-400 transition-all"
                    style={{ width: `${fuelPct}%` }}
                  />
                </div>
                {vessel.solarDeployed && hasSolarPanels && totalFuel < maxFuel - 0.01 && (
                  <div className="mt-1 text-[9px] text-sky-300">
                    {lang === 'ko' ? '태양광으로 추진제 보충 중' : 'Solar arrays are replenishing propellant'}
                  </div>
                )}
              </div>

              <div>
                <div className="flex justify-between text-[10px] text-slate-300">
                  <span className="flex items-center gap-1">
                    <Sun className="w-3 h-3 text-sky-400" />
                    {t.power}
                  </span>
                  <span className="mono">{vessel.electricCharge.toFixed(0)}</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden mt-0.5">
                  <div
                    className="h-full bg-sky-400 transition-all"
                    style={{ width: `${powerPct}%` }}
                  />
                </div>
              </div>

              {maxAblator > 0 && (
                <div>
                  <div className="flex justify-between text-[10px] text-slate-300">
                    <span>{t.ablator}</span>
                    <span className="mono">
                      {Math.round((ablator / maxAblator) * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden mt-0.5">
                    <div
                      className="h-full bg-orange-500 transition-all"
                      style={{ width: `${(ablator / maxAblator) * 100}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Systems Toggle Buttons */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={onToggleGear}
                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition ${
                  vessel.gearDeployed
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {t.gear}
              </button>
              <button
                onClick={onToggleSolar}
                title={lang === 'ko'
                  ? '태양광 패널을 펼쳐 전력과 추진제를 보충합니다'
                  : 'Deploy solar arrays to recharge power and propellant'}
                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition ${
                  vessel.solarDeployed
                    ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {t.solar}
              </button>
              <button
                onClick={onDeployChutes}
                disabled={!hasChutes}
                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition ${
                  chutesDeployed
                    ? 'bg-orange-500/25 border-orange-400 text-orange-200'
                    : !hasChutes
                      ? 'bg-slate-900/40 border-slate-800 text-slate-600 cursor-not-allowed'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-orange-400'
                }`}
              >
                {t.chutes}
              </button>
              <button
                onClick={onToggleRcs}
                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition ${
                  vessel.rcsEnabled
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {t.rcs}
              </button>
            </div>
            <div className="space-y-1">
              <button
                onClick={handleToggleAutoLanding}
                className={`w-full px-2 py-1.5 rounded-lg text-[10px] font-bold border transition ${
                  autoLanding
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-emerald-500'
                }`}
              >
                {autoLanding
                  ? (lang === 'ko' ? 'AI 목적지 비행·착륙 중 · 해제' : 'AI DESTINATION FLIGHT · DISARM')
                  : (lang === 'ko' ? 'AI 목적지 비행·착륙' : 'AI FLY TO DESTINATION')}
              </button>
              <div className="text-[9px] leading-snug text-slate-400">
                {!hasEngineParts
                  ? (lang === 'ko' ? '목표 비행·착륙용 엔진이 없습니다' : 'No engine for destination flight or landing')
                  : !targetIsCurrentBody
                    ? (lang === 'ko'
                      ? `${targetBodyId && BODY_MAP[targetBodyId] ? BODY_MAP[targetBodyId].nameKo : '목적지'} 방향으로 엔진을 점화하고 중력권 진입을 유도합니다`
                      : `Burns toward ${targetBodyId && BODY_MAP[targetBodyId] ? BODY_MAP[targetBodyId].name : 'destination'} and guides SOI entry`)
                    : autoLanding && !landingApproachReady
                      ? (lang === 'ko'
                        ? '목표 중력권: 궤도 감속 후 착륙 접근을 유도합니다'
                        : 'At target: braking toward a descent approach')
                      : (lang === 'ko'
                        ? '착륙 엔진·연료·중력으로 하강 추력을 제어합니다'
                        : 'Descent thrust responds to engines, fuel, and gravity')}
              </div>
            </div>
          </div>

          {/* STAGE BUTTON */}
          <button
            onClick={onStage}
            disabled={vessel.currentStage > vessel.maxStage || vessel.crashed}
            className="w-28 rounded-xl bg-gradient-to-b from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 disabled:from-slate-800 disabled:to-slate-900 disabled:text-slate-600 text-slate-950 font-extrabold flex flex-col items-center justify-center p-2 shadow-lg shadow-orange-500/20 transition cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
            <span className="text-xs tracking-wide">{t.stageBtn}</span>
            <span className="mono text-[10px] opacity-80 mt-0.5">
              {vessel.currentStage <= vessel.maxStage
                ? `S${vessel.currentStage + 1}/${vessel.maxStage + 1}`
                : 'DONE'}
            </span>
            {nextStageParts.length > 0 && (
              <span className="text-[9px] opacity-85 truncate max-w-full mt-1">
                {nextStageParts.length} parts
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="mobile-flight-controls" aria-label={lang === 'ko' ? '모바일 비행 조작' : 'Mobile flight controls'}>
        {!isMapMode && (
          <div
            className="mobile-flight-joystick"
            role="application"
            aria-label={lang === 'ko' ? '터치하여 기수 방향 조종' : 'Touch and drag to steer'}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              moveJoystick(event);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                moveJoystick(event);
              }
            }}
            onPointerUp={releaseJoystick}
            onPointerCancel={releaseJoystick}
            onLostPointerCapture={() => {
              setJoystickPosition({ x: 0, y: 0 });
              updateMobileInput({ pitch: 0, yaw: 0 });
            }}
          >
            <span className="mobile-joystick-label">{lang === 'ko' ? '방향' : 'STEER'}</span>
            <span
              className="mobile-joystick-knob"
              style={{
                transform: `translate(${joystickPosition.x * 32}px, ${joystickPosition.y * 32}px)`,
              }}
            />
            <span className="mobile-joystick-axis mobile-joystick-axis-x" />
            <span className="mobile-joystick-axis mobile-joystick-axis-y" />
          </div>
        )}

        <div className={`mobile-flight-actions ${isMapMode ? 'mobile-flight-actions-map' : ''}`}>
          <div className="mobile-throttle-control hud-panel">
            <label htmlFor="mobile-throttle">
              <span>THROTTLE</span>
              <strong className="mono">{Math.round(vessel.throttle * 100)}%</strong>
            </label>
            <input
              id="mobile-throttle"
              type="range"
              min={0}
              max={100}
              value={Math.round(vessel.throttle * 100)}
              onChange={(event) => onSetThrottle(Number(event.target.value) / 100)}
              aria-label={lang === 'ko' ? '엔진 출력' : 'Engine throttle'}
            />
            <div className="mobile-throttle-presets">
              <button onClick={() => onSetThrottle(0)}>{lang === 'ko' ? '정지' : 'CUT'}</button>
              <button onClick={() => onSetThrottle(0.5)}>50%</button>
              <button onClick={() => onSetThrottle(1)}>100%</button>
            </div>
          </div>

          {!isMapMode && (
            <div className="mobile-roll-controls">
              <button
                aria-label={lang === 'ko' ? '왼쪽으로 롤' : 'Roll left'}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  updateMobileInput({ roll: -1 });
                }}
                onPointerUp={() => updateMobileInput({ roll: 0 })}
                onPointerCancel={() => updateMobileInput({ roll: 0 })}
                onLostPointerCapture={() => updateMobileInput({ roll: 0 })}
              >↶</button>
              <span>{lang === 'ko' ? '롤' : 'ROLL'}</span>
              <button
                aria-label={lang === 'ko' ? '오른쪽으로 롤' : 'Roll right'}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  updateMobileInput({ roll: 1 });
                }}
                onPointerUp={() => updateMobileInput({ roll: 0 })}
                onPointerCancel={() => updateMobileInput({ roll: 0 })}
                onLostPointerCapture={() => updateMobileInput({ roll: 0 })}
              >↷</button>
            </div>
          )}

          <button
            className="mobile-stage-button"
            onClick={onStage}
            disabled={vessel.currentStage > vessel.maxStage || vessel.crashed}
          >
            <ChevronRight aria-hidden="true" />
            <span>{lang === 'ko' ? '단 분리' : 'STAGE'}</span>
            <small className="mono">
              {vessel.currentStage <= vessel.maxStage
                ? `S${vessel.currentStage + 1}/${vessel.maxStage + 1}`
                : 'DONE'}
            </small>
          </button>
          <div className="mobile-quick-systems">
            <button onClick={onToggleGear}>{lang === 'ko' ? '착륙 다리' : 'GEAR'}</button>
            <button onClick={onToggleSolar}>{lang === 'ko' ? '태양광' : 'SOLAR'}</button>
            <button onClick={onDeployChutes}>{lang === 'ko' ? '낙하산' : 'CHUTE'}</button>
            <button onClick={onToggleRcs}>{vessel.rcsEnabled ? 'RCS ON' : 'RCS'}</button>
            <button onClick={() => onSetSasMode('HOLD')}>SAS HOLD</button>
            <button onClick={handleToggleAutoLanding}>
              {autoLanding ? (lang === 'ko' ? 'AI 해제' : 'AI OFF') : (lang === 'ko' ? 'AI 목적지' : 'AI TARGET')}
            </button>
            <button onClick={() => onSetTimeWarp(1)}>{lang === 'ko' ? '실시간' : '1×'}</button>
            <button onClick={() => onSetTimeWarp(Math.min(5, maxAllowedWarp))}>
              {lang === 'ko' ? '가속' : 'FAST'}
            </button>
          </div>
        </div>
      </div>

      {showDestinationPicker && (
        <div
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowDestinationPicker(false);
          }}
        >
          <div
            className="hud-panel w-full max-w-xl overflow-hidden rounded-2xl border border-sky-300/20 shadow-2xl shadow-sky-950/40"
            role="dialog"
            aria-modal="true"
            aria-labelledby="destination-picker-title"
          >
            <header className="flex items-start justify-between border-b border-slate-700/70 px-5 py-4">
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-sky-300">
                  <Globe2 className="h-4 w-4" />
                  {lang === 'ko' ? 'AI 임무 설정' : 'AI MISSION SETUP'}
                </div>
                <h2 id="destination-picker-title" className="mt-1 text-lg font-bold text-white">
                  {lang === 'ko' ? '목적지를 선택하세요' : 'Choose a destination'}
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  {lang === 'ko'
                    ? '선택한 천체까지 비행한 뒤, 중력과 착륙 가능 속도를 계산해 자동 착륙합니다.'
                    : 'AI will fly to the selected body, then calculate its descent and landing burn.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDestinationPicker(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label={lang === 'ko' ? '닫기' : 'Close'}
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="grid max-h-[52vh] grid-cols-1 gap-2 overflow-y-auto p-4 sm:grid-cols-2">
              {landableBodies.map((candidate) => {
                const selected = pendingTargetId === candidate.id;
                return (
                  <button
                    type="button"
                    key={candidate.id}
                    onClick={() => setPendingTargetId(candidate.id)}
                    aria-pressed={selected}
                    className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-emerald-300/80 bg-emerald-400/10 shadow-[0_0_18px_rgba(52,211,153,0.12)]'
                        : 'border-slate-700/80 bg-slate-900/55 hover:border-sky-300/50 hover:bg-slate-800/80'
                    }`}
                  >
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10"
                      style={{
                        background: `radial-gradient(circle at 35% 30%, ${candidate.palette.highland}, ${candidate.orbitColor} 68%, #101827)`,
                        boxShadow: `0 0 16px ${candidate.orbitColor}44`,
                      }}
                    />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm text-white">
                        {lang === 'ko' ? candidate.nameKo : candidate.name}
                      </strong>
                      <small className="mt-0.5 block text-[10px] text-slate-400">
                        {candidate.surfaceGravity.toFixed(candidate.surfaceGravity < 0.1 ? 3 : 2)} m/s²
                        {candidate.hasAtmosphere
                          ? (lang === 'ko' ? ' · 대기 있음' : ' · atmosphere')
                          : (lang === 'ko' ? ' · 대기 없음' : ' · no atmosphere')}
                      </small>
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-emerald-300" />}
                  </button>
                );
              })}
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-slate-700/70 px-4 py-3">
              <span className="text-[10px] text-slate-400">
                {pendingTargetId
                  ? (lang === 'ko'
                    ? `${BODY_MAP[pendingTargetId].nameKo} 선택됨`
                    : `${BODY_MAP[pendingTargetId].name} selected`)
                  : (lang === 'ko' ? '목적지를 먼저 선택하세요' : 'Select a destination first')}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowDestinationPicker(false)}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                >
                  {lang === 'ko' ? '취소' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={!pendingTargetId}
                  onClick={() => {
                    if (!pendingTargetId) return;
                    onStartAutoLanding(pendingTargetId);
                    setShowDestinationPicker(false);
                  }}
                  className="rounded-lg bg-emerald-400 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {lang === 'ko' ? 'AI 임무 시작' : 'START AI MISSION'}
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}

      {/* CRASHED MODAL */}
      {vessel.crashed && (
        <div className="pointer-events-auto fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-40 flex items-center justify-center p-4">
          <div className="hud-panel rounded-2xl max-w-md w-full p-6 border border-red-500/50 text-center space-y-4">
            <ShieldAlert className="w-12 h-12 text-red-400 mx-auto" />
            <h2 className="text-lg font-bold text-white">{t.crashedTitle}</h2>
            <p className="text-xs text-slate-300">{t.crashedDesc}</p>
            <div className="flex gap-3 justify-center pt-2">
              <button
                onClick={onRevertLaunch}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                {t.revertPad}
              </button>
              <button
                onClick={onBackToVab}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center gap-1.5 border border-slate-600"
              >
                <Wrench className="w-4 h-4" />
                {t.backToVab}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
