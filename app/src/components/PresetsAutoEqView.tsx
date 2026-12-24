import { useMemo, useState } from 'react';
import { Headphones, Link2, Save, Search, Trash2 } from 'lucide-react';
import type { AutoEqProfileEntry, AudioDeviceDto, PresetDto } from '../core/models/AudioTypes';
import { AutoEqCatalogService } from '../core/services/AutoEqCatalogService';

export interface PresetsAutoEqViewProps {
  readonly presets: readonly PresetDto[];
  readonly activePresetId: string | null;
  readonly currentDevice: AudioDeviceDto | null;
  readonly linkedPresetIdForDevice: string | null;
  readonly autoEqService: AutoEqCatalogService;
  readonly onApplyPreset: (preset: PresetDto) => void;
  readonly onSavePreset: (name: string) => void;
  readonly onDeletePreset: (presetId: string) => void;
  readonly onToggleSuperPreset: (preset: PresetDto) => void;
  readonly onApplyAutoEq: (entry: AutoEqProfileEntry) => void;
}

export function PresetsAutoEqView({
  presets,
  activePresetId,
  currentDevice,
  linkedPresetIdForDevice,
  autoEqService,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  onToggleSuperPreset,
  onApplyAutoEq,
}: PresetsAutoEqViewProps) {
  const [newPresetName, setNewPresetName] = useState('');
  const [autoEqQuery, setAutoEqQuery] = useState('');

  const autoEqResults = useMemo(
    () => autoEqService.search(autoEqQuery, 8),
    [autoEqService, autoEqQuery],
  );

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPresetName.trim()) return;
    onSavePreset(newPresetName.trim());
    setNewPresetName('');
  };

  return (
    <div className="presets-stack">
      <section className="hw-card" aria-label="Factory and User Presets">
        <div className="section-toolbar">
          <span className="section-title">Presets & Super Presets</span>
          {currentDevice && (
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              Pin to: {currentDevice.name.slice(0, 22)}
            </span>
          )}
        </div>

        <form className="save-preset-form" onSubmit={handleSaveSubmit} style={{ marginBottom: 10 }}>
          <input
            type="text"
            className="text-input"
            placeholder="Save current curve as preset..."
            aria-label="New preset name"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
          />
          <button type="submit" className="primary-btn" disabled={!newPresetName.trim()}>
            <Save size={13} aria-hidden="true" />
            <span>Save</span>
          </button>
        </form>

        <div className="preset-grid scroll-area">
          {presets.map((preset) => {
            const isActive = preset.id === activePresetId;
            const isLinkedToDevice = preset.id === linkedPresetIdForDevice;

            return (
              <div
                key={preset.id}
                className={`preset-card ${isActive ? 'preset-card--active' : ''}`}
              >
                <button
                  type="button"
                  className="preset-card-main"
                  onClick={() => onApplyPreset(preset)}
                >
                  <div className="preset-name">{preset.name}</div>
                  <div className="preset-meta">
                    <span>{preset.category}</span>
                    {isLinkedToDevice && (
                      <span style={{ color: 'var(--accent)' }}>· Linked</span>
                    )}
                  </div>
                </button>

                <div className="preset-actions">
                  {currentDevice && (
                    <button
                      type="button"
                      className={`mini-badge-btn ${isLinkedToDevice ? 'mini-badge-btn--active' : ''}`}
                      title={
                        isLinkedToDevice
                          ? `Unlink Super Preset from ${currentDevice.name}`
                          : `Auto-load when ${currentDevice.name} connects`
                      }
                      aria-label={`Link ${preset.name} to ${currentDevice.name}`}
                      onClick={() => onToggleSuperPreset(preset)}
                    >
                      <Link2 size={11} />
                    </button>
                  )}

                  {preset.category !== 'factory' && (
                    <button
                      type="button"
                      className="mini-badge-btn"
                      title={`Delete ${preset.name}`}
                      aria-label={`Delete ${preset.name}`}
                      onClick={() => onDeletePreset(preset.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="hw-card" aria-label="AutoEQ Headphone Search">
        <div className="section-toolbar">
          <span className="section-title">
            <Headphones size={13} aria-hidden="true" />
            <span>AutoEQ Headphone Profiles</span>
          </span>
          <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
            {autoEqResults.length} matches
          </span>
        </div>

        <div className="search-wrap" style={{ marginBottom: 8 }}>
          <Search size={13} className="search-icon" aria-hidden="true" />
          <input
            type="search"
            className="text-input search-input"
            placeholder="Search headphones (e.g. Sony XM5, HD 600, DT 990)..."
            aria-label="Search AutoEQ headphone profiles"
            value={autoEqQuery}
            onChange={(e) => setAutoEqQuery(e.target.value)}
          />
        </div>

        <div className="autoeq-list scroll-area">
          {autoEqResults.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '14px 0', color: 'var(--text-muted)' }}>
              No matching headphone profile found.
            </div>
          ) : (
            autoEqResults.map((entry) => (
              <div key={entry.id} className="autoeq-row">
                <div className="autoeq-info">
                  <div className="autoeq-title">
                    {entry.manufacturer} {entry.model}
                  </div>
                  <div className="autoeq-sub mono">
                    {entry.target} · {entry.bands.length} bands · Pre {entry.preampDb.toFixed(1)} dB
                  </div>
                </div>
                <button
                  type="button"
                  className="mini-badge-btn mini-badge-btn--active"
                  onClick={() => onApplyAutoEq(entry)}
                >
                  Apply
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
