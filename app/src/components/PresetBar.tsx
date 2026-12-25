import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Save, Star, Trash2, X } from 'lucide-react';
import type { AudioDeviceDto, PresetDto } from '../core/models/AudioTypes';

export interface PresetBarProps {
  readonly presets: readonly PresetDto[];
  readonly activePresetId: string | null;
  readonly currentDevice: AudioDeviceDto | null;
  readonly linkedPresetIdForDevice: string | null;
  readonly onApplyPreset: (preset: PresetDto) => void;
  readonly onSavePreset: (name: string) => void;
  readonly onDeletePreset: (presetId: string) => void;
  readonly onToggleSuperPreset: (preset: PresetDto) => void;
}

/**
 * Compact VST-plugin-style preset strip mounted directly inside the Signal Rack
 * workspace with grouped My Presets / Factory Presets picker, inline Save input,
 * per-device star pinning, and user preset deletion.
 */
export function PresetBar({
  presets,
  activePresetId,
  currentDevice,
  linkedPresetIdForDevice,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  onToggleSuperPreset,
}: PresetBarProps) {
  const [savingOpen, setSavingOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const userPresets = useMemo(
    () => presets.filter((p) => p.category !== 'factory'),
    [presets],
  );
  const factoryPresets = useMemo(
    () => presets.filter((p) => p.category === 'factory'),
    [presets],
  );

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId) ?? null,
    [presets, activePresetId],
  );
  const isLinkedToDevice = Boolean(
    activePreset && linkedPresetIdForDevice && activePreset.id === linkedPresetIdForDevice,
  );
  const canDeleteActive = Boolean(activePreset && activePreset.category !== 'factory');

  useEffect(() => {
    if (savingOpen) {
      inputRef.current?.focus();
    }
  }, [savingOpen]);

  const handleSelectChange = (presetId: string) => {
    const found = presets.find((p) => p.id === presetId);
    if (found) {
      onApplyPreset(found);
    }
  };

  const handleConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setDraftName('');
    setSavingOpen(false);
  };

  const shortDeviceLabel = currentDevice?.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || '';

  return (
    <div className="preset-bar" role="region" aria-label="Studio Presets">
      <span className="preset-bar-label mono">PRESET</span>

      {savingOpen ? (
        <form className="preset-save-inline" onSubmit={handleConfirmSave}>
          <input
            ref={inputRef}
            type="text"
            className="preset-inline-input"
            placeholder="Name your preset..."
            aria-label="New preset name"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setSavingOpen(false);
                setDraftName('');
              }
            }}
          />
          <button
            type="submit"
            className="mini-badge-btn mini-badge-btn--active"
            disabled={!draftName.trim()}
            aria-label="Confirm save preset"
          >
            <Check size={11} aria-hidden="true" />
            <span>Save</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--xs"
            aria-label="Cancel saving preset"
            onClick={() => {
              setSavingOpen(false);
              setDraftName('');
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </form>
      ) : (
        <>
          <select
            className="preset-select"
            aria-label="Select equalizer preset"
            value={activePreset ? activePreset.id : '__custom__'}
            onChange={(e) => handleSelectChange(e.target.value)}
          >
            {!activePreset && (
              <option value="__custom__" disabled>
                Custom Curve (Unsaved)
              </option>
            )}
            {userPresets.length > 0 && (
              <optgroup label="My Presets">
                {userPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.id === linkedPresetIdForDevice ? `★ ${preset.name}` : preset.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Factory Presets">
              {factoryPresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.id === linkedPresetIdForDevice ? `★ ${preset.name}` : preset.name}
                </option>
              ))}
            </optgroup>
          </select>

          <div className="preset-bar-actions">
            <button
              type="button"
              className="mini-badge-btn"
              aria-label="Save current curve as preset"
              onClick={() => setSavingOpen(true)}
            >
              <Save size={11} aria-hidden="true" />
              <span>Save</span>
            </button>

            {currentDevice && activePreset && (
              <button
                type="button"
                className={`mini-badge-btn ${isLinkedToDevice ? 'mini-badge-btn--active' : ''}`}
                aria-pressed={isLinkedToDevice}
                aria-label={
                  isLinkedToDevice
                    ? `Unlink ${activePreset.name} from ${currentDevice.name}`
                    : `Auto-load ${activePreset.name} for ${currentDevice.name}`
                }
                onClick={() => onToggleSuperPreset(activePreset)}
              >
                <Star
                  size={11}
                  fill={isLinkedToDevice ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                {isLinkedToDevice && shortDeviceLabel && (
                  <span className="preset-pin-device">{shortDeviceLabel.slice(0, 14)}</span>
                )}
              </button>
            )}

            {canDeleteActive && activePreset && (
              <button
                type="button"
                className="icon-btn icon-btn--xs"
                aria-label={`Delete preset ${activePreset.name}`}
                onClick={() => onDeletePreset(activePreset.id)}
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
