import type { CSSProperties } from 'react';
import type { RackAccent, RackCableState } from '../core/models/SignalRackModel';

export interface RackCableConnectorProps {
  readonly cable: RackCableState;
}

// Authentic Studio Functional Accents (zero cyberpunk neon)
const ACCENT_HEX: Record<RackAccent, string> = {
  neutral: '#6C6A64',
  steel: '#5B9BD5',
  orange: '#E8622C',
  brass: '#D9A441',
  rose: '#C97B84',
  sage: '#4EA876',
};

/**
 * Hardware-styled vertical SVG patch cable connecting consecutive rack units
 * with braided charcoal jacket, brushed nickel jack collars, calibrated signal wire,
 * and clean subtle animated signal ticks (zero neon glow halo).
 */
export function RackCableConnector({ cable }: RackCableConnectorProps) {
  const strokeColor = cable.bypassed ? '#56544F' : ACCENT_HEX[cable.accent];
  const pulseStyle = {
    '--cable-flow-duration': `${cable.flowDurationSec}s`,
  } as CSSProperties;

  return (
    <div
      className={`rack-cable-slot ${cable.active ? 'rack-cable-slot--active' : ''} ${
        cable.bypassed ? 'rack-cable-slot--bypassed' : ''
      }`}
      aria-hidden="true"
    >
      <svg
        className="rack-cable-svg"
        viewBox="0 0 120 20"
        preserveAspectRatio="none"
        focusable="false"
      >
        {/* Top brushed-nickel jack collar */}
        <rect x="55" y="0" width="10" height="3.8" rx="1.2" className="rack-jack-collar" />
        <circle cx="60" cy="3.8" r="2.2" className="rack-jack-tip" />

        {/* Matte braided charcoal cable jacket */}
        <path
          d="M 60 3.5 C 60 9, 57 11, 60 16.5"
          fill="none"
          stroke="#2A2A2F"
          strokeWidth={3.6}
          strokeLinecap="round"
        />

        {/* Calibrated hardware signal wire */}
        <path
          d="M 60 3.5 C 60 9, 57 11, 60 16.5"
          fill="none"
          stroke={strokeColor}
          strokeWidth={cable.bypassed ? 1.4 : 1.9}
          strokeLinecap="round"
          strokeDasharray={cable.bypassed ? '3 3' : undefined}
          opacity={cable.bypassed ? 0.55 : 0.92}
        />

        {/* Crisp subtle animated signal ticks (zero neon bloom) */}
        {cable.active && !cable.bypassed && (
          <path
            d="M 60 3.5 C 60 9, 57 11, 60 16.5"
            fill="none"
            stroke="#F3EFE6"
            strokeWidth={1.3}
            strokeLinecap="round"
            strokeDasharray="3 9"
            className="rack-cable-pulse"
            style={pulseStyle}
            opacity={0.3 + cable.energy * 0.45}
          />
        )}

        {/* Bottom brushed-nickel jack collar */}
        <circle cx="60" cy="16.2" r="2.2" className="rack-jack-tip" />
        <rect x="55" y="16.2" width="10" height="3.8" rx="1.2" className="rack-jack-collar" />
      </svg>
    </div>
  );
}

/**
 * Curved dashed graphite bypass patch cable routed along the right rack rail
 * around a bypassed DSP module so users can visually trace signal flow.
 */
export function RackBypassRailCable() {
  return (
    <svg
      className="rack-bypass-arc"
      viewBox="0 0 26 78"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M 2 6 C 22 6, 22 72, 2 72"
        fill="none"
        stroke="rgba(158, 155, 148, 0.45)"
        strokeWidth="1.8"
        strokeDasharray="4 3"
        strokeLinecap="round"
      />
      <circle cx="3" cy="6" r="2.2" fill="#8C8C94" />
      <circle cx="3" cy="72" r="2.2" fill="#8C8C94" />
    </svg>
  );
}
