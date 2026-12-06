import React, { useMemo, useState } from 'react';
import {
  Box,
  Crosshair,
  Flame,
  FolderOpen,
  HelpCircle,
  Layers,
  Redo2,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Wind,
  Wrench,
} from 'lucide-react';
import { PARTS_CATALOG, PARTS_MAP } from '../data/partsCatalog';
import { BODY_MAP, SOLAR_SYSTEM } from '../data/solarSystem';
import { Lang, TEXT } from '../i18n/strings';
import { PartCategory, PartSkin } from '../types/parts';
import { CommunityBlueprintStatus } from '../lib/communityBlueprints';
import {
  PlacedPart,
  RocketBlueprint,
  RocketEngineeringStats,
} from '../types/rocket';

interface VabUIProps {
  lang: Lang;
  onToggleLang: () => void;
  blueprint: RocketBlueprint;
  presets: RocketBlueprint[];
  savedBlueprints: RocketBlueprint[];
  communityBlueprints: RocketBlueprint[];
  communityStatus: CommunityBlueprintStatus;
  communityError: string | null;
  saveStatus: 'idle' | 'saving' | 'saved' | 'local-only' | 'error';
  saveError: string | null;
  stats: RocketEngineeringStats;
  selectedCatalogPartId: string | null;
  launchBodyId: string;
  targetBodyId: string | null;
  selectedInstanceId: string | null;
  symmetry: number;
  activeSkin: PartSkin;
  showMarkers: boolean;
  canUndo: boolean;
  canRedo: boolean;
  muted: boolean;
  onSelectCatalogPart: (id: string | null) => void;
  onSelectLaunchBody: (id: string) => void;
  onSelectTarget: (id: string) => void;
  onRenameRocket: (name: string) => void;
  onChangeSymmetry: (s: number) => void;
  onChangeSkin: (skin: PartSkin) => void;
  onToggleMarkers: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onSaveBlueprint: () => void;
  onRefreshCommunity: () => void;
  onLoadBlueprint: (bp: RocketBlueprint) => void;
  onDeleteSelectedPart: () => void;
  onMovePartStage: (instanceId: string, delta: number) => void;
  onSetSelectedPartSkin: (skin: PartSkin) => void;
  onLaunch: () => void;
  canReturnToFlight: boolean;
  onReturnToFlight: () => void;
  onToggleMute: () => void;
  onOpenHelp: () => void;
}

const CATEGORIES: PartCategory[] = [
  'pods',
  'tanks',
  'engines',
  'aero',
  'structural',
  'utility',
];

const SKINS: { id: PartSkin; label: string; color: string }[] = [
  { id: 'classic', label: 'Classic', color: '#e8edf0' },
  { id: 'saturn', label: 'Saturn', color: '#aeb8bb' },
  { id: 'cryo', label: 'Cryo', color: '#e87c3d' },
  { id: 'stainless', label: 'Steel', color: '#89999f' },
  { id: 'carbon', label: 'Carbon', color: '#30383b' },
  { id: 'gold', label: 'Gold', color: '#d8a942' },
];

function CategoryIcon({ category }: { category: PartCategory }) {
  const className = 'h-4 w-4';
  switch (category) {
    case 'pods':
      return <Rocket className={className} />;
    case 'tanks':
      return <Box className={className} />;
    case 'engines':
      return <Flame className={className} />;
    case 'aero':
      return <Wind className={className} />;
    case 'structural':
      return <Layers className={className} />;
    case 'utility':
      return <Wrench className={className} />;
  }
}

function PartPreview({
  partId,
  variant,
  label,
}: {
  partId: string;
  variant: string;
  label: string;
}) {
  const gradientId = `finish-${partId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const deepId = `shadow-${partId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const isEngine = variant.startsWith('engine');
  const isPod = variant.startsWith('pod');
  const isTank = variant === 'tank_cyl' || variant === 'tank_adapter';
  const isAero = variant === 'nose_cone' || variant === 'fairing' || variant === 'heat_shield';
  const isInstrument = ['battery_pack', 'science_package', 'probe_octo', 'rtg_unit'].includes(variant);
  const isAntenna = variant === 'comms_antenna' || variant === 'solar_panel';
  const isDockingPort = variant === 'docking_port';
  const isDecoupler = variant === 'decoupler' || variant === 'radial_sep';

  return (
    <svg
      viewBox="0 0 56 70"
      role="img"
      aria-label={`${label} component illustration`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#82938a" />
          <stop offset="0.22" stopColor="#e9eee7" />
          <stop offset="0.48" stopColor="#aebbb2" />
          <stop offset="0.72" stopColor="#f4f4eb" />
          <stop offset="1" stopColor="#77877f" />
        </linearGradient>
        <linearGradient id={deepId} x1="0" x2="0.1" y1="0" y2="1">
          <stop offset="0" stopColor="#65736e" />
          <stop offset="1" stopColor="#263532" />
        </linearGradient>
      </defs>
      <ellipse cx="28" cy="64" rx="17" ry="3" fill="#52665a" opacity="0.14" />
      {isPod && (
        <>
          <path d="M17 52 15 34 18 18 28 6 38 18 41 34 39 52 35 59H21Z" fill={`url(#${gradientId})`} stroke="#52665d" strokeWidth="1.4" />
          <path d="M17 45h22M16 49h24" stroke="#6b7972" strokeWidth="1.1" />
          <path d="M18 31h20l2 10H16Z" fill={`url(#${deepId})`} stroke="#50645e" strokeWidth="1" />
          <path d="m20 33 3-1 1 7-5 0ZM29 32h5l1 7h-6Z" fill="#9fd2d9" stroke="#d8f1ed" strokeWidth="0.8" />
          <path d="M18 45h20" stroke="#bb8a4f" strokeWidth="2.2" />
          <path d="M20 20h16M23 15h10" stroke="#73837c" strokeWidth="0.8" />
          <circle cx="17.5" cy="46" r="0.8" fill="#f2d18a" /><circle cx="38.5" cy="46" r="0.8" fill="#f2d18a" />
          <path d="M37 24h3v7h-3" fill="#b9c5be" stroke="#67766f" strokeWidth="0.8" />
        </>
      )}
      {isTank && (
        <>
          <path d={variant === 'tank_adapter' ? 'M15 16h26l-5 40H20Z' : 'M19 11h18l3 5v35l-3 5H19l-3-5V16Z'} fill={`url(#${gradientId})`} stroke="#586b61" strokeWidth="1.4" />
          <path d="M17 17h22M17 48h22" stroke="#66766d" strokeWidth="2" />
          <path d="M19 13h18M19 52h18" stroke="#f8f6e8" strokeWidth="1.1" />
          <path d="M20 20v24M36 19v27" stroke="#f4f4e9" strokeWidth="0.8" opacity="0.85" />
          <path d="M40 20v25" stroke="#596b65" strokeWidth="1.6" />
          <path d="M14 27h3M14 37h3M39 27h3M39 37h3" stroke="#7f8e84" strokeWidth="1" />
          <path d="M18 27h4v1h-4M34 36h5v1h-5" fill="#d0a15e" />
          {[20, 25, 30, 35].map((y) => <circle key={y} cx="17.5" cy={y} r="0.7" fill="#53645d" />)}
        </>
      )}
      {isEngine && (
        <>
          <path d="M18 9h20v8l-3 4-2 8H23l-2-8-3-4Z" fill={`url(#${gradientId})`} stroke="#4e615a" strokeWidth="1.3" />
          <path d="M19 15h18M22 20h14" stroke="#66766e" strokeWidth="1" />
          <path d="M23 28h10l4 15-3 9H22l-3-9Z" fill={`url(#${deepId})`} stroke="#53655e" strokeWidth="1.3" />
          <path d="M21 33h14M20 39h16M21 44h14" stroke="#9aa8a0" strokeWidth="0.9" />
          <path d="M22 52h13l-3 8h-7Z" fill="#65716d" stroke="#364640" strokeWidth="1.2" />
          <path d="M25 56h7" stroke="#df9560" strokeWidth="2" />
          <path d="M18 21c-4 5-4 12 0 16M38 21c4 5 4 12 0 16" fill="none" stroke="#bd8455" strokeWidth="1.5" />
          <path d="M16 16h4M36 16h4" stroke="#e5c27e" strokeWidth="1.5" />
          {variant === 'engine_titan' && (
            <g fill="#45524d" stroke="#d7dfd9" strokeWidth="0.7">
              <ellipse cx="23" cy="57" rx="2.3" ry="1.5" /><ellipse cx="31" cy="57" rx="2.3" ry="1.5" />
              <ellipse cx="27" cy="54" rx="2.3" ry="1.5" /><ellipse cx="27" cy="60" rx="2.3" ry="1.5" />
            </g>
          )}
        </>
      )}
      {isAero && (
        <>
          {variant === 'heat_shield' ? (
            <>
              <path d="M10 43Q14 39 18 42H38Q42 39 46 43l-4 9H14Z" fill="#3c4444" stroke="#69766e" strokeWidth="1.4" />
              <path d="M13 44 17 51M19 42l4 11M26 42l1 11M33 42l-2 11M39 42l-4 9" stroke="#98715a" strokeWidth="1.1" />
              <path d="M17 37h22v5H17z" fill="#a5b0aa" stroke="#63736a" />
              <path d="M20 35h16" stroke="#f0c77d" strokeWidth="1.2" />
            </>
          ) : (
            <>
              <path d="M28 6c2 10 12 23 14 49H14C16 29 26 16 28 6Z" fill={`url(#${gradientId})`} stroke="#52665c" strokeWidth="1.4" />
              <path d="M16 48h24M18 40h20M20 32h16M23 24h10M26 16h4" stroke="#78877f" strokeWidth="0.9" />
              <path d="M23 12 28 7l5 8M21 48h14" fill="none" stroke="#f4f2e7" strokeWidth="1" />
              <path d="M14 54h28v4H14z" fill="#59675f" stroke="#d0b170" strokeWidth="1" />
              {variant === 'fairing' && <path d="M28 15v35" stroke="#c39556" strokeWidth="1" strokeDasharray="2 2" />}
            </>
          )}
        </>
      )}
      {isInstrument && (
        <>
          <path d="M12 17 17 12h22l5 5v33l-5 5H17l-5-5Z" fill={`url(#${gradientId})`} stroke="#50645a" strokeWidth="1.4" />
          <path d="M16 20h26v21H16z" fill={`url(#${deepId})`} stroke="#c3cec5" strokeWidth="1" />
          <path d="M19 23h20v11H19z" fill="#355b65" stroke="#95aaa1" strokeWidth="0.9" />
          <path d="M21 25h4v7h-4ZM27 25h3v7h-3ZM33 25h4v7h-4Z" fill="#6790a0" />
          <path d="M19 37h20M20 39v-2M24 39v-2M28 39v-2M32 39v-2M36 39v-2" stroke="#c4d2c8" strokeWidth="0.9" />
          <circle cx="20" cy="46" r="1.3" fill="#8bc68e" /><circle cx="25" cy="46" r="1.3" fill="#edc16e" />
          <path d="M15 15h26M15 51h26" stroke="#f2f4e8" strokeWidth="1" />
          {[17, 39].map((x) => <circle key={x} cx={x} cy="15" r="0.9" fill="#52635d" />)}
        </>
      )}
      {isAntenna && (
        <>
          <path d="M27 57V26M22 58h11" stroke="#65766d" strokeWidth="2" />
          {variant === 'solar_panel' ? (
            <>
              <path d="M8 16h15v25H8zM32 16h15v25H32z" fill="#294b63" stroke="#718a8d" strokeWidth="1.4" />
              <path d="M13 16v25M18 16v25M37 16v25M42 16v25M8 24h15M8 33h15M32 24h15M32 33h15" stroke="#76a4b0" strokeWidth="0.7" />
              <path d="M23 28h9M23 31h9" stroke="#cfac68" strokeWidth="1" />
            </>
          ) : (
            <>
              <path d="M27 24Q11 19 10 8q16 0 20 11Z" fill="#d9e0d9" stroke="#60736a" strokeWidth="1.3" />
              <path d="M27 23 12 10M27 23l-7-14M27 23l2-13" stroke="#98a89e" strokeWidth="0.8" />
              <path d="M28 21 36 13M34 15l4 4" stroke="#ba8750" strokeWidth="1.4" />
              <circle cx="28" cy="22" r="2.3" fill="#687c72" />
            </>
          )}
          <path d="M21 58h13" stroke="#c7a263" strokeWidth="1.5" />
        </>
      )}
      {isDockingPort && (
        <>
          <path d="M15 16h26v38H15z" fill={`url(#${deepId})`} stroke="#53645d" strokeWidth="1.3" />
          <ellipse cx="28" cy="16" rx="13" ry="5" fill="#d9e0da" stroke="#55685f" strokeWidth="1.3" />
          <ellipse cx="28" cy="16" rx="8" ry="2.8" fill="#485c58" stroke="#eef1e8" strokeWidth="0.8" />
          <path d="M15 24h26M15 48h26" stroke="#aebbb2" strokeWidth="1.5" />
          {[18, 23, 28, 33, 38].map((x) => <circle key={x} cx={x} cy="16" r="0.9" fill="#bd9157" />)}
          <path d="M21 11v-4h14v4M23 53v5h10v-5" fill="#9daaa2" stroke="#53645d" strokeWidth="1" />
        </>
      )}
      {isDecoupler && (
        <>
          <path d="M14 17h28v7H14zM14 47h28v7H14z" fill={`url(#${gradientId})`} stroke="#586a61" strokeWidth="1.2" />
          <path d="M17 24 24 47M24 24l7 23M31 24l7 23M39 24l-7 23" stroke="#7d8981" strokeWidth="1.5" />
          <path d="M14 19h28" stroke="#c99d5c" strokeWidth="1.8" />
          {[18, 24, 30, 36, 40].map((x) => <circle key={x} cx={x} cy="20" r="0.8" fill="#f3dfb2" />)}
          <path d="M18 29h8M32 41h7" stroke="#d5aa62" strokeWidth="1.2" />
        </>
      )}
      {!isPod && !isTank && !isEngine && !isAero && !isInstrument && !isAntenna && !isDockingPort && !isDecoupler && (
        <>
          <path d="M12 17h30v30H12z" fill={`url(#${gradientId})`} stroke="#586b61" strokeWidth="1.3" />
          <path d="M16 21h22v21H16z" fill={`url(#${deepId})`} stroke="#dae1d9" />
          <path d="M19 25h16M19 29h13M19 33h16M19 37h10" stroke="#bdc8c0" strokeWidth="1" />
          <path d="M14 13h26M14 51h26" stroke="#65766d" strokeWidth="2" />
          {[17, 37].map((x) => <circle key={x} cx={x} cy="14" r="1" fill="#d6b06e" />)}
        </>
      )}
    </svg>
  );
}

export const VabUI: React.FC<VabUIProps> = ({
  lang,
  onToggleLang,
  blueprint,
  presets,
  savedBlueprints,
  communityBlueprints,
  communityStatus,
  communityError,
  saveStatus,
  saveError,
  stats,
  selectedCatalogPartId,
  launchBodyId,
  targetBodyId,
  selectedInstanceId,
  symmetry,
  activeSkin,
  showMarkers,
  canUndo,
  canRedo,
  muted,
  onSelectCatalogPart,
  onSelectLaunchBody,
  onSelectTarget,
  onRenameRocket,
  onChangeSymmetry,
  onChangeSkin,
  onToggleMarkers,
  onUndo,
  onRedo,
  onClear,
  onSaveBlueprint,
  onRefreshCommunity,
  onLoadBlueprint,
  onDeleteSelectedPart,
  onMovePartStage,
  onSetSelectedPartSkin,
  onLaunch,
  canReturnToFlight,
  onReturnToFlight,
  onToggleMute,
  onOpenHelp,
}) => {
  const t = TEXT[lang];
  const [activeCat, setActiveCat] = useState<PartCategory>('pods');
  const [query, setQuery] = useState('');
  const [showLoadModal, setShowLoadModal] = useState(false);

  const openBlueprintLibrary = () => {
    setShowLoadModal(true);
    onRefreshCommunity();
  };

  const filteredParts = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return PARTS_CATALOG.filter((part) => {
      if (part.category !== activeCat) return false;
      if (!normalizedQuery) return true;
      return `${part.name} ${part.nameKo} ${part.description} ${part.descriptionKo}`
        .toLocaleLowerCase()
        .includes(normalizedQuery);
    });
  }, [activeCat, query]);
  const selectedPart: PlacedPart | undefined = blueprint.parts.find(
    (part) => part.instanceId === selectedInstanceId
  );
  const selectedDefinition = selectedPart
    ? PARTS_MAP[selectedPart.partId]
    : undefined;
  const categoryCounts = useMemo(
    () => Object.fromEntries(
      CATEGORIES.map((category) => [
        category,
        PARTS_CATALOG.filter((part) => part.category === category).length,
      ])
    ) as Record<PartCategory, number>,
    []
  );

  return (
    <div className="builder-shell">
      <header className="builder-header">
        <div className="builder-brand builder-brand-logo-only">
          <div className="builder-brand-mark">
            <img src="/favicon.svg" alt="roket box" className="h-full w-full object-contain" />
          </div>
        </div>

        <div className="builder-project">
          <span className="builder-project-label">
            {lang === 'ko' ? '현재 설계' : 'CURRENT DESIGN'}
          </span>
          <input
            aria-label={lang === 'ko' ? '로켓 이름' : 'Rocket name'}
            value={blueprint.name}
            onChange={(event) => onRenameRocket(event.target.value)}
            maxLength={40}
          />
          <div className="builder-history">
            <button type="button" onClick={onUndo} disabled={!canUndo} title={t.undo}>
              <Undo2 />
            </button>
            <button type="button" onClick={onRedo} disabled={!canRedo} title={t.redo}>
              <Redo2 />
            </button>
            <button type="button" onClick={onClear} disabled={blueprint.parts.length === 0} title={t.clear}>
              <Trash2 />
            </button>
          </div>
        </div>

        <div className="builder-header-actions">
          <button
            type="button"
            className="builder-switch-blueprint"
            onClick={openBlueprintLibrary}
            title={lang === 'ko' ? '다른 로켓으로 바꾸기' : 'Switch to another rocket'}
            aria-label={lang === 'ko' ? '다른 로켓으로 바꾸기' : 'Switch to another rocket'}
          >
            <FolderOpen />
            <span>{lang === 'ko' ? '로켓 바꾸기' : 'SWITCH ROCKET'}</span>
          </button>
          <button type="button" className="builder-icon-button" onClick={onSaveBlueprint} title={t.save} disabled={saveStatus === 'saving'}>
            <Save />
          </button>
          <button type="button" className="builder-icon-button" onClick={onToggleMute} title={muted ? 'Unmute' : 'Mute'}>
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button type="button" className="builder-icon-button" onClick={onOpenHelp} title="Help">
            <HelpCircle />
          </button>
          <button type="button" className="builder-language" onClick={onToggleLang}>
            {lang === 'ko' ? 'EN' : 'KO'}
          </button>
          {canReturnToFlight && (
            <button
              type="button"
              className="builder-return-flight"
              onClick={onReturnToFlight}
              title={lang === 'ko' ? '비행 화면으로 돌아가기' : 'Return to flight'}
            >
              <Wrench />
              <span>{lang === 'ko' ? '비행 복귀' : 'RESUME FLIGHT'}</span>
            </button>
          )}
          <button
            type="button"
            className="builder-launch"
            onClick={onLaunch}
            title={lang === 'ko' ? '현재 설계 상태로 비행 시뮬레이션 시작' : 'Start the flight simulation with the current design'}
          >
            <Rocket />
            <span>{lang === 'ko' ? '발사' : 'LAUNCH'}</span>
          </button>
        </div>
      </header>

      <main className="builder-workspace">
        <aside className="builder-panel builder-catalog">
          <div className="builder-panel-heading">
            <div>
              <div className="builder-eyebrow">{lang === 'ko' ? 'BUILD' : 'BUILD'}</div>
              <h1>{lang === 'ko' ? '부품 선택' : 'Parts'}</h1>
            </div>
            <span className="builder-count">{stats.partCount.toString().padStart(2, '0')}</span>
          </div>

          <label className="builder-search">
            <Search />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={lang === 'ko' ? '부품 검색' : 'Search parts'}
            />
            <kbd>/</kbd>
          </label>

          <div className="builder-category-list">
            {CATEGORIES.map((category) => (
              <button
                type="button"
                key={category}
                className={activeCat === category ? 'active' : ''}
                onClick={() => setActiveCat(category)}
                title={t.categories[category]}
              >
                <CategoryIcon category={category} />
                <span>{t.categories[category]}</span>
                <small>{categoryCounts[category]}</small>
              </button>
            ))}
          </div>

          <div className="builder-part-list">
            {filteredParts.map((part) => {
              const isSelected = selectedCatalogPartId === part.id;
              return (
                <button
                  type="button"
                  key={part.id}
                  className={`builder-part-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectCatalogPart(isSelected ? null : part.id)}
                >
                  <span className={`builder-part-icon ${part.category}`}>
                    <PartPreview
                      partId={part.id}
                      variant={part.meshVariant}
                      label={lang === 'ko' ? part.nameKo : part.name}
                    />
                  </span>
                  <span className="builder-part-copy">
                    <span className="builder-part-name">{lang === 'ko' ? part.nameKo : part.name}</span>
                    <span className="builder-part-description">
                      {lang === 'ko' ? part.descriptionKo : part.description}
                    </span>
                    <span className="builder-part-meta">
                      <span>{(part.dryMass + part.fuelMass).toFixed(2)} t</span>
                      <span>{part.height.toFixed(1)} m</span>
                      {part.thrust ? <span>{part.thrust} kN</span> : null}
                      {part.fuelMass > 0 ? <span>{lang === 'ko' ? `연료 ${part.fuelMass} t` : `${part.fuelMass} t fuel`}</span> : null}
                      {part.ispVac ? <span>{`ISP ${part.ispVac} s`}</span> : null}
                      {part.batteryCapacity ? <span>{`EC ${part.batteryCapacity}`}</span> : null}
                      {part.solarPower ? <span>{`+${part.solarPower} EC/s`}</span> : null}
                    </span>
                  </span>
                  <span className="builder-add-mark">{isSelected ? '×' : '+'}</span>
                </button>
              );
            })}
            {filteredParts.length === 0 && (
              <div className="builder-no-results">
                {lang === 'ko' ? '검색 결과가 없습니다.' : 'No matching parts.'}
              </div>
            )}
          </div>

          <div className="builder-catalog-footer">
            <span className={selectedCatalogPartId ? 'builder-status-dot ready' : 'builder-status-dot'} />
            <span>
              {selectedCatalogPartId
                ? (lang === 'ko' ? '선택됨 · 발사대에서 부착 위치를 클릭' : 'Selected · click an attachment point')
                : (lang === 'ko' ? '부품을 선택해 조립 시작' : 'Select a part to begin')}
            </span>
          </div>
        </aside>

        <section className="builder-scene-overlay" aria-label="3D rocket assembly scene">
          {blueprint.parts.length === 0 && (
            <div className="builder-empty-prompt">
              <span className="builder-empty-kicker">
                <span className="builder-status-dot" />
                {lang === 'ko' ? '빈 발사대 · 새 설계' : 'EMPTY PAD · NEW DESIGN'}
              </span>
              <strong>{lang === 'ko' ? '첫 부품부터 시작하세요' : 'Start with your first part'}</strong>
              <span>
                {lang === 'ko'
                  ? '왼쪽에서 조종석이나 프로브를 골라 발사대에 놓으세요.'
                  : 'Choose a pod or probe on the left, then place it on the pad.'}
              </span>
            </div>
          )}
          <div className="builder-scene-hints">
            <span><b>드래그</b> {lang === 'ko' ? '회전' : 'orbit'}</span>
            <i />
            <span><b>Shift+드래그</b> {lang === 'ko' ? '평행 이동' : 'pan'}</span>
            <i />
            <span><b>우클릭</b> {lang === 'ko' ? '이동' : 'pan'}</span>
            <i />
            <span><b>휠</b> {lang === 'ko' ? '확대' : 'zoom'}</span>
          </div>
        </section>

        <aside className="builder-panel builder-inspector">
          <div className="builder-panel-heading">
            <div>
              <div className="builder-eyebrow">{lang === 'ko' ? 'FLIGHT READINESS' : 'FLIGHT READINESS'}</div>
              <h2>{lang === 'ko' ? '설계 요약' : 'Vehicle stats'}</h2>
            </div>
            <Crosshair className="builder-heading-icon" />
          </div>

          <div className="builder-stat-grid">
            <div className="builder-stat">
              <span>{t.totalMass}</span>
              <strong>{stats.totalWetMass.toFixed(2)} <small>t</small></strong>
            </div>
            <div className="builder-stat">
              <span>{t.launchTwr}</span>
              <strong className={stats.launchTWR >= 1.15 ? 'good' : stats.launchTWR > 0 ? 'caution' : ''}>
                {stats.launchTWR.toFixed(2)}
              </strong>
            </div>
            <div className="builder-stat">
              <span>{t.totalDv}</span>
              <strong>{Math.round(stats.totalDeltaV).toLocaleString()} <small>m/s</small></strong>
            </div>
            <div className="builder-stat">
              <span>{t.dimensions}</span>
              <strong>{stats.height.toFixed(1)} <small>m</small></strong>
            </div>
          </div>

          <div className="builder-readiness">
            <div className="builder-readiness-title">
              <span>{lang === 'ko' ? '임무 설정' : 'Mission setup'}</span>
              <span>{lang === 'ko' ? '언제든 발사 가능' : 'ALWAYS LAUNCHABLE'}</span>
            </div>
            <label className="builder-mission-target">
              <span>{lang === 'ko' ? '발사·착륙 기지' : 'Launch & landing site'}</span>
              <select
                value={launchBodyId}
                onChange={(event) => onSelectLaunchBody(event.target.value)}
              >
                {SOLAR_SYSTEM.filter((body) => body.id !== 'sun').map((body) => (
                  <option key={body.id} value={body.id}>
                    {lang === 'ko' ? body.nameKo : body.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="builder-mission-target">
              <span>{lang === 'ko' ? '목적지 천체' : 'Destination'}</span>
              <select
                value={targetBodyId ?? 'moon'}
                onChange={(event) => onSelectTarget(event.target.value)}
              >
                {SOLAR_SYSTEM.filter((body) => body.id !== 'sun').map((body) => (
                  <option key={body.id} value={body.id}>
                    {lang === 'ko' ? body.nameKo : body.name}
                  </option>
                ))}
              </select>
            </label>
            {targetBodyId && BODY_MAP[targetBodyId] && (
              <div className="builder-destination-detail">
                <strong>
                  {lang === 'ko'
                    ? `${(BODY_MAP[targetBodyId].surfaceGravity).toFixed(2)} m/s² 중력`
                    : `${BODY_MAP[targetBodyId].surfaceGravity.toFixed(2)} m/s² gravity`}
                </strong>
                <span>
                  {lang === 'ko'
                    ? BODY_MAP[targetBodyId].hasAtmosphere
                      ? `대기 있음 · 고도 ${Math.round(BODY_MAP[targetBodyId].atmosphereHeight / 1000)} km`
                      : '대기 없음 · 착륙 엔진 필요'
                    : BODY_MAP[targetBodyId].hasAtmosphere
                      ? `Atmosphere · ${Math.round(BODY_MAP[targetBodyId].atmosphereHeight / 1000)} km`
                      : 'No atmosphere · powered landing required'}
                </span>
              </div>
            )}
            <div className={stats.hasCommandPod ? 'builder-check complete' : 'builder-check'}>
              <span />
              {lang === 'ko' ? '조종석 또는 프로브 코어' : 'Command pod or probe core'}
            </div>
            <div className={stats.hasEngine ? 'builder-check complete' : 'builder-check'}>
              <span />
              {lang === 'ko' ? '추진 엔진' : 'Propulsion engine'}
            </div>
            {!stats.hasCommandPod || !stats.hasEngine ? (
              <p>{lang === 'ko' ? '체크 항목은 비행 가능 여부 안내이며, 설계가 비어 있거나 미완성이어도 발사해 현재 상태를 시험할 수 있어요.' : 'Checklist items describe flight capability. Launch is always available, even with an empty or unfinished design.'}</p>
            ) : (
              <p className="builder-ready-message">
                {lang === 'ko' ? '현재 부품의 엔진·연료·공력 성능으로 비행을 계산합니다.' : 'Flight uses the current engines, propellant, and aerodynamic design.'}
              </p>
            )}
            <p>
              {lang === 'ko'
                ? '비행 화면에서 AI를 켜면 선택한 천체 방향으로 점화·비행을 유도하고, 도착 후 착륙을 시도합니다. 엔진과 연료가 필요합니다.'
                : 'Enable AI in flight to steer burns toward the selected body and attempt landing after arrival. Engines and fuel are required.'}
            </p>
          </div>

          <div className="builder-inspector-section">
            <div className="builder-section-title">
              <span>{selectedPart ? (lang === 'ko' ? '선택한 부품' : 'Selected part') : (lang === 'ko' ? '제작 도구' : 'Build tools')}</span>
              {selectedPart && (
                <button type="button" className="builder-delete" onClick={onDeleteSelectedPart} title={t.deletePart}>
                  <Trash2 />
                </button>
              )}
            </div>
            {selectedPart && selectedDefinition ? (
              <>
                <div className="builder-selected-name">
                  {lang === 'ko' ? selectedDefinition.nameKo : selectedDefinition.name}
                </div>
                <div className="builder-tool-row">
                  <span>{lang === 'ko' ? '단 분리 순서' : 'Stage order'}</span>
                  <div className="builder-stage-control">
                    <button type="button" onClick={() => onMovePartStage(selectedPart.instanceId, -1)} aria-label="Previous stage">−</button>
                    <strong>S{selectedPart.stage + 1}</strong>
                    <button type="button" onClick={() => onMovePartStage(selectedPart.instanceId, 1)} aria-label="Next stage">+</button>
                  </div>
                </div>
                <div className="builder-tool-row">
                  <span>{lang === 'ko' ? '외장 재질' : 'Hull finish'}</span>
                  <div className="builder-skin-list">
                    {SKINS.map((skin) => (
                      <button
                        type="button"
                        key={skin.id}
                        title={skin.label}
                        aria-label={skin.label}
                        className={selectedPart.skin === skin.id ? 'active' : ''}
                        style={{ backgroundColor: skin.color }}
                        onClick={() => onSetSelectedPartSkin(skin.id)}
                      />
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="builder-tool-row">
                  <span>{lang === 'ko' ? '대칭 배치' : 'Radial symmetry'}</span>
                  <div className="builder-segmented">
                    {(activeCat === 'tanks' ? [1, 2, 3, 4] : [1, 2, 3, 4, 6]).map((count) => (
                      <button
                        type="button"
                        key={count}
                        className={symmetry === count ? 'active' : ''}
                        onClick={() => onChangeSymmetry(count)}
                      >
                        {count}×
                      </button>
                    ))}
                  </div>
                </div>
                <div className="builder-tool-row">
                  <span>{lang === 'ko' ? '외장 재질' : 'Hull finish'}</span>
                  <div className="builder-skin-list">
                    {SKINS.map((skin) => (
                      <button
                        type="button"
                        key={skin.id}
                        title={skin.label}
                        aria-label={skin.label}
                        className={activeSkin === skin.id ? 'active' : ''}
                        style={{ backgroundColor: skin.color }}
                        onClick={() => onChangeSkin(skin.id)}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}
            <button
              type="button"
              className={`builder-marker-toggle ${showMarkers ? 'active' : ''}`}
              onClick={onToggleMarkers}
            >
              <Crosshair />
              {lang === 'ko' ? '무게중심 · 추력축 표시' : 'Show CoM · thrust axis'}
              <span>{showMarkers ? 'ON' : 'OFF'}</span>
            </button>
          </div>

          <div className="builder-panel-bottom">
            <span className="builder-weather-dot" />
            <span>{lang === 'ko' ? '해안 발사장' : 'Coastal launch site'}</span>
            <span className="builder-divider" />
            <span>{stats.partCount} {lang === 'ko' ? '개 부품' : 'parts'}</span>
            {saveStatus !== 'idle' && (
              <span
                className={`builder-save-feedback ${saveStatus === 'error' ? 'error' : ''}`}
                role="status"
                title={saveError ?? undefined}
              >
                {saveStatus === 'saving'
                  ? (lang === 'ko' ? '공개 저장 중…' : 'Publishing…')
                  : saveStatus === 'saved'
                    ? (lang === 'ko' ? '공개 라이브러리에 저장됨' : 'Published to public library')
                    : saveStatus === 'local-only'
                      ? (lang === 'ko' ? '이 기기에만 저장됨 · Supabase 설정 필요' : 'Saved on this device only · Supabase setup required')
                      : (saveError ?? (lang === 'ko' ? '공개 저장 실패' : 'Publish failed'))}
              </span>
            )}
          </div>
        </aside>
      </main>

      {showLoadModal && (
        <div className="builder-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowLoadModal(false);
        }}>
          <div className="builder-modal">
            <div className="builder-modal-header">
              <div>
                <div className="builder-eyebrow">{lang === 'ko' ? 'BLUEPRINT LIBRARY' : 'BLUEPRINT LIBRARY'}</div>
                <h2>{lang === 'ko' ? '설계도 라이브러리' : 'Blueprint library'}</h2>
              </div>
              <div className="builder-modal-actions">
                <button
                  type="button"
                  className="builder-library-refresh"
                  onClick={onRefreshCommunity}
                  aria-label={lang === 'ko' ? '공개 라이브러리 새로고침' : 'Refresh public library'}
                  title={lang === 'ko' ? '공개 라이브러리 새로고침' : 'Refresh public library'}
                >
                  <RefreshCw />
                </button>
                <button type="button" onClick={() => setShowLoadModal(false)}>×</button>
              </div>
            </div>
            <div className="builder-blueprint-list">
              <h3 className="builder-library-heading">{lang === 'ko' ? '공개 작품' : 'Community'}</h3>
              {communityStatus === 'loading' && (
                <p className="builder-library-message" role="status">{lang === 'ko' ? '공개 작품을 불러오는 중…' : 'Loading public blueprints…'}</p>
              )}
              {communityStatus === 'unconfigured' && (
                <p className="builder-library-message">{lang === 'ko' ? 'Supabase 설정 후 공개 작품을 볼 수 있습니다.' : 'Configure Supabase to browse public blueprints.'}</p>
              )}
              {communityStatus === 'error' && (
                <p className="builder-library-message error" role="alert">
                  {communityError}
                </p>
              )}
              {communityStatus === 'ready' && communityBlueprints.length === 0 && (
                <p className="builder-library-message">{lang === 'ko' ? '아직 공개된 작품이 없습니다.' : 'No community blueprints yet.'}</p>
              )}
              {communityBlueprints.map((item) => (
                <button
                  type="button"
                  key={`community-${item.id}`}
                  onClick={() => {
                    onLoadBlueprint(item);
                    setShowLoadModal(false);
                  }}
                >
                  <span className="builder-blueprint-icon"><Rocket /></span>
                  <span>
                    <strong>{lang === 'ko' && item.nameKo ? item.nameKo : item.name}</strong>
                    <small>{lang === 'ko' ? item.descriptionKo ?? item.description : item.description}</small>
                  </span>
                  <em>{item.parts.length} {lang === 'ko' ? '부품' : 'parts'}</em>
                </button>
              ))}
              {savedBlueprints.length > 0 && (
                <>
                  <h3 className="builder-library-heading">{lang === 'ko' ? '이 기기에 저장됨' : 'Saved on this device'}</h3>
                  {savedBlueprints.map((item) => (
                    <button
                      type="button"
                      key={`local-${item.id}`}
                      onClick={() => {
                        onLoadBlueprint(item);
                        setShowLoadModal(false);
                      }}
                    >
                      <span className="builder-blueprint-icon"><Rocket /></span>
                      <span>
                        <strong>{lang === 'ko' && item.nameKo ? item.nameKo : item.name}</strong>
                        <small>{lang === 'ko' ? item.descriptionKo ?? item.description : item.description}</small>
                      </span>
                      <em>{item.parts.length} {lang === 'ko' ? '부품' : 'parts'}</em>
                    </button>
                  ))}
                </>
              )}
              {presets.length > 0 && (
                <>
                  <h3 className="builder-library-heading">{lang === 'ko' ? '기본 설계도' : 'Presets'}</h3>
                  {presets.map((item) => (
                    <button
                      type="button"
                      key={`preset-${item.id}`}
                      onClick={() => {
                        onLoadBlueprint(item);
                        setShowLoadModal(false);
                      }}
                    >
                      <span className="builder-blueprint-icon"><Rocket /></span>
                      <span>
                        <strong>{lang === 'ko' && item.nameKo ? item.nameKo : item.name}</strong>
                        <small>{lang === 'ko' ? item.descriptionKo ?? item.description : item.description}</small>
                      </span>
                      <em>{item.parts.length} {lang === 'ko' ? '부품' : 'parts'}</em>
                    </button>
                  ))}
                </>
              )}
              {savedBlueprints.length + presets.length === 0 && communityBlueprints.length === 0 && communityStatus !== 'loading' && (
                <p className="builder-no-results">{lang === 'ko' ? '불러올 설계도가 없습니다.' : 'No blueprints to load yet.'}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
