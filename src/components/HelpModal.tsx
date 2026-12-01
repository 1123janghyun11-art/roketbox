import React from 'react';
import { X } from 'lucide-react';
import { Lang, TEXT } from '../i18n/strings';

interface HelpModalProps {
  lang: Lang;
  onClose: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({ lang, onClose }) => {
  const t = TEXT[lang];
  const isKo = lang === 'ko';

  const rows: [string, string][] = isKo
    ? [
        ['W / S', '피치 다운 / 업 (기수 기울이기)'],
        ['A / D', '요 좌 / 우 (방향 선회)'],
        ['Q / E', '롤 회전'],
        ['Shift / Ctrl', '추력(Throttle) 미세 조절'],
        ['Z / X', '최대 추력(100%) / 엔진 즉시 정지(0%)'],
        ['Space', '단 분리 & 다음 스테이지 점화 (Stage)'],
        ['T', 'SAS 자세 안정 장치 켜기 / 끄기'],
        ['R', 'RCS 자세제어 추력기 켜기 / 끄기'],
        ['G', '착륙 다리 전개 / 수납'],
        ['P', '태양광 패널 전개 / 수납'],
        ['U', '회수용 낙하산 전개'],
        ['M', '태양계 3D 궤도 지도 전환'],
        ['C', '카메라 시점 전환 (자유 / 추적 / 발사탑)'],
        ['마우스 드래그 / 휠', '3D 카메라 회전 / 줌'],
      ]
    : [
        ['W / S', 'Pitch Down / Up'],
        ['A / D', 'Yaw Left / Right'],
        ['Q / E', 'Roll CCW / CW'],
        ['Shift / Ctrl', 'Throttle Up / Down'],
        ['Z / X', 'Full Throttle (100%) / Cut Engine (0%)'],
        ['Space', 'Activate Next Stage'],
        ['T', 'Toggle SAS Autopilot'],
        ['R', 'Toggle RCS Thrusters'],
        ['G', 'Toggle Landing Gear'],
        ['P', 'Toggle Solar Panels'],
        ['U', 'Deploy Parachutes'],
        ['M', 'Toggle 3D Orbital Map'],
        ['C', 'Cycle Camera Mode (Free / Chase / Tower)'],
        ['Drag / Scroll', 'Orbit 3D Camera / Zoom'],
      ];

  return (
    <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="hud-panel rounded-2xl max-w-xl w-full p-5 border border-slate-700">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-sky-300">{t.helpTitle}</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
          {rows.map(([key, desc]) => (
            <div
              key={key}
              className="flex items-center justify-between gap-2 bg-slate-900/80 px-2.5 py-1.5 rounded-lg border border-slate-800 text-xs"
            >
              <span className="mono font-bold text-amber-300 shrink-0">{key}</span>
              <span className="text-slate-300 text-right">{desc}</span>
            </div>
          ))}
        </div>

        <div className="p-3 rounded-xl bg-sky-950/40 border border-sky-500/30 text-xs text-sky-100 leading-relaxed">
          {isKo ? (
            <>
              <b>지구 저궤도(LEO) 진입 팁:</b> 발사 후 고도 1km부터 동쪽(D 또는 Prograde 방향)으로 서서히 기수를 기울여 <b>고도 15km에서 약 45°</b>가 되도록 중력 선회를 수행하세요. 원지점(Ap)이 <b>35km 이상</b>이 되면 엔진을 정지(X)하고 Ap 근처까지 가속 후, <b>PRO(순행)</b> 방향으로 가속해 근지점(Pe)을 32km 이상으로 끌어올리면 안정적인 궤도에 진입합니다!
            </>
          ) : (
            <>
              <b>Orbit Tip:</b> After liftoff, pitch gently eastward around 1 km altitude so you reach ~45° by 15 km. Once Apoapsis (Ap) exceeds 35 km, cut throttle (X), coast near Ap, point Prograde (PRO), and burn until Periapsis (Pe) rises above 32 km!
            </>
          )}
        </div>
      </div>
    </div>
  );
};
