import React from 'react';
import { PARTS_MAP } from '../data/partsCatalog';
import { Lang } from '../i18n/strings';
import { RocketBlueprint } from '../types/rocket';

interface StartScreenProps {
  lang: Lang;
  presets: RocketBlueprint[];
  onToggleLang: () => void;
  onStartEmpty: () => void;
  onSelectPreset: (blueprint: RocketBlueprint) => void;
}

const SKIN_COLORS: Record<string, string> = {
  classic: '#d9dfdc',
  saturn: '#c99557',
  cryo: '#9fc8d1',
  stainless: '#b5c6cb',
  carbon: '#46545b',
  gold: '#d4ae55',
};

function RocketPreview({ blueprint }: { blueprint: RocketBlueprint }) {
  const bounds = blueprint.parts.map((part) => {
    const height = PARTS_MAP[part.partId]?.height ?? 1;
    return {
      part,
      height,
      width: PARTS_MAP[part.partId]?.width ?? 0.8,
      bottom: part.position[1] - height / 2,
      top: part.position[1] + height / 2,
    };
  });
  const minY = Math.min(...bounds.map((part) => part.bottom), 0);
  const maxY = Math.max(...bounds.map((part) => part.top), 1);
  const scale = 158 / Math.max(1, maxY - minY);
  const widthScale = Math.min(scale, 12);

  return (
    <svg
      className="start-rocket-preview"
      viewBox="0 0 88 180"
      role="img"
      aria-label={blueprint.name}
    >
      <line x1="44" y1="169" x2="44" y2="175" />
      {bounds.map(({ part, height, width, bottom, top }) => {
        const x = Math.max(-18, Math.min(18, part.position[0] * widthScale));
        const partWidth = Math.max(3, Math.min(38, width * widthScale));
        const y = 169 - (top - minY) * scale;
        const partHeight = Math.max(3, height * scale);
        const color = SKIN_COLORS[part.skin] ?? SKIN_COLORS.classic;
        return (
          <g key={part.instanceId}>
            <rect
              x={44 + x - partWidth / 2}
              y={y}
              width={partWidth}
              height={partHeight}
              rx={part.attachType === 'radial' ? 2 : 3}
              fill={color}
            />
            <line
              x1={44 + x - partWidth / 2 + 2}
              x2={44 + x + partWidth / 2 - 2}
              y1={y + partHeight * 0.62}
              y2={y + partHeight * 0.62}
            />
          </g>
        );
      })}
    </svg>
  );
}

export function StartScreen({
  lang,
  presets,
  onToggleLang,
  onStartEmpty,
  onSelectPreset,
}: StartScreenProps) {
  const isKo = lang === 'ko';
  return (
    <main className="start-screen">
      <div className="start-screen-header">
        <div className="start-brand-mark" aria-hidden="true">R</div>
        <div>
          <div className="start-eyebrow">ROKET BOX / OUTDOOR VAB</div>
          <h1>{isKo ? '어떤 로켓을 만들까요?' : 'What will you launch today?'}</h1>
          <p>
            {isKo
              ? '빈 발사대에서 직접 조립하거나, 준비된 로켓을 골라 나만의 설계로 바꿔보세요.'
              : 'Build from an empty pad or choose a ready-to-edit rocket design.'}
          </p>
        </div>
        <button type="button" className="start-language-toggle" onClick={onToggleLang}>
          {isKo ? 'EN' : '한국어'}
        </button>
      </div>

      <section className="start-choice-row" aria-label={isKo ? '시작 방법' : 'Choose how to start'}>
        <button className="start-empty-card" type="button" onClick={onStartEmpty}>
          <span className="start-empty-illustration" aria-hidden="true">
            <span className="start-empty-pad" />
            <span className="start-empty-spark">+</span>
          </span>
          <span className="start-empty-copy">
            <strong>{isKo ? '처음부터 조립하기' : 'Build from scratch'}</strong>
            <small>
              {isKo ? '부품 하나 없는 빈 발사대에서 시작' : 'Start with an empty launchpad'}
            </small>
          </span>
          <span className="start-arrow" aria-hidden="true">→</span>
        </button>
        <div className="start-presets-heading">
          <span className="start-eyebrow">{isKo ? 'ROCKET GARAGE' : 'ROCKET GARAGE'}</span>
          <strong>{isKo ? '완성된 로켓 31종' : '31 assembled rockets'}</strong>
          <small>{isKo ? '선택하면 바로 편집할 수 있어요' : 'Choose one to open it in the editor'}</small>
        </div>
      </section>

      <section className="start-preset-grid" aria-label={isKo ? '로켓 설계도' : 'Rocket blueprints'}>
        {presets.map((preset, index) => (
          <button
            type="button"
            className="start-preset-card"
            key={preset.id}
            onClick={() => onSelectPreset(preset)}
            aria-label={`${isKo ? preset.nameKo ?? preset.name : preset.name}, ${preset.parts.length} ${isKo ? '개 부품' : 'parts'}`}
          >
            <span className="start-preset-index">{String(index + 1).padStart(2, '0')}</span>
            <RocketPreview blueprint={preset} />
            <span className="start-preset-info">
              <strong>{isKo ? preset.nameKo ?? preset.name : preset.name}</strong>
              <small>
                {preset.parts.length} {isKo ? '부품 · 편집 가능' : 'parts · editable'}
              </small>
            </span>
          </button>
        ))}
      </section>
      <div className="start-screen-footer">
        {isKo ? '로켓을 선택한 뒤에도 모든 부품을 자유롭게 바꿀 수 있습니다.' : 'Every selected rocket can be customized part by part.'}
      </div>
    </main>
  );
}
