import type { CSSProperties } from 'react';
import type { RackAccent, RackCableState } from '../core/models/SignalRackModel';

export interface RackCableConnectorProps {
  readonly cable: RackCableState;
}

const ACCENT_HEX: Record<RackAccent, string> = {
  neutral: '#64748b',
  sky: '#38bdf8',
  orange: '#f97316',
  teal: '#2dd4bf',
  violet: '#a78bfa',
};

/**
 * Animated vertical S-curve SVG patch cable connecting consecutive rack units
 * with metallic jack plugs and live audio-reactive signal flow pulse.
 */
export function RackCableConnector({ cable }: RackCableConnectorProps) {
  const strokeColor = cable.bypassed ? '#475569' : ACCENT_HEX[cable.accent];
  const glowOpacity = cable.bypassed ? 0 : Math.min(0.85, 0.22 + cable.energy * 0.65);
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
        viewBox="0 0 120 26"
        preserveAspectRatio="none"
        focusable="false"
      >
        {/* Top jack collar */}
        <rect x="55" y="0" width="10" height="4.5" rx="1.5" className="rack-jack-collar" />
        <circle cx="60" cy="4.5" r="2.6" className="rack-jack-tip" />

        {/* Subtle outer glow under live signal */}
        {!cable.bypassed && glowOpacity > 0.05 && (
          <path
            d="M 60 4 C 60 11, 56 15, 60 22"
            fill="none"
            stroke={strokeColor}
            strokeWidth={4.5}
            strokeLinecap="round"
            opacity={glowOpacity * 0.35}
          />
        )}

        {/* Base braided cable body */}
        <path
          d="M 60 4 C 60 11, 56 15, 60 22"
          fill="none"
          stroke={cable.bypassed ? '#334155' : '#1e293b'}
          strokeWidth={3.4}
          strokeLinecap="round"
        />

        {/* Core signal wire */}
        <path
          d="M 60 4 C 60 11, 56 15, 60 22"
          fill="none"
          stroke={strokeColor}
          strokeWidth={cable.bypassed ? 1.5 : 2}
          strokeLinecap="round"
          strokeDasharray={cable.bypassed ? '3 3' : undefined}
          opacity={cable.bypassed ? 0.55 : 0.85}
        />

        {/* Live animated energy flow dashes (only when active & motion allowed) */}
        {cable.active && !cable.bypassed && (
          <path
            d="M 60 4 C 60 11, 56 15, 60 22"
            fill="none"
            stroke="#f8fafc"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeDasharray="4 10"
            className="rack-cable-pulse"
            style={pulseStyle}
            opacity={0.35 + cable.energy * 0.55}
          />
        )}

        {/* Bottom jack collar */}
        <circle cx="60" cy="21.5" r="2.6" className="rack-jack-tip" />
        <rect x="55" y="21.5" width="10" height="4.5" rx="1.5" className="rack-jack-collar" />
      </svg>
    </div>
  );
}

/**
 * Curved dashed gray bypass patch cable routed along the right rack rail
 * around a bypassed DSP module so users can visually trace signal flow.
 */
export function RackBypassRailCable() {
  return (
    <svg
      className="rack-bypass-arc"
      viewBox="0 0 26 84"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M 2 6 C 22 6, 22 78, 2 78"
        fill="none"
        stroke="rgba(148, 163, 184, 0.52)"
        strokeWidth="2"
        strokeDasharray="4 3"
        strokeLinecap="round"
      />
      <circle cx="3" cy="6" r="2.5" fill="#94a3b8" />
      <circle cx="3" cy="78" r="2.5" fill="#94a3b8" />
    </svg>
  );
}
