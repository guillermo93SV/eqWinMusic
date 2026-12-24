import type { SpectrumBadgeLabel } from '../core/services/LiveSpectrumController';

export interface PeakMeterOverlayProps {
  readonly peakLeft: number;
  readonly peakRight: number;
  readonly peakHoldLeft: number;
  readonly peakHoldRight: number;
  readonly badgeLabel: SpectrumBadgeLabel;
  readonly compact?: boolean;
}

export function PeakMeterOverlay({
  peakLeft,
  peakRight,
  peakHoldLeft,
  peakHoldRight,
  badgeLabel,
  compact = false,
}: PeakMeterOverlayProps) {
  const badgeClass =
    badgeLabel === 'APO'
      ? 'source-badge source-badge--apo'
      : badgeLabel === 'WASAPI'
        ? 'source-badge source-badge--wasapi'
        : 'source-badge source-badge--demo';

  const leftPct = Math.min(100, Math.round(peakLeft * 100));
  const rightPct = Math.min(100, Math.round(peakRight * 100));
  const holdLeftPct = Math.min(100, Math.round(peakHoldLeft * 100));
  const holdRightPct = Math.min(100, Math.round(peakHoldRight * 100));

  return (
    <div className={`telemetry-bar ${compact ? 'telemetry-bar--compact' : ''}`}>
      <span className={`${badgeClass} mono`} title={`Spectrum telemetry source: ${badgeLabel}`}>
        <span className="source-dot" aria-hidden="true" />
        {badgeLabel}
      </span>

      <div className="stereo-meters" aria-label="Stereo output peak level">
        <div className="meter-lane">
          <span className="meter-ch mono">L</span>
          <div className="meter-track">
            <div className="meter-fill" style={{ width: `${leftPct}%` }} />
            {holdLeftPct > 2 && (
              <div className="meter-hold" style={{ left: `${holdLeftPct}%` }} />
            )}
          </div>
        </div>

        <div className="meter-lane">
          <span className="meter-ch mono">R</span>
          <div className="meter-track">
            <div className="meter-fill" style={{ width: `${rightPct}%` }} />
            {holdRightPct > 2 && (
              <div className="meter-hold" style={{ left: `${holdRightPct}%` }} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
